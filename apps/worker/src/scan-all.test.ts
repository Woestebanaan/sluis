/** The scan of every open item (PLAN.md section 13): its steps, and the one run they make on the settings page. */
import { JOB_QUEUES } from "@planner/core";
import { countItemsWithPossibleDuplicates, countOpenItems, jobRuns, readJobRuns, readOpenItemIds, seedSampleData, workItems, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ScanItemError, ScanJudgeError } from "./duplicates";
import { runScanAllStep, ScanAllInterrupted, scanAllStep, type ScanAllQueue, type ScanAllState } from "./scan-all";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});
afterEach(async () => {
  await close();
});

const QUEUE = JOB_QUEUES.scanAll;
const going = () => new AbortController().signal;

/** A clock that moves a second each time it's read. */
function ticking() {
  let now = 0;
  return () => (now += 1_000);
}

describe("a step of the scan of every open item", () => {
  it("scans the open items in id order, passing over done ones, and hands over when its time is up", async () => {
    const open = await readOpenItemIds(db, { limit: 1_000 });
    expect(open.length).toBeGreaterThan(10);
    const scanned: string[] = [];
    const scan = async (id: string) => {
      scanned.push(id);
    };
    // Five seconds a step at a second an item, two items a page: pages and steps both end and go on.
    const first = await scanAllStep({ db, state: { scanned: 0, unjudged: 0, failing: 0 }, scan, signal: going(), limits: { stepMs: 5_000, page: 2 }, clock: ticking() });
    expect(first).toMatchObject({ end: "next", state: { scanned: 5, after: open[4] } });
    let state = first.state;
    for (;;) {
      const step = await scanAllStep({ db, state, scan, signal: going(), limits: { stepMs: 5_000, page: 2 }, clock: ticking() });
      state = step.state;
      if (step.end === "done") break;
      expect(step.end).toBe("next");
    }
    expect(scanned).toEqual(open);
    expect(state.scanned).toBe(open.length);
    const done = (await db.select({ id: workItems.id }).from(workItems).where(eq(workItems.status, "done"))).map((row) => row.id);
    expect(done.length).toBeGreaterThan(0);
    expect(scanned.some((id) => done.includes(id))).toBe(false);
  });

  it("passes over an item that's gone since, and counts the ones the judge didn't answer for", async () => {
    const [first, second, third] = await readOpenItemIds(db, { limit: 3 });
    const step = await scanAllStep({
      db,
      state: { scanned: 0, unjudged: 0, failing: 0 },
      scan: async (id) => {
        if (id === first) throw new ScanItemError("done since");
        if (id === second) throw new ScanJudgeError("The AI judge didn't answer.");
      },
      signal: going(),
      limits: { stepMs: 2_500 },
      clock: ticking(),
    });
    // The third answered, so the judge's failures in a row start again.
    expect(step).toEqual({ end: "next", state: { scanned: 3, unjudged: 1, failing: 0, after: third } });
  });

  it("ends the run when the judge fails three items in a row", async () => {
    const step = await scanAllStep({
      db,
      state: { scanned: 0, unjudged: 0, failing: 0 },
      scan: async () => {
        throw new ScanJudgeError("The chat model's server didn't answer.");
      },
      signal: going(),
    });
    expect(step).toMatchObject({ end: "judge-failing", state: { scanned: 3, unjudged: 3, failing: 3 }, problem: "The chat model's server didn't answer." });
  });

  it("stops before the next item once its signal goes, and waits before each one while a scan I asked for runs", async () => {
    const stop = new AbortController();
    const calls: string[] = [];
    const step = await scanAllStep({
      db,
      state: { scanned: 0, unjudged: 0, failing: 0 },
      ahead: async () => {
        calls.push("ahead");
      },
      scan: async (id) => {
        calls.push(id);
        if (calls.filter((call) => call !== "ahead").length === 2) stop.abort();
      },
      signal: stop.signal,
    });
    expect(step).toMatchObject({ end: "aborted", state: { scanned: 2 } });
    expect(calls.map((call) => (call === "ahead" ? call : "scan"))).toEqual(["ahead", "scan", "ahead", "scan", "ahead"]);
  });
});

/** A queue as a step sees it: what was sent, and which steps were cancelled. */
function queue(cancelled: string[] = []) {
  const sent: ScanAllState[] = [];
  const jobs: ScanAllQueue = {
    cancelled: async (id) => cancelled.includes(id),
    send: async (state) => {
      sent.push(state);
      return true;
    },
  };
  return { sent, jobs };
}

const job = (id: string, data: unknown, signal = going(), retryCount = 0) => ({ id, data, retryCount, signal });
const runOf = async () => (await readJobRuns(db, [QUEUE])).get(QUEUE);

describe("the run of the scan of every open item", () => {
  it("is one run over its steps: open with how far it got while it goes, then what it did", async () => {
    const total = await countOpenItems(db);
    // The sample data's pairs, as scans left them.
    const withDuplicates = await countItemsWithPossibleDuplicates(db);
    expect(withDuplicates).toBeGreaterThan(1);
    const { sent, jobs } = queue();
    const scan = async () => {};
    const limits = { stepMs: 3_000 };
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("step-1", {}), jobs, enabled: true, scan, limits, clock: ticking() })).toBe("next");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ scanned: 3, total, previous: "step-1" });
    expect((await runOf())?.running?.progress).toBe(`3 of ${total} open items scanned.`);

    let data: ScanAllState = sent[0]!;
    let steps = 1;
    for (;;) {
      const end = await runScanAllStep({ db, queue: QUEUE, job: job(`step-${++steps}`, data), jobs, enabled: true, scan, limits, clock: ticking() });
      if (end === "done") break;
      data = sent.at(-1)!;
    }
    // One run for all the steps, from the first one's start.
    expect(await db.select().from(jobRuns).where(eq(jobRuns.queue, QUEUE))).toHaveLength(1);
    const run = await runOf();
    expect(run?.running).toBeUndefined();
    expect(run?.last).toMatchObject({ outcome: "succeeded", summary: `Scanned ${total} open items. ${withDuplicates} open items have possible duplicates.` });
  });

  it("stops when Stop cancelled the step, or the step before it after it sent this one", async () => {
    const total = await countOpenItems(db);
    const withDuplicates = await countItemsWithPossibleDuplicates(db);
    const stop = new AbortController();
    stop.abort();
    const cancelled = queue(["step-1"]);
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("step-1", {}, stop.signal), jobs: cancelled.jobs, enabled: true, scan: async () => {} })).toBe("stopped");
    expect(cancelled.sent).toEqual([]);
    expect((await runOf())?.last).toMatchObject({ outcome: "succeeded", summary: `Stopped after 0 of ${total} open items. ${withDuplicates} open items have possible duplicates.` });

    // Cancelled while it ran, though its heartbeat hadn't told it yet: the next one isn't sent.
    const late = queue(["step-2"]);
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("step-2", {}), jobs: late.jobs, enabled: true, scan: async () => {}, limits: { stepMs: 1_000 }, clock: ticking() })).toBe("stopped");
    expect(late.sent).toEqual([]);

    // The step before was cancelled after it sent this one.
    const after = queue(["step-3"]);
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("step-4", { scanned: 7, total, previous: "step-3" }), jobs: after.jobs, enabled: true, scan: async () => {} })).toBe("stopped");
    expect((await runOf())?.last?.summary).toBe(`Stopped after 7 of ${total} open items. ${withDuplicates} open items have possible duplicates.`);
  });

  it("goes on from where its step started after the worker stopped, as a new run when the worker closed the old one", async () => {
    const stop = new AbortController();
    stop.abort();
    const { jobs } = queue();
    const step = runScanAllStep({ db, queue: QUEUE, job: job("step-1", { scanned: 4, total: 40 }, stop.signal), jobs, enabled: true, scan: async () => {} });
    await expect(step).rejects.toThrow(ScanAllInterrupted);
    // Still open: pg-boss runs the step again.
    const run = await runOf();
    expect(run?.running?.progress).toBe("4 of 40 open items scanned.");
    const [open] = await db.select().from(jobRuns).where(eq(jobRuns.queue, QUEUE));

    // The worker started again and closed it (interruptJobRuns): the step's try opens another.
    await db.update(jobRuns).set({ finishedAt: new Date(), outcome: "interrupted" }).where(eq(jobRuns.id, open!.id));
    const again = queue();
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("step-1", { run: open!.id, scanned: 4, total: 40 }), jobs: again.jobs, enabled: true, scan: async () => {}, limits: { stepMs: 1_000 }, clock: ticking() })).toBe("next");
    expect(again.sent[0]?.run).not.toBe(open!.id);
    expect((await runOf())?.running?.progress).toBe("5 of 40 open items scanned.");
  });

  it("ends when duplicate detection was turned off, when the judge keeps failing, and when it's out of tries", async () => {
    const { jobs } = queue();
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("off", { scanned: 2, total: 40 }), jobs, enabled: false, scan: async () => {} })).toBe("off");
    expect((await runOf())?.last?.summary).toContain("Duplicate detection was turned off, so the scan stopped after 2 of 40 open items.");

    const failing = async () => {
      throw new ScanJudgeError("The chat model's server didn't answer.");
    };
    expect(await runScanAllStep({ db, queue: QUEUE, job: job("judge", {}), jobs, enabled: true, scan: failing })).toBe("judge-failing");
    expect((await runOf())?.last).toMatchObject({ outcome: "failed" });
    expect((await runOf())?.last?.problem).toContain("The AI judge didn't answer 3 items in a row, so the scan stopped after 3 of");

    const broken = async () => {
      throw new Error("The database went away.");
    };
    await expect(runScanAllStep({ db, queue: QUEUE, job: job("first-try", {}), jobs, enabled: true, scan: broken })).rejects.toThrow("The database went away.");
    expect((await runOf())?.running).toBeDefined();
    const [run] = await db.select().from(jobRuns).where(and(eq(jobRuns.queue, QUEUE), isNull(jobRuns.finishedAt)));
    await expect(runScanAllStep({ db, queue: QUEUE, job: job("last-try", { run: run!.id }, going(), 5), jobs, enabled: true, scan: broken })).rejects.toThrow("The database went away.");
    expect((await runOf())?.running).toBeUndefined();
    expect((await runOf())?.last?.problem).toContain("The scan stopped after 0 of");
  });
});
