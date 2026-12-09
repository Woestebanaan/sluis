import { DEFAULT_JOB_SCHEDULES, JOB_QUEUES, type JobSchedules } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import { finishJobRun, interruptJobRuns, readJobRuns, readJobSchedules, saveJobSchedules, scheduleJobs, startJobRun } from "./jobs";
import { appSettings, jobRuns } from "./schema";
import { createTestDb } from "./test-support";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});

afterEach(async () => {
  await connection.close();
});

const at = (minute: number) => new Date(Date.UTC(2030, 0, 1, 0, minute));

describe("the jobs' schedules", () => {
  it("are the defaults until I save some, then mine", async () => {
    expect(await readJobSchedules(db())).toEqual(DEFAULT_JOB_SCHEDULES);
    const mine: JobSchedules = { poll: { on: true, everyMinutes: 5 }, full: { on: false, at: "02:30" }, notifyDaily: { on: true, at: "08:15" } };
    await saveJobSchedules(db(), mine, at(0));
    await saveJobSchedules(db(), mine, at(1));
    expect(await readJobSchedules(db())).toEqual(mine);
  });

  it("falls back to the default for a part stored in a shape it no longer reads", async () => {
    await db().insert(appSettings).values({ key: "job-schedules", value: { poll: { on: true, everyMinutes: 7 }, full: { on: true, at: "04:00" } } });
    expect(await readJobSchedules(db())).toEqual({ poll: DEFAULT_JOB_SCHEDULES.poll, full: { on: true, at: "04:00" }, notifyDaily: DEFAULT_JOB_SCHEDULES.notifyDaily });
  });

  it("go into pg-boss in the time zone, and a job that's off loses its schedule", async () => {
    const calls: string[] = [];
    const boss = {
      schedule: async (name: string, cron: string, _data?: object | null, options?: { tz?: string }) => void calls.push(`schedule ${name} "${cron}" ${options?.tz}`),
      unschedule: async (name: string) => void calls.push(`unschedule ${name}`),
    };
    await scheduleJobs(boss, { poll: { on: true, everyMinutes: 60 }, full: { on: true, at: "03:07" }, notifyDaily: { on: false, at: "09:00" } }, "Europe/Amsterdam");
    expect(calls).toEqual([`schedule ${JOB_QUEUES.poll} "0 * * * *" Europe/Amsterdam`, `schedule ${JOB_QUEUES.full} "7 3 * * *" Europe/Amsterdam`, `unschedule ${JOB_QUEUES.notifyDaily}`]);
  });
});

describe("the jobs' runs", () => {
  it("say which runs now and how the last one ended", async () => {
    const done = await startJobRun(db(), JOB_QUEUES.poll, at(0));
    await finishJobRun(db(), done, { outcome: "succeeded", summary: "Read 3, changed 1.", now: at(1) });
    await startJobRun(db(), JOB_QUEUES.poll, at(2));
    const failed = await startJobRun(db(), JOB_QUEUES.full, at(0));
    await finishJobRun(db(), failed, { outcome: "failed", problem: "Azure DevOps answered 503.", now: at(3) });

    const runs = await readJobRuns(db(), [JOB_QUEUES.poll, JOB_QUEUES.full, JOB_QUEUES.reconcile]);
    expect(runs.get(JOB_QUEUES.poll)).toEqual({
      running: { since: at(2).toISOString() },
      last: { startedAt: at(0).toISOString(), finishedAt: at(1).toISOString(), outcome: "succeeded", summary: "Read 3, changed 1." },
    });
    expect(runs.get(JOB_QUEUES.full)).toEqual({ last: { startedAt: at(0).toISOString(), finishedAt: at(3).toISOString(), outcome: "failed", problem: "Azure DevOps answered 503." } });
    expect(runs.has(JOB_QUEUES.reconcile)).toBe(false);
  });

  it("keep the last twenty of each job", async () => {
    for (let minute = 0; minute < 25; minute += 1) {
      const id = await startJobRun(db(), JOB_QUEUES.poll, at(minute));
      await finishJobRun(db(), id, { outcome: "succeeded", now: at(minute) });
    }
    const other = await startJobRun(db(), JOB_QUEUES.full, at(0));
    await finishJobRun(db(), other, { outcome: "succeeded", now: at(0) });
    const rows = await db().select().from(jobRuns);
    expect(rows.filter((row) => row.queue === JOB_QUEUES.poll)).toHaveLength(20);
    expect(rows.filter((row) => row.queue === JOB_QUEUES.full)).toHaveLength(1);
    expect(Math.min(...rows.filter((row) => row.queue === JOB_QUEUES.poll).map((row) => row.startedAt.getTime()))).toBe(at(5).getTime());
  });

  it("left running by a worker that stopped end as interrupted, and a late finish still says how it really ended", async () => {
    const left = await startJobRun(db(), JOB_QUEUES.full, at(0));
    expect(await interruptJobRuns(db(), at(5))).toBe(1);
    expect((await readJobRuns(db(), [JOB_QUEUES.full])).get(JOB_QUEUES.full)).toMatchObject({ last: { outcome: "interrupted" } });
    expect((await readJobRuns(db(), [JOB_QUEUES.full])).get(JOB_QUEUES.full)?.running).toBeUndefined();

    await finishJobRun(db(), left, { outcome: "succeeded", now: at(6) });
    expect((await readJobRuns(db(), [JOB_QUEUES.full])).get(JOB_QUEUES.full)).toMatchObject({ last: { outcome: "succeeded", finishedAt: at(6).toISOString() } });
  });
});
