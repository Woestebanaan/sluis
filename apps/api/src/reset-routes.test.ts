import { resetStatusSchema, UNKNOWN_RESET_PART, type ResetRequest } from "@planner/core";
import type { Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import type { ResetControl } from "./reset-routes";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

function app(reset?: ResetControl) {
  return createPublicApp({
    db,
    env,
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    applier: createApplier({ db, writers: {}, log: () => {} }),
    ...(reset ? { reset } : {}),
  });
}

/** A reset that only notes what it was asked, and takes one at a time. */
function control(): ResetControl & { asked: ResetRequest[] } {
  const asked: ResetRequest[] = [];
  return { run: "run-1", asked, request: (request) => asked.push(request) === 1 };
}

const post = (target: ReturnType<typeof app>, body: unknown) => target.request("/api/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("reset routes", () => {
  it("aren't there without a reset to do: the cluster's api offers none", async () => {
    expect((await app().request("/api/reset")).status).toBe(404);
    expect((await post(app(), { kind: "factory" })).status).toBe(404);
  });

  it("say which run answers, and hand a reset on with that run, which it ends", async () => {
    const reset = control();
    const target = app(reset);
    expect(resetStatusSchema.parse(await (await target.request("/api/reset")).json())).toEqual({ run: "run-1" });

    const asked = await post(target, { kind: "parts", parts: ["chats", "items"] });
    expect(asked.status).toBe(202);
    expect(await asked.json()).toEqual({ run: "run-1" });
    // In the page's order, each once.
    expect(reset.asked).toEqual([{ kind: "parts", parts: ["items", "chats"] }]);
  });

  it("refuse a second reset while one is under way", async () => {
    const reset = control();
    const target = app(reset);
    expect((await post(target, { kind: "factory" })).status).toBe(202);
    const again = await post(target, { kind: "factory" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: expect.stringMatching(/already under way/) });
  });

  it("refuse what isn't a reset, and a part from before M37, saying why", async () => {
    const reset = control();
    const target = app(reset);
    const nothing = await post(target, { kind: "parts", parts: [] });
    expect([nothing.status, await nothing.json()]).toEqual([400, { error: "Pick at least one thing to reset." }]);
    const keys = await post(target, { kind: "parts", parts: ["keys"] });
    expect([keys.status, await keys.json()]).toEqual([400, { error: UNKNOWN_RESET_PART }]);
    expect((await target.request("/api/reset", { method: "POST", body: "not json" })).status).toBe(400);
    expect(reset.asked).toEqual([]);
  });

  it("refuse a reset another site started, like every change", async () => {
    const reset = control();
    const forged = await app(reset).request("/api/reset", { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" }, body: JSON.stringify({ kind: "factory" }) });
    expect(forged.status).toBe(403);
    expect(reset.asked).toEqual([]);
  });
});
