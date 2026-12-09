import { randomBytes } from "node:crypto";
import { settingsViewSchema, type PlannerEvent } from "@planner/core";
import { appSecrets, readMapping, readMyIds, readToolAccess, saveDetectedMe, saveMappingFound, seedSampleData, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import type { SettingsChange } from "./settings-routes";

const env: ApiEnv = {};
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };

let db: Db;
let close: () => Promise<void>;
let listen: (channel: string, onMessage: (payload: string) => void) => Promise<void>;
let followed: string[];

beforeEach(async () => {
  ({ db, close, listen } = await createTestDb());
  followed = [];
});
afterEach(async () => {
  await close();
});

function app(options: { keys?: SettingsKeys; sampleData?: boolean; changed?: (what: SettingsChange) => Promise<void>; send?: typeof fetch } = {}) {
  return createPublicApp({
    db,
    env,
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    applier: createApplier({ db, writers: {}, log: () => {} }),
    settings: {
      keys: options.keys ?? keys,
      sampleData: options.sampleData ?? false,
      changed: options.changed ?? (async (what) => void followed.push(what)),
      ...(options.send ? { send: options.send } : {}),
    },
  });
}

const send = (target: ReturnType<typeof app>, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const viewOf = async (response: Response) => settingsViewSchema.parse(await response.json());

const jira = { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: "2027-03-01", writeTokenExpiresAt: null };
const ado = { org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null };
const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low", judgeEffort: "off" };

describe("GET /api/settings", () => {
  it("is empty on a new installation: nothing connected, AI off with no model, duplicate detection off", async () => {
    expect(await viewOf(await send(app(), "GET", "/api/settings"))).toEqual({
      canSave: { tokens: true, writeTokens: true },
      sampleData: false,
      jira: null,
      azureDevOps: null,
      ai: { enabled: false, chat: null, embeddings: null, duplicates: false },
      me: { jira: { chosen: null, detected: null }, azureDevOps: { chosen: null, detected: null } },
      mapping: { jiraBoards: [] },
      mappingFound: {},
    });
  });

  it("says when this api can't seal a token, and when the app runs on sample data", async () => {
    const view = await viewOf(await send(app({ keys: { settings: keys.settings! }, sampleData: true }), "GET", "/api/settings"));
    expect(view.canSave).toEqual({ tokens: true, writeTokens: false });
    expect(view.sampleData).toBe(true);
  });
});

describe("saving a connection", () => {
  it("keeps the tokens and never sends one back", async () => {
    const response = await send(app(), "PUT", "/api/settings/azure-devops", { ...ado, readToken: "ado-read-token", writeToken: "ado-write-token" });
    expect(response.status).toBe(200);
    const text = await response.clone().text();
    expect(text).not.toMatch(/ado-read-token|ado-write-token/);
    expect((await viewOf(response)).azureDevOps).toEqual({ ...ado, readToken: true, writeToken: true });
    expect(await (await send(app(), "GET", "/api/settings")).text()).not.toMatch(/ado-read-token|ado-write-token/);
    // Sealed in the database, and there for the side that needs it.
    expect(JSON.stringify(await db.select().from(appSecrets))).not.toMatch(/ado-read-token|ado-write-token/);
    expect((await readToolAccess(db, keys, "write")).azureDevOps?.token).toBe("ado-write-token");
  });

  it("lets what depends on the connections follow before it answers, and tells every open page", async () => {
    const events: PlannerEvent[] = [];
    await listen("planner_events", (payload) => void events.push(JSON.parse(payload) as PlannerEvent));
    await send(app(), "PUT", "/api/settings/jira", { ...jira, readToken: "jira-read-token" });
    expect(followed).toEqual(["connections"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toContainEqual({ type: "settings.changed" });
  });

  it("is saved even when what follows it fails", async () => {
    const failing = app({ changed: async () => Promise.reject(new Error("the job queue is away")) });
    const response = await send(failing, "PUT", "/api/settings/jira", jira);
    expect(response.status).toBe(200);
    expect((await viewOf(response)).jira).toMatchObject({ projects: ["SHOP"] });
  });

  it("keeps a saved token when the form comes back without one", async () => {
    await send(app(), "PUT", "/api/settings/jira", { ...jira, readToken: "jira-read-token", writeToken: "jira-write-token" });
    const response = await send(app(), "PUT", "/api/settings/jira", { ...jira, projects: ["SHOP", "PAY"], writeToken: null });
    expect((await viewOf(response)).jira).toEqual({ ...jira, projects: ["SHOP", "PAY"], readToken: true, writeToken: false });
    expect((await readToolAccess(db, keys, "read")).jira?.token).toBe("jira-read-token");
  });

  it("says what's wrong with the form, and which fields", async () => {
    const response = await send(app(), "PUT", "/api/settings/jira", { ...jira, baseUrl: "http://example.atlassian.net", projects: [] });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; fields: Record<string, string> };
    expect(body.error).toMatch(/has to start with https:\/\/.*at least one Jira project/);
    expect(Object.keys(body.fields).sort()).toEqual(["baseUrl", "projects"]);
    expect(followed).toEqual([]);
  });

  it("refuses a token while the api has no key for it, and saves nothing", async () => {
    const noWriteKey = app({ keys: { settings: keys.settings! } });
    const response = await send(noWriteKey, "PUT", "/api/settings/azure-devops", { ...ado, readToken: "ado-read-token", writeToken: "ado-write-token" });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toMatch(/Azure DevOps's write token can't be saved: this part of sluis has no key to seal it with.*Nothing was saved/);
    expect((await viewOf(await send(noWriteKey, "GET", "/api/settings"))).azureDevOps).toBeNull();
    expect(followed).toEqual([]);
  });

  it("refuses another Azure DevOps organization while the first one's items are here", async () => {
    await send(app(), "PUT", "/api/settings/azure-devops", ado);
    await seedSampleData(db);
    const response = await send(app(), "PUT", "/api/settings/azure-devops", { ...ado, org: "other" });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toMatch(/read from the organization "example".*new, empty database/);
  });
});

describe("removing a connection", () => {
  it("takes the connection and both its tokens away", async () => {
    await send(app(), "PUT", "/api/settings/jira", { ...jira, readToken: "jira-read-token", writeToken: "jira-write-token" });
    const response = await send(app(), "DELETE", "/api/settings/jira");
    expect((await viewOf(response)).jira).toBeNull();
    expect(await db.select().from(appSecrets)).toEqual([]);
    expect(followed).toEqual(["connections", "connections"]);
  });

  it("knows only the two tools", async () => {
    const response = await send(app(), "DELETE", "/api/settings/ai");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: string }).error).toMatch(/no connection "ai"/);
  });
});

describe("saving AI", () => {
  it("keeps the chat model's key and never sends it back", async () => {
    const response = await send(app(), "PUT", "/api/settings/ai", { enabled: true, chat: { ...chat, apiKey: "llama-key" }, embeddings: { baseUrl: "http://localhost:8081/v1/", model: "qwen3-embedding-0.6b" }, duplicates: true });
    expect(response.status).toBe(200);
    expect(await response.clone().text()).not.toContain("llama-key");
    expect((await viewOf(response)).ai).toEqual({ enabled: true, chat: { ...chat, apiKey: true }, embeddings: { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b", apiKey: false }, duplicates: true });
    expect(followed).toEqual(["ai"]);
    // Meta follows the page: duplicate detection and AI are on for the whole app.
    expect((await (await send(app(), "GET", "/api/meta")).json()) as { duplicates: boolean; ai: boolean }).toMatchObject({ duplicates: true, ai: true });
  });

  it("is off until it's turned on, and turned on only with a chat model", async () => {
    expect((await viewOf(await send(app(), "GET", "/api/settings"))).ai.enabled).toBe(false);
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { ai: boolean }).ai).toBe(false);
    const refused = await send(app(), "PUT", "/api/settings/ai", { enabled: true, chat: null, embeddings: null, duplicates: false });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { fields: Record<string, string> }).fields).toEqual({ "chat.baseUrl": "AI needs a chat model: give its server's address and the model's name, or turn AI off." });
    // Off, the chat model stays saved, and the app shows no agent.
    const off = await send(app(), "PUT", "/api/settings/ai", { enabled: false, chat, embeddings: null, duplicates: false });
    expect((await viewOf(off)).ai).toMatchObject({ enabled: false, chat: { model: chat.model } });
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { ai: boolean }).ai).toBe(false);
  });

  it("keeps the embeddings server's key the same way, and takes it away when I say so", async () => {
    const embeddings = { baseUrl: "https://embed.example.com/v1", model: "text-embedding-3-small" };
    const saved = await send(app(), "PUT", "/api/settings/ai", { chat: null, embeddings: { ...embeddings, apiKey: "embeddings-key" }, duplicates: true });
    expect(await saved.clone().text()).not.toContain("embeddings-key");
    expect((await viewOf(saved)).ai.embeddings).toEqual({ ...embeddings, apiKey: true });
    expect(await (await send(app(), "GET", "/api/settings")).text()).not.toContain("embeddings-key");
    // Left out, the key stays; null takes it away.
    expect((await viewOf(await send(app(), "PUT", "/api/settings/ai", { chat: null, embeddings, duplicates: true }))).ai.embeddings?.apiKey).toBe(true);
    expect((await viewOf(await send(app(), "PUT", "/api/settings/ai", { chat: null, embeddings: { ...embeddings, apiKey: null }, duplicates: true }))).ai.embeddings?.apiKey).toBe(false);
  });

  it("says what's wrong with an address", async () => {
    const response = await send(app(), "PUT", "/api/settings/ai", { chat: { ...chat, baseUrl: "localhost:8080" }, embeddings: null, duplicates: false });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { fields: Record<string, string> }).fields).toEqual({ "chat.baseUrl": "Give the model server's address, such as http://localhost:8080/v1." });
  });
});

describe("asking a model server for its models", () => {
  /** A model server that writes down what it was asked, and answers with `answer`. */
  function server(answer: () => Response | Promise<Response> = () => Response.json({ object: "list", data: [{ id: "qwen3.8-27b" }, { id: "qwen3-embedding-0.6b" }] })) {
    const asked: { url: string; authorization: string | null; redirect: string | undefined }[] = [];
    const send: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
      return answer();
    };
    return { asked, send };
  }
  const list = (target: ReturnType<typeof app>, body: unknown) => send(target, "POST", "/api/settings/ai/models", body);

  it("gives the server's own list, asked for at the address plus /models, without a key and without following it elsewhere", async () => {
    const { asked, send: ask } = server();
    const response = await list(app({ send: ask }), { baseUrl: "http://localhost:8080/v1/" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: ["qwen3.8-27b", "qwen3-embedding-0.6b"] });
    expect(asked).toEqual([{ url: "http://localhost:8080/v1/models", authorization: null, redirect: "manual" }]);
    // Nothing was saved by asking.
    expect((await viewOf(await send(app(), "GET", "/api/settings"))).ai.chat).toBeNull();
    expect(followed).toEqual([]);
  });

  it("sends the key I typed, and never sends it back", async () => {
    const { asked, send: ask } = server(() => new Response("no such key: typed-key", { status: 401 }));
    const refused = await list(app({ send: ask }), { baseUrl: "https://api.example.com/v1", apiKey: "typed-key" });
    expect(asked[0]?.authorization).toBe("Bearer typed-key");
    const text = await refused.text();
    expect(JSON.parse(text)).toEqual({ problem: "The server at api.example.com refused the key." });
    expect(text).not.toContain("typed-key");
  });

  it("tries the saved key at the saved address only", async () => {
    await send(app(), "PUT", "/api/settings/ai", { chat: { ...chat, apiKey: "saved-key" }, embeddings: null, duplicates: false });
    const { asked, send: ask } = server();
    const target = app({ send: ask });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "chat" });
    await list(target, { baseUrl: "http://elsewhere.example:8080/v1", savedKey: "chat" });
    await list(target, { baseUrl: chat.baseUrl });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "chat", apiKey: "typed-key" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer saved-key", null, null, "Bearer typed-key"]);
    // The embeddings server's key is its own: it goes to the embeddings address, and the chat key doesn't.
    await send(app(), "PUT", "/api/settings/ai", { chat: { ...chat, apiKey: "saved-key" }, embeddings: { baseUrl: "https://embed.example.com/v1", model: "e", apiKey: "embeddings-key" }, duplicates: false });
    asked.length = 0;
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "embeddings" });
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "chat" });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "embeddings" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer embeddings-key", null, null]);
    expect((await list(target, { baseUrl: chat.baseUrl, savedKey: true })).status).toBe(400);
    // What the jobs hold can't be asked to hand it over either: without the settings' key there's none to send.
    const { asked: without, send: askWithout } = server();
    await list(app({ send: askWithout, keys: {} }), { baseUrl: chat.baseUrl, savedKey: "chat" });
    expect(without[0]?.authorization).toBeNull();
  });

  it("says in a sentence why there's no list, with nothing of what the server wrote", async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => new Response("SECRET BODY", { status: 401 }), "The server at localhost:8080 asks for a key."],
      [() => new Response("SECRET BODY", { status: 404 }), "There's no list of models at localhost:8080/v1/models. An address for OpenAI's API usually ends in /v1."],
      [() => new Response(null, { status: 302, headers: { location: "http://elsewhere.example/" } }), "The server at localhost:8080 sends this address on to another one. Give the address it ends at."],
      [() => new Response("SECRET BODY", { status: 503 }), "The server at localhost:8080 answered 503 when asked for its models."],
      [() => new Response("<html>SECRET BODY</html>"), "The server at localhost:8080 answered, but not with a list of models."],
      [() => Response.json({ models: ["SECRET BODY"] }), "The server at localhost:8080 answered, but not with a list of models."],
      [() => Promise.reject(new TypeError("fetch failed")), "Nothing answers at localhost:8080. Check the address, and that the server is running."],
      [() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")), "The server at localhost:8080 didn't answer within 5 seconds. Check that it's running."],
    ];
    for (const [answer, problem] of cases) {
      const response = await list(app({ send: server(answer).send }), { baseUrl: "http://localhost:8080/v1" });
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ problem });
      expect(text).not.toContain("SECRET");
    }
  });

  it("keeps each name once, leaves out an empty one, and takes no name and password in the address", async () => {
    const { send: ask } = server(() => Response.json({ data: [{ id: " a " }, { id: "a" }, { id: "" }, { id: "b", owned_by: "me" }] }));
    expect(await (await list(app({ send: ask }), { baseUrl: "http://localhost:8080/v1" })).json()).toEqual({ models: ["a", "b"] });
    const { asked, send: never } = server();
    expect(await (await list(app({ send: never }), { baseUrl: "http://me:secret@localhost:8080/v1", apiKey: "k" })).json()).toEqual({
      problem: "Leave the name and password out of the address: the key has its own field.",
    });
    expect(asked).toEqual([]);
  });

  it("refuses what isn't an address before asking anyone", async () => {
    const { asked, send: ask } = server();
    const response = await list(app({ send: ask }), { baseUrl: "localhost:8080" });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { fields: Record<string, string> }).fields).toEqual({ baseUrl: "Give the model server's address, such as http://localhost:8080/v1." });
    expect(asked).toEqual([]);
  });
});

describe("asking a model server which effort levels a model has", () => {
  /** What llama.cpp's server answers at /props for a model whose template takes an effort. */
  const props = (caps: Record<string, unknown>) => Response.json({ model_alias: "qwen4", chat_template: "SECRET BODY", chat_template_caps: caps, is_sleeping: false });
  const qwen4 = () => props({ supports_reasoning_effort: true, reasoning_effort_levels: ["low", "high", "xhigh"], reasoning_effort_rejected: ["minimal", "medium", "max"] });
  function server(answer: () => Response | Promise<Response> = qwen4) {
    const asked: { url: string; authorization: string | null; redirect: string | undefined }[] = [];
    const send: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
      return answer();
    };
    return { asked, send };
  }
  const efforts = (target: ReturnType<typeof app>, body: unknown) => send(target, "POST", "/api/settings/ai/efforts", body);
  const question = { baseUrl: "http://localhost:8080/v1", model: "unsloth/Qwen4-35B-A3B-GGUF:IQ3_S" };

  it("gives the levels the server names for the model, asked beside its OpenAI address and without loading the model", async () => {
    const { asked, send: ask } = server();
    const response = await efforts(app({ send: ask }), question);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ efforts: ["low", "high", "xhigh"] });
    expect(asked).toEqual([{ url: "http://localhost:8080/props?model=unsloth%2FQwen4-35B-A3B-GGUF%3AIQ3_S&autoload=false", authorization: null, redirect: "manual" }]);
    expect((await viewOf(await send(app(), "GET", "/api/settings"))).ai.chat).toBeNull();
    expect(followed).toEqual([]);
  });

  it("has the server load the model only when I asked for that", async () => {
    const { asked, send: ask } = server();
    await efforts(app({ send: ask }), { ...question, baseUrl: "http://localhost:8080", load: true });
    expect(asked[0]?.url).toBe("http://localhost:8080/props?model=unsloth%2FQwen4-35B-A3B-GGUF%3AIQ3_S&autoload=true");
  });

  it("says when the server would tell once the model is loaded", async () => {
    const notLoaded = () => Response.json({ error: { code: 400, message: "model is not loaded", type: "invalid_request_error" } }, { status: 400 });
    expect(await (await efforts(app({ send: server(notLoaded).send }), question)).json()).toEqual({ unknown: "not-loaded" });
    const loading = () => Response.json({ error: { code: 503, message: "Loading model", type: "unavailable_error" } }, { status: 503 });
    expect(await (await efforts(app({ send: server(loading).send }), question)).json()).toEqual({ unknown: "not-loaded" });
  });

  it("says a server doesn't say, whatever it answered instead, with nothing of what it wrote", async () => {
    const cases: (() => Response | Promise<Response>)[] = [
      () => new Response("SECRET BODY", { status: 404 }),
      () => new Response("SECRET BODY", { status: 401 }),
      () => Response.json({ error: { message: "SECRET BODY" } }, { status: 400 }),
      () => new Response(null, { status: 302, headers: { location: "http://elsewhere.example/" } }),
      () => new Response("<html>SECRET BODY</html>"),
      () => Response.json({ role: "router", model_alias: "SECRET BODY" }),
      () => props({ supports_reasoning_effort: true }),
      () => props({ supports_reasoning_effort: true, reasoning_effort_levels: [] }),
      () => Promise.reject(new TypeError("fetch failed")),
      () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
    ];
    for (const answer of cases) {
      const response = await efforts(app({ send: server(answer).send }), question);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ unknown: "not-said" });
      expect(text).not.toContain("SECRET");
    }
  });

  it("says a model takes no effort when its template says so, and keeps only names that can be one", async () => {
    const none = () => props({ supports_reasoning_effort: false, reasoning_effort_levels: [] });
    expect(await (await efforts(app({ send: server(none).send }), question)).json()).toEqual({ efforts: [] });
    const odd = () => props({ reasoning_effort_levels: [" low ", "low", "", "not a level", "x".repeat(40), "high"] });
    expect(await (await efforts(app({ send: server(odd).send }), question)).json()).toEqual({ efforts: ["low", "high"] });
  });

  it("says why loading didn't work, in a sentence of its own", async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")), "The server at localhost:8080 didn't have the model loaded within 120 seconds. It may still be loading: ask again in a moment."],
      [() => Promise.reject(new TypeError("fetch failed")), "Nothing answers at localhost:8080. Check the address, and that the server is running."],
      [() => Response.json({ error: { message: "Loading model" } }, { status: 503 }), "The server at localhost:8080 hasn't loaded the model yet. Ask again in a moment."],
      [() => new Response("SECRET BODY", { status: 401 }), "The server at localhost:8080 asks for a key."],
      [() => Response.json({ error: { message: "SECRET BODY" } }, { status: 500 }), "The server at localhost:8080 answered 500 when asked to load the model. Its own log says why."],
    ];
    for (const [answer, problem] of cases) {
      const text = await (await efforts(app({ send: server(answer).send }), { ...question, load: true })).text();
      expect(JSON.parse(text)).toEqual({ unknown: "not-loaded", problem });
      expect(text).not.toContain("SECRET");
    }
    // A server that isn't llama.cpp has nothing to load: it still just doesn't say.
    expect(await (await efforts(app({ send: server(() => Response.json({ ok: true })).send }), { ...question, load: true })).json()).toEqual({ unknown: "not-said" });
  });

  it("remembers what the server named, for when the model isn't loaded, by address and model", async () => {
    const notLoaded = () => Response.json({ error: { code: 400, message: "model is not loaded" } }, { status: 400 });
    let answer: () => Response = qwen4;
    const target = app({ send: server(() => answer()).send });
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "high", "xhigh"] });
    answer = notLoaded;
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "high", "xhigh"], remembered: true });
    // Another model, or the same name at another address, was never asked about.
    expect(await (await efforts(target, { ...question, model: "another" })).json()).toEqual({ unknown: "not-loaded" });
    expect(await (await efforts(target, { ...question, baseUrl: "http://localhost:9090/v1" })).json()).toEqual({ unknown: "not-loaded" });
    // Loading that doesn't work says why, and what was named before still stands.
    answer = () => Response.json({ error: { message: "Loading model" } }, { status: 503 });
    expect(await (await efforts(target, { ...question, load: true })).json()).toEqual({
      efforts: ["low", "high", "xhigh"],
      remembered: true,
      problem: "The server at localhost:8080 hasn't loaded the model yet. Ask again in a moment.",
    });
    // What the server says now replaces what it said before.
    answer = () => props({ supports_reasoning_effort: true, reasoning_effort_levels: ["low", "medium"] });
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "medium"] });
    answer = notLoaded;
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "medium"], remembered: true });
    // Remembering is no setting: nothing was told to follow.
    expect(followed).toEqual([]);
  });

  it("sends the key as the list of models does: the typed one, or the saved one at the saved address only", async () => {
    await send(app(), "PUT", "/api/settings/ai", { chat: { ...chat, apiKey: "saved-key" }, embeddings: null, duplicates: false });
    const { asked, send: ask } = server();
    const target = app({ send: ask });
    await efforts(target, { baseUrl: chat.baseUrl, model: chat.model, savedKey: "chat" });
    await efforts(target, { baseUrl: "http://elsewhere.example:8080/v1", model: chat.model, savedKey: "chat" });
    await efforts(target, { baseUrl: chat.baseUrl, model: chat.model, savedKey: "chat", apiKey: "typed-key" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer saved-key", null, "Bearer typed-key"]);
  });

  it("refuses a question without a model or an address before asking anyone", async () => {
    const { asked, send: ask } = server();
    expect((await efforts(app({ send: ask }), { baseUrl: "http://localhost:8080/v1", model: " " })).status).toBe(400);
    expect((await efforts(app({ send: ask }), { baseUrl: "localhost:8080", model: "qwen4" })).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe("the token dates", () => {
  it("reach the banner through meta: the earlier of a tool's two", async () => {
    await send(app(), "PUT", "/api/settings/jira", { ...jira, writeTokenExpiresAt: "2027-01-15" });
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { tokenExpiry: unknown }).tokenExpiry).toEqual({ jira: "2027-01-15", azureDevOps: null });
  });
});

describe("who I am in a tool", () => {
  it("is the read token's owner as the sync found them, until I choose someone the sync has seen, and again once I let go", async () => {
    await seedSampleData(db);
    await saveDetectedMe(db, "azure-devops", "daan@example.com", new Date());
    expect((await viewOf(await send(app(), "GET", "/api/settings"))).me.azureDevOps).toEqual({ chosen: null, detected: "daan@example.com" });
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { me: string[] }).me).toEqual(["daan@example.com"]);

    const chosen = await send(app(), "PUT", "/api/settings/me", { tool: "azure-devops", personId: "sanne@example.com" });
    expect((await viewOf(chosen)).me.azureDevOps).toEqual({ chosen: "sanne@example.com", detected: "daan@example.com" });
    expect(await readMyIds(db)).toEqual(["sanne@example.com"]);
    // The whole app follows: Mine, the agent's "me" and the notifications read the same.
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { me: string[] }).me).toEqual(["sanne@example.com"]);

    const back = await send(app(), "PUT", "/api/settings/me", { tool: "azure-devops", personId: null });
    expect((await viewOf(back)).me.azureDevOps).toEqual({ chosen: null, detected: "daan@example.com" });
  });

  it("refuses someone the sync hasn't seen, and a tool that isn't one", async () => {
    const stranger = await send(app(), "PUT", "/api/settings/me", { tool: "jira", personId: "stranger@example.com" });
    expect(stranger.status).toBe(400);
    expect(((await stranger.json()) as { error: string }).error).toMatch(/isn't someone the sync has seen/);
    expect((await send(app(), "PUT", "/api/settings/me", { tool: "trello", personId: null })).status).toBe(400);
    expect(await readMyIds(db)).toEqual([]);
  });
});

describe("saving the mapping", () => {
  const jiraFields = { storyPointsField: "customfield_10016", sprintField: "customfield_10020", kinds: { Bug: "bug" } };

  it("keeps Jira's fields and the boards to read, and shows them with what the worker found", async () => {
    await saveMappingFound(db, { jira: { at: "2030-01-01T00:00:00.000Z", problems: [], storyPoints: [{ id: "customfield_10028", name: "Story Points" }], sprint: [], rank: [], startDate: [], boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }] } }, new Date());
    // The look couldn't settle Jira's part: no sprint field was found. The page does.
    expect((await viewOf(await send(app(), "GET", "/api/settings"))).mapping).toEqual({ jiraBoards: [] });

    const response = await send(app(), "PUT", "/api/settings/mapping/jira", { fields: jiraFields, boards: [43] });
    expect(response.status).toBe(200);
    const view = await viewOf(response);
    expect(view.mapping).toEqual({ jira: { ...jiraFields, rankField: "customfield_10019", priorities: {} }, jiraBoards: [43] });
    expect(view.mappingFound.jira?.boards).toEqual([{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }]);
    expect(await readMapping(db)).toEqual(view.mapping);
  });

  it("keeps each tool's part by itself", async () => {
    await send(app(), "PUT", "/api/settings/mapping/jira", { fields: jiraFields, boards: [] });
    const board = { project: "Phoenix", team: "Phoenix Team", backlog: "Stories" };
    const response = await send(app(), "PUT", "/api/settings/mapping/azure-devops", { fields: { storyPointsField: ["Microsoft.VSTS.Scheduling.Effort"], resolvedStatus: "done", boards: [board] } });
    const { mapping } = await viewOf(response);
    expect(mapping.jira?.sprintField).toBe("customfield_10020");
    expect(mapping.azureDevOps).toMatchObject({ storyPointsField: ["Microsoft.VSTS.Scheduling.Effort"], resolvedStatus: "done", timeZone: "Europe/Amsterdam", boards: [board] });
  });

  it("lets the readers and writers follow and reads everything again, and tells every open page", async () => {
    const events: PlannerEvent[] = [];
    await listen("planner_events", (payload) => void events.push(JSON.parse(payload) as PlannerEvent));
    await send(app(), "PUT", "/api/settings/mapping/jira", { fields: jiraFields, boards: [] });
    expect(followed).toEqual(["mapping"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toContainEqual({ type: "settings.changed" });
  });

  it("says what's wrong with the form, and which fields, and saves nothing", async () => {
    const jiraResponse = await send(app(), "PUT", "/api/settings/mapping/jira", { fields: { ...jiraFields, storyPointsField: " " }, boards: [0] });
    expect(jiraResponse.status).toBe(400);
    const jiraBody = (await jiraResponse.json()) as { error: string; fields: Record<string, string> };
    expect(jiraBody.fields["fields.storyPointsField"]).toBe("Name the field that holds an issue's story points, such as customfield_10016.");
    expect(Object.keys(jiraBody.fields).sort()).toEqual(["boards", "fields.storyPointsField"]);

    const adoResponse = await send(app(), "PUT", "/api/settings/mapping/azure-devops", { fields: { storyPointsField: [], timeZone: "Europe/Sluis" } });
    expect(adoResponse.status).toBe(400);
    const adoBody = (await adoResponse.json()) as { fields: Record<string, string> };
    expect(Object.keys(adoBody.fields).sort()).toEqual(["fields.storyPointsField", "fields.timeZone"]);

    expect(await readMapping(db)).toEqual({ jiraBoards: [] });
    expect(followed).toEqual([]);
  });

  it("takes nothing but the mapping: no token, and no setting it doesn't know", async () => {
    const response = await send(app(), "PUT", "/api/settings/mapping/jira", { fields: jiraFields, boards: [], readToken: "jira-read-token" });
    expect(response.status).toBe(400);
    expect(await db.select().from(appSecrets)).toEqual([]);
  });
});
