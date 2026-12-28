/**
 * The worker's jobs as the settings page shows them (PLAN.md section 12): which run on a clock and
 * when, which I can start by hand, and how each one is doing. The schedules are mine to change:
 * each is a setting (settings-list.ts, put together by settings-values.ts), and the worker turns
 * them into pg-boss schedules (packages/db/src/jobs.ts), in this machine's time zone, at its
 * start and whenever one changes. Every job only reads from the tools: none of them writes to Jira or
 * Azure DevOps (CLAUDE.md, hard rule 1).
 */
import { z } from "zod";
import { JOB_QUEUES } from "./sync";

export type JobKey = keyof typeof JOB_QUEUES;
export const JOB_KEYS = Object.keys(JOB_QUEUES) as JobKey[];
const jobKeySchema = z.enum(JOB_KEYS as [JobKey, ...JobKey[]]);

/** What each job is called, wherever sluis names one: the settings page, the activity, what the agent reads of the settings. */
export const JOB_NAMES: Record<JobKey, string> = {
  poll: "Sync changes",
  full: "Nightly full sync",
  placements: "Board places",
  reconcile: "Drafts check",
  embeddings: "Duplicate search index",
  scanItem: "Duplicate scans",
  scanAll: "Scan every open item",
  notify: "Notifications",
  notifyDaily: "Daily check",
};

/**
 * The jobs I can start from the settings page. A duplicate scan is of one item, and a
 * notification is about something, so those two start where they belong instead; the scan of
 * every open item starts here.
 */
export const RUNNABLE_JOBS = ["poll", "full", "placements", "reconcile", "embeddings", "scanAll", "notifyDaily"] as const satisfies readonly JobKey[];
export type RunnableJob = (typeof RUNNABLE_JOBS)[number];
export const runnableJobSchema = z.enum(RUNNABLE_JOBS);
export const isRunnableJob = (key: string): key is RunnableJob => (RUNNABLE_JOBS as readonly string[]).includes(key);

/** The jobs the settings page can stop while they run: the scan of every open item, which takes hours. */
const STOPPABLE_JOBS = ["scanAll"] as const satisfies readonly RunnableJob[];
export type StoppableJob = (typeof STOPPABLE_JOBS)[number];
export const stoppableJobSchema = z.enum(STOPPABLE_JOBS);
export const isStoppableJob = (key: string): key is StoppableJob => (STOPPABLE_JOBS as readonly string[]).includes(key);

/** How often the sync reads what changed, in minutes. Each divides an hour, so the reads stay evenly spaced. */
export const SYNC_EVERY_MINUTES = [1, 2, 5, 10, 15, 30, 60] as const;

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: "Give a time as HH:MM, such as 03:17." });

export const jobSchedulesSchema = z.object({
  /** sync.poll: what changed since the last read. */
  poll: z.object({ on: z.boolean(), everyMinutes: z.literal(SYNC_EVERY_MINUTES) }),
  /** sync.full: everything, once a day. */
  full: z.object({ on: z.boolean(), at: timeOfDaySchema }),
  /** notify.daily: tokens close to running out. */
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
  /** Since when it runs, if it does now, and how far it got, for a job that says so as it goes. */
  running: z.object({ since: z.string(), progress: z.string().optional() }).optional(),
  /** Runs waiting for the worker: at most one for most jobs. One that failed and waits to be tried again isn't among them. */
  queued: z.number().int().nonnegative(),
  /** When a run that failed is tried again by itself. Until then the job can be started as if nothing waits. */
  retryAt: z.string().optional(),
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

/** POST /api/jobs/:key/stop: it stops after the item it's on, or there was nothing to stop. */
export const jobStopResponseSchema = z.object({ status: z.enum(["stopping", "not-running"]) });
export type JobStopStatus = z.infer<typeof jobStopResponseSchema>["status"];

/** Which job stored a version of an item: the sync of changes, the nightly full sync, or the read after a change from here. */
export const versionJobSchema = z.enum(["poll", "full", "apply"]);
export type VersionJob = z.infer<typeof versionJobSchema>;

/** Who made a change in the tool, as the tool names them. */
export const changedBySchema = z.object({ id: z.string().optional(), name: z.string() });
export type ChangedBy = z.infer<typeof changedBySchema>;
