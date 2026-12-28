/**
 * The api's side of the job queue on a real pg-boss in PGlite, as desktop.ts runs it: a run that
 * failed and waits minutes for its next try isn't a run that waits, and doesn't keep Run now from
 * starting one (apps/api/src/jobs.ts; PLAN.md section 12).
 */
import { PGlite } from "@electric-sql/pglite";
import { JOB_QUEUES } from "@planner/core";
import { fromPglite, PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it } from "vitest";
import { jobsOn } from "../../api/src/jobs";

const client = new PGlite();
const boss = new PgBoss({ db: fromPglite(client), backend: "pglite", schema: "pgboss" });
beforeAll(async () => {
  await boss.start();
  // As the worker makes it (apps/worker/src/worker.ts).
  await boss.createQueue(JOB_QUEUES.full, { policy: "stately", retryLimit: 2, retryBackoff: true, retryDelay: 300 });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await client.close();
});

it("starts a run at once while one that failed waits for its next try", async () => {
  const jobs = jobsOn(boss);
  const waiting = async () => (await jobs.queued([JOB_QUEUES.full])).get(JOB_QUEUES.full);

  expect(await jobs.runJob("full")).toBe("queued");
  expect(await waiting()).toEqual({ queued: 1 });
  // Twice is once: the first still waits.
  expect(await jobs.runJob("full")).toBe("already-queued");

  const [first] = await boss.fetch(JOB_QUEUES.full);
  await boss.fail(JOB_QUEUES.full, first!.id, { message: "The token can't read it." });
  const failed = await waiting();
  expect(failed?.queued).toBe(0);
  expect(failed!.retryAt!.getTime()).toBeGreaterThan(Date.now() + 60_000);

  expect(await jobs.runJob("full")).toBe("queued");
  expect((await waiting())?.queued).toBe(1);
  const [second] = await boss.fetch(JOB_QUEUES.full);
  expect(second?.id).toBeDefined();
  expect(second?.id).not.toBe(first!.id);
});
