/**
 * The worker's jobs on the settings page (PLAN.md section 12): GET /api/jobs says when each runs,
 * whether it runs now or waits, and how its last run went; PUT /api/jobs/schedules changes when
 * the scheduled ones run; POST /api/jobs/:key/run starts one now. Every job only reads from the
 * tools and writes this app's own tables (CLAUDE.md, hard rules 1 and 4), so starting one is as
 * safe as "Sync now". The internal port has none of these: the agent can't start or move a job.
 */
import { JOB_KEYS, JOB_QUEUES, jobSchedulesSchema, runnableJobSchema, SETTINGS_AI, type JobsOverview } from "@planner/core";
import { readJobRuns, readJobSchedules, saveJobSchedules, type Db } from "@planner/db";
import type { Hono } from "hono";
import { jsonBody } from "./input";
import { SyncUnavailableError, type JobControl } from "./jobs";

export interface JobRouteDeps {
  db: Db;
  /** The job queue. Without it, the page shows the schedules and the runs, and can't start anything. */
  jobs?: JobControl | undefined;
  /** This machine's time zone: the schedules' times are in it. */
  timeZone: string;
  /** Whether duplicate detection is on in Settings: off, the embeddings job has nothing to do, and isn't offered. */
  duplicates: () => Promise<boolean>;
  now?: () => Date;
}

const NO_QUEUE = "This api isn't connected to the worker's job queue, so it can't start a job. Check that the worker runs, then try again.";

export function registerJobRoutes(app: Hono, deps: JobRouteDeps): void {
  const now = deps.now ?? (() => new Date());
  const queues = JOB_KEYS.map((key) => JOB_QUEUES[key]);

  app.get("/api/jobs", async (c) => {
    const [schedules, runs, duplicates] = await Promise.all([readJobSchedules(deps.db), readJobRuns(deps.db, queues), deps.duplicates()]);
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

  // Saved first, so the worker puts them in place when it starts even if the queue doesn't take them now.
  app.put("/api/jobs/schedules", async (c) => {
    const body = await jsonBody(c, jobSchedulesSchema, "schedule");
    if ("response" in body) return body.response;
    await saveJobSchedules(deps.db, body.value, now());
    if (!deps.jobs) return c.json({ error: "Saved. This api isn't connected to the worker's job queue, so the new times start when the worker starts next." }, 503);
    try {
      await deps.jobs.schedule(body.value, deps.timeZone);
    } catch (error) {
      if (!(error instanceof SyncUnavailableError)) throw error;
      return c.json({ error: `Saved, but the job queue didn't take the new times: ${error.message} The worker uses them when it starts next.` }, 503);
    }
    return c.json({ schedules: body.value });
  });

  app.post("/api/jobs/:key/run", async (c) => {
    const key = runnableJobSchema.safeParse(c.req.param("key"));
    if (!key.success) return c.json({ error: `There's no job "${c.req.param("key")}" to start here. The settings page lists the ones you can.` }, 404);
    if (key.data === "embeddings" && !(await deps.duplicates())) return c.json({ error: `Duplicate detection is off, so the embeddings job has nothing to do. Turn it on in ${SETTINGS_AI}.` }, 409);
    if (!deps.jobs) return c.json({ error: NO_QUEUE }, 503);
    try {
      return c.json({ status: await deps.jobs.runJob(key.data) }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });
}
