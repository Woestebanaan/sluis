import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ItemDetail, Meta } from "@planner/core";
import { readToolAccess } from "@planner/db";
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
  hosts: [],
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
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const put = (body: unknown): RequestInit => ({ ...post(body), method: "PUT" });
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
    // What a browser fetches without cookies, such as the manifest's files, holds nothing of mine.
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
    const id = "jira:SHOP-14";
    await until("the sample items", async () => (await ask(desktop, `/api/items/${id}`)).status === 200);
    const before = await json<ItemDetail>(desktop, `/api/items/${id}`);
    const title = `${before.item.title}, as the desktop changed it`;
    const edit = { op: { kind: "update", itemId: id, fields: { title } }, baseRevision: before.item.source.revision };

    // Another site, in a browser that holds this run's cookie, is still refused.
    const forged = await ask(desktop, "/api/edits", { ...post(edit), headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" } });
    expect(forged.status).toBe(403);
    expect((await json<ItemDetail>(desktop, `/api/items/${id}`)).item.title).toBe(before.item.title);

    const { result } = await json<{ result: { status: string; error?: string } }>(desktop, "/api/edits", post(edit));
    expect(result).toMatchObject({ status: "applied", system: "jira" });
    const after = await json<ItemDetail>(desktop, `/api/items/${id}`);
    expect(after.item.title).toBe(title);
    expect(after.item.source.revision).not.toBe(before.item.source.revision);
    expect((await json<Meta>(desktop, "/api/meta")).writable).toEqual({ jira: true, azureDevOps: true });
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
    expect((await json<Meta>(desktop, "/api/meta")).writable).toEqual({ jira: false, azureDevOps: false });
    expect((await json<{ canSave: unknown }>(desktop, "/api/settings")).canSave).toEqual({ tokens: true, writeTokens: true });

    // A write token and no read token, so no job has anything to read with: this test calls no tool.
    const saved = await ask(desktop, "/api/settings/azure-devops", put({ org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null, writeToken: "not-a-real-token" }));
    expect(saved.status).toBe(200);
    expect(JSON.stringify(await saved.json())).not.toContain("not-a-real-token");
    // The token alone isn't enough: a writer needs the tool's fields.
    expect((await json<Meta>(desktop, "/api/meta")).writable.azureDevOps).toBe(false);

    const mapped = await ask(desktop, "/api/settings/mapping/azure-devops", put({ fields: { storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints"] } }));
    expect(mapped.status).toBe(200);
    expect((await json<Meta>(desktop, "/api/meta")).writable).toEqual({ jira: false, azureDevOps: true });

    // What the jobs and the agent's port are handed is the first key alone, which doesn't open it.
    const forJobs = await readToolAccess(desktop.db, { settings: settingsKey(options("live").folder) }, "write");
    expect(forJobs.azureDevOps).toEqual({ org: "example", projects: ["Phoenix"] });
    expect(forJobs.problems[0]).toMatch(/Azure DevOps's write token is saved, but this part of sluis has no key to open it/);

    // Taken away again, and so is the writer.
    expect((await ask(desktop, "/api/settings/azure-devops", { method: "DELETE" })).status).toBe(200);
    expect((await json<Meta>(desktop, "/api/meta")).writable).toEqual({ jira: false, azureDevOps: false });
  });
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

  it("makes new keys, which only come with the tokens and model keys gone", async () => {
    const desktop = await startDesktop(options("reset-keys"));
    const folder = options("reset-keys").folder;
    try {
      const saved = await ask(desktop, "/api/settings/azure-devops", put({ org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null, writeToken: "not-a-real-token" }));
      expect(saved.status).toBe(200);
      const before = keysIn(folder);

      await reset(desktop, { kind: "parts", parts: ["connections", "ai", "keys"] });
      const after = keysIn(folder);
      expect(after[0]).not.toBe(before[0]);
      expect(after[1]).not.toBe(before[1]);
      expect(after[0]).not.toBe(after[1]);
      const view = await json<{ azureDevOps: unknown; canSave: unknown }>(desktop, "/api/settings");
      expect([view.azureDevOps, view.canSave]).toEqual([null, { tokens: true, writeTokens: true }]);
    } finally {
      await desktop.stop();
    }
  }, 60_000);

  it("makes the data folder new on a factory reset, and leaves what isn't sluis's in it", async () => {
    const folder = options("reset-factory").folder;
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "mapping.yaml"), "jira: {}\n");
    writeFileSync(path.join(folder, "my-notes.txt"), "mine");
    // The copy an update kept beside it holds the keys and the tokens: it goes too (M27, step 9a).
    const copy = `${folder}-before-0.1.0`;
    mkdirSync(path.join(copy, "db"), { recursive: true });
    const desktop = await startDesktop(options("reset-factory"));
    try {
      expect((await ask(desktop, "/api/chats/before-reset", put({ title: "Which items are blocked?", messages: [question] }))).status).toBe(200);
      const before = keysIn(folder);

      await reset(desktop, { kind: "factory" });
      expect(await chats(desktop)).toBe(0);
      expect(keysIn(folder)[0]).not.toBe(before[0]);
      expect(existsSync(path.join(folder, "mapping.yaml"))).toBe(false);
      expect(existsSync(copy)).toBe(false);
      expect(readFileSync(path.join(folder, "my-notes.txt"), "utf8")).toBe("mine");
    } finally {
      await desktop.stop();
    }
  }, 60_000);
});
