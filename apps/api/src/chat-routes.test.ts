import { CHAT_LIMITS, chatListSchema, chatSummarySchema, chatThreadSchema, type PlannerEvent } from "@planner/core";
import type { Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { registerChatRoutes } from "./chat-routes";
import { createFakeWriters } from "./apply/writers";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const applier = createApplier({ db, writers: createFakeWriters(db), log: () => {} });
  app = createPublicApp({ db, env, events: createEventHub(), sync: { requestSync: async () => "queued", stop: async () => {} }, applier });
});

afterEach(async () => {
  await close();
});

const send = (method: string, path: string, body?: unknown) =>
  app.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }) });

const messages = [
  { id: "u1", role: "user", parts: [{ type: "text", content: "Which items are blocked?" }], metadata: { screen: { page: "board", focus: { id: "jira:SHOP-14" } } } },
  { id: "a1", role: "assistant", parts: [{ type: "tool-call", id: "c1", name: "search_work_items", output: { rows: [] } }, { type: "text", content: "None." }] },
];

describe("stored conversations", () => {
  it("are saved, listed, read back as sent and deleted", async () => {
    const saved = await send("PUT", "/api/chats/thread-1", { title: "Which items are blocked?", messages });
    expect(saved.status).toBe(200);
    expect(chatSummarySchema.parse(await saved.json())).toMatchObject({ id: "thread-1", title: "Which items are blocked?" });

    const list = chatListSchema.parse(await (await send("GET", "/api/chats")).json());
    expect(list.chats.map((chat) => chat.id)).toEqual(["thread-1"]);
    const read = chatThreadSchema.parse(await (await send("GET", "/api/chats/thread-1")).json());
    expect(read.messages).toEqual(messages);

    expect((await send("DELETE", "/api/chats/thread-1")).status).toBe(204);
    expect((await send("GET", "/api/chats/thread-1")).status).toBe(404);
    expect((await send("DELETE", "/api/chats/thread-1")).status).toBe(404);
  });

  it("are announced to open pages when saved or deleted, so every device shows the same", async () => {
    const events: PlannerEvent[] = [];
    const routes = new Hono();
    registerChatRoutes(routes, { db, announce: async (event) => void events.push(event) });
    const call = (method: string, path: string, body?: unknown) =>
      routes.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

    expect((await call("PUT", "/api/chats/thread-1", { title: "Blocked?", messages })).status).toBe(200);
    expect((await call("DELETE", "/api/chats/thread-1")).status).toBe(204);
    expect((await call("DELETE", "/api/chats")).status).toBe(200);
    // Reading and a refused delete change nothing, so they say nothing.
    await call("GET", "/api/chats");
    expect((await call("DELETE", "/api/chats/thread-1")).status).toBe(404);
    expect(events).toEqual([{ type: "chats.changed", id: "thread-1" }, { type: "chats.changed", id: "thread-1" }, { type: "chats.changed" }]);

    // A failed announcement doesn't undo the save.
    const quiet = new Hono();
    registerChatRoutes(quiet, { db, announce: async () => Promise.reject(new Error("no Postgres")) });
    const saved = await quiet.request("/api/chats/thread-2", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "Kept", messages }) });
    expect(saved.status).toBe(200);
  });

  it("are deleted all at once", async () => {
    for (const id of ["thread-1", "thread-2"]) expect((await send("PUT", `/api/chats/${id}`, { title: id, messages })).status).toBe(200);
    const deleted = await send("DELETE", "/api/chats");
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ deleted: 2 });
    expect(chatListSchema.parse(await (await send("GET", "/api/chats")).json()).chats).toEqual([]);
    expect(await (await send("DELETE", "/api/chats")).json()).toEqual({ deleted: 0 });
  });

  it("refuse an id, body or size that doesn't fit, in words", async () => {
    const badId = await send("PUT", "/api/chats/not%20an%20id", { title: "Hi", messages });
    expect(badId.status).toBe(400);
    expect(await badId.json()).toEqual({ error: expect.stringContaining("That conversation id isn't valid.") });

    const empty = await send("PUT", "/api/chats/thread-1", { title: "Hi", messages: [] });
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ error: expect.stringContaining("That conversation isn't valid. messages:") });

    expect((await send("PUT", "/api/chats/thread-1", "{not json")).status).toBe(400);

    const huge = await send("PUT", "/api/chats/thread-1", { title: "Hi", messages: [{ ...messages[0], parts: [{ type: "text", content: "x".repeat(CHAT_LIMITS.bytes) }] }] });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toEqual({ error: expect.stringContaining("This conversation is too long to save") });
    expect((await send("GET", "/api/chats/thread-1")).status).toBe(404);
  });
});
