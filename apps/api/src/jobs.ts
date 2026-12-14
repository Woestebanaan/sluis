/**
 * "Sync now" and "Scan for duplicates" queue the same read-only work the worker does on its
 * own. The worker runs it; the api only drops a row in the queue, and holds no tool token for this.
 * The settings page's jobs go through here too: Run now queues a job, Stop cancels the scan of
 * every open item, the schedules I set go into pg-boss, and it says what waits and when each
 * scheduled job runs next.
 *
 * jobsOn sends through a queue someone else runs: the desktop app's one process, where the
 * worker's queue is the only one there is (apps/desktop, PLAN.md milestone 25).
 */
import { JOB_QUEUES, jobCrons, type ItemScan, type JobSchedules, type JobStopStatus, type NotifyJob, type RunnableJob, type StoppableJob } from "@planner/core";
import { safeErrorText, scheduleJobs } from "@planner/db";
import { exceptionAttributes, log } from "@planner/telemetry";
import { PgBoss, type JobWithMetadata } from "pg-boss";
import { z } from "zod";

type SyncRequest = "queued" | "already-queued";

export interface SyncRequester {
  requestSync(): Promise<SyncRequest>;
  stop(): Promise<void>;
}

/** One item's duplicates, scanned because I asked (PLAN.md section 13). */
export interface ScanRequester {
  requestScan(itemId: string): Promise<SyncRequest>;
  scanStatus(itemId: string): Promise<ItemScan>;
}

/** Notifications the api asks for (PLAN.md milestone 16): an agent turn nobody saw finish. */
export interface NotificationQueue {
  /** With a key, at most one such notification an hour. */
  queueNotification(job: NotifyJob, key?: string): Promise<SyncRequest>;
}

/** The settings page's jobs (PLAN.md section 12): start one now, put my schedules in place, and what waits. */
export interface JobControl {
  runJob(key: RunnableJob): Promise<SyncRequest>;
  /** Cancels what runs of it and what waits: the scan of every open item ends after the item it's on. */
  stopJob(key: StoppableJob): Promise<JobStopStatus>;
  /** Puts the schedules in pg-boss, in the time zone. The worker reads them from the settings when it starts. */
  schedule(schedules: JobSchedules, timeZone: string): Promise<void>;
  /** How many runs of each queue wait for the worker. */
  queued(queues: readonly string[]): Promise<Map<string, number>>;
  /** When each scheduled job runs next, by queue. Pure arithmetic on the schedules: no query. */
  nextRuns(schedules: JobSchedules, timeZone: string): Map<string, Date>;
}

/** Thrown when the queue can't take the job. The message is for the person who clicked. */
export class SyncUnavailableError extends Error {}

const NOT_SET_UP = "The worker hasn't set up the job queue yet. Start the worker, then try again.";

/** What the worker's scan job returns, as pg-boss keeps it. */
const scanOutputSchema = z.object({ found: z.number().int(), judged: z.number().int() }).partial();
const failureOutputSchema = z.object({ message: z.string() }).partial();

/** The scan a job stands for, by pg-boss's state. A failed one says why, without a stack. */
export function scanOf(job: Pick<JobWithMetadata, "state" | "output" | "completedOn"> | undefined): ItemScan {
  if (!job) return { state: "none" };
  switch (job.state) {
    case "created":
    case "retry":
      return { state: "queued" };
    case "active":
      return { state: "running" };
    case "completed": {
      const output = scanOutputSchema.safeParse(job.output);
      return { state: "done", ...(job.completedOn ? { finishedAt: job.completedOn.toISOString() } : {}), ...(output.success ? output.data : {}) };
    }
    default: {
      const failure = failureOutputSchema.safeParse(job.output);
      return {
        state: "failed",
        ...(job.completedOn ? { finishedAt: job.completedOn.toISOString() } : {}),
        problem: failure.success && failure.data.message ? failure.data.message : "The scan stopped. The worker's log says why.",
      };
    }
  }
}

/**
 * An item's scan as its details show it: one that waits or runs, as pg-boss has it; otherwise the
 * latest that ended, of its own scans (pg-boss, with the judge's count or why it failed) and of
 * every scan recorded (item_scans, which the scan of every open item writes too).
 */
export function latestScan(job: ItemScan, recorded: { scannedAt: Date; found: number } | undefined): ItemScan {
  if (!recorded || job.state === "queued" || job.state === "running") return job;
  // Its own scan records itself before the judge answers, so it ends after the record.
  if (job.finishedAt !== undefined && Date.parse(job.finishedAt) >= recorded.scannedAt.getTime()) return job;
  return { state: "done", finishedAt: recorded.scannedAt.toISOString(), found: recorded.found };
}

/** The most runs of one queue counted as waiting. A stately queue holds one; notifications can pile up. */
const QUEUED_COUNTED = 100;

export type Jobs = SyncRequester & ScanRequester & NotificationQueue & JobControl;

/**
 * The jobs, through `boss`. `start` is called before every use and has to be cheap once the queue
 * runs; `stop` ends what this side opened, which is nothing when the queue is someone else's.
 */
export function jobsOn(boss: PgBoss, { start, stop }: { start(): Promise<unknown>; stop(): Promise<void> }): Jobs {

  /** Sends one job, or says plainly why it couldn't. */
  const send = async (queue: string, what: string, data: object, options: { singletonKey?: string; singletonSeconds?: number } = {}): Promise<SyncRequest> => {
    try {
      await start();
      if (!(await boss.getQueue(queue))) throw new SyncUnavailableError(NOT_SET_UP);
      // A stately queue holds one waiting job (per key), and returns null for any more.
      return (await boss.send(queue, data, options)) ? "queued" : "already-queued";
    } catch (error) {
      if (error instanceof SyncUnavailableError) throw error;
      const message = safeErrorText(error);
      log.error(`Couldn't queue ${what}: ${message}`, exceptionAttributes(error, message));
      throw new SyncUnavailableError(`${NOT_SET_UP} If it's running, check the api's logs.`);
    }
  };

  /** Runs a read on the queue, or says plainly why it couldn't. */
  const reading = async <T>(what: string, read: () => Promise<T>): Promise<T> => {
    try {
      await start();
      return await read();
    } catch (error) {
      const message = safeErrorText(error);
      log.error(`Couldn't ${what}: ${message}`, exceptionAttributes(error, message));
      throw new SyncUnavailableError(`${NOT_SET_UP} If it's running, check the api's logs.`);
    }
  };

  return {
    requestSync: () => send(JOB_QUEUES.poll, "a sync", {}),
    runJob: (key) => send(JOB_QUEUES[key], `a run of ${JOB_QUEUES[key]}`, {}),
    stopJob: (key) =>
      reading(`stop ${JOB_QUEUES[key]}`, async () => {
        const queue = JOB_QUEUES[key];
        // Its steps done are kept an hour (apps/worker), so these are few: the one running, the one waiting, and those.
        const live = (await boss.findJobs(queue)).filter((job) => job.state === "created" || job.state === "retry" || job.state === "active");
        if (live.length === 0) return "not-running";
        await boss.cancel(
          queue,
          live.map((job) => job.id),
        );
        return "stopping";
      }),
    schedule: (schedules, timeZone) => reading("change the jobs' schedules", () => scheduleJobs(boss, schedules, timeZone)),
    queued: (queues) =>
      reading("read which jobs wait", async () => {
        const counts = new Map<string, number>();
        for (const queue of queues) counts.set(queue, (await boss.findJobs(queue, { queued: true, limit: QUEUED_COUNTED })).length);
        return counts;
      }),
    nextRuns(schedules, timeZone) {
      const next = new Map<string, Date>();
      for (const { queue, cron } of jobCrons(schedules)) {
        const [first] = cron ? boss.previewSchedule(cron, { tz: timeZone, count: 1 }) : [];
        if (first) next.set(queue, first);
      }
      return next;
    },
    requestScan: (itemId) => send(JOB_QUEUES.scanItem, "a duplicate scan", { itemId }, { singletonKey: itemId }),
    // The worker's notify job reads { job } (apps/worker/src/notify.ts, notifyRunSchema).
    queueNotification: (job, key) => send(JOB_QUEUES.notify, "a notification", { job }, key ? { singletonKey: key, singletonSeconds: 60 * 60 } : {}),
    async scanStatus(itemId) {
      try {
        await start();
        // Oldest first: the last is the latest.
        return scanOf((await boss.findJobs(JOB_QUEUES.scanItem, { key: itemId })).at(-1));
      } catch (error) {
        const message = safeErrorText(error);
        log.error(`Couldn't read the duplicate scan of ${itemId}: ${message}`, exceptionAttributes(error, message));
        throw new SyncUnavailableError(`${NOT_SET_UP} If it's running, check the api's logs.`);
      }
    },
    stop,
  };
}
