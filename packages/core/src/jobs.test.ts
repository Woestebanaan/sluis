import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES, isRunnableJob, JOB_KEYS, jobCrons, jobSchedulesOf, jobSchedulesSchema, RUNNABLE_JOBS, SYNC_EVERY_MINUTES } from "./jobs";
import { JOB_QUEUES } from "./sync";

describe("jobCrons", () => {
  it("runs the defaults every 2 minutes, at 02:00 and at 09:00", () => {
    expect(jobCrons(DEFAULT_JOB_SCHEDULES)).toEqual([
      { key: "poll", queue: JOB_QUEUES.poll, cron: "*/2 * * * *" },
      { key: "full", queue: JOB_QUEUES.full, cron: "0 2 * * *" },
      { key: "notifyDaily", queue: JOB_QUEUES.notifyDaily, cron: "0 9 * * *" },
    ]);
  });

  it("reads every minute, once an hour, a time with a leading zero, and nothing for a job that's off", () => {
    const crons = (poll: number, at: string, on = true) =>
      jobCrons({ poll: { on, everyMinutes: poll as 1 }, full: { on, at }, notifyDaily: { on: false, at } }).map((job) => job.cron);
    expect(crons(1, "00:05")).toEqual(["*/1 * * * *", "5 0 * * *", null]);
    expect(crons(60, "23:59")).toEqual(["0 * * * *", "59 23 * * *", null]);
    expect(crons(2, "03:17", false)).toEqual([null, null, null]);
  });

  it("offers only intervals that divide an hour", () => {
    for (const minutes of SYNC_EVERY_MINUTES) expect(60 % minutes).toBe(0);
  });
});

describe("the schedules' shape", () => {
  it("takes HH:MM times and the intervals it offers, and nothing else", () => {
    expect(jobSchedulesSchema.safeParse(DEFAULT_JOB_SCHEDULES).success).toBe(true);
    for (const at of ["3:17", "24:00", "03:60", "0317", ""]) {
      expect(jobSchedulesSchema.safeParse({ ...DEFAULT_JOB_SCHEDULES, full: { on: true, at } }).success).toBe(false);
    }
    expect(jobSchedulesSchema.safeParse({ ...DEFAULT_JOB_SCHEDULES, poll: { on: true, everyMinutes: 7 } }).success).toBe(false);
  });

  it("keeps each stored part it can read, and the default for the rest", () => {
    expect(jobSchedulesOf(undefined)).toEqual(DEFAULT_JOB_SCHEDULES);
    expect(jobSchedulesOf("nonsense")).toEqual(DEFAULT_JOB_SCHEDULES);
    expect(jobSchedulesOf({ full: { on: false, at: "01:00" }, notifyDaily: { on: true, at: "9:00" } })).toEqual({ ...DEFAULT_JOB_SCHEDULES, full: { on: false, at: "01:00" } });
  });
});

describe("the jobs I can start", () => {
  it("are the ones that aren't about one item or one notification", () => {
    expect(JOB_KEYS.filter((key) => !isRunnableJob(key))).toEqual(["scanItem", "notify"]);
    expect(RUNNABLE_JOBS.every((key) => JOB_KEYS.includes(key))).toBe(true);
  });
});
