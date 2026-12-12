/**
 * A run of a worker job, recorded for the settings page (PLAN.md section 12, "Background jobs"):
 * when it started and ended, how, and what it did. A run that failed is a line in the log too,
 * with the job's own words for why (until 2026-12-12 it was only on the settings page, so
 * embeddings a server refused failed unseen in the log). Recording never fails the job: the job
 * is what matters.
 */
import { finishJobRun, safeErrorText, startJobRun, type Db } from "@planner/db";
import { exceptionAttributes, log } from "@planner/telemetry";

/** What a run did, in a few words, for the settings page. A job's handler fills it in as it goes. */
export interface RunNote {
  summary?: string;
}

const warnFailed = (what: string) => (error: unknown) => {
  const message = safeErrorText(error);
  log.warn(`${what}: ${message}`, exceptionAttributes(error, message));
};

/** Runs a job's work as one recorded run of its queue. What the work throws is thrown on, for the queue to try again. */
export async function recordedRun<R>(db: Db, queue: string, run: (note: RunNote) => Promise<R>, now: () => Date = () => new Date()): Promise<R> {
  const id = await startJobRun(db, queue, now()).catch((error: unknown) => {
    warnFailed(`Couldn't record a run of ${queue}`)(error);
    return undefined;
  });
  const note: RunNote = {};
  const finish = (end: { outcome: "succeeded" | "failed"; problem?: string }) =>
    id ? finishJobRun(db, id, { ...end, summary: note.summary, now: now() }).catch(warnFailed(`Couldn't record how a run of ${queue} ended`)) : Promise.resolve();
  try {
    const result = await run(note);
    await finish({ outcome: "succeeded" });
    return result;
  } catch (error) {
    const problem = safeErrorText(error);
    log.warn(`${queue} failed: ${problem}`, { "messaging.destination.name": queue, ...exceptionAttributes(error, problem) });
    await finish({ outcome: "failed", problem });
    throw error;
  }
}
