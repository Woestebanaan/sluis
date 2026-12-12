/** A job's run as it's recorded, and a failed one as the log has it (recorded.ts). */
import { jobRuns, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { log } from "@planner/telemetry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordedRun } from "./recorded";

const QUEUE = "embeddings.update";
const REFUSED = "The embeddings server at http://localhost:8081/v1 doesn't make embeddings with listed-but-not-for-embeddings.";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  vi.restoreAllMocks();
  await close();
});

const runs = async () => (await db.select().from(jobRuns)).map(({ queue, outcome, summary, problem }) => ({ queue, outcome, summary, problem }));

describe("a job's run", () => {
  it("is recorded with what it did, and gives back what the work gave", async () => {
    const warned = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const result = await recordedRun(db, QUEUE, async (note) => {
      note.summary = "859 embedded, 0 dropped as done or removed.";
      return 859;
    });
    expect(result).toBe(859);
    expect(await runs()).toEqual([{ queue: QUEUE, outcome: "succeeded", summary: "859 embedded, 0 dropped as done or removed.", problem: null }]);
    expect(warned).not.toHaveBeenCalled();
  });

  it("that failed is recorded with why, is a line in the log with the job's name and the same words, and is thrown on for the queue", async () => {
    const warned = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const failing = recordedRun(db, QUEUE, async (note) => {
      note.summary = "0 pairs of finished items dropped.";
      throw new Error(REFUSED);
    });
    await expect(failing).rejects.toThrow(REFUSED);
    expect(await runs()).toEqual([{ queue: QUEUE, outcome: "failed", summary: "0 pairs of finished items dropped.", problem: REFUSED }]);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(warned.mock.calls[0]?.[0]).toBe(`${QUEUE} failed: ${REFUSED}`);
    expect(warned.mock.calls[0]?.[1]).toMatchObject({ "messaging.destination.name": QUEUE });
  });
});
