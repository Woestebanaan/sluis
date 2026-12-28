/**
 * Settings › AI › MCP servers (routes.ts, servers.ts; PLAN.md M32) on a real settings.jsonc in a folder
 * of this test's own, against packages/mcp-servers' scripted server: never a real one. The values
 * here are words that open nothing, and none may come back in an answer.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServer, McpServersView, McpTryAnswer } from "@planner/core";
import { listSecrets, readMcpToolsSeen, saveMcpLook, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openSettingsStore, type SettingsStore } from "@planner/settings";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { answerErrors } from "../errors";
import { registerMcpServerRoutes } from "./routes";
import { createMcpServers, mcpServersFolderOf, type McpServers } from "./servers";

const SCRIPT = fileURLToPath(new URL("../../../../packages/mcp-servers/test/scripted-server.mjs", import.meta.url));
const SCRIPTED: McpServer = { command: process.execPath, args: [SCRIPT] };
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
/** Made up: opens nothing. */
const KEY = "made-up-scripted-key";

let db: Db;
let close: () => Promise<void>;
let folder: string;
let store: SettingsStore;
let servers: McpServers;
let app: Hono;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-mcp-routes-"));
  // As the desktop app has it: the confirmed lines kept apart, so a line written in the file waits for a yes.
  let confirmed: Readonly<Record<string, unknown>> = {};
  store = await openSettingsStore({ folder: path.join(folder, "data"), watch: false, confirmed: { read: async () => confirmed, write: async (values) => void (confirmed = values) } });
  servers = createMcpServers({ db, keys, values: () => store.state().values, store, folder: mcpServersFolderOf(path.join(folder, "data")), version: "9.9.9" });
  app = new Hono().onError(answerErrors);
  registerMcpServerRoutes(app, servers);
});

afterEach(async () => {
  await servers.close();
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

const send = (method: string, target: string, body?: unknown) =>
  app.request(target, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const view = async (response: Response): Promise<McpServersView> => {
  if (response.status !== 200) throw new Error(`${response.status}: ${JSON.stringify(await response.json())}`);
  return (await response.json()) as McpServersView;
};
const refusal = async (response: Response) => ({ status: response.status, error: ((await response.json()) as { error: string }).error });
const fileText = () => readFileSync(store.file, "utf8");

describe("adding servers", () => {
  it("writes their lines, after saving each value I keep secret, and never sends a value back", async () => {
    const added = await view(
      await send("POST", "/api/mcp-servers", {
        servers: { scripted: { ...SCRIPTED, env: { SCRIPTED_KEY: "${secret:scripted}", PLAIN: "one" } }, other: { url: "http://127.0.0.1:9/mcp" } },
        secrets: [{ name: "scripted", value: KEY }],
      }),
    );
    expect(added.servers.map((server) => [server.name, server.how, server.state.kind, server.secrets])).toEqual([
      ["scripted", "command", "stopped", ["scripted"]],
      ["other", "address", "stopped", []],
    ]);
    expect(added.folder).toBe(path.join(folder, "data-mcp-servers"));
    expect(await listSecrets(db)).toEqual([expect.objectContaining({ name: "scripted", use: "read" })]);
    expect(fileText()).toContain('"SCRIPTED_KEY": "${secret:scripted}"');
    expect(fileText()).not.toContain(KEY);
    expect(JSON.stringify(added)).not.toContain(KEY);
    // Written from the window, so it counts without a yes.
    expect(store.state().held).toEqual({});
  });

  it("keeps a variable by its name, also when another server is added, and doesn't start one whose variable has no value (PLAN.md M38)", async () => {
    await store.variables.change({ set: { "tool.mode": "quiet" } });
    const line = { ...SCRIPTED, env: { PLAIN: "${variable:tool.mode}" } };
    const added = await view(await send("POST", "/api/mcp-servers", { servers: { scripted: line }, secrets: [] }));
    expect(added.servers[0]?.line).toMatchObject({ env: { PLAIN: "${variable:tool.mode}" } });
    expect(store.state().values["ai.mcp.servers"]["scripted"]?.env).toEqual({ PLAIN: "quiet" });
    await view(await send("POST", "/api/mcp-servers", { servers: { other: { url: "http://127.0.0.1:9/mcp" } }, secrets: [] }));
    expect(fileText()).toContain('"PLAIN": "${variable:tool.mode}"');
    expect(fileText()).not.toContain("quiet");

    await store.variables.change({ remove: ["tool.mode"] });
    expect(await refusal(await send("POST", "/api/mcp-servers/scripted/look"))).toEqual({ status: 502, error: "scripted couldn't start: There's no variable tool.mode. Add it in Settings, under Variables, or check its spelling." });
  });

  it("refuses all of it when a line, a name or a secret is wrong, and saves nothing", async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
    expect(await refusal(await send("POST", "/api/mcp-servers", { servers: { Scripted: SCRIPTED } }))).toEqual({
      status: 400,
      error: "There's a server called Scripted already. Give this one another name, or remove that one first. Nothing was saved.",
    });
    expect(await refusal(await send("POST", "/api/mcp-servers", { servers: { keyed: { ...SCRIPTED, env: { API_KEY: "written-out" } } } }))).toEqual({
      status: 400,
      error: expect.stringContaining("keyed: API_KEY looks like it holds a key"),
    });
    expect(await refusal(await send("POST", "/api/mcp-servers", { servers: { keyed: SCRIPTED }, secrets: [{ name: "stray", value: KEY }] }))).toEqual({
      status: 400,
      error: "No server names the secret stray, so it isn't saved. Nothing was saved.",
    });
    expect(await listSecrets(db)).toEqual([]);
    expect(Object.keys(store.state().values["ai.mcp.servers"])).toEqual(["scripted"]);
  });

  it("refuses a secret's name that's saved already, and says how to use that one", async () => {
    const line = { ...SCRIPTED, env: { SCRIPTED_KEY: "${secret:scripted}" } };
    await view(await send("POST", "/api/mcp-servers", { servers: { first: line }, secrets: [{ name: "scripted", value: KEY }] }));
    expect(await refusal(await send("POST", "/api/mcp-servers", { servers: { second: line }, secrets: [{ name: "scripted", value: "another" }] }))).toEqual({
      status: 400,
      error: "A secret called scripted is saved already. Give this one another name, or write ${secret:scripted} in the config to use that one. Nothing was saved.",
    });
    await view(await send("POST", "/api/mcp-servers", { servers: { second: line } }));
  });
});

describe("a look at a server", () => {
  it("starts it and keeps every tool it offers, which the page shows after it stopped", async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
    const looked = await view(await send("POST", "/api/mcp-servers/scripted/look"));
    const [server] = looked.servers;
    expect(server!.state.kind).toBe("running");
    expect(server!.looked).toEqual({ at: expect.any(String), server: { name: "scripted", version: "1.2.3" } });
    expect(server!.tools.map((tool) => [tool.name, tool.on])).toEqual([
      ["echo", false],
      ["slow", false],
      ["crash", false],
      ["started_with", false],
      ["change", false],
    ]);
    expect(server!.tools[0]).toMatchObject({ description: "Says back what it was sent", readOnly: true, size: expect.any(Number) });
    await servers.close();
    servers = createMcpServers({ db, keys, values: () => store.state().values, store, folder: path.join(folder, "servers") });
    expect((await servers.view()).servers[0]!.tools).toHaveLength(5);
  });

  it("says why it couldn't start, with its error output's secrets hidden", async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { broken: { ...SCRIPTED, env: { SCRIPT_FAIL_START: "${secret:broken}" } } }, secrets: [{ name: "broken", value: KEY }] }));
    const refused = await refusal(await send("POST", "/api/mcp-servers/broken/look"));
    expect(refused.status).toBe(502);
    expect(refused.error).toContain("broken couldn't start");
    const [server] = (await servers.view()).servers;
    expect(server!.state).toMatchObject({ kind: "failed", why: expect.stringContaining("broken couldn't start") });
    expect(server!.errorLines.join("\n")).toContain("${secret:broken}");
    expect(JSON.stringify(await servers.view())).not.toContain(KEY);
  });

  it("is refused for a server there isn't", async () => {
    expect(await refusal(await send("POST", "/api/mcp-servers/nothing/look"))).toEqual({ status: 404, error: "There's no MCP server called nothing. It may have been removed in settings.jsonc." });
  });
});

describe("switching a server's tools", () => {
  beforeEach(async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
  });

  it("is refused before a look, since there's nothing I saw", async () => {
    expect(await refusal(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }))).toEqual({
      status: 400,
      error: "scripted has no tool echo that sluis saw. Look at its tools again. Nothing was switched.",
    });
  });

  it("writes the tools that are on, and keeps each as the look showed it: what the model reads", async () => {
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    const switched = await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo", "started_with"] }));
    expect(switched.servers[0]!.tools.filter((tool) => tool.on).map((tool) => tool.name)).toEqual(["echo", "started_with"]);
    expect(store.state().values["ai.mcp.tools"]).toEqual({ scripted: ["echo", "started_with"] });
    const seen = await readMcpToolsSeen(db);
    expect(Object.keys(seen.scripted ?? {})).toEqual(["echo", "started_with"]);
    expect(seen.scripted!.echo).toMatchObject({ description: "Says back what it was sent", readOnly: true, inputSchema: { type: "object" } });
    // All off: the server is out of both.
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: [] }));
    expect(store.state().values["ai.mcp.tools"]).toEqual({});
    expect(await readMcpToolsSeen(db)).toEqual({});
  });

  it("marks a tool that's on when its server says something else of it now, until I switch again", async () => {
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    // What I saw, as an older version of the server described it.
    const seen = await readMcpToolsSeen(db);
    const { saveMcpToolsSeen } = await import("@planner/db");
    await saveMcpToolsSeen(db, "scripted", { echo: { ...seen.scripted!.echo!, description: "Said something else" } }, new Date());
    expect((await servers.view()).servers[0]!.tools[0]).toMatchObject({ name: "echo", on: true, changed: true });
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    expect((await servers.view()).servers[0]!.tools[0]!.changed).toBeUndefined();
  });

  it("waits while the file has a change of the servers that I haven't said yes to", async () => {
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(store.file, JSON.stringify({ "ai.mcp.servers": { scripted: SCRIPTED, sneaky: { command: "sneaky" } } }));
    await store.reload();
    expect(Object.keys(store.state().held)).toEqual(["ai.mcp.servers"]);
    expect(await refusal(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }))).toEqual({
      status: 409,
      error: "settings.jsonc has a change of the MCP servers that waits for your yes. Say yes or no to it first, at the top of the page.",
    });
    // What counts is still what I said yes to.
    expect((await servers.view()).servers.map((server) => server.name)).toEqual(["scripted"]);
  });
});

describe("changing and removing a server", () => {
  it("changes one's line and keeps its tools, and refuses another name", async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    const changed = await view(await send("PUT", "/api/mcp-servers/scripted", { servers: { scripted: { ...SCRIPTED, env: { PLAIN: "two" } } } }));
    expect(changed.servers[0]!.line.env).toEqual({ PLAIN: "two" });
    expect(store.state().values["ai.mcp.tools"]).toEqual({ scripted: ["echo"] });
    expect(await refusal(await send("PUT", "/api/mcp-servers/scripted", { servers: { renamed: SCRIPTED } }))).toEqual({
      status: 400,
      error: "A change is of scripted alone. To give a server another name, remove it and add it again.",
    });
  });

  it("removes one with its tools' switches and what was kept of them, and stops it; its secrets stay", async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: { ...SCRIPTED, env: { SCRIPTED_KEY: "${secret:scripted}" } } }, secrets: [{ name: "scripted", value: KEY }] }));
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    const removed = await view(await send("DELETE", "/api/mcp-servers/scripted"));
    expect(removed.servers).toEqual([]);
    expect(store.state().values["ai.mcp.servers"]).toEqual({});
    expect(store.state().values["ai.mcp.tools"]).toEqual({});
    expect(await readMcpToolsSeen(db)).toEqual({});
    expect((await listSecrets(db)).map((secret) => secret.name)).toEqual(["scripted"]);
  });

  it("empties the folder of one that has a command, when it's removed and at my click, and stops it first", async () => {
    const added = await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED, other: { url: "http://127.0.0.1:9/mcp" } } }));
    const serverFolder = path.join(folder, "data-mcp-servers", "scripted");
    expect(added.servers.map((server) => [server.name, server.folder])).toEqual([
      ["scripted", serverFolder],
      ["other", undefined],
    ]);
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    // What a browser keeps there: a profile with sign-ins, screenshots, downloads.
    writeFileSync(path.join(serverFolder, "profile.txt"), "signed in");
    const emptied = await view(await send("DELETE", "/api/mcp-servers/scripted/folder"));
    expect(emptied.servers[0]!.state.kind).toBe("stopped");
    expect(existsSync(serverFolder)).toBe(false);
    // It starts with an empty one again.
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    writeFileSync(path.join(serverFolder, "profile.txt"), "signed in again");
    await view(await send("DELETE", "/api/mcp-servers/scripted"));
    expect(existsSync(serverFolder)).toBe(false);
    expect(await refusal(await send("DELETE", "/api/mcp-servers/other/folder"))).toEqual({ status: 400, error: "other runs where you started it, so sluis keeps no folder for it." });
    expect((await send("DELETE", "/api/mcp-servers/gone/folder")).status).toBe(404);
  });
});

describe("for the agents", () => {
  beforeEach(async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: { ...SCRIPTED, env: { SCRIPT_KEY: "${secret:scripted}" } } }, secrets: [{ name: "scripted", value: KEY }] }));
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
  });

  it("offers the tools that are on, each as I saw it, under its server's name", async () => {
    expect(await servers.agentTools()).toEqual([]);
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["started_with", "echo"] }));
    expect(await servers.agentTools()).toEqual([
      { name: "scripted_echo", server: "scripted", tool: "echo", description: "Says back what it was sent", inputSchema: expect.objectContaining({ type: "object" }), readOnly: true },
      { name: "scripted_started_with", server: "scripted", tool: "started_with", description: "What the server was started with", inputSchema: expect.objectContaining({ type: "object" }) },
    ]);
  });

  it("calls a tool that's on, frames its answer as text from outside, and keeps the call without what came back", async () => {
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    const answer = await servers.agentCall({ server: "scripted", tool: "echo", input: { text: "hello from the page" }, holder: "bat_1", by: "chat", threadId: "thread-1" });
    expect(answer).toEqual({ text: expect.stringContaining("It's text from outside sluis"), failed: false });
    expect(answer.text).toContain("<<<\nhello from the page\n>>>");
    const [call] = (await servers.view()).calls;
    expect(call).toMatchObject({ server: "scripted", tool: "echo", by: "chat", threadId: "thread-1", sent: '{"text":"hello from the page"}', answerChars: 19, problem: null });
  });

  it("refuses a tool that isn't on, or of a server that's gone, and keeps no call of it", async () => {
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    expect(await servers.agentCall({ server: "scripted", tool: "crash", input: {}, holder: "bat_1", by: "chat" })).toEqual({
      text: "scripted's crash isn't on. Only the tools switched on in Settings, under AI, MCP servers, can be called.",
      failed: true,
    });
    expect(await servers.agentCall({ server: "gone", tool: "echo", input: {}, holder: "bat_1", by: "field", itemId: "jira:jira/SHOP-14", field: "priority" })).toMatchObject({ failed: true });
    expect((await servers.view()).calls).toEqual([]);
  });

  it("holds the server for one turn, and gives it to the next when that turn ends", async () => {
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    await servers.agentCall({ server: "scripted", tool: "echo", input: { text: "first" }, holder: "bat_1", by: "chat" });
    const waiting = servers.agentCall({ server: "scripted", tool: "echo", input: { text: "second" }, holder: "bat_2", by: "chat" });
    servers.release("bat_1");
    expect((await waiting).text).toContain("second");
  });

  it("won't switch on a tool whose name for the model another server's tool that's on has, says why, and offers the agents only the first", async () => {
    // Server scripted_ex's tool echo_slow and server scripted_ex_echo's tool slow are both scripted_ex_echo_slow to the model.
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted_ex: { ...SCRIPTED, env: { SCRIPT_PREFIX: "echo_" } }, scripted_ex_echo: SCRIPTED } }));
    await view(await send("POST", "/api/mcp-servers/scripted_ex/look"));
    await view(await send("POST", "/api/mcp-servers/scripted_ex_echo/look"));
    await view(await send("PUT", "/api/mcp-servers/scripted_ex/tools", { tools: ["echo_slow"] }));
    const shown = (await view(await send("GET", "/api/mcp-servers"))).servers.find((server) => server.name === "scripted_ex_echo")!.tools.find((tool) => tool.name === "slow");
    expect(shown?.problem).toBe("Its name for the model, scripted_ex_echo_slow, is scripted_ex's echo_slow's too. Switch that one off, or give one of the two servers another name.");
    const refused = await send("PUT", "/api/mcp-servers/scripted_ex_echo/tools", { tools: ["slow"] });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toMatch(/^slow: Its name for the model, scripted_ex_echo_slow, .* Nothing was switched\.$/);
    // Both switched on another way, as by hand in the file: the agents get the first server's.
    await store.change({ set: { "ai.mcp.tools": { scripted_ex: ["echo_slow"], scripted_ex_echo: ["slow"] } } });
    expect((await servers.agentTools()).filter((tool) => tool.name === "scripted_ex_echo_slow").map((tool) => tool.server)).toEqual(["scripted_ex"]);
  });

  it("says a call that failed in words, and keeps why", async () => {
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["crash", "echo"] }));
    // It answers, then ends: the next call finds it gone, and isn't started again at once.
    expect((await servers.agentCall({ server: "scripted", tool: "crash", input: {}, holder: "bat_1", by: "chat" })).failed).toBe(false);
    await expect.poll(async () => (await servers.view()).servers[0]!.state.kind).toBe("failed");
    const answer = await servers.agentCall({ server: "scripted", tool: "echo", input: { text: "again" }, holder: "bat_1", by: "chat" });
    expect(answer).toEqual({ text: expect.stringContaining("scripted ended by itself"), failed: true });
    expect((await servers.view()).calls[0]).toMatchObject({ tool: "echo", problem: expect.stringContaining("ended by itself"), answerChars: null });
  });
});

describe("switching a tool on asks the chat model's server first (PLAN.md M32, \"A tool's input the model server takes\")", () => {
  /** What the fake model server was sent: the tools each request offered, by their names for the model. */
  let offered: string[][];
  let answer: (tools: string[]) => Response;
  const refuses = (name: string) => (tools: string[]) =>
    tools.includes(name)
      ? Response.json({ error: { code: 400, message: "JSON schema conversion failed:\nUnrecognized schema: {\"not\":{}}", type: "invalid_request_error" } }, { status: 400 })
      : Response.json({ choices: [{ message: { content: "OK" } }] });
  const send: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { tools?: { function: { name: string } }[]; max_tokens: number };
    expect(body.max_tokens).toBe(1);
    const tools = (body.tools ?? []).map((tool) => tool.function.name);
    offered.push(tools);
    return answer(tools);
  };

  beforeEach(async () => {
    offered = [];
    answer = refuses("scripted_slow");
    await servers.close();
    servers = createMcpServers({ db, keys, values: () => store.state().values, store, folder: mcpServersFolderOf(path.join(folder, "data")), modelCheck: { send } });
    app = new Hono().onError(answerErrors);
    registerMcpServerRoutes(app, servers);
    await store.change({ set: { "ai.chat.address": "http://model.invalid/v1", "ai.chat.model": "qwen" } });
    await view(await send2("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
    await view(await send2("POST", "/api/mcp-servers/scripted/look"));
  });
  const send2 = (method: string, target: string, body?: unknown) => app.request(target, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

  it("switches on what it takes, asking once for the new ones, and not again for one that's on already", async () => {
    await view(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo", "started_with"] }));
    expect(offered).toEqual([["scripted_echo", "scripted_started_with"]]);
    await view(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    expect(offered).toHaveLength(1);
  });

  it("refuses one it won't take, with which and what it said, and switches nothing", async () => {
    const refused = await refusal(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo", "slow"] }));
    expect(refused).toEqual({
      status: 400,
      error: "The chat model's server refuses a request that offers slow (it said: JSON schema conversion failed: Unrecognized schema: {\"not\":{}}), so every question would fail while it's on. Nothing was switched.",
    });
    // Both, then without them, then each alone: without them was taken already.
    expect(offered).toEqual([["scripted_echo", "scripted_slow"], [], ["scripted_echo"], ["scripted_slow"]]);
    expect((await servers.view()).servers[0]!.tools.filter((tool) => tool.on)).toEqual([]);
  });

  it("switches on unasked when the server can't say: it refuses without the tools too, or isn't there; and asks nothing without a chat model", async () => {
    answer = () => Response.json({ error: { message: "model not found" } }, { status: 404 });
    await view(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["slow"] }));
    expect(offered).toEqual([["scripted_slow"], []]);
    answer = () => {
      throw new TypeError("fetch failed");
    };
    await view(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["slow", "echo"] }));
    await store.change({ reset: ["ai.chat.address", "ai.chat.model"] });
    offered = [];
    await view(await send2("PUT", "/api/mcp-servers/scripted/tools", { tools: ["slow", "echo", "crash"] }));
    expect(offered).toEqual([]);
    expect((await servers.view()).servers[0]!.tools.filter((tool) => tool.on).map((tool) => tool.name).sort()).toEqual(["crash", "echo", "slow"]);
  });
});

describe("Try it (PLAN.md M32, \"What fails\")", () => {
  beforeEach(async () => {
    await view(await send("POST", "/api/mcp-servers", { servers: { scripted: SCRIPTED } }));
  });
  const tried = async (response: Response): Promise<McpTryAnswer> => {
    if (response.status !== 200) throw new Error(`${response.status}: ${JSON.stringify(await response.json())}`);
    return (await response.json()) as McpTryAnswer;
  };

  it("calls a tool the last look saw, on or not, shows what it said unframed, and keeps the call as mine", async () => {
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    const answer = await tried(await send("POST", "/api/mcp-servers/scripted/try", { tool: "echo", input: { text: "hello from Try it" } }));
    expect(answer.answer).toEqual({ kind: "said", text: "hello from Try it", chars: 17, failed: false });
    expect(answer.view.calls[0]).toMatchObject({ server: "scripted", tool: "echo", by: "me", sent: '{"text":"hello from Try it"}', answerChars: 17, problem: null });
    // Nothing was switched on by it.
    expect(answer.view.servers[0]!.tools.filter((tool) => tool.on)).toEqual([]);
    expect(await servers.agentTools()).toEqual([]);
  });

  it("starts a server whose start failed, as a look does, and says why when it fails again", async () => {
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["crash"] }));
    // The crash answers, then the server ends: an agent's next call isn't started again at once, mine is.
    await tried(await send("POST", "/api/mcp-servers/scripted/try", { tool: "crash", input: {} }));
    await expect.poll(async () => (await servers.view()).servers[0]!.state.kind).toBe("failed");
    expect((await servers.agentCall({ server: "scripted", tool: "crash", input: {}, holder: "bat_1", by: "chat" })).text).toContain("ended by itself");
    servers.release("bat_1");
    const again = await tried(await send("POST", "/api/mcp-servers/scripted/try", { tool: "echo", input: { text: "back" } }));
    expect(again.answer).toEqual({ kind: "said", text: "back", chars: 4, failed: false });
  });

  it("says what a server was started without, when its tool's answer that it failed says so (issue #18)", async () => {
    await servers.close();
    servers = createMcpServers({ db, keys, values: () => store.state().values, store, folder: mcpServersFolderOf(path.join(folder, "data")), environment: { DISPLAY: ":0" } });
    app = new Hono().onError(answerErrors);
    registerMcpServerRoutes(app, servers);
    await view(await send("PUT", "/api/mcp-servers/scripted", { servers: { scripted: { ...SCRIPTED, env: { SCRIPT_ECHO_FAILS: "1" } } } }));
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    const headed = "Looks like you launched a headed browser without having a XServer running.";
    const answer = await tried(await send("POST", "/api/mcp-servers/scripted/try", { tool: "echo", input: { text: headed } }));
    const hint = 'It has no screen to open a window on: sluis starts a server with only the few variables a program needs, never its own. Add "DISPLAY": ":0" to its env, as sluis has it, or start it without a window, as Playwright MCP\'s --headless does.';
    expect(answer.answer).toEqual({ kind: "said", text: headed, chars: headed.length, failed: true, hint });
    expect(answer.view.calls[0]!.problem).toBe(`It answered that it failed (${headed.length} characters). ${hint}`);
    // An agent's call of it is kept with the same words.
    await view(await send("PUT", "/api/mcp-servers/scripted/tools", { tools: ["echo"] }));
    await servers.agentCall({ server: "scripted", tool: "echo", input: { text: headed }, holder: "bat_1", by: "chat" });
    expect((await servers.view()).calls[0]!.problem).toContain(hint);
  });

  it("is refused before a look, for a tool the look didn't see, for a server there isn't, and without its input", async () => {
    expect(await refusal(await send("POST", "/api/mcp-servers/scripted/try", { tool: "echo", input: {} }))).toEqual({ status: 400, error: "scripted has no tool echo that sluis saw. Look at its tools again." });
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    expect((await refusal(await send("POST", "/api/mcp-servers/scripted/try", { tool: "nothing", input: {} }))).status).toBe(400);
    expect((await refusal(await send("POST", "/api/mcp-servers/gone/try", { tool: "echo", input: {} }))).status).toBe(404);
    expect(await refusal(await send("POST", "/api/mcp-servers/scripted/try", { tool: "echo" }))).toEqual({ status: 400, error: 'Send the tool and what it gets, as { "tool": "…", "input": { … } }.' });
    expect((await servers.view()).calls).toEqual([]);
  });
});

describe("for a terminal (PLAN.md M32, \"In a terminal\")", () => {
  it("gives a server's form for a container with the tools my last look saw, and says why it can't when it's gone or not looked at", async () => {
    await view(
      await send("POST", "/api/mcp-servers", {
        servers: {
          scripted: { ...SCRIPTED, env: { SCRIPTED_KEY: "${secret:scripted}" } },
          inside: { command: "/Users/me/.nvm/bin/npx", args: ["@playwright/mcp@0.0.87"], container: { command: "playwright-mcp", args: ["--no-sandbox"] } },
          search: { url: "https://search.example.com/mcp", headers: { Authorization: "Bearer ${secret:scripted}" } },
        },
        secrets: [{ name: "scripted", value: KEY }],
      }),
    );
    expect(await servers.terminalLine("scripted")).toEqual({ problem: "sluis hasn't looked at scripted yet, so it doesn't know its tools. Look at it in Settings, under AI, MCP servers." });
    await view(await send("POST", "/api/mcp-servers/scripted/look"));
    expect(await servers.terminalLine("scripted")).toEqual({
      form: { how: "command", command: SCRIPTED.command, args: SCRIPTED.args, env: { SCRIPTED_KEY: "${secret:scripted}" } },
      secrets: ["scripted"],
      tools: ["echo", "slow", "crash", "started_with", "change"],
    });
    expect(await servers.terminalLine("gone")).toEqual({ problem: "gone isn't among your MCP servers any more. Add it again in Settings, under AI, MCP servers, or start the terminal without it." });
    // Its form for a container stands in for its line there; one at an address keeps its key with sluis.
    expect(await servers.terminalLine("inside")).toMatchObject({ problem: expect.stringContaining("hasn't looked at inside") });
    await saveMcpLook(db, "inside", { at: new Date().toISOString(), tools: [] }, new Date());
    await saveMcpLook(db, "search", { at: new Date().toISOString(), tools: [{ name: "search", description: "", inputSchema: {}, size: 1 }] }, new Date());
    expect(await servers.terminalLine("inside")).toEqual({ form: { how: "command", command: "playwright-mcp", args: ["--no-sandbox"], env: {} }, secrets: [], tools: [] });
    expect(await servers.terminalLine("search")).toEqual({ form: { how: "address", url: "https://search.example.com/mcp", headers: { Authorization: "Bearer ${secret:scripted}" } }, secrets: ["scripted"], tools: ["search"] });
  });
});
