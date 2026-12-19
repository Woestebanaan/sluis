/** The worker's jobs on the settings page (PLAN.md section 12): what they do and when, as the settings say, Run now and Stop. */
import { DEFAULT_JOB_SCHEDULES, JOB_KEYS, JOB_QUEUES, jobsOverviewSchema, type JobSchedules, type RunnableJob, type StoppableJob } from "@planner/core";
import { finishJobRun, noteJobRun, startJobRun, type Db } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import { SyncUnavailableError, type JobControl } from "./jobs";

const env: ApiEnv = { timeZone: "Europe/Amsterdam" };

let db: Db;
let close: () => Promise<void>;
let started: RunnableJob[];
let stopped: StoppableJob[];
let scheduled: { schedules: JobSchedules; timeZone: string }[];
let queueDown: boolean;
let settings: ReturnType<typeof testSettings>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  settings = testSettings({ "ai.duplicates.enabled": true });
  started = [];
  stopped = [];
  scheduled = [];
  queueDown = false;
});
afterEach(async () => {
  await close();
});

const down = () => new SyncUnavailableError("The worker hasn't set up the job queue yet. Start the worker, then try again.");
const NEXT = new Date("2030-01-01T02:17:00.000Z");
const jobs: JobControl = {
  runJob: async (key) => {
    if (queueDown) throw down();
    if (started.includes(key)) return "already-queued";
    started.push(key);
    return "queued";
  },
  stopJob: async (key) => {
    if (queueDown) throw down();
    if (!started.includes(key)) return "not-running";
    stopped.push(key);
    return "stopping";
  },
  schedule: async (schedules, timeZone) => {
    if (queueDown) throw down();
    scheduled.push({ schedules, timeZone });
  },
  queued: async (queues) => {
    if (queueDown) throw down();
    return new Map(queues.map((queue) => [queue, queue === JOB_QUEUES.full ? 1 : 0]));
  },
  nextRuns: () => new Map([[JOB_QUEUES.full, NEXT]]),
};

function app(options: { withJobs?: boolean } = {}) {
  return createPublicApp({
    db,
    env,
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    ...(options.withJobs === false ? {} : { jobs }),
    applier: createApplier({ db, writers: {}, log: () => {} }),
    values: () => settings.values(),
  });
}

const send = (target: ReturnType<typeof app>, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe("GET /api/jobs", () => {
  it("lists every job with its schedule, what waits, the last run and the next", async () => {
    const id = await startJobRun(db, JOB_QUEUES.poll, new Date("2030-01-01T00:00:00.000Z"));
    await finishJobRun(db, id, { outcome: "succeeded", summary: "Read 3, changed 1.", now: new Date("2030-01-01T00:00:02.000Z") });
    await startJobRun(db, JOB_QUEUES.placements, new Date("2030-01-01T00:00:03.000Z"));

    const overview = jobsOverviewSchema.parse(await (await send(app(), "GET", "/api/jobs")).json());
    expect(overview).toMatchObject({ timeZone: "Europe/Amsterdam", schedules: DEFAULT_JOB_SCHEDULES, duplicates: true, connected: true });
    expect(overview.jobs.map((job) => job.key)).toEqual(JOB_KEYS);
    const job = (key: string) => overview.jobs.find((entry) => entry.key === key);
    expect(job("poll")).toEqual({ key: "poll", queued: 0, last: { startedAt: "2030-01-01T00:00:00.000Z", finishedAt: "2030-01-01T00:00:02.000Z", outcome: "succeeded", summary: "Read 3, changed 1." } });
    expect(job("full")).toEqual({ key: "full", queued: 1, next: NEXT.toISOString() });
    expect(job("placements")).toEqual({ key: "placements", queued: 0, running: { since: "2030-01-01T00:00:03.000Z" } });
  });

  it("says how far a run that's still going got, when it says", async () => {
    const id = await startJobRun(db, JOB_QUEUES.scanAll, new Date("2030-01-01T00:00:00.000Z"));
    await noteJobRun(db, id, "312 of 1840 open items scanned.");
    const overview = jobsOverviewSchema.parse(await (await send(app(), "GET", "/api/jobs")).json());
    expect(overview.jobs.find((entry) => entry.key === "scanAll")?.running).toEqual({ since: "2030-01-01T00:00:00.000Z", progress: "312 of 1840 open items scanned." });
  });

  it("still shows the schedules and the runs when the queue can't be reached, and says so", async () => {
    queueDown = true;
    const overview = jobsOverviewSchema.parse(await (await send(app(), "GET", "/api/jobs")).json());
    expect(overview.connected).toBe(false);
    expect(overview.jobs.every((job) => job.queued === 0)).toBe(true);
    expect(jobsOverviewSchema.parse(await (await send(app({ withJobs: false }), "GET", "/api/jobs")).json()).connected).toBe(false);
  });
});

describe("POST /api/jobs/:key/run", () => {
  it("queues the job once, and says when it already waits", async () => {
    const target = app();
    const first = await send(target, "POST", "/api/jobs/full/run");
    expect(first.status).toBe(202);
    expect(await first.json()).toEqual({ status: "queued" });
    expect(await (await send(target, "POST", "/api/jobs/full/run")).json()).toEqual({ status: "already-queued" });
    expect(started).toEqual(["full"]);
  });

  it("refuses a job that isn't started from here, and the embeddings while duplicate detection is off", async () => {
    expect((await send(app(), "POST", "/api/jobs/scanItem/run")).status).toBe(404);
    expect((await send(app(), "POST", "/api/jobs/notify/run")).status).toBe(404);
    expect((await send(app(), "POST", "/api/jobs/nonsense/run")).status).toBe(404);
    settings.set({ "ai.duplicates.enabled": false });
    const off = await send(app(), "POST", "/api/jobs/embeddings/run");
    expect(off.status).toBe(409);
    expect(((await off.json()) as { error: string }).error).toContain("Turn it on in Settings, under AI");
    const scanOff = await send(app(), "POST", "/api/jobs/scanAll/run");
    expect(scanOff.status).toBe(409);
    expect(((await scanOff.json()) as { error: string }).error).toContain("Turn it on in Settings, under AI");
    expect(started).toEqual([]);
  });

  it("starts the scan of every open item once: a run that's going on is already there, between its steps too", async () => {
    const target = app();
    expect(await (await send(target, "POST", "/api/jobs/scanAll/run")).json()).toEqual({ status: "queued" });
    started = [];
    // A step finished and the next isn't queued yet: the run in job_runs is still open.
    await startJobRun(db, JOB_QUEUES.scanAll, new Date());
    expect(await (await send(target, "POST", "/api/jobs/scanAll/run")).json()).toEqual({ status: "already-queued" });
    expect(started).toEqual([]);
  });

  it("says plainly when the queue can't take it", async () => {
    queueDown = true;
    const response = await send(app(), "POST", "/api/jobs/poll/run");
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: string }).error).toContain("Start the worker");
    expect((await send(app({ withJobs: false }), "POST", "/api/jobs/poll/run")).status).toBe(503);
  });
});

describe("POST /api/jobs/:key/stop", () => {
  it("stops the scan of every open item, and says when nothing ran", async () => {
    const target = app();
    expect(await (await send(target, "POST", "/api/jobs/scanAll/stop")).json()).toEqual({ status: "not-running" });
    await send(target, "POST", "/api/jobs/scanAll/run");
    const response = await send(target, "POST", "/api/jobs/scanAll/stop");
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "stopping" });
    expect(stopped).toEqual(["scanAll"]);
  });

  it("stops nothing else, and says plainly when the queue can't be reached", async () => {
    expect((await send(app(), "POST", "/api/jobs/full/stop")).status).toBe(404);
    expect((await send(app(), "POST", "/api/jobs/nonsense/stop")).status).toBe(404);
    queueDown = true;
    expect((await send(app(), "POST", "/api/jobs/scanAll/stop")).status).toBe(503);
    expect((await send(app({ withJobs: false }), "POST", "/api/jobs/scanAll/stop")).status).toBe(503);
  });
});

describe("when the jobs run", () => {
  it("is what the settings say: a job's time changed there is the time the page shows", async () => {
    settings.set({ "jobs.syncChanges.everyMinutes": 10, "jobs.fullSync.at": "02:30", "jobs.dailyCheck.enabled": false });
    const overview = jobsOverviewSchema.parse(await (await send(app(), "GET", "/api/jobs")).json());
    expect(overview.schedules).toEqual({ poll: { on: true, everyMinutes: 10 }, full: { on: true, at: "02:30" }, notifyDaily: { on: false, at: "09:00" } } satisfies JobSchedules);
  });

  it("is no longer changed here: the schedules are settings, changed like any other", async () => {
    const mine: JobSchedules = { poll: { on: true, everyMinutes: 10 }, full: { on: true, at: "02:30" }, notifyDaily: { on: false, at: "09:00" } };
    expect((await send(app(), "PUT", "/api/jobs/schedules", mine)).status).toBe(404);
    expect(jobsOverviewSchema.parse(await (await send(app(), "GET", "/api/jobs")).json()).schedules).toEqual(DEFAULT_JOB_SCHEDULES);
    expect(scheduled).toEqual([]);
  });
});
