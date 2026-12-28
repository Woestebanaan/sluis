/**
 * The desktop app's backend as one process (desktop.ts; PLAN.md milestones 25 to 28), started on
 * folders of this test's own: the app behind this run's key, the jobs in the same process, the
 * settings as lines of the folder's settings.jsonc, changed in the window or in the file itself,
 * and Settings' Reset. No tool is reached: a tool is either the sample data's pretend one, or
 * connected without a read token, and every token here is a word that opens nothing.
 */
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_SETTINGS, FIELD_AGENTS, RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE, readSettings, SETTINGS_FILE_SHAPE, settingsFileOf, type ItemDetail, type JobsOverview, type MemoriesView, type Meta, type SecretsView, type SettingsView, type SkillsView, type VariablesView } from "@planner/core";
import { listSecrets, readToolAccess } from "@planner/db";
import { readSettingsText } from "@planner/settings";
import { metrics, trace } from "@planner/telemetry";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDesktop, type DesktopOptions, type RunningDesktop } from "./desktop";
import { settingsKey } from "./folder";
import { KEY_NAME, keyCookie } from "./key";

const scratch = mkdtempSync(path.join(tmpdir(), "sluis-desktop-"));
const webRoot = path.join(scratch, "web");
mkdirSync(path.join(webRoot, "assets"), { recursive: true });
writeFileSync(path.join(webRoot, "index.html"), "<!doctype html><title>sluis</title>");
writeFileSync(path.join(webRoot, "assets", "app-1a2b.js"), "console.log('sluis')");

const telemetry = { tracer: trace.getTracer("test"), meter: metrics.getMeter("test") };
/** Any free ports, no agent's process, and a web build of two files. */
const options = (folder: string, env: Record<string, string> = {}): DesktopOptions => ({
  folder: path.join(scratch, folder),
  port: 0,
  internalPort: 0,
  webRoot,
  timeZone: "Europe/Amsterdam",
  env,
  telemetry,
  notificationWaitMs: 1_000,
});

/** A request as this app's own window sends it: with the cookie that carries this run's key. */
const ask = (desktop: RunningDesktop, route: string, init: RequestInit = {}) =>
  fetch(desktop.url + route, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), cookie: keyCookie(desktop.key) } });
const json = async <T>(desktop: RunningDesktop, route: string, init?: RequestInit): Promise<T> => (await ask(desktop, route, init)).json() as Promise<T>;
/** The connections the app can change, by name, as its meta tells them. */
const writable = async (desktop: RunningDesktop) => (await json<Meta>(desktop, "/api/meta")).connections.filter((one) => one.writable).map((one) => one.name);
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const put = (body: unknown): RequestInit => ({ ...post(body), method: "PUT" });
const patch = (body: unknown): RequestInit => ({ ...post(body), method: "PATCH" });
/** A change of the settings as the window makes it: lines to write, by id, and ids to take out. */
const change = (desktop: RunningDesktop, body: { set?: Record<string, unknown>; reset?: string[] }) => ask(desktop, "/api/settings", patch(body));
const settingsOf = (desktop: RunningDesktop) => json<SettingsView>(desktop, "/api/settings");
/** A secret saved as Settings › Secrets saves it. The value is a word that opens nothing. */
const saveSecret = (desktop: RunningDesktop, name: string, use: "read" | "write", value = "not-a-real-token") => ask(desktop, `/api/secrets/${name}`, put({ value, use }));
/** Turns AI on, as setting a chat model does: the chats, the memories and the skills aren't answered without one (CLAUDE.md, hard rule 10). Nothing listens at the address. */
const CHAT_MODEL = { "ai.chat.address": "http://127.0.0.1:9/v1", "ai.chat.model": "a-model" };
const turnAiOn = async (desktop: RunningDesktop) => expect((await change(desktop, { set: CHAT_MODEL })).status).toBe(200);
const settingsFile = (folder: string) => path.join(folder, "settings.jsonc");
/** The lines settings.jsonc holds, each by its id though a connection's is inside the list of connections, without the one that names its schema. Nothing while there's no file. */
function linesIn(folder: string): Record<string, unknown> {
  if (!existsSync(settingsFile(folder))) return {};
  const { $schema: _schema, ...lines } = readSettingsText(readFileSync(settingsFile(folder), "utf8"), undefined, SETTINGS_FILE_SHAPE).values;
  return lines;
}
/** Writes settings.jsonc as an editor would: outside the app's window, while sluis runs, each line where the file has it. */
const writeByHand = (folder: string, lines: Record<string, unknown>) => writeFileSync(settingsFile(folder), `${JSON.stringify({ $schema: "./settings.schema.json", ...settingsFileOf(lines) }, null, 2)}\n`);
const until = async (what: string, check: () => Promise<boolean>, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Waited ${timeoutMs} ms for ${what}.`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
/** The status of a GET that names `host`, as a browser sent to this address under another name would. fetch won't send a Host of my choosing. */
const statusAs = (desktop: RunningDesktop, route: string, host: string) =>
  new Promise<number>((resolve, reject) => {
    const { hostname, port } = new URL(desktop.url);
    request({ hostname, port, path: route, headers: { host, cookie: keyCookie(desktop.key) } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    })
      .on("error", reject)
      .end();
  });
const itemCount = async (desktop: RunningDesktop) => (await json<{ total: number }>(desktop, "/api/list", post({}))).total;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("sluis as one process on sample data", () => {
  let desktop: RunningDesktop;
  beforeAll(async () => {
    desktop = await startDesktop(options("sample", { CONNECTORS_MODE: "fixtures" }));
  }, 60_000);
  afterAll(() => desktop?.stop());

  it("listens on 127.0.0.1 and reads the sample data in by itself: the worker's jobs run in this process, on the folder's database", async () => {
    expect(desktop.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const fullSync = async () => (await json<{ jobs: { key: string; last?: { outcome: string; summary?: string } }[] }>(desktop, "/api/jobs")).jobs.find((job) => job.key === "full")?.last;
    // The run is recorded a moment after its items are stored.
    await until("the first full sync", async () => (await fullSync()) !== undefined);
    expect(await fullSync()).toMatchObject({ outcome: "succeeded", summary: expect.stringMatching(/^Read 11/) });
    expect(await itemCount(desktop)).toBeGreaterThanOrEqual(10);
  });

  it("tells an open page when a sync finished: NOTIFY in the folder's database reaches /api/events", async () => {
    const stream = await ask(desktop, "/api/events");
    const reader = stream.body!.getReader();
    let seen = "";
    const read = (async () => {
      while (!seen.includes("sync.finished")) {
        const { value, done } = await reader.read();
        if (done) break;
        seen += new TextDecoder().decode(value);
      }
    })();
    expect((await ask(desktop, "/api/sync", post({}))).status).toBe(202);
    await Promise.race([read, new Promise((_, reject) => setTimeout(() => reject(new Error(`No sync.finished within 15 s. Seen: ${seen}`)), 15_000))]);
    await reader.cancel();
    expect(seen).toContain('"type":"sync.finished"');
  });

  it("hands its shell what the notify job shows, once, behind this run's key (M27, step 8)", async () => {
    type Answer = { notifications: { seq: number; title: string; body: string; open: unknown }[]; next: number };
    const { next: start } = await json<Answer>(desktop, "/api/notifications?after=0");
    // The test goes the way every notification goes: a notify job, which the worker in this process runs.
    expect((await ask(desktop, "/api/settings/notifications/test", { method: "POST" })).status).toBe(202);
    let answer: Answer = { notifications: [], next: start };
    await until("the test notification", async () => {
      answer = await json<Answer>(desktop, `/api/notifications?after=${start}`);
      return answer.notifications.length > 0;
    });
    expect(answer.notifications).toEqual([{ seq: start + 1, title: expect.stringMatching(/sluis/), body: expect.any(String), open: { to: "app" } }]);
    expect(answer.next).toBe(start + 1);
    // Asked after it, there's nothing new: the question waits, then says so.
    const waited = Date.now();
    expect(await json<Answer>(desktop, `/api/notifications?after=${answer.next}`)).toEqual({ notifications: [], next: start + 1 });
    expect(Date.now() - waited).toBeGreaterThanOrEqual(900);
  });

  it("serves the web build: the page for any address of the app, assets kept, and no page for a missing asset or route", async () => {
    const page = await ask(desktop, "/views/board");
    expect([page.status, page.headers.get("cache-control")]).toEqual([200, "no-cache"]);
    expect(await page.text()).toContain("<title>sluis</title>");
    const asset = await ask(desktop, "/assets/app-1a2b.js");
    expect([asset.status, asset.headers.get("cache-control")]).toEqual([200, "public, max-age=31536000, immutable"]);
    expect((await ask(desktop, "/assets/gone.js")).status).toBe(404);
    expect((await ask(desktop, "/sw.js")).status).toBe(404);
    const missing = await ask(desktop, "/api/no-such-route");
    expect([missing.status, missing.headers.get("content-type")]).toEqual([404, "application/json"]);
  });

  it("answers only to its own name, and refuses a change another site started", async () => {
    const port = new URL(desktop.url).port;
    expect(await statusAs(desktop, "/api/meta", `evil.example:${port}`)).toBe(421);
    expect(await statusAs(desktop, "/api/meta", "127.0.0.1:1")).toBe(421);
    expect(await statusAs(desktop, "/api/meta", `localhost:${port}`)).toBe(200);
    expect(await statusAs(desktop, "/api/meta", `127.0.0.1:${port}`)).toBe(200);
    const forged = await ask(desktop, "/api/sync", { ...post({}), headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" } });
    expect(forged.status).toBe(403);
  });

  it("keeps the agent's port behind a token made at this start, and says so when no agent runs", async () => {
    expect((await fetch(`${desktop.internalUrl}/internal/meta`)).status).toBe(401);
    const chat = await ask(desktop, "/agent/chat", post({}));
    expect(chat.status).toBe(503);
    expect(await chat.json()).toEqual({ error: expect.stringMatching(/agent isn't running here/) });
  });

  it("answers no other program on this machine: the api, the chat and the page need this run's key, and the web build's files don't", async () => {
    for (const route of ["/api/meta", "/api/events", "/api/notifications", "/agent/chat", "/agent/mcp"]) {
      const refused = await fetch(desktop.url + route);
      expect([route, refused.status, refused.headers.get("cache-control")]).toEqual([route, 401, "no-store"]);
      expect(await refused.json()).toEqual({ error: expect.stringMatching(/doesn't carry this run's key/) });
    }
    expect((await fetch(`${desktop.url}/api/sync`, post({}))).status).toBe(401);
    // The routes that change a tool most of all: only this app's window applies anything.
    for (const route of ["/api/edits", "/api/drafts/apply", "/api/drafts/x/discard", "/api/changes/x/revert"]) {
      expect([route, (await fetch(desktop.url + route, post({}))).status]).toEqual([route, 401]);
    }
    expect((await fetch(`${desktop.url}/api/meta`, { headers: { cookie: `${KEY_NAME}=${"x".repeat(43)}` } })).status).toBe(401);
    // A key in an api route's address opens nothing: only the cookie does.
    expect((await fetch(`${desktop.url}/api/meta?${KEY_NAME}=${desktop.key}`)).status).toBe(401);

    for (const route of ["/", "/views/board", "/index.html"]) {
      const page = await fetch(desktop.url + route);
      expect([route, page.status, page.headers.get("content-type")]).toEqual([route, 401, "text/html; charset=UTF-8"]);
      expect(await page.text()).toMatch(/only answers its own window/);
    }
    // The web build's own files, which a browser may fetch without cookies, hold nothing of mine.
    expect((await fetch(`${desktop.url}/assets/app-1a2b.js`)).status).toBe(200);
    expect((await fetch(`${desktop.url}/assets/gone.js`)).status).toBe(404);
  });

  it("opens with the address that carries the key: it sets a cookie no script reads, and goes on without the key", async () => {
    expect(desktop.openUrl).toBe(`${desktop.url}/?${KEY_NAME}=${desktop.key}`);
    expect(desktop.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const opened = await fetch(`${desktop.url}/views/board?filter=mine&${KEY_NAME}=${desktop.key}`, { redirect: "manual" });
    expect([opened.status, opened.headers.get("location"), opened.headers.get("referrer-policy")]).toEqual([303, "/views/board?filter=mine", "no-referrer"]);
    expect(opened.headers.get("set-cookie")).toBe(`${KEY_NAME}=${desktop.key}; Path=/; HttpOnly; SameSite=Strict`);
    const cookie = opened.headers.get("set-cookie")!.split(";")[0]!;
    expect((await fetch(`${desktop.url}/views/board?filter=mine`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch(`${desktop.url}/api/meta`, { headers: { cookie } })).status).toBe(200);

    const wrong = await fetch(`${desktop.url}/?${KEY_NAME}=${"x".repeat(43)}`, { redirect: "manual" });
    expect([wrong.status, wrong.headers.get("set-cookie")]).toEqual([401, null]);
  });

  it("applies a change from its own window: an edit goes to the pretend tool, and the item is read again", async () => {
    const id = "jira:jira/SHOP-14";
    await until("the sample items", async () => (await ask(desktop, `/api/items/${encodeURIComponent(id)}`)).status === 200);
    const before = await json<ItemDetail>(desktop, `/api/items/${encodeURIComponent(id)}`);
    const title = `${before.item.title}, as the desktop changed it`;
    const edit = { op: { kind: "update", itemId: id, fields: { title } }, baseRevision: before.item.source.revision };

    // Another site, in a browser that holds this run's cookie, is still refused.
    const forged = await ask(desktop, "/api/edits", { ...post(edit), headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" } });
    expect(forged.status).toBe(403);
    expect((await json<ItemDetail>(desktop, `/api/items/${encodeURIComponent(id)}`)).item.title).toBe(before.item.title);

    const { result } = await json<{ result: { status: string; error?: string } }>(desktop, "/api/edits", post(edit));
    expect(result).toMatchObject({ status: "applied", system: "jira" });
    const after = await json<ItemDetail>(desktop, `/api/items/${encodeURIComponent(id)}`);
    expect(after.item.title).toBe(title);
    expect(after.item.source.revision).not.toBe(before.item.source.revision);
    expect(await writable(desktop)).toEqual(["jira", "azureDevOps"]);
  });

  it("refuses a second sluis on the same folder, and has everything still there after a restart", async () => {
    await expect(startDesktop(options("sample", { CONNECTORS_MODE: "fixtures" }))).rejects.toThrow(/already running/);
    const before = await itemCount(desktop);
    await desktop.stop();
    const earlier = desktop.key;
    desktop = await startDesktop(options("sample", { CONNECTORS_MODE: "fixtures" }));
    // A new key at every start: the one before opens nothing.
    expect(desktop.key).not.toBe(earlier);
    expect((await fetch(`${desktop.url}/api/meta`, { headers: { cookie: keyCookie(earlier) } })).status).toBe(401);
    // At once: nothing is read again before this answers.
    expect(await itemCount(desktop)).toBe(before);
    const { jobs } = await json<{ jobs: { key: string; last?: { outcome: string } }[] }>(desktop, "/api/jobs");
    expect(jobs.find((job) => job.key === "full")?.last?.outcome).toBe("succeeded");
  }, 60_000);
});

describe("sluis as one process, connected to nothing yet", () => {
  let desktop: RunningDesktop;
  beforeAll(async () => {
    desktop = await startDesktop(options("live"));
  }, 60_000);
  afterAll(() => desktop?.stop());

  it("uses the key the shell that started it made, so the shell can open its window with it", async () => {
    const key = "a-key-the-shell-made-0123456789-abcdef";
    const given = await startDesktop({ ...options("given"), key });
    try {
      expect([given.key, given.openUrl]).toEqual([key, `${given.url}/?${KEY_NAME}=${key}`]);
      expect((await fetch(`${given.url}/api/meta`, { headers: { cookie: keyCookie(key) } })).status).toBe(200);
      expect((await fetch(`${given.url}/api/meta`)).status).toBe(401);
    } finally {
      await given.stop();
    }
  }, 60_000);

  it("keeps two keys in its folder, each readable by me only, and the same ones at the next start", async () => {
    const folder = options("live").folder;
    const keys = ["settings.key", "write.key"].map((name) => readFileSync(path.join(folder, name), "utf8").trim());
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[1]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[0]).not.toBe(keys[1]);
    for (const name of ["settings.key", "write.key"]) expect([name, statSync(path.join(folder, name)).mode & 0o777]).toEqual([name, 0o600]);

    const again = await startDesktop(options("kept"));
    const first = readFileSync(path.join(options("kept").folder, "write.key"), "utf8");
    await again.stop();
    const second = await startDesktop(options("kept"));
    await second.stop();
    expect(readFileSync(path.join(options("kept").folder, "write.key"), "utf8")).toBe(first);
  }, 60_000);

  it("won't start on a write key that is the settings key: the jobs would hold what opens a write token", async () => {
    const folder = options("same-keys").folder;
    mkdirSync(folder, { recursive: true });
    const key = "ab".repeat(32);
    writeFileSync(path.join(folder, "settings.key"), key);
    writeFileSync(path.join(folder, "write.key"), key);
    await expect(startDesktop(options("same-keys"))).rejects.toThrow(/write\.key holds the same key as settings\.key/);
    // And the folder is given back: nothing of the failed start holds it.
    writeFileSync(path.join(folder, "write.key"), "cd".repeat(32));
    await (await startDesktop(options("same-keys"))).stop();
  }, 60_000);

  it("changes a tool once it has a write token and the tool's fields, and no job can open that token", async () => {
    const folder = options("live").folder;
    expect(await writable(desktop)).toEqual([]);
    expect((await json<SecretsView>(desktop, "/api/secrets")).canSave).toEqual({ read: true, write: true });

    // A write token and no read token, so no job has anything to read with: this test calls no tool.
    expect((await change(desktop, { set: { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } })).status).toBe(200);
    const saved = await saveSecret(desktop, "azure-devops.write", "write");
    expect(saved.status).toBe(200);
    expect(JSON.stringify(await saved.json())).not.toContain("not-a-real-token");
    // The token alone isn't enough: a writer needs the tool's fields.
    expect(await writable(desktop)).not.toContain("azureDevOps");

    // The answer to a change waits for the writers, so the very next question already has them.
    const mapped = await change(desktop, { set: { "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"] } });
    expect(mapped.status).toBe(200);
    expect(await writable(desktop)).toEqual(["azureDevOps"]);
    // Neither the token nor a key is in the file: only the lines I set.
    expect(readFileSync(settingsFile(folder), "utf8")).not.toMatch(/not-a-real-token/);
    expect(linesIn(folder)).toEqual({ "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"], "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"] });

    // What the jobs and the agent's port are handed is the first key alone, which doesn't open it.
    const values = readSettings({ file: linesIn(folder) }).values;
    const forJobs = await readToolAccess(desktop.db, { settings: settingsKey(folder) }, values, "write");
    // The connection with where it is and its own mapping, and no token.
    expect(forJobs.connections).toMatchObject([{ name: "azureDevOps", title: "Azure DevOps", tool: "azure-devops", org: "example", projects: ["Phoenix"] }]);
    expect(forJobs.connections.map((one) => one.token)).toEqual([undefined]);
    expect(forJobs.problems[0]).toMatch(/Azure DevOps's write token is saved, but this part of sluis has no key to open it/);

    // The secret taken away again, and so is the writer; then every line of the connection, the one that says its tool too, as Remove connection does.
    expect((await ask(desktop, "/api/secrets/azure-devops.write", { method: "DELETE" })).status).toBe(200);
    expect(await writable(desktop)).toEqual([]);
    expect((await change(desktop, { reset: ["connections.azureDevOps.tool", "connections.azureDevOps.organization", "connections.azureDevOps.projects", "mapping.azureDevOps.storyPointsField"] })).status).toBe(200);
    expect(linesIn(folder)).toEqual({});
  });

  it("can't be told a setting or handed a secret through the agent's port, even with this run's key", async () => {
    const before = await settingsOf(desktop);
    const carrying = { "content-type": "application/json", cookie: keyCookie(desktop.key), authorization: `Bearer ${desktop.key}` };
    const tries: [string, string, unknown?][] = [
      ["GET", "/api/settings"],
      ["PATCH", "/api/settings", { set: { "ai.duplicates.enabled": true } }],
      ["POST", "/api/settings/confirm", { lines: { "connections.jira.address": "https://example.atlassian.net" } }],
      ["GET", "/api/secrets"],
      ["PUT", "/api/secrets/jira.write", { value: "not-a-real-token", use: "write" }],
      ["DELETE", "/api/secrets/jira.write"],
      ["POST", "/api/reset", { kind: "factory" }],
    ];
    for (const [method, route, body] of tries) {
      const response = await fetch(desktop.internalUrl + route, { method, headers: carrying, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      expect([method, route, response.status]).toEqual([method, route, 401]);
    }
    const after = await settingsOf(desktop);
    expect(after.values).toEqual(before.values);
    expect(await listSecrets(desktop.db)).toEqual([]);
  });
});

describe("the settings are lines of settings.jsonc in the data folder", () => {
  const jobsOf = (desktop: RunningDesktop) => json<JobsOverview>(desktop, "/api/jobs");

  it("keeps a setting changed in the window in the folder's file, where the next start reads it", async () => {
    const folder = options("settings-kept").folder;
    let desktop = await startDesktop(options("settings-kept"));
    try {
      // A new folder: the schema for an editor is there, and no file that only says nothing differs.
      expect(existsSync(path.join(folder, "settings.schema.json"))).toBe(true);
      expect(existsSync(settingsFile(folder))).toBe(false);
      const fresh = await settingsOf(desktop);
      expect([fresh.file, fresh.problems, fresh.held]).toEqual([settingsFile(folder), [], {}]);

      const changed = await change(desktop, { set: { "planning.days": "working", "jobs.syncChanges.everyMinutes": 10, "ai.duplicates.enabled": true } });
      expect(changed.status).toBe(200);
      expect(linesIn(folder)).toEqual({ "planning.days": "working", "jobs.syncChanges.everyMinutes": 10, "ai.duplicates.enabled": true });
      // The whole app goes by it at once: the jobs' times, and what meta says.
      expect((await jobsOf(desktop)).schedules.poll).toEqual({ on: true, everyMinutes: 10 });
      expect((await json<Meta>(desktop, "/api/meta")).duplicates).toBe(true);
      // A value the check refuses writes nothing, and says under which setting.
      const refused = await change(desktop, { set: { "jobs.fullSync.at": "25:00", "planning.days": "calendar" } });
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { fields: Record<string, string> }).fields).toEqual({ "jobs.fullSync.at": "Give a time as HH:MM, such as 03:17." });
      expect(linesIn(folder)["planning.days"]).toBe("working");
    } finally {
      await desktop.stop();
    }

    desktop = await startDesktop(options("settings-kept"));
    try {
      const view = await settingsOf(desktop);
      expect(view.values).toMatchObject({ "planning.days": "working", "jobs.syncChanges.everyMinutes": 10, "ai.duplicates.enabled": true });
      expect(view.from).toMatchObject({ "planning.days": "file", "jobs.syncChanges.everyMinutes": "file", "jobs.fullSync.at": "default" });
      expect((await jobsOf(desktop)).schedules.poll).toEqual({ on: true, everyMinutes: 10 });
      // Taken out in the window, the line leaves the file.
      expect((await change(desktop, { reset: ["planning.days", "jobs.syncChanges.everyMinutes"] })).status).toBe(200);
      expect(linesIn(folder)).toEqual({ "ai.duplicates.enabled": true });
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("follows a line I write in the file myself while it runs, and says where a mistake is without losing what it read", async () => {
    const folder = options("settings-by-hand").folder;
    const desktop = await startDesktop(options("settings-by-hand"));
    try {
      writeByHand(folder, { "jobs.syncChanges.everyMinutes": 15, "ai.duplicates.enabled": true, "notifications.commentPreview": true });
      await until("the file's lines to count", async () => (await settingsOf(desktop)).values["jobs.syncChanges.everyMinutes"] === 15);
      const view = await settingsOf(desktop);
      expect(view.values).toMatchObject({ "ai.duplicates.enabled": true, "notifications.commentPreview": true });
      // Nothing of these decides where a token goes, so none of them waits for me.
      expect([view.held, view.problems]).toEqual([{}, []]);
      expect((await jobsOf(desktop)).schedules.poll).toEqual({ on: true, everyMinutes: 15 });
      expect((await json<Meta>(desktop, "/api/meta")).duplicates).toBe(true);

      // A file that doesn't read: what was read before stays in use, and the page hears where it went wrong.
      writeFileSync(settingsFile(folder), '{ "jobs.syncChanges.everyMinutes": 30,, }');
      await until("the mistake to be told", async () => (await settingsOf(desktop)).problems.length > 0);
      const broken = await settingsOf(desktop);
      expect(broken.problems[0]).toMatchObject({ kind: "syntax" });
      expect(broken.values["jobs.syncChanges.everyMinutes"]).toBe(15);
      // And the window doesn't write over it.
      const refused = await change(desktop, { set: { "planning.days": "working" } });
      expect(refused.status).toBe(409);
      expect(readFileSync(settingsFile(folder), "utf8")).toBe('{ "jobs.syncChanges.everyMinutes": 30,, }');

      // Fixed by hand, with a token where a secret's name belongs: that line is refused, and the token isn't repeated.
      writeByHand(folder, { "jobs.syncChanges.everyMinutes": 30, "connections.jira.readToken": "not-a-real-token-0123456789" });
      await until("the fixed file to count", async () => (await settingsOf(desktop)).values["jobs.syncChanges.everyMinutes"] === 30);
      const answer = await (await ask(desktop, "/api/settings")).text();
      expect(answer).not.toContain("not-a-real-token-0123456789");
      const fixed = JSON.parse(answer) as SettingsView;
      expect(fixed.values["connections.jira.readToken"]).toBe("${secret:jira.read}");
      expect(fixed.problems.map((problem) => problem.id)).toEqual(["connections.jira.readToken"]);
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("holds a line that decides where a token goes until I say yes in the window, and remembers the yes", async () => {
    const folder = options("settings-held").folder;
    const connection = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] };
    let desktop = await startDesktop(options("settings-held"));
    try {
      // No token is saved in this test, so the connection it makes is never read: no tool is called.
      writeByHand(folder, connection);
      await until("the held line to show", async () => Object.keys((await settingsOf(desktop)).held).length > 0);
      const waiting = await settingsOf(desktop);
      expect(waiting.held).toEqual({ "connections.jira.address": "https://example.atlassian.net" });
      expect(waiting.values["connections.jira.address"]).toBeUndefined();
      // The lines beside it count as written.
      expect(waiting.values).toMatchObject({ "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] });
      expect(waiting.problems).toEqual([expect.objectContaining({ kind: "held", id: "connections.jira.address" })]);

      // A yes to another address than the one the file holds is no yes to the file's.
      const stale = await ask(desktop, "/api/settings/confirm", post({ lines: { "connections.jira.address": "https://elsewhere.example.net" } }));
      expect(stale.status).toBe(409);
      expect((await settingsOf(desktop)).held).toEqual({ "connections.jira.address": "https://example.atlassian.net" });

      // The yes says what the page showed: the held lines as it got them.
      const yes = await ask(desktop, "/api/settings/confirm", post({ lines: waiting.held }));
      expect(yes.status).toBe(200);
      const used = (await yes.json()) as SettingsView;
      expect([used.held, used.problems, used.values["connections.jira.address"]]).toEqual([{}, [], "https://example.atlassian.net"]);
      // The yes isn't a line of the file: it's as I wrote it.
      expect(linesIn(folder)).toEqual(connection);
    } finally {
      await desktop.stop();
    }

    // The same file at the next start needs no second yes; another address written meanwhile does.
    desktop = await startDesktop(options("settings-held"));
    try {
      const again = await settingsOf(desktop);
      expect([again.held, again.values["connections.jira.address"]]).toEqual([{}, "https://example.atlassian.net"]);
      writeByHand(folder, { ...connection, "connections.jira.address": "https://elsewhere.example.net" });
      await until("the changed line to be held", async () => Object.keys((await settingsOf(desktop)).held).length > 0);
      const changed = await settingsOf(desktop);
      expect(changed.held).toEqual({ "connections.jira.address": "https://elsewhere.example.net" });
      // What I said yes to before stays in use meanwhile.
      expect(changed.values["connections.jira.address"]).toBe("https://example.atlassian.net");
    } finally {
      await desktop.stop();
    }
  }, 60_000);
});

describe("Settings' Reset: sluis starts again without what was picked", () => {
  const question = { id: "m-1", role: "user", parts: [{ type: "text", content: "Which items are blocked?" }], metadata: { screen: { page: "board" } } };
  const chats = async (desktop: RunningDesktop) => (await json<{ chats: unknown[] }>(desktop, "/api/chats")).chats.length;
  const keysIn = (folder: string) => ["settings.key", "write.key"].map((name) => readFileSync(path.join(folder, name), "utf8").trim());
  /** Asks for a reset, and waits until the next run answers: on the same address, to the same key. */
  const reset = async (desktop: RunningDesktop, request: unknown) => {
    const { run } = await json<{ run: string }>(desktop, "/api/reset");
    const asked = await ask(desktop, "/api/reset", post(request));
    expect([asked.status, await asked.json()]).toEqual([202, { run }]);
    await until(
      "sluis to start again",
      async () => {
        const answer = await ask(desktop, "/api/reset").catch(() => undefined);
        return answer?.ok === true && ((await answer.json()) as { run: string }).run !== run;
      },
      60_000,
    );
    expect(desktop.run).not.toBe(run);
  };

  it("empties the chosen parts on sample data, keeps the rest, and reads the work items in again while a tool is connected", async () => {
    let desktop = await startDesktop(options("reset-parts", { CONNECTORS_MODE: "fixtures" }));
    try {
      await until("the first full sync", async () => (await itemCount(desktop)) >= 10);
      await turnAiOn(desktop);
      expect((await ask(desktop, "/api/chats/before-reset", put({ title: "Which items are blocked?", messages: [question] }))).status).toBe(200);
      expect(await chats(desktop)).toBe(1);
      const { url, key } = desktop;
      const fullSyncs = async () => (await json<{ jobs: { key: string; last?: { startedAt: string } }[] }>(desktop, "/api/jobs")).jobs.find((job) => job.key === "full")?.last?.startedAt;
      const firstSync = await fullSyncs();

      await reset(desktop, { kind: "parts", parts: ["chats", "items"] });
      // The same window carries on: the same address, and the cookie of the same key.
      expect([desktop.url, desktop.key]).toEqual([url, key]);
      expect(await chats(desktop)).toBe(0);
      // Still connected to the pretend tools, so the new run reads everything again by itself.
      await until("the full sync after the reset", async () => (await fullSyncs()) !== firstSync && (await itemCount(desktop)) >= 10);
    } finally {
      await desktop.stop();
    }
    // And it gives the folder back at the end, as any run does.
    desktop = await startDesktop(options("reset-parts", { CONNECTORS_MODE: "fixtures" }));
    await desktop.stop();
  }, 120_000);

  it("says which version opened the folder before this start, for What's new, and still says it after a reset", async () => {
    const folder = options("version").folder;
    let desktop = await startDesktop(options("version"));
    const { version } = await json<{ version: string; lastOpenedBy?: string }>(desktop, "/api/version");
    try {
      // A first start: nothing came before it.
      expect(await json(desktop, "/api/version")).toEqual({ version });
    } finally {
      await desktop.stop();
    }
    // As if an older sluis had opened it last: the folder says so (folder.ts, version.json).
    const file = path.join(folder, "version.json");
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, "utf8")) as object), version: "0.55.0" }));
    desktop = await startDesktop(options("version"));
    try {
      expect(await json(desktop, "/api/version")).toEqual({ version, lastOpenedBy: "0.55.0" });
      // The folder now says this version opened it, and the run after a reset reads it again.
      expect((JSON.parse(readFileSync(file, "utf8")) as { version: string }).version).toBe(version);
      await reset(desktop, { kind: "parts", parts: ["chats"] });
      expect(await json(desktop, "/api/version")).toEqual({ version, lastOpenedBy: "0.55.0" });
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("takes one reset at a time, and refuses one it doesn't know", async () => {
    const desktop = await startDesktop(options("reset-once"));
    try {
      expect((await ask(desktop, "/api/reset", post({ kind: "parts", parts: ["keys"] }))).status).toBe(400);
      expect((await ask(desktop, "/api/reset", post({ kind: "parts", parts: ["chats"] }))).status).toBe(202);
      const again = await ask(desktop, "/api/reset", post({ kind: "factory" }));
      expect(again.status).toBe(409);
    } finally {
      // Stopping waits for the reset under way, and no run is left behind.
      await desktop.stop();
    }
    await expect(fetch(`${desktop.url}/api/reset`)).rejects.toThrow();
  }, 60_000);

  it("takes every secret with Secrets, with new keys to seal the next ones, and leaves the settings", async () => {
    const desktop = await startDesktop(options("reset-keys"));
    const folder = options("reset-keys").folder;
    try {
      // A write token and no read token: nothing is read, so no tool is called.
      expect((await change(desktop, { set: { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } })).status).toBe(200);
      expect((await saveSecret(desktop, "azure-devops.write", "write")).status).toBe(200);
      expect((await saveSecret(desktop, "chat.key", "read", "not-a-real-key")).status).toBe(200);
      expect((await saveSecret(desktop, "spare", "read")).status).toBe(200);
      const before = keysIn(folder);

      await reset(desktop, { kind: "parts", parts: ["secrets"] });
      const after = keysIn(folder);
      expect(after[0]).not.toBe(before[0]);
      expect(after[1]).not.toBe(before[1]);
      expect(after[0]).not.toBe(after[1]);
      expect((await settingsOf(desktop)).values["connections.azureDevOps.organization"]).toBe("example");
      expect(await listSecrets(desktop.db)).toEqual([]);
      // Nothing the old keys sealed is left, and the new ones seal again.
      const secrets = await json<SecretsView>(desktop, "/api/secrets");
      expect(secrets.canSave).toEqual({ read: true, write: true });
      expect(secrets.secrets.filter((secret) => secret.saved)).toEqual([]);
      expect((await saveSecret(desktop, "azure-devops.write", "write")).status).toBe(200);
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("takes memories.jsonc away with the part Memories: every memory is as sluis comes with it, and the settings stay", async () => {
    const desktop = await startDesktop(options("reset-memories"));
    const folder = options("reset-memories").folder;
    const memoriesFile = path.join(folder, "memories.jsonc");
    try {
      await turnAiOn(desktop);
      expect((await ask(desktop, "/api/memories/knowledge", patch({ entries: [{ text: "Sprints run two weeks." }] }))).status).toBe(200);
      expect((await ask(desktop, "/api/memories/title", patch({ entries: [{ text: "Titles are in Dutch." }] }))).status).toBe(200);
      expect((await change(desktop, { set: { "planning.days": "working" } })).status).toBe(200);
      // The window's changes are in the folder's file, beside the settings, with the schema an editor reads.
      expect(readFileSync(memoriesFile, "utf8")).toContain('"Sprints run two weeks."');
      expect(existsSync(path.join(folder, "memories.schema.json"))).toBe(true);
      const view = await json<MemoriesView>(desktop, "/api/memories");
      expect(view.file).toMatchObject({ path: memoriesFile, canOpen: true, problems: [] });

      await reset(desktop, { kind: "parts", parts: ["memories"] });
      expect(existsSync(memoriesFile)).toBe(false);
      const after = await json<MemoriesView>(desktop, "/api/memories");
      expect(after.knowledge).toEqual({ entries: [] });
      expect(after.knowledgeOn).toBe(true);
      // The Title keeps the rules it comes with in mind again.
      expect(after.fields.find((one) => one.field === "title")?.memory).toMatchObject({ entries: FIELD_AGENTS.title.rules.map((text) => ({ text, by: "sluis", at: null })), asCame: true });
      expect(linesIn(folder)).toMatchObject({ "planning.days": "working" });
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("takes variables.jsonc away with the part Variables: sluis's own stay, and a setting that names one of mine says it has no value", async () => {
    const desktop = await startDesktop(options("reset-variables"));
    const folder = options("reset-variables").folder;
    const file = path.join(folder, "variables.jsonc");
    const put = (value: string) => ({ method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ value }) });
    try {
      expect((await ask(desktop, "/api/variables/model.host", put("models.example.com"))).status).toBe(200);
      expect((await change(desktop, { set: { "ai.chat.address": "https://${variable:model.host}/v1", "ai.chat.model": "qwen" } })).status).toBe(200);
      expect(readFileSync(file, "utf8")).toContain('"model.host": "models.example.com"');
      expect(linesIn(folder)).toMatchObject({ "ai.chat.address": "https://${variable:model.host}/v1" });
      const before = await json<VariablesView>(desktop, "/api/variables");
      expect(before.problems).toEqual([]);
      expect(before.variables[0]).toEqual({ name: "model.host", value: "models.example.com", system: false, usedBy: [{ id: "ai.chat.address", title: "Chat model: address" }] });
      expect(before.variables.find((variable) => variable.name === "sluis.chatAddress")?.value).toBe("https://models.example.com/v1");

      await reset(desktop, { kind: "parts", parts: ["variables"] });
      expect(existsSync(file)).toBe(false);
      const after = await json<VariablesView>(desktop, "/api/variables");
      expect(after.variables.filter((variable) => !variable.system)).toEqual([{ name: "model.host", value: null, system: false, usedBy: [{ id: "ai.chat.address", title: "Chat model: address" }] }]);
      expect(after.variables.find((variable) => variable.name === "machine.home")?.value).toBeTruthy();
      // The line stays as I wrote it, and waits for a value.
      expect(linesIn(folder)).toMatchObject({ "ai.chat.address": "https://${variable:model.host}/v1" });
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("takes the skills folder away with the part Skills; the memories and the settings stay, which were on too", async () => {
    const desktop = await startDesktop(options("reset-skills"));
    const folder = options("reset-skills").folder;
    const skill = path.join(folder, "skills", "web", "SKILL.md");
    try {
      await turnAiOn(desktop);
      mkdirSync(path.dirname(skill), { recursive: true });
      writeFileSync(skill, "---\nname: web\ndescription: Web pages.\n---\n\nRead it.\n");
      expect((await json<SkillsView>(desktop, "/api/skills")).skills).toMatchObject([{ name: "web", description: "Web pages." }]);
      expect((await change(desktop, { set: { "ai.skills.on": ["web"], "ai.skills.askBeforeSaving": false, "planning.days": "working" } })).status).toBe(200);
      expect((await ask(desktop, "/api/skills/web/use", { method: "POST" })).status).toBe(200);
      expect((await ask(desktop, "/api/memories/knowledge", patch({ entries: [{ text: "Sprints run two weeks." }] }))).status).toBe(200);

      await reset(desktop, { kind: "parts", parts: ["skills"] });
      expect(existsSync(path.join(folder, "skills"))).toBe(false);
      expect(await json<SkillsView>(desktop, "/api/skills")).toMatchObject({ folder: path.join(folder, "skills"), canOpen: true, skills: [], fromAgent: [] });
      // Which were on is a line of settings.jsonc, which only its own part of Reset takes.
      expect(linesIn(folder)).toMatchObject({ "ai.skills.on": ["web"], "ai.skills.askBeforeSaving": false, "planning.days": "working" });
      expect((await json<MemoriesView>(desktop, "/api/memories")).knowledge.entries).toMatchObject([{ text: "Sprints run two weeks." }]);
      // Put back, it's as if it was never used.
      mkdirSync(path.dirname(skill), { recursive: true });
      writeFileSync(skill, "---\ndescription: Web pages.\n---\nRead it.");
      expect((await json<SkillsView>(desktop, "/api/skills")).skills).toMatchObject([{ name: "web", loads: 0, loadedAt: null }]);
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("puts settings.jsonc aside with its part, and what was kept under it, and leaves the secrets and the rest", async () => {
    const desktop = await startDesktop(options("reset-settings"));
    const folder = options("reset-settings").folder;
    try {
      // Write tokens only, one under a name of my own: no read token, so nothing is read from a tool.
      const set = {
        "connections.jira.address": "https://example.atlassian.net",
        "connections.jira.email": "me@example.com",
        "connections.jira.projects": ["SHOP"],
        "connections.jira.writeToken": "${secret:work.jira.write}",
        "connections.azureDevOps.organization": "example",
        "connections.azureDevOps.projects": ["Phoenix"],
        "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"],
        ...CHAT_MODEL,
        "planning.days": "working",
        "jobs.fullSync.at": "04:00",
      };
      expect((await change(desktop, { set })).status).toBe(200);
      for (const [name, use] of [["work.jira.write", "write"], ["azure-devops.write", "write"], ["chat.key", "read"]] as const) {
        expect([name, (await saveSecret(desktop, name, use)).status]).toEqual([name, 200]);
      }
      expect(await writable(desktop)).toContain("azureDevOps");
      const file = readFileSync(settingsFile(folder), "utf8");
      expect((await ask(desktop, "/api/memories/knowledge", patch({ entries: [{ text: "Sprints run two weeks." }] }))).status).toBe(200);

      await reset(desktop, { kind: "parts", parts: ["settings"] });
      // The file as it was is beside the folder's, and every setting is at its default.
      expect(readFileSync(path.join(folder, RESET_SETTINGS_COPY_FILE), "utf8")).toBe(file);
      const view = await settingsOf(desktop);
      for (const id of Object.keys(set)) expect([id, view.values[id as keyof typeof view.values]]).toEqual([id, DEFAULT_SETTINGS[id as keyof typeof DEFAULT_SETTINGS]]);
      expect([view.held, view.problems]).toEqual([{}, []]);
      expect(await writable(desktop)).toEqual([]);
      // The secrets are the Secrets part's, and the memories memories.jsonc's.
      expect((await listSecrets(desktop.db)).map((secret) => secret.name)).toEqual(["azure-devops.write", "chat.key", "work.jira.write"]);
      // The chat model went with the settings, so AI is off: the memories don't answer, and are kept (hard rule 10).
      expect((await ask(desktop, "/api/memories")).status).toBe(409);
      expect(readFileSync(path.join(folder, "memories.jsonc"), "utf8")).toContain('"Sprints run two weeks."');
      // And they're there again once a chat model is set.
      await turnAiOn(desktop);
      expect((await json<MemoriesView>(desktop, "/api/memories")).knowledge.entries).toMatchObject([{ text: "Sprints run two weeks." }]);

      // With the file went my yes to its lines: the address I had set in the window, written by hand now, waits to be asked about.
      writeByHand(folder, { "connections.jira.address": "https://example.atlassian.net", "planning.days": "working" });
      await until("the line to be held", async () => Object.keys((await settingsOf(desktop)).held).length > 0);
      const again = await settingsOf(desktop);
      expect([again.held, again.values["connections.jira.address"], again.values["planning.days"]]).toEqual([{ "connections.jira.address": "https://example.atlassian.net" }, undefined, "working"]);
    } finally {
      await desktop.stop();
    }
  }, 120_000);

  it("makes the data folder new on a factory reset, and leaves what isn't sluis's in it", async () => {
    const folder = options("reset-factory").folder;
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "mapping.yaml"), "jira: {}\n");
    writeFileSync(path.join(folder, "my-notes.txt"), "mine");
    // The copies of settings.jsonc that Rename them and a reset of it keep beside it are sluis's.
    for (const name of [RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE]) writeFileSync(path.join(folder, name), "{}\n");
    // The copy an update kept beside it holds the keys and the tokens: it goes too (M27, step 9a).
    const copy = `${folder}-before-0.1.0`;
    mkdirSync(path.join(copy, "db"), { recursive: true });
    const desktop = await startDesktop(options("reset-factory"));
    try {
      await turnAiOn(desktop);
      expect((await ask(desktop, "/api/chats/before-reset", put({ title: "Which items are blocked?", messages: [question] }))).status).toBe(200);
      expect((await change(desktop, { set: { "planning.days": "working", "connections.jira.address": "https://example.atlassian.net" } })).status).toBe(200);
      expect((await saveSecret(desktop, "spare", "read")).status).toBe(200);
      expect(existsSync(settingsFile(folder))).toBe(true);
      const before = keysIn(folder);

      await reset(desktop, { kind: "factory" });
      expect(keysIn(folder)[0]).not.toBe(before[0]);
      // settings.jsonc is gone with the rest: every setting is at its default, with no line waiting and no secret saved.
      expect(existsSync(settingsFile(folder))).toBe(false);
      const view = await settingsOf(desktop);
      expect([view.values["planning.days"], view.values["connections.jira.address"], view.held]).toEqual(["calendar", undefined, {}]);
      expect(await listSecrets(desktop.db)).toEqual([]);
      // The chat model went too, so AI is off and the chats don't answer (hard rule 10). With one set again, there are none.
      expect((await ask(desktop, "/api/chats")).status).toBe(409);
      await turnAiOn(desktop);
      expect(await chats(desktop)).toBe(0);
      // Written by hand afterwards, the address I had said yes to before the reset waits again: the yes went with the database.
      writeByHand(folder, { "connections.jira.address": "https://example.atlassian.net" });
      await until("the line to be held", async () => Object.keys((await settingsOf(desktop)).held).length > 0);
      expect((await settingsOf(desktop)).values["connections.jira.address"]).toBeUndefined();
      expect(existsSync(path.join(folder, "mapping.yaml"))).toBe(false);
      for (const name of [RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE]) expect([name, existsSync(path.join(folder, name))]).toEqual([name, false]);
      expect(existsSync(copy)).toBe(false);
      expect(readFileSync(path.join(folder, "my-notes.txt"), "utf8")).toBe("mine");
    } finally {
      await desktop.stop();
    }
  }, 60_000);
});
