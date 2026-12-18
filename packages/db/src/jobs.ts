/**
 * The worker's jobs as the settings page shows them (PLAN.md section 12): each run's start, end
 * and outcome (job_runs), how far a long one got while it runs, and the pg-boss schedules that follow from when the scheduled ones
 * run. Those times are settings, lines of settings.jsonc (milestone 28; core's jobSchedulesOf
 * puts them together): the worker records the runs and puts the schedules in pg-boss with
 * scheduleJobs when it starts, and whoever follows the settings does when one changes.
 */
import { randomUUID } from "node:crypto";
import { jobCrons, type JobOutcome, type JobRun, type JobSchedules } from "@planner/core";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "./client";
import { jobRuns } from "./schema";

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

/**
 * How far a run that's still going got, in a few words, for the settings page while it runs:
 * the scan of every open item says it after each item. Only a run that hasn't ended.
 */
export async function noteJobRun(db: Db, id: string, progress: string): Promise<void> {
  await db.update(jobRuns).set({ summary: progress }).where(and(eq(jobRuns.id, id), isNull(jobRuns.finishedAt)));
}

/** Whether a run hasn't ended: a worker that stopped ended it (interruptJobRuns), and so did its own end. */
export async function isJobRunOpen(db: Db, id: string): Promise<boolean> {
  const [row] = await db.select({ id: jobRuns.id }).from(jobRuns).where(and(eq(jobRuns.id, id), isNull(jobRuns.finishedAt)));
  return row !== undefined;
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
  /** Since when the newest unfinished run runs, and how far it got if it says (noteJobRun). */
  running?: { since: string; progress?: string };
  last?: JobRun;
}

/** Per queue: whether it runs now, and how its last finished run went. */
export async function readJobRuns(db: Db, queues: readonly string[]): Promise<Map<string, JobRunState>> {
  const states = new Map<string, JobRunState>();
  if (queues.length === 0) return states;
  const running = await db
    .selectDistinctOn([jobRuns.queue], { queue: jobRuns.queue, startedAt: jobRuns.startedAt, summary: jobRuns.summary })
    .from(jobRuns)
    .where(and(inArray(jobRuns.queue, [...queues]), isNull(jobRuns.finishedAt)))
    .orderBy(jobRuns.queue, desc(jobRuns.startedAt));
  const finished = await db
    .selectDistinctOn([jobRuns.queue])
    .from(jobRuns)
    .where(and(inArray(jobRuns.queue, [...queues]), sql`${jobRuns.finishedAt} IS NOT NULL`))
    .orderBy(jobRuns.queue, desc(jobRuns.finishedAt));
  for (const row of running) states.set(row.queue, { running: { since: row.startedAt.toISOString(), ...(row.summary ? { progress: row.summary } : {}) } });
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
