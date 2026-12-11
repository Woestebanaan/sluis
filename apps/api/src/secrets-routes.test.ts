import { randomBytes } from "node:crypto";
import { secretsViewSchema, type PlannerEvent, type SecretUsage } from "@planner/core";
import { appSecrets, readToolAccess, saveJiraConnection, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import { registerSecretRoutes } from "./secrets-routes";
import type { SettingsChange } from "./settings-routes";

const env: ApiEnv = {};
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
const NOW = new Date("2026-12-11T10:00:00Z");

let db: Db;
let close: () => Promise<void>;
let listen: (channel: string, onMessage: (payload: string) => void) => Promise<void>;
let followed: SettingsChange[];

beforeEach(async () => {
  ({ db, close, listen } = await createTestDb());
  followed = [];
});
afterEach(async () => {
  await close();
});

/** The whole public api, as the app's window reaches it. */
function app(options: { keys?: SettingsKeys } = {}) {
  return createPublicApp({
    db,
    env,
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    applier: createApplier({ db, writers: {}, log: () => {} }),
    settings: { keys: options.keys ?? keys, sampleData: false, changed: async (what) => void followed.push(what) },
  });
}

/** The routes alone, with settings that name other secrets than the list does to start with. */
function routes(uses: SecretUsage[]) {
  const alone = new Hono();
  registerSecretRoutes(alone, { db, keys, uses: () => uses, changed: async (what) => void followed.push(what), now: () => NOW });
  return alone;
}

const send = (target: { request: Hono["request"] }, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const viewOf = async (response: Response) => secretsViewSchema.parse(await response.json());
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

describe("GET /api/secrets", () => {
  it("lists the six a setting names to start with, none of them saved", async () => {
    const view = await viewOf(await send(app(), "GET", "/api/secrets"));
    expect(view.canSave).toEqual({ read: true, write: true });
    expect(view.secrets.map(({ name, use, saved, usedBy }) => [name, use, saved, usedBy.map((by) => by.id).join()])).toEqual([
      ["jira.read", "read", false, "jira.readToken"],
      ["jira.write", "write", false, "jira.writeToken"],
      ["azure-devops.read", "read", false, "azureDevOps.readToken"],
      ["azure-devops.write", "write", false, "azureDevOps.writeToken"],
      ["chat.key", "read", false, "ai.chat.key"],
      ["embeddings.key", "read", false, "ai.embeddings.key"],
    ]);
  });

  it("shows a token the connection's form saved as saved, and never the token", async () => {
    await saveJiraConnection(db, keys, { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: null, writeTokenExpiresAt: null, readToken: "the-read-token", writeToken: "the-write-token" }, NOW);
    const response = await send(app(), "GET", "/api/secrets");
    const text = await response.clone().text();
    expect(text).not.toContain("the-read-token");
    expect(text).not.toContain("the-write-token");
    const { secrets } = await viewOf(response);
    expect(secrets.slice(0, 2)).toEqual([
      { name: "jira.read", use: "read", saved: true, savedAt: NOW.toISOString(), usedBy: [{ id: "jira.readToken", title: "Jira: read token" }] },
      { name: "jira.write", use: "write", saved: true, savedAt: NOW.toISOString(), usedBy: [{ id: "jira.writeToken", title: "Jira: write token" }] },
    ]);
  });

  it("says which uses can't be saved when the api has no key for them", async () => {
    expect((await viewOf(await send(app({ keys: { settings: keys.settings! } }), "GET", "/api/secrets"))).canSave).toEqual({ read: true, write: false });
    expect((await viewOf(await send(app({ keys: {} }), "GET", "/api/secrets"))).canSave).toEqual({ read: false, write: false });
  });
});

describe("PUT /api/secrets/:name", () => {
  it("saves a secret sealed, answers with the list and never with the value", async () => {
    const response = await send(app(), "PUT", "/api/secrets/my-own.token", { value: "  a-value-to-keep-quiet  ", use: "read" });
    expect(response.status).toBe(200);
    expect(await response.clone().text()).not.toContain("a-value-to-keep-quiet");
    const { secrets } = await viewOf(response);
    expect(secrets.at(-1)).toMatchObject({ name: "my-own.token", use: "read", saved: true, usedBy: [] });
    expect(JSON.stringify(await db.select().from(appSecrets))).not.toContain("a-value-to-keep-quiet");
    // No setting names it, so nothing has to follow.
    expect(followed).toEqual([]);
  });

  it("is the token a connection reads with when it's saved under the name the setting names", async () => {
    await saveJiraConnection(db, keys, { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: null, writeTokenExpiresAt: null }, NOW);
    expect((await send(app(), "PUT", "/api/secrets/jira.read", { value: "saved-under-secrets", use: "read" })).status).toBe(200);
    expect((await readToolAccess(db, keys, "read")).jira?.token).toBe("saved-under-secrets");
    // The connections follow, as after saving the connection itself.
    expect(followed).toEqual(["connections"]);
  });

  it("lets the models follow a key of theirs", async () => {
    await send(app(), "PUT", "/api/secrets/chat.key", { value: "a-key", use: "read" });
    expect(followed).toEqual(["ai"]);
  });

  it("tells every open window", async () => {
    const events: PlannerEvent[] = [];
    await listen("planner_events", (payload) => events.push(JSON.parse(payload) as PlannerEvent));
    await send(app(), "PUT", "/api/secrets/spare", { value: "x", use: "read" });
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("seals one for changing with the key the background jobs don't have", async () => {
    await saveJiraConnection(db, keys, { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: null, writeTokenExpiresAt: null, readToken: "r" }, NOW);
    expect((await send(app(), "PUT", "/api/secrets/jira.write", { value: "to-change-with", use: "write" })).status).toBe(200);
    expect((await db.select().from(appSecrets)).find((row) => row.name === "jira.write")?.key).toBe("write");
    expect((await readToolAccess(db, keys, "write")).jira?.token).toBe("to-change-with");
    // What the jobs hold opens no write token.
    const jobs = await readToolAccess(db, { settings: keys.settings! }, "write");
    expect(jobs.jira?.token).toBeUndefined();
  });

  it("refuses a use the setting that names the secret can't take, and saves nothing", async () => {
    const asRead = await send(app(), "PUT", "/api/secrets/jira.write", { value: "a-write-token", use: "read" });
    expect(asRead.status).toBe(409);
    expect(await errorOf(asRead)).toBe(
      "Jira: write token needs a secret saved for changing, and jira.write is saved for reading, which the background jobs can open. Save it again for changing, or give it another secret. Nothing was saved.",
    );
    const asWrite = await send(app(), "PUT", "/api/secrets/jira.read", { value: "a-read-token", use: "write" });
    expect(asWrite.status).toBe(409);
    expect(await errorOf(asWrite)).toContain("Jira: read token needs a secret saved for reading");
    expect(await db.select().from(appSecrets)).toEqual([]);
    expect(followed).toEqual([]);
  });

  it("refuses a name that isn't one, without repeating it", async () => {
    const response = await send(app(), "PUT", `/api/secrets/${encodeURIComponent("pasted token with spaces")}`, { value: "x", use: "read" });
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe("A secret's name is letters, digits, dots, dashes and underscores, at most 64, such as jira.read.");
  });

  it("refuses an empty value, a missing use and anything besides the two, without repeating the value", async () => {
    const target = app();
    expect(await errorOf(await send(target, "PUT", "/api/secrets/spare", { value: "   ", use: "read" }))).toBe("That secret isn't valid. value: A secret can't be empty.");
    const noUse = await send(target, "PUT", "/api/secrets/spare", { value: "do-not-repeat-me" });
    expect(noUse.status).toBe(400);
    const extra = await send(target, "PUT", "/api/secrets/spare", { value: "do-not-repeat-me", use: "read", expires: "2027-01-01" });
    expect(extra.status).toBe(400);
    for (const response of [noUse, extra]) expect(await response.text()).not.toContain("do-not-repeat-me");
    expect((await send(target, "PUT", "/api/secrets/spare")).status).toBe(400);
    expect(await db.select().from(appSecrets)).toEqual([]);
  });

  it("says so when the api has no key to seal it with", async () => {
    const response = await send(app({ keys: { settings: keys.settings! } }), "PUT", "/api/secrets/spare", { value: "x", use: "write" });
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe("The secret spare can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.");
  });
});

describe("DELETE /api/secrets/:name", () => {
  it("takes a secret away, and what used it follows", async () => {
    const target = app();
    await send(target, "PUT", "/api/secrets/chat.key", { value: "a-key", use: "read" });
    followed = [];
    const response = await send(target, "DELETE", "/api/secrets/chat.key");
    expect(response.status).toBe(200);
    // Still listed, as not saved: a setting names it.
    expect((await viewOf(response)).secrets.find((secret) => secret.name === "chat.key")).toMatchObject({ saved: false, savedAt: null });
    expect(await db.select().from(appSecrets)).toEqual([]);
    expect(followed).toEqual(["ai"]);
  });

  it("drops one no setting names from the list", async () => {
    const target = app();
    await send(target, "PUT", "/api/secrets/spare", { value: "x", use: "read" });
    expect((await viewOf(await send(target, "DELETE", "/api/secrets/spare"))).secrets.map((secret) => secret.name)).not.toContain("spare");
  });

  it("says there's none when there's none", async () => {
    const response = await send(app(), "DELETE", "/api/secrets/spare");
    expect(response.status).toBe(404);
    expect(await errorOf(response)).toBe("There's no secret spare to remove. Settings, under Secrets, lists the ones that are saved.");
    expect(followed).toEqual([]);
  });
});

describe("settings that name other secrets", () => {
  const uses: SecretUsage[] = [
    { name: "work-jira", id: "jira.readToken", title: "Jira: read token", use: "read" },
    { name: "work-jira", id: "ai.chat.key", title: "Chat model: key", use: "read" },
    { name: "work-jira-apply", id: "jira.writeToken", title: "Jira: write token", use: "write" },
  ];

  it("are listed with the names they use, saved or not, and with every setting that uses each", async () => {
    const { secrets } = await viewOf(await send(routes(uses), "GET", "/api/secrets"));
    expect(secrets).toEqual([
      { name: "work-jira", use: "read", saved: false, savedAt: null, usedBy: [{ id: "jira.readToken", title: "Jira: read token" }, { id: "ai.chat.key", title: "Chat model: key" }] },
      { name: "work-jira-apply", use: "write", saved: false, savedAt: null, usedBy: [{ id: "jira.writeToken", title: "Jira: write token" }] },
    ]);
  });

  it("have everything that uses a secret follow it, each once", async () => {
    expect((await send(routes(uses), "PUT", "/api/secrets/work-jira", { value: "x", use: "read" })).status).toBe(200);
    expect(followed).toEqual(["connections", "ai"]);
  });

  it("hold a secret to the use its setting needs", async () => {
    expect((await send(routes(uses), "PUT", "/api/secrets/work-jira-apply", { value: "x", use: "read" })).status).toBe(409);
    expect((await send(routes(uses), "PUT", "/api/secrets/work-jira-apply", { value: "x", use: "write" })).status).toBe(200);
  });
});
