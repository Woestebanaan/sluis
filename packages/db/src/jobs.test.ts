import { DEFAULT_JOB_SCHEDULES, JOB_QUEUES, jobSchedulesOf } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import { finishJobRun, interruptJobRuns, isJobRunOpen, noteJobRun, readJobRuns, scheduleJobs, startJobRun } from "./jobs";
import { jobRuns } from "./schema";
import { createTestDb, testSettings } from "./test-support";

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
  it("are the settings' own now, and go into pg-boss as the lines of settings.jsonc say", async () => {
    const calls: string[] = [];
    const boss = {
      schedule: async (name: string, cron: string) => void calls.push(`schedule ${name} "${cron}"`),
      unschedule: async (name: string) => void calls.push(`unschedule ${name}`),
    };
    const settings = testSettings();
    expect(jobSchedulesOf(settings.values())).toEqual(DEFAULT_JOB_SCHEDULES);
    settings.set({ "jobs.syncChanges.everyMinutes": 5, "jobs.fullSync.enabled": false, "jobs.dailyCheck.at": "08:15" });
    await scheduleJobs(boss, jobSchedulesOf(settings.values()), "Europe/Amsterdam");
    expect(calls).toEqual([`schedule ${JOB_QUEUES.poll} "*/5 * * * *"`, `unschedule ${JOB_QUEUES.full}`, `schedule ${JOB_QUEUES.notifyDaily} "15 8 * * *"`]);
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

  it("say how far one that's still going got, and keep what an ended one did", async () => {
    const run = await startJobRun(db(), JOB_QUEUES.scanAll, at(0));
    expect(await isJobRunOpen(db(), run)).toBe(true);
    await noteJobRun(db(), run, "3 of 40 open items scanned.");
    expect((await readJobRuns(db(), [JOB_QUEUES.scanAll])).get(JOB_QUEUES.scanAll)?.running).toEqual({ since: at(0).toISOString(), progress: "3 of 40 open items scanned." });
    await finishJobRun(db(), run, { outcome: "succeeded", summary: "Scanned 40 open items.", now: at(9) });
    expect(await isJobRunOpen(db(), run)).toBe(false);
    // A step that comes late writes nothing over what the run did.
    await noteJobRun(db(), run, "4 of 40 open items scanned.");
    expect((await readJobRuns(db(), [JOB_QUEUES.scanAll])).get(JOB_QUEUES.scanAll)).toEqual({ last: { startedAt: at(0).toISOString(), finishedAt: at(9).toISOString(), outcome: "succeeded", summary: "Scanned 40 open items." } });
  });
});
