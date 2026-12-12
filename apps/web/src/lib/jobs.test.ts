/**
 * How the embeddings are doing, as Settings, AI says it under the embeddings model (jobs.ts,
 * embeddingsState; PLAN.md milestone 28, "The embeddings model says when it fails").
 */
import { describe, expect, it } from "vitest";
import { embeddingsState } from "./jobs";

const run = (outcome: "succeeded" | "failed" | "interrupted", problem?: string) => ({
  startedAt: "2026-12-12T01:04:55.000Z",
  finishedAt: "2026-12-12T01:04:56.000Z",
  outcome,
  ...(problem === undefined ? {} : { problem }),
});
const uses = { on: true, model: "qwen3-embedding-8b" };
const REFUSED = "The embeddings server at http://localhost:8081/v1 doesn't make embeddings with listed-but-not-for-embeddings.";

describe("how the embeddings are doing", () => {
  it("says why the last run failed", () => {
    expect(embeddingsState({ queued: 0, last: run("failed", REFUSED) }, uses)).toEqual({ state: "failed", problem: REFUSED });
    // A run that failed without saying why still shows as failed.
    expect(embeddingsState({ queued: 0, last: run("failed") }, uses)).toEqual({ state: "failed", problem: "sluis's log says why." });
  });

  it("says they're being made while a run goes or waits, whatever the last one said", () => {
    expect(embeddingsState({ queued: 0, running: { since: "2026-12-12T01:05:00.000Z" }, last: run("failed", REFUSED) }, uses)).toEqual({ state: "working" });
    expect(embeddingsState({ queued: 1, last: run("failed", REFUSED) }, uses)).toEqual({ state: "working" });
  });

  it("is quiet when the last run went well, was cut short, or there's none yet", () => {
    expect(embeddingsState({ queued: 0, last: run("succeeded") }, uses)).toEqual({ state: "quiet" });
    expect(embeddingsState({ queued: 0, last: run("interrupted") }, uses)).toEqual({ state: "quiet" });
    expect(embeddingsState({ queued: 0 }, uses)).toEqual({ state: "quiet" });
    expect(embeddingsState(undefined, uses)).toEqual({ state: "quiet" });
  });

  it("is quiet while duplicate detection is off or no embeddings model is named: an earlier failure was about other settings", () => {
    expect(embeddingsState({ queued: 0, last: run("failed", REFUSED) }, { on: false, model: "qwen3-embedding-8b" })).toEqual({ state: "quiet" });
    expect(embeddingsState({ queued: 0, last: run("failed", REFUSED) }, { on: true, model: "" })).toEqual({ state: "quiet" });
  });
});
