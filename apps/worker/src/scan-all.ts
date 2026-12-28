/**
 * duplicates.scan-all (PLAN.md section 13, "The scan of every open item"): when I click Run now
 * on it under Settings, background jobs, every open item is scanned for duplicates in turn, in id
 * order, as Scan for duplicates scans one, the judge included. An item whose closest are the same
 * as at its last scan keeps its verdicts without asking the judge again (scanItem), so a second
 * run is quick where nothing changed.
 *
 * A run takes hours, longer than pg-boss lets one job run (24 hours), and the app quits or the
 * laptop sleeps in it. So it goes in steps of about a minute, each a job of its own that carries
 * where it got to and sends the next one; a step that ended with the worker runs again from where
 * it started. One run in job_runs spans the steps, with how far it got as its progress. Stop
 * cancels the step that runs and the one that waits: the step's signal goes as its heartbeat
 * finds it cancelled, and it ends after the item it's on.
 *
 * A scan I start on an item, or the agent does, goes first: the steps wait while one runs. Reads
 * and writes this app's own tables only, as a scan does; nothing here reaches a tool.
 */
import { errorText } from "@planner/core";
import { countItemsWithPossibleDuplicates, countOpenItems, finishJobRun, isJobRunOpen, noteJobRun, readOpenItemIds, startJobRun, type Db } from "@planner/db";
import { z } from "zod";
import { ScanItemError, ScanJudgeError } from "./duplicates";

/** What a step carries to the next one. */
const scanAllStateSchema = z.object({
  /** The run in job_runs the steps share. None on the first step. */
  run: z.string().optional(),
  /** The last item gone through: the next step goes on after it. */
  after: z.string().optional(),
  /** How many items were open when the run started. */
  total: z.number().int().nonnegative().optional(),
  /** Items gone through so far. */
  scanned: z.number().int().nonnegative().default(0),
  /** Of those, the ones the judge didn't answer for: their closest show without a verdict. */
  unjudged: z.number().int().nonnegative().default(0),
  /** The judge's failures in a row, up to the last item. */
  failing: z.number().int().nonnegative().default(0),
  /** The step that sent this one: cancelled, it was stopped after it sent this. */
  previous: z.string().optional(),
});
export type ScanAllState = z.infer<typeof scanAllStateSchema>;

export const SCAN_ALL = {
  /** How long a step goes on before it hands over to the next: what a step that ends with the worker does again. */
  stepMs: 60_000,
  /** Items read from the database at a time. */
  page: 100,
  /** The judge failing this many items in a row stops the run: its server is down, or the model can't answer. */
  judgeFailuresToStop: 3,
  /** How often a waiting step looks whether a scan I asked for has finished. */
  waitMs: 250,
};

/** Tries per step. A step runs again when it ended with the worker, so this is how often the app may quit in one step. */
export const SCAN_ALL_RETRIES = 5;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const of = (state: ScanAllState) => `${state.scanned} of ${state.total ?? state.scanned} open items`;
const unjudged = (state: ScanAllState) => (state.unjudged > 0 ? ` The judge didn't answer for ${count(state.unjudged, "item", "items")}: scan ${state.unjudged === 1 ? "it" : "them"} again to judge ${state.unjudged === 1 ? "it" : "them"}.` : "");
const suggested = (n: number) => `${count(n, "open item has", "open items have")} possible duplicates.`;

/** How far a run got, for the settings page while it runs. */
function scanAllProgress(state: ScanAllState): string {
  return `${of(state)} scanned${state.unjudged > 0 ? `, ${state.unjudged} without the judge's verdict` : ""}.`;
}

/** What a run did, when it ends. */
function scanAllSummary(state: ScanAllState, end: "done" | "stopped" | "off", withDuplicates: number): string {
  if (end === "off") return `Duplicate detection was turned off, so the scan stopped after ${of(state)}. ${suggested(withDuplicates)}`;
  if (end === "stopped") return `Stopped after ${of(state)}. ${suggested(withDuplicates)}${unjudged(state)}`;
  return `Scanned ${count(state.scanned, "open item", "open items")}. ${suggested(withDuplicates)}${unjudged(state)}`;
}

export type ScanAllStep =
  /** Time's up for this step: the next goes on. */
  | { end: "next"; state: ScanAllState }
  /** Every open item was gone through. */
  | { end: "done"; state: ScanAllState }
  /** The step's signal went: Stop, or the worker stopping. */
  | { end: "aborted"; state: ScanAllState }
  /** The judge failed too many items in a row. */
  | { end: "judge-failing"; state: ScanAllState; problem: string };

/**
 * One step: the open items after `state.after`, one scan each, until the step's time is up (one
 * item at least), every item is done, or the signal goes. Waits before each item while a scan I
 * asked for runs (`ahead`). A done or removed item is passed over; one the judge didn't answer
 * for is counted, and too many of those in a row end the run.
 */
export async function scanAllStep(deps: {
  db: Db;
  state: ScanAllState;
  scan: (itemId: string) => Promise<unknown>;
  signal: AbortSignal;
  ahead?: () => Promise<void>;
  onProgress?: (state: ScanAllState) => Promise<void>;
  limits?: Partial<typeof SCAN_ALL>;
  clock?: () => number;
}): Promise<ScanAllStep> {
  const limits = { ...SCAN_ALL, ...deps.limits };
  const clock = deps.clock ?? Date.now;
  const started = clock();
  let state = { ...deps.state };
  for (;;) {
    const ids = await readOpenItemIds(deps.db, { after: state.after, limit: limits.page });
    if (ids.length === 0) return { end: "done", state };
    for (const id of ids) {
      await deps.ahead?.();
      if (deps.signal.aborted) return { end: "aborted", state };
      let problem: string | undefined;
      try {
        await deps.scan(id);
      } catch (error) {
        if (error instanceof ScanJudgeError) problem = error.message;
        // Done or removed since the page was read: nothing to compare.
        else if (!(error instanceof ScanItemError)) throw error;
      }
      state = { ...state, after: id, scanned: state.scanned + 1, unjudged: state.unjudged + (problem ? 1 : 0), failing: problem ? state.failing + 1 : 0 };
      await deps.onProgress?.(state);
      if (problem && state.failing >= limits.judgeFailuresToStop) return { end: "judge-failing", state, problem };
      if (clock() - started >= limits.stepMs) return { end: "next", state };
    }
    if (ids.length < limits.page) return { end: "done", state };
  }
}

/** What a step needs of the job queue. */
export interface ScanAllQueue {
  /** Whether a step was cancelled: Stop was clicked. */
  cancelled(jobId: string): Promise<boolean>;
  /** Sends the next step. False when another one waits already: a second run, which goes on alone. */
  send(state: ScanAllState): Promise<boolean>;
}

/** Thrown when a step ended with the worker: pg-boss runs it again, and it goes on from where it started. */
export class ScanAllInterrupted extends Error {}

/**
 * A step as the queue runs it: opens the run on the first step, or again after the worker
 * stopped; scans; then hands over to the next step, or ends the run with what it did. A step that
 * fails for another reason is tried again, and the run ends as failed once it's out of tries.
 */
export async function runScanAllStep(deps: {
  db: Db;
  queue: string;
  job: { id: string; data: unknown; retryCount: number; signal: AbortSignal };
  jobs: ScanAllQueue;
  /** Whether duplicate detection is on: off, the run ends. */
  enabled: boolean;
  scan: (itemId: string) => Promise<unknown>;
  ahead?: () => Promise<void>;
  limits?: Partial<typeof SCAN_ALL>;
  now?: () => Date;
  clock?: () => number;
}): Promise<ScanAllStep["end"] | "off" | "stopped"> {
  const now = deps.now ?? (() => new Date());
  let state = scanAllStateSchema.parse(deps.job.data ?? {});
  const end = async (outcome: { outcome: "succeeded" | "failed"; summary?: string; problem?: string }) => {
    if (state.run) await finishJobRun(deps.db, state.run, { ...outcome, now: now() });
  };
  const ended = async (how: "done" | "stopped" | "off") => end({ outcome: "succeeded", summary: scanAllSummary(state, how, await countItemsWithPossibleDuplicates(deps.db)) });

  // A run the worker's stop ended (interruptJobRuns) goes on as a new one, from where it was.
  if (!state.run || !(await isJobRunOpen(deps.db, state.run))) state = { ...state, run: await startJobRun(deps.db, deps.queue, now()) };
  if (state.total === undefined) state = { ...state, total: await countOpenItems(deps.db) };
  // Stop came between the step before this one sending it and finding itself cancelled.
  if (state.previous && (await deps.jobs.cancelled(state.previous))) {
    await ended("stopped");
    return "stopped";
  }
  if (!deps.enabled) {
    await ended("off");
    return "off";
  }
  await noteJobRun(deps.db, state.run!, scanAllProgress(state));

  let step: ScanAllStep;
  try {
    step = await scanAllStep({
      db: deps.db,
      state,
      scan: deps.scan,
      signal: deps.job.signal,
      ...(deps.ahead ? { ahead: deps.ahead } : {}),
      onProgress: (progress) => noteJobRun(deps.db, progress.run!, scanAllProgress(progress)),
      ...(deps.limits ? { limits: deps.limits } : {}),
      ...(deps.clock ? { clock: deps.clock } : {}),
    });
  } catch (error) {
    // Out of tries: the run ends here, saying why. Before that, it stays open for the next try.
    if (deps.job.retryCount >= SCAN_ALL_RETRIES) await end({ outcome: "failed", problem: `The scan stopped after ${of(state)}: ${errorText(error)}` });
    throw error;
  }
  state = step.state;
  switch (step.end) {
    case "done":
      await ended("done");
      return "done";
    case "judge-failing":
      await end({
        outcome: "failed",
        problem: `The AI judge didn't answer ${deps.limits?.judgeFailuresToStop ?? SCAN_ALL.judgeFailuresToStop} items in a row, so the scan stopped after ${of(state)}: ${step.problem} Run it again once the chat model answers: items whose closest haven't changed keep their verdicts.`,
      });
      return "judge-failing";
    case "aborted":
      if (await deps.jobs.cancelled(deps.job.id)) {
        await ended("stopped");
        return "stopped";
      }
      throw new ScanAllInterrupted(`The scan of every open item stopped with the worker after ${of(state)}. It goes on from there.`);
    case "next":
      // Stop while this step ran: the next one isn't sent.
      if (await deps.jobs.cancelled(deps.job.id)) {
        await ended("stopped");
        return "stopped";
      }
      if (await deps.jobs.send({ ...state, previous: deps.job.id })) return "next";
      await ended("stopped");
      return "stopped";
  }
}
