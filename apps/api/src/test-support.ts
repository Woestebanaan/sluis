/**
 * For the tests of the api's two ports (PLAN.md section 9): what createPublicApp is always
 * handed, as stand-ins that reach nothing. A job queue that takes every job and runs none, an
 * applier without a writer, memories kept in memory, and the pretend clusters. A test puts what
 * it's about over these.
 */
import type { Db } from "@planner/db";
import { memoriesInMemory } from "@planner/memories";
import type { AppDeps } from "./app";
import { createApplier } from "./apply/applier";
import { createEventHub } from "./events";
import type { Jobs } from "./jobs";
import { clustersFor } from "./terminals/routes";

/** A job queue that takes every job, runs none, and has nothing waiting. */
export const quietJobs: Jobs = {
  requestSync: async () => "queued",
  requestScan: async () => "queued",
  scanStatus: async () => ({ state: "none" }),
  queueNotification: async () => "queued",
  runJob: async () => "queued",
  stopJob: async () => "not-running",
  schedule: async () => undefined,
  queued: async () => new Map(),
  nextRuns: () => new Map(),
};

/** A chat model's lines, so AI is on: off, the routes that are for a model answer that it's off (CLAUDE.md, hard rule 10). */
export const AI_ON = { "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen" } as const;

export const testAppDeps = (db: Db): AppDeps => ({
  db,
  env: {},
  events: createEventHub(),
  sync: quietJobs,
  scans: quietJobs,
  jobs: quietJobs,
  notifications: quietJobs,
  applier: createApplier({ db, writers: {}, log: () => {} }),
  memories: { memories: memoriesInMemory() },
  terminals: { clusters: clustersFor(true) },
});
