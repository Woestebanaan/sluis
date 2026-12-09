/**
 * The worker's jobs as the settings page shows them (PLAN.md section 12): which run on a clock and
 * when, which I can start by hand, and how each one is doing. The schedules are mine to change;
 * the worker and the api turn them into pg-boss schedules (packages/db/src/jobs.ts), in this
 * machine's time zone. Every job only reads from the tools: none of them writes to Jira or
 * Azure DevOps (CLAUDE.md, hard rule 1).
 */
import { z } from "zod";
import { JOB_QUEUES } from "./sync";

export type JobKey = keyof typeof JOB_QUEUES;
export const JOB_KEYS = Object.keys(JOB_QUEUES) as JobKey[];
const jobKeySchema = z.enum(JOB_KEYS as [JobKey, ...JobKey[]]);

/**
 * The jobs I can start from the settings page. A duplicate scan is of one item, and a
 * notification is about something, so those two start where they belong instead.
 */
export const RUNNABLE_JOBS = ["poll", "full", "placements", "reconcile", "embeddings", "notifyDaily"] as const satisfies readonly JobKey[];
export type RunnableJob = (typeof RUNNABLE_JOBS)[number];
export const runnableJobSchema = z.enum(RUNNABLE_JOBS);
export const isRunnableJob = (key: string): key is RunnableJob => (RUNNABLE_JOBS as readonly string[]).includes(key);

/** How often the sync reads what changed, in minutes. Each divides an hour, so the reads stay evenly spaced. */
export const SYNC_EVERY_MINUTES = [1, 2, 5, 10, 15, 30, 60] as const;
export type SyncEveryMinutes = (typeof SYNC_EVERY_MINUTES)[number];

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: "Give a time as HH:MM, such as 03:17." });

export const jobSchedulesSchema = z.object({
  /** sync.poll: what changed since the last read. */
  poll: z.object({ on: z.boolean(), everyMinutes: z.union(SYNC_EVERY_MINUTES.map((minutes) => z.literal(minutes))) }),
  /** sync.full: everything, once a day. */
  full: z.object({ on: z.boolean(), at: timeOfDaySchema }),
  /** notify.daily: tokens close to running out, and devices that only fail. */
  notifyDaily: z.object({ on: z.boolean(), at: timeOfDaySchema }),
});
export type JobSchedules = z.infer<typeof jobSchedulesSchema>;
export type ScheduledJob = keyof JobSchedules;

/**
 * When the jobs run until I say otherwise on the settings page: every 2 minutes, at night, and in
 * the morning. The night's was 03:17 until 2026-12-04, a quiet hour picked with the first sync.
 */
export const DEFAULT_JOB_SCHEDULES: JobSchedules = {
  poll: { on: true, everyMinutes: 2 },
  full: { on: true, at: "02:00" },
  notifyDaily: { on: true, at: "09:00" },
};

/** Stored schedules, or the defaults for any part that's missing or no longer valid. */
export function jobSchedulesOf(stored: unknown): JobSchedules {
  const value = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const part = <K extends ScheduledJob>(key: K): JobSchedules[K] => {
    const parsed = jobSchedulesSchema.shape[key].safeParse(value[key]);
    return parsed.success ? (parsed.data as JobSchedules[K]) : DEFAULT_JOB_SCHEDULES[key];
  };
  return { poll: part("poll"), full: part("full"), notifyDaily: part("notifyDaily") };
}

const dailyCron = (at: string) => {
  const [hours = "0", minutes = "0"] = at.split(":");
  return `${Number(minutes)} ${Number(hours)} * * *`;
};

/** Each scheduled job's cron expression, or null when it's off and its schedule should go. */
export function jobCrons(schedules: JobSchedules): { key: ScheduledJob; queue: string; cron: string | null }[] {
  const { poll, full, notifyDaily } = schedules;
  return [
    { key: "poll", queue: JOB_QUEUES.poll, cron: poll.on ? (poll.everyMinutes === 60 ? "0 * * * *" : `*/${poll.everyMinutes} * * * *`) : null },
    { key: "full", queue: JOB_QUEUES.full, cron: full.on ? dailyCron(full.at) : null },
    { key: "notifyDaily", queue: JOB_QUEUES.notifyDaily, cron: notifyDaily.on ? dailyCron(notifyDaily.at) : null },
  ];
}

/** How a run ended. Interrupted: the worker stopped while it ran, and pg-boss tries it again. */
const jobOutcomeSchema = z.enum(["succeeded", "failed", "interrupted"]);
export type JobOutcome = z.infer<typeof jobOutcomeSchema>;

const jobRunSchema = z.object({
  startedAt: z.string(),
  finishedAt: z.string(),
  outcome: jobOutcomeSchema,
  /** What it did, in a few words: "read 12, changed 3". */
  summary: z.string().optional(),
  /** Why it failed, without a stack. */
  problem: z.string().optional(),
});
export type JobRun = z.infer<typeof jobRunSchema>;

const jobStatusSchema = z.object({
  key: jobKeySchema,
  /** Since when it runs, if it does now. */
  running: z.object({ since: z.string() }).optional(),
  /** Runs waiting for the worker: at most one for most jobs. */
  queued: z.number().int().nonnegative(),
  /** The last run that finished. */
  last: jobRunSchema.optional(),
  /** When the schedule starts it next. */
  next: z.string().optional(),
});
export type JobStatus = z.infer<typeof jobStatusSchema>;

/** GET /api/jobs. */
export const jobsOverviewSchema = z.object({
  /** The time zone the schedules' times are in: this machine's. */
  timeZone: z.string(),
  schedules: jobSchedulesSchema,
  /** Whether duplicate detection is on, so the embeddings and the scans run at all. */
  duplicates: z.boolean(),
  /** Whether the api reaches the job queue. Without it, nothing can be started or read from it. */
  connected: z.boolean(),
  jobs: z.array(jobStatusSchema),
});
export type JobsOverview = z.infer<typeof jobsOverviewSchema>;

/** POST /api/jobs/:key/run. */
export const jobRunResponseSchema = z.object({ status: z.enum(["queued", "already-queued"]) });

/** Which job stored a version of an item: the sync of changes, the nightly full sync, or the read after a change from here. */
export const versionJobSchema = z.enum(["poll", "full", "apply"]);
export type VersionJob = z.infer<typeof versionJobSchema>;

/** Who made a change in the tool, as the tool names them. */
export const changedBySchema = z.object({ id: z.string().optional(), name: z.string() });
export type ChangedBy = z.infer<typeof changedBySchema>;
