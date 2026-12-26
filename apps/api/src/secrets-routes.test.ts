/**
 * Settings › Secrets (secrets-routes.ts; PLAN.md milestone 28): the list, saving a secret with the
 * day it runs out, changing only that day, and removing one, with which setting names which
 * secret read from a real settings.jsonc in a folder of this test's own. The values here are
 * words that open nothing, and none may come back in an answer.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { metaSchema, secretsViewSchema, type PlannerEvent, type SettingEffect, type SettingId } from "@planner/core";
import { appSecrets, readToolAccess, saveNamedSecret, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { openSettingsStore, type SettingsStore } from "@planner/settings";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { registerSecretRoutes } from "./secrets-routes";
import { testAppDeps } from "./test-support";

const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
const NOW = new Date("2026-12-11T10:00:00Z");
const jira = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] };

let db: Db;
let close: () => Promise<void>;
let listen: (channel: string, onMessage: (payload: string) => void) => Promise<void>;
let folder: string;
let store: SettingsStore;
/** What was told to follow a secret's change: each time, everything that uses the secret. */
let followed: (readonly SettingEffect[])[];

beforeEach(async () => {
  ({ db, close, listen } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-secrets-routes-"));
  store = await openSettingsStore({ folder, watch: false });
  followed = [];
});
afterEach(async () => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

/** The whole public api, as the app's window reaches it. */
function app(options: { keys?: SettingsKeys } = {}) {
  return createPublicApp({
    ...testAppDeps(db),
    settings: { keys: options.keys ?? keys, sampleData: false, store, changed: async (what) => void followed.push(what) },
  });
}

/** The routes alone, with a clock of the test's and settings handed in. */
function routes(lines: Partial<Record<SettingId, unknown>> = {}) {
  const alone = new Hono();
  const settings = testSettings(lines);
  registerSecretRoutes(alone, { db, keys, values: settings.values, changed: async (what) => void followed.push(what), now: () => NOW });
  return alone;
}

const send = (target: { request: Hono["request"] }, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const viewOf = async (response: Response) => secretsViewSchema.parse(await response.json());
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

describe("GET /api/secrets", () => {
  it("lists the eight a setting names to start with, none of them saved", async () => {
    const view = await viewOf(await send(app(), "GET", "/api/secrets"));
    expect(view.canSave).toEqual({ read: true, write: true });
    expect(view.secrets.map(({ name, use, saved, usedBy }) => [name, use, saved, usedBy.map((by) => by.id).join()])).toEqual([
      ["azure-devops.read", "read", false, "connections.azureDevOps.readToken"],
      ["azure-devops.write", "write", false, "connections.azureDevOps.writeToken"],
      ["github.read", "read", false, "connections.github.readToken"],
      ["github.write", "write", false, "connections.github.writeToken"],
      ["jira.read", "read", false, "connections.jira.readToken"],
      ["jira.write", "write", false, "connections.jira.writeToken"],
      ["chat.key", "read", false, "ai.chat.key"],
      ["embeddings.key", "read", false, "ai.duplicates.embeddingsKey"],
    ]);
  });

  it("shows a saved token as saved, with the day it runs out, and never the token", async () => {
    await saveNamedSecret(db, keys, { name: "jira.read", use: "read", value: "the-read-token", expiresAt: "2027-03-01" }, NOW);
    await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "the-write-token" }, NOW);
    const response = await send(app(), "GET", "/api/secrets");
    const text = await response.clone().text();
    expect(text).not.toContain("the-read-token");
    expect(text).not.toContain("the-write-token");
    const { secrets } = await viewOf(response);
    expect(secrets.filter((secret) => secret.name.startsWith("jira."))).toEqual([
      { name: "jira.read", use: "read", saved: true, savedAt: NOW.toISOString(), expiresAt: "2027-03-01", usedBy: [{ id: "connections.jira.readToken", title: "Jira: read token" }] },
      { name: "jira.write", use: "write", saved: true, savedAt: NOW.toISOString(), expiresAt: null, usedBy: [{ id: "connections.jira.writeToken", title: "Jira: write token" }] },
    ]);
  });

  it("lists a secret under the name a setting in settings.jsonc gives it, in place of the name it had to start with", async () => {
    await store.change({ set: { "connections.jira.readToken": "${secret:work.jira}" } });
    const { secrets } = await viewOf(await send(app(), "GET", "/api/secrets"));
    expect(secrets.map(({ name, usedBy }) => [name, usedBy.map((by) => by.id).join()])).toEqual([
      ["azure-devops.read", "connections.azureDevOps.readToken"],
      ["azure-devops.write", "connections.azureDevOps.writeToken"],
      ["github.read", "connections.github.readToken"],
      ["github.write", "connections.github.writeToken"],
      ["work.jira", "connections.jira.readToken"],
      ["jira.write", "connections.jira.writeToken"],
      ["chat.key", "ai.chat.key"],
      ["embeddings.key", "ai.duplicates.embeddingsKey"],
    ]);
    // Saved under the new name, the connections follow it; the old name is nobody's any more.
    await send(app(), "PUT", "/api/secrets/work.jira", { value: "not-a-token", use: "read" });
    await send(app(), "PUT", "/api/secrets/jira.read", { value: "not-a-token", use: "read" });
    expect(followed).toEqual([["connections"]]);
  });

  it("lists the secrets a kind of terminal names after the settings', and saves one of either use for it", async () => {
    const claude = { name: "Claude Code", image: "docker.io/library/node:22", command: "claude", secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" }, { as: "JIRA_TOKEN", secret: "jira.write" }] };
    await store.change({ set: { "terminals.pods": [claude] } });
    const { secrets } = await viewOf(await send(app(), "GET", "/api/secrets"));
    expect(secrets.map(({ name, use, saved, usedBy }) => [name, use, saved, usedBy.map((by) => by.title).join(", ")])).toEqual([
      ["azure-devops.read", "read", false, "Azure DevOps: read token"],
      ["azure-devops.write", "write", false, "Azure DevOps: write token"],
      ["github.read", "read", false, "GitHub: read token"],
      ["github.write", "write", false, "GitHub: write token"],
      ["jira.read", "read", false, "Jira: read token"],
      ["jira.write", "write", false, "Jira: write token, Terminal: Claude Code"],
      ["chat.key", "read", false, "Chat model: key"],
      ["embeddings.key", "read", false, "Embeddings model: key"],
      ["claude-code.token", "read", false, "Terminal: Claude Code"],
    ]);
    // A kind takes either use: one saved for changing isn't refused for it, and nothing else has to follow.
    const saved = await send(app(), "PUT", "/api/secrets/claude-code.token", { value: "not-a-token", use: "write" });
    expect(saved.status).toBe(200);
    expect((await viewOf(saved)).secrets.find((secret) => secret.name === "claude-code.token")).toMatchObject({ use: "write", saved: true });
    expect(followed).toEqual([]);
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
    await store.change({ set: jira });
    expect((await send(app(), "PUT", "/api/secrets/jira.read", { value: "saved-under-secrets", use: "read" })).status).toBe(200);
    expect((await readToolAccess(db, keys, store.state().values, "read")).connections.map((one) => [one.name, one.token])).toEqual([["jira", "saved-under-secrets"]]);
    // The connections follow, as after a change of the connection's own settings.
    expect(followed).toEqual([["connections"]]);
  });

  it("lets the models follow a key of theirs", async () => {
    await send(app(), "PUT", "/api/secrets/chat.key", { value: "a-key", use: "read" });
    expect(followed).toEqual([["ai"]]);
  });

  it("keeps the day it runs out when I give one, and a secret saved again has the day given then", async () => {
    const target = app();
    const withDay = await viewOf(await send(target, "PUT", "/api/secrets/jira.read", { value: "not-a-token", use: "read", expiresAt: "2027-03-01" }));
    expect(withDay.secrets.find((secret) => secret.name === "jira.read")).toMatchObject({ name: "jira.read", saved: true, expiresAt: "2027-03-01" });
    // A new token has a new day: none given, none kept.
    const again = await viewOf(await send(target, "PUT", "/api/secrets/jira.read", { value: "not-a-token-either", use: "read", expiresAt: "" }));
    expect(again.secrets.find((secret) => secret.name === "jira.read")).toMatchObject({ name: "jira.read", saved: true, expiresAt: null });

    const notADay = await send(target, "PUT", "/api/secrets/spare", { value: "do-not-repeat-me", use: "read", expiresAt: "next week" });
    expect(notADay.status).toBe(400);
    const text = await notADay.text();
    expect(text).toContain("Give the day it runs out as 2027-03-01, or leave it empty.");
    expect(text).not.toContain("do-not-repeat-me");
    expect((await db.select().from(appSecrets)).map((row) => row.name)).toEqual(["jira.read"]);
  });

  it("tells every open window", async () => {
    const events: PlannerEvent[] = [];
    await listen("planner_events", (payload) => events.push(JSON.parse(payload) as PlannerEvent));
    await send(app(), "PUT", "/api/secrets/spare", { value: "x", use: "read" });
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("seals one for changing with the key the background jobs don't have", async () => {
    await store.change({ set: jira });
    const values = store.state().values;
    expect((await send(app(), "PUT", "/api/secrets/jira.write", { value: "to-change-with", use: "write" })).status).toBe(200);
    expect((await db.select().from(appSecrets)).find((row) => row.name === "jira.write")?.key).toBe("write");
    expect((await readToolAccess(db, keys, values, "write")).connections.map((one) => [one.name, one.token])).toEqual([["jira", "to-change-with"]]);
    // What the jobs hold opens no write token.
    const jobs = await readToolAccess(db, { settings: keys.settings! }, values, "write");
    expect(jobs.connections.map((one) => [one.name, one.token])).toEqual([["jira", undefined]]);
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
    const extra = await send(target, "PUT", "/api/secrets/spare", { value: "do-not-repeat-me", use: "read", name: "another" });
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

describe("PUT /api/secrets/:name/expires", () => {
  const day = (target: { request: Hono["request"] }, name: string, body: unknown) => send(target, "PUT", `/api/secrets/${name}/expires`, body);

  it("changes only the day a saved secret runs out: the secret stays as it was sealed, and nothing has to follow", async () => {
    await store.change({ set: jira });
    const target = app();
    await send(target, "PUT", "/api/secrets/jira.read", { value: "not-a-token", use: "read" });
    const [before] = await db.select().from(appSecrets);
    followed = [];
    const events: PlannerEvent[] = [];
    await listen("planner_events", (payload) => events.push(JSON.parse(payload) as PlannerEvent));

    const response = await day(target, "jira.read", { expiresAt: "2027-06-01" });
    expect(response.status).toBe(200);
    expect(await response.clone().text()).not.toContain("not-a-token");
    expect((await viewOf(response)).secrets.find((secret) => secret.name === "jira.read")).toMatchObject({ name: "jira.read", saved: true, expiresAt: "2027-06-01" });
    const [after] = await db.select().from(appSecrets);
    expect(after).toEqual({ ...before, expiresAt: "2027-06-01" });
    // No reader or writer is built from a day, so none is rebuilt; the banner goes by it, and every open window hears.
    expect(followed).toEqual([]);
    expect(metaSchema.parse(await (await send(target, "GET", "/api/meta")).json()).connections.map((one) => [one.name, one.tokenExpiry])).toEqual([["jira", "2027-06-01"]]);
    await expect.poll(() => events).toEqual([{ type: "settings.changed" }]);
  });

  it("takes the day away again when I give none", async () => {
    const target = app();
    await send(target, "PUT", "/api/secrets/spare", { value: "x", use: "read", expiresAt: "2027-06-01" });
    for (const none of [{ expiresAt: "" }, { expiresAt: null }, {}]) {
      await day(target, "spare", { expiresAt: "2027-06-01" });
      const response = await day(target, "spare", none);
      expect(response.status, JSON.stringify(none)).toBe(200);
      expect((await viewOf(response)).secrets.find((secret) => secret.name === "spare")?.expiresAt, JSON.stringify(none)).toBeNull();
    }
  });

  it("says there's no secret to give a day when none is saved under the name, though a setting names it", async () => {
    const response = await day(app(), "jira.read", { expiresAt: "2027-06-01" });
    expect(response.status).toBe(404);
    expect(await errorOf(response)).toBe("There's no secret jira.read saved, so there's no day to give it. Save the secret first, in Settings, under Secrets.");
    expect(await db.select().from(appSecrets)).toEqual([]);
  });

  it("takes a day and nothing else: no value, no use, and no name that isn't one", async () => {
    const target = app();
    await send(target, "PUT", "/api/secrets/spare", { value: "x", use: "read", expiresAt: "2027-06-01" });
    const [before] = await db.select().from(appSecrets);
    expect((await day(target, "spare", { expiresAt: "1 March" })).status).toBe(400);
    const withValue = await day(target, "spare", { expiresAt: "2027-07-01", value: "do-not-repeat-me", use: "write" });
    expect(withValue.status).toBe(400);
    expect(await withValue.text()).not.toContain("do-not-repeat-me");
    expect((await send(target, "PUT", "/api/secrets/spare/expires")).status).toBe(400);
    const badName = await day(target, encodeURIComponent("pasted token with spaces"), { expiresAt: "2027-07-01" });
    expect(badName.status).toBe(400);
    expect(await errorOf(badName)).toBe("A secret's name is letters, digits, dots, dashes and underscores, at most 64, such as jira.read.");
    expect(await db.select().from(appSecrets)).toEqual([before]);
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
    expect(followed).toEqual([["ai"]]);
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
  const lines = { "connections.jira.readToken": "${secret:work-jira}", "ai.chat.key": "${secret:work-jira}", "connections.jira.writeToken": "${secret:work-jira-apply}" } satisfies Partial<Record<SettingId, unknown>>;

  it("are listed with the names they use, saved or not, and with every setting that uses each", async () => {
    const { secrets } = await viewOf(await send(routes(lines), "GET", "/api/secrets"));
    expect(secrets.filter((secret) => secret.name.startsWith("work-jira"))).toEqual([
      { name: "work-jira", use: "read", saved: false, savedAt: null, expiresAt: null, usedBy: [{ id: "connections.jira.readToken", title: "Jira: read token" }, { id: "ai.chat.key", title: "Chat model: key" }] },
      { name: "work-jira-apply", use: "write", saved: false, savedAt: null, expiresAt: null, usedBy: [{ id: "connections.jira.writeToken", title: "Jira: write token" }] },
    ]);
    // The names those settings had to start with are no longer listed: nothing uses them, and nothing is saved under them.
    expect(secrets.map((secret) => secret.name)).toEqual(["azure-devops.read", "azure-devops.write", "github.read", "github.write", "work-jira", "work-jira-apply", "embeddings.key"]);
  });

  it("have everything that uses a secret follow it, each once and told together", async () => {
    expect((await send(routes(lines), "PUT", "/api/secrets/work-jira", { value: "x", use: "read" })).status).toBe(200);
    expect(followed).toEqual([["connections", "ai"]]);
  });

  it("hold a secret to the use its setting needs", async () => {
    expect((await send(routes(lines), "PUT", "/api/secrets/work-jira-apply", { value: "x", use: "read" })).status).toBe(409);
    expect((await send(routes(lines), "PUT", "/api/secrets/work-jira-apply", { value: "x", use: "write" })).status).toBe(200);
  });

  it("say what's wrong when one secret is named by a setting that reads and by one that changes", async () => {
    const both = routes({ "connections.jira.readToken": "${secret:one-for-all}", "connections.jira.writeToken": "${secret:one-for-all}" });
    const { secrets } = await viewOf(await send(both, "GET", "/api/secrets"));
    expect(secrets.find((secret) => secret.name === "one-for-all")).toMatchObject({ name: "one-for-all", saved: false, problem: "one-for-all is named by a setting that reads and by one that changes. A secret is for one of the two: give each its own." });
    // Whichever use it's saved for, one of the two settings can't take it.
    expect((await send(both, "PUT", "/api/secrets/one-for-all", { value: "x", use: "read" })).status).toBe(409);
    expect((await send(both, "PUT", "/api/secrets/one-for-all", { value: "x", use: "write" })).status).toBe(409);
    expect(await db.select().from(appSecrets)).toEqual([]);
  });
});
