/** Settings, Notifications (PLAN.md M27, step 8): the test. Which kinds show are settings (settings-routes.test.ts). */
import type { NotifyJob } from "@planner/core";
import type { Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { SyncUnavailableError, type NotificationQueue } from "./jobs";
import { testAppDeps } from "./test-support";

let db: Db;
let close: () => Promise<void>;
let queued: { job: NotifyJob; key: string | undefined }[];
let queueDown: boolean;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  queued = [];
  queueDown = false;
});
afterEach(async () => {
  await close();
});

const notifications: NotificationQueue = {
  queueNotification: async (job, key) => {
    if (queueDown) throw new SyncUnavailableError("The worker hasn't set up the job queue yet. Start the worker, then try again.");
    queued.push({ job, key });
    return "queued";
  },
};

const app = () => createPublicApp({ ...testAppDeps(db), notifications });

const send = (target: ReturnType<typeof app>, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe("/api/settings/notifications", () => {
  it("is no route of its own any more: which kinds show are settings, changed like any other", async () => {
    expect((await send(app(), "GET", "/api/settings/notifications")).status).toBe(404);
    expect((await send(app(), "PUT", "/api/settings/notifications", { kinds: { assigned: true, comment: true, agent: true, sync: false }, commentPreview: true })).status).toBe(404);
  });
});

describe("POST /api/settings/notifications/test", () => {
  it("queues a test through the worker's notify job", async () => {
    const response = await send(app(), "POST", "/api/settings/notifications/test");
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "queued" });
    expect(queued).toEqual([{ job: { kind: "test" }, key: undefined }]);
  });

  it("says why there's no test when the queue doesn't answer", async () => {
    queueDown = true;
    const down = await send(app(), "POST", "/api/settings/notifications/test");
    expect(down.status).toBe(503);
    expect(((await down.json()) as { error: string }).error).toMatch(/Start the worker/);
    expect(queued).toEqual([]);
  });
});
