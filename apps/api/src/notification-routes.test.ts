/** Settings, Notifications (PLAN.md M27, step 8): which kinds show, a comment's first words, and the test. */
import type { NotifyJob } from "@planner/core";
import { readNotificationSettings, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createEventHub } from "./events";
import { SyncUnavailableError, type NotificationQueue } from "./jobs";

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

function app(options: { withQueue?: boolean } = {}) {
  return createPublicApp({
    db,
    env: { timeZone: "Europe/Amsterdam" },
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    ...(options.withQueue === false ? {} : { notifications }),
    applier: createApplier({ db, writers: {}, log: () => {} }),
  });
}

const send = (target: ReturnType<typeof app>, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const all = { assigned: true, comment: true, agent: true, sync: true };

describe("/api/settings/notifications", () => {
  it("says every kind is on and a comment's words aren't, until I save", async () => {
    const response = await send(app(), "GET", "/api/settings/notifications");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ kinds: all, commentPreview: false });
  });

  it("saves what I chose, once for the app, and says it back", async () => {
    const mine = { kinds: { ...all, sync: false }, commentPreview: true };
    const response = await send(app(), "PUT", "/api/settings/notifications", mine);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(mine);
    expect(await readNotificationSettings(db)).toEqual(mine);
    expect(await (await send(app(), "GET", "/api/settings/notifications")).json()).toEqual(mine);
  });

  it("refuses a setting that leaves a kind out or adds something, and keeps the one before", async () => {
    for (const body of [{ kinds: { assigned: false }, commentPreview: false }, { kinds: all, commentPreview: false, devices: ["phone"] }, { kinds: { ...all, sync: "off" }, commentPreview: false }, "on"]) {
      const response = await send(app(), "PUT", "/api/settings/notifications", body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(((await response.json()) as { error: string }).error).toBeTruthy();
    }
    expect(await readNotificationSettings(db)).toEqual({ kinds: all, commentPreview: false });
  });
});

describe("POST /api/settings/notifications/test", () => {
  it("queues a test through the worker's notify job", async () => {
    const response = await send(app(), "POST", "/api/settings/notifications/test");
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ status: "queued" });
    expect(queued).toEqual([{ job: { kind: "test" }, key: undefined }]);
  });

  it("says why there's no test when the queue isn't there or doesn't answer", async () => {
    const without = await send(app({ withQueue: false }), "POST", "/api/settings/notifications/test");
    expect(without.status).toBe(503);
    expect(((await without.json()) as { error: string }).error).toMatch(/worker/);
    queueDown = true;
    const down = await send(app(), "POST", "/api/settings/notifications/test");
    expect(down.status).toBe(503);
    expect(((await down.json()) as { error: string }).error).toMatch(/Start the worker/);
    expect(queued).toEqual([]);
  });
});
