/**
 * The worker's jobs on the settings page (PLAN.md section 12): GET /api/jobs says when each runs,
 * whether it runs now or waits, and how its last run went; POST /api/jobs/:key/run starts one
 * now, and POST /api/jobs/:key/stop stops the scan of every open item, which takes hours. When
 * the scheduled ones run is a setting like any other (PATCH /api/settings, milestone
 * 28), and the job queue gets the new times as what follows it (settings-follow.ts). Every job only reads from the
 * tools and writes this app's own tables (CLAUDE.md, hard rules 1 and 4), so starting one is as
 * safe as "Sync now". The internal port has none of these: the agent can't start or move a job.
 */
import { JOB_KEYS, JOB_QUEUES, jobSchedulesOf, runnableJobSchema, SETTINGS_AI, stoppableJobSchema, type JobsOverview, type SettingsValues } from "@planner/core";
import { readJobRuns, type Db } from "@planner/db";
import type { Hono } from "hono";
import { SyncUnavailableError, type JobControl } from "./jobs";

export interface JobRouteDeps {
  db: Db;
  /** The job queue. Without it, the page shows the schedules and the runs, and can't start anything. */
  jobs?: JobControl | undefined;
  /** This machine's time zone: the schedules' times are in it. */
  timeZone: string;
  /** The settings in use: when the jobs run, and whether duplicate detection is on (off, the embeddings job has nothing to do, and isn't offered). */
  values: () => SettingsValues;
}

const NO_QUEUE = "This api isn't connected to the worker's job queue, so it can't start a job. Check that the worker runs, then try again.";

export function registerJobRoutes(app: Hono, deps: JobRouteDeps): void {
  const queues = JOB_KEYS.map((key) => JOB_QUEUES[key]);

  app.get("/api/jobs", async (c) => {
    const settings = deps.values();
    const [schedules, duplicates] = [jobSchedulesOf(settings), settings["ai.duplicates.enabled"]];
    const runs = await readJobRuns(deps.db, queues);
    let queued = new Map<string, number>();
    let connected = deps.jobs !== undefined;
    if (deps.jobs) {
      try {
        queued = await deps.jobs.queued(queues);
      } catch (error) {
        if (!(error instanceof SyncUnavailableError)) throw error;
        connected = false;
      }
    }
    const next = deps.jobs?.nextRuns(schedules, deps.timeZone) ?? new Map<string, Date>();
    const overview: JobsOverview = {
      timeZone: deps.timeZone,
      schedules,
      duplicates,
      connected,
      jobs: JOB_KEYS.map((key) => {
        const queue = JOB_QUEUES[key];
        const run = runs.get(queue);
        const at = next.get(queue);
        return { key, queued: queued.get(queue) ?? 0, ...(run?.running ? { running: run.running } : {}), ...(run?.last ? { last: run.last } : {}), ...(at ? { next: at.toISOString() } : {}) };
      }),
    };
    return c.json(overview);
  });

  app.post("/api/jobs/:key/run", async (c) => {
    const key = runnableJobSchema.safeParse(c.req.param("key"));
    if (!key.success) return c.json({ error: `There's no job "${c.req.param("key")}" to start here. The settings page lists the ones you can.` }, 404);
    if (key.data === "embeddings" && !deps.values()["ai.duplicates.enabled"]) return c.json({ error: `Duplicate detection is off, so the embeddings job has nothing to do. Turn it on in ${SETTINGS_AI}.` }, 409);
    if (key.data === "scanAll" && !deps.values()["ai.duplicates.enabled"]) return c.json({ error: `Duplicate detection is off, so there's nothing to scan for. Turn it on in ${SETTINGS_AI}.` }, 409);
    if (!deps.jobs) return c.json({ error: NO_QUEUE }, 503);
    // The scan of every open item is one run over many steps: between two of them nothing waits, but the run goes on.
    if (key.data === "scanAll" && (await readJobRuns(deps.db, [JOB_QUEUES.scanAll])).get(JOB_QUEUES.scanAll)?.running) return c.json({ status: "already-queued" }, 202);
    try {
      return c.json({ status: await deps.jobs.runJob(key.data) }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });

  app.post("/api/jobs/:key/stop", async (c) => {
    const key = stoppableJobSchema.safeParse(c.req.param("key"));
    if (!key.success) return c.json({ error: `"${c.req.param("key")}" can't be stopped from here. Only the scan of every open item can.` }, 404);
    if (!deps.jobs) return c.json({ error: NO_QUEUE }, 503);
    try {
      return c.json({ status: await deps.jobs.stopJob(key.data) }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });
}
