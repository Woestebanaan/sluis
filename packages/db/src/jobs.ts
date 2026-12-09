/**
 * The worker's jobs as the settings page shows them (PLAN.md section 12): when the scheduled ones
 * run (app_settings, key "job-schedules"), each run's start, end and outcome (job_runs), and the
 * pg-boss schedules that follow from them. The worker records the runs; the api saves the
 * schedules; both put them in pg-boss with scheduleJobs, the worker when it starts and the api
 * when I change them.
 */
import { randomUUID } from "node:crypto";
import { jobCrons, jobSchedulesOf, type JobOutcome, type JobRun, type JobSchedules } from "@planner/core";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./client";
import { appSettings, jobRuns } from "./schema";

const SCHEDULES_KEY = "job-schedules";

/** The schedules I set, or the defaults where I set none. */
export async function readJobSchedules(db: Db): Promise<JobSchedules> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SCHEDULES_KEY));
  return jobSchedulesOf(row?.value);
}

export async function saveJobSchedules(db: Db, schedules: JobSchedules, now: Date): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key: SCHEDULES_KEY, value: schedules, updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: schedules, updatedAt: now } });
}

/** Reset's part (reset.ts): every job back on its usual schedule. The worker puts them in pg-boss when it starts. */
export async function forgetJobSchedules(db: Db): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, SCHEDULES_KEY));
}

/** The part of pg-boss scheduleJobs uses, so this package needn't depend on it. */
export interface JobScheduler {
  schedule(name: string, cron: string, data?: object | null, options?: { tz?: string }): Promise<void>;
  unschedule(name: string): Promise<void>;
}

/** Puts the schedules in pg-boss: each job on its cron in the time zone, or unscheduled when it's off. */
export async function scheduleJobs(boss: JobScheduler, schedules: JobSchedules, timeZone: string): Promise<void> {
  for (const { queue, cron } of jobCrons(schedules)) {
    if (cron) await boss.schedule(queue, cron, {}, { tz: timeZone });
    else await boss.unschedule(queue);
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** Runs kept of each job. The settings page shows the last one; the rest are for a look in the database. */
const RUNS_KEPT = 20;

/** A run starts: returns its id, for finishJobRun. */
export async function startJobRun(db: Db, queue: string, now: Date): Promise<string> {
  const id = randomUUID();
  await db.insert(jobRuns).values({ id, queue, startedAt: now });
  return id;
}

/** A run ends, and the job's oldest runs past the last RUNS_KEPT go. */
export async function finishJobRun(db: Db, id: string, end: { outcome: JobOutcome; summary?: string | undefined; problem?: string | undefined; now: Date }): Promise<void> {
  const [row] = await db
    .update(jobRuns)
    .set({ finishedAt: end.now, outcome: end.outcome, summary: end.summary ?? null, problem: end.problem ?? null })
    .where(eq(jobRuns.id, id))
    .returning({ queue: jobRuns.queue });
  if (!row) return;
  await db.execute(sql`
    DELETE FROM ${jobRuns} WHERE queue = ${row.queue} AND id NOT IN (
      SELECT id FROM ${jobRuns} WHERE queue = ${row.queue} ORDER BY started_at DESC LIMIT ${RUNS_KEPT}
    )`);
}

/**
 * When the worker starts, runs that were still going ended with the worker that ran them:
 * pg-boss starts those jobs again. A run still finishing in an old worker during a deploy says
 * how it really ended once it does.
 */
export async function interruptJobRuns(db: Db, now: Date): Promise<number> {
  const rows = await db
    .update(jobRuns)
    .set({ finishedAt: now, outcome: "interrupted", problem: "The worker stopped while this ran. It runs again on its own." })
    .where(isNull(jobRuns.finishedAt))
    .returning({ id: jobRuns.id });
  return rows.length;
}

export interface JobRunState {
  /** Since when the newest unfinished run runs. */
  running?: { since: string };
  last?: JobRun;
}

/** Per queue: whether it runs now, and how its last finished run went. */
export async function readJobRuns(db: Db, queues: readonly string[]): Promise<Map<string, JobRunState>> {
  const states = new Map<string, JobRunState>();
  if (queues.length === 0) return states;
  const running = await db
    .selectDistinctOn([jobRuns.queue], { queue: jobRuns.queue, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(and(inArray(jobRuns.queue, [...queues]), isNull(jobRuns.finishedAt)))
    .orderBy(jobRuns.queue, desc(jobRuns.startedAt));
  const finished = await db
    .selectDistinctOn([jobRuns.queue])
    .from(jobRuns)
    .where(and(inArray(jobRuns.queue, [...queues]), sql`${jobRuns.finishedAt} IS NOT NULL`))
    .orderBy(jobRuns.queue, desc(jobRuns.finishedAt));
  for (const row of running) states.set(row.queue, { running: { since: row.startedAt.toISOString() } });
  for (const row of finished) {
    if (!row.finishedAt || !row.outcome) continue;
    const last: JobRun = {
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt.toISOString(),
      outcome: row.outcome,
      ...(row.summary ? { summary: row.summary } : {}),
      ...(row.problem ? { problem: row.problem } : {}),
    };
    states.set(row.queue, { ...states.get(row.queue), last });
  }
  return states;
}
