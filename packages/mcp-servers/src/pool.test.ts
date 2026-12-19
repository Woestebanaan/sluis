/**
 * The pool against scripted servers (test/scripted-server.mjs over stdio, and one over Streamable
 * HTTP made here): never a real server. Each test's servers start in a folder of its own.
 */
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { McpServer } from "@planner/core";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ServerPool, type CallAnswer, type PoolOptions } from "./index";

const SCRIPT = fileURLToPath(new URL("../test/scripted-server.mjs", import.meta.url));
const SCRIPTED: McpServer = { command: process.execPath, args: [SCRIPT] };
/** Made up: no test holds a real key. */
const SECRETS = new Map([["scripted", "made-up-scripted-key"]]);

let folder: string;
let pool: ServerPool;

const openSecrets: PoolOptions["openSecrets"] = async (names) => ({
  values: new Map(names.flatMap((name) => (SECRETS.has(name) ? [[name, SECRETS.get(name)!] as const] : []))),
  problems: names.filter((name) => !SECRETS.has(name)).map((name) => `No secret is saved as ${name}.`),
});

function poolWith(limits: PoolOptions["limits"] = {}, environment: PoolOptions["environment"] = {}, usualFolders: readonly string[] = []): ServerPool {
  return new ServerPool({ folderOf: (server) => path.join(folder, server), openSecrets, limits, version: "9.9.9", environment, usualFolders });
}

const textOf = (answer: CallAnswer): string => {
  if (!answer.ok) throw new Error(answer.problem);
  return answer.result.content.map((part) => (part.type === "text" ? part.text : `[${part.type}]`)).join("");
};

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "sluis-mcp-pool-"));
  pool = poolWith();
});

afterEach(async () => {
  await pool.close();
  rmSync(folder, { recursive: true, force: true });
});

describe("a server with a command", () => {
  it("is started at a look, which lists its tools with the server's word on each and what each takes", async () => {
    expect(pool.state("scripted")).toEqual({ kind: "stopped" });
    const look = await pool.look("scripted", SCRIPTED);
    expect(look.server).toEqual({ name: "scripted", version: "1.2.3" });
    expect(look.instructions).toBe("Use echo first.");
    expect(look.tools.map((tool) => tool.name)).toEqual(["echo", "slow", "crash", "started_with", "change"]);
    expect(look.tools[0]).toMatchObject({ name: "echo", description: "Says back what it was sent", readOnly: true });
    expect(look.tools[1]).toMatchObject({ name: "slow", title: "Slow one" });
    expect(look.tools[2]).toMatchObject({ destructive: true });
    expect(look.tools[0]!.size).toBe(
      JSON.stringify({ type: "function", function: { name: "scripted_echo", description: "Says back what it was sent", parameters: { type: "object", properties: { text: { type: "string" } } } } }).length,
    );
    expect(pool.state("scripted")).toMatchObject({ kind: "running", toolsChanged: false });
  });

  it("answers a call, and is started by one too", async () => {
    expect(textOf(await pool.call("scripted", SCRIPTED, "echo", { text: "hello" }, { holder: "turn-1" }))).toBe("hello");
    expect(pool.state("scripted").kind).toBe("running");
  });

  it("is started in its own folder, with the few variables a program needs and what its env adds, never sluis's own", async () => {
    process.env.SLUIS_OWN_SECRET_FOR_THE_TEST = "not for a server";
    try {
      const line: McpServer = { ...SCRIPTED, env: { SCRIPT_KEY: "${secret:scripted}", PLAIN: "as written" } };
      const said = JSON.parse(textOf(await pool.call("scripted", line, "started_with", { variable: "SCRIPT_KEY" }, { holder: "t" }))) as { cwd: string; names: string[]; value: string };
      // As the system names it: on a Mac the temporary folder is under /var, a link to /private/var, which the server is told.
      expect(said.cwd).toBe(realpathSync(path.join(folder, "scripted")));
      expect(said.value).toBe("made-up-scripted-key");
      expect(said.names).toContain("PLAIN");
      expect(said.names).not.toContain("SLUIS_OWN_SECRET_FOR_THE_TEST");
      // A Node program on a Mac sets __CF_USER_TEXT_ENCODING (the user's text encoding) for itself when it starts: macOS's, not passed by sluis.
      const itsOwn = process.platform === "darwin" ? ["__CF_USER_TEXT_ENCODING"] : [];
      expect(said.names.filter((name) => !["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER", "PLAIN", "SCRIPT_KEY", ...itsOwn].includes(name))).toEqual([]);
    } finally {
      delete process.env.SLUIS_OWN_SECRET_FOR_THE_TEST;
    }
  });

  it("keeps the last lines of its error output to itself, with the values of its secrets hidden", async () => {
    await pool.look("scripted", { ...SCRIPTED, env: { SCRIPT_KEY: "${secret:scripted}" } });
    await expect.poll(() => pool.errorLines("scripted")).toEqual(["started with key ${secret:scripted}"]);
  });

  it("isn't started without its secrets, and says which", async () => {
    await expect(pool.look("scripted", { ...SCRIPTED, env: { SCRIPT_KEY: "${secret:gone}" } })).rejects.toThrow("scripted couldn't start: No secret is saved as gone.");
    expect(pool.state("scripted")).toMatchObject({ kind: "failed", why: "scripted couldn't start: No secret is saved as gone." });
  });

  it("says why it couldn't start, with what it wrote, and a call doesn't try it again at once", async () => {
    const failing: McpServer = { ...SCRIPTED, env: { SCRIPT_FAIL_START: "port taken" } };
    await expect(pool.look("failing", failing)).rejects.toThrow(/^failing couldn't start: it ended before it answered\. It wrote: second line$/);
    expect(pool.state("failing")).toMatchObject({ kind: "failed", errorLines: ["can't start: port taken", "second line"] });
    const call = await pool.call("failing", failing, "echo", {}, { holder: "t" });
    expect(call).toMatchObject({ ok: false, problem: "failing couldn't start: it ended before it answered. It wrote: second line Look at it on the settings page to try again." });
    // A call I make with Try it starts it again, as a look does, once the turn above gave it back.
    pool.release("t");
    const tried = await pool.call("failing", failing, "echo", {}, { holder: "try", always: true });
    expect(tried).toMatchObject({ ok: false, problem: "failing couldn't start: it ended before it answered. It wrote: second line" });
  });

  it("that failed for the lack of a screen says so, with the screen sluis has (issue #18)", async () => {
    await pool.close();
    pool = poolWith({}, { DISPLAY: ":0", HOME: "/home/me" });
    const windowed: McpServer = { ...SCRIPTED, env: { SCRIPT_FAIL_START: "Missing X server or $DISPLAY" } };
    await expect(pool.look("windowed", windowed)).rejects.toThrow(
      'windowed couldn\'t start: it ended before it answered. It wrote: second line It has no screen to open a window on: sluis starts a server with only the few variables a program needs, never its own. Add "DISPLAY": ":0" to its env, as sluis has it, or start it without a window, as Playwright MCP\'s --headless does.',
    );
    // Given one in its line, the failure is something else.
    await expect(pool.look("windowed", { ...windowed, env: { ...windowed.env, DISPLAY: ":0" } })).rejects.toThrow(/second line$/);
  });

  it("whose command isn't found says to give its full path", async () => {
    await expect(pool.look("nowhere", { command: "sluis-no-such-command-for-the-test" })).rejects.toThrow(
      'nowhere couldn\'t start: its command sluis-no-such-command-for-the-test wasn\'t found. Give its full path as the command: what "which sluis-no-such-command-for-the-test" says in a terminal.',
    );
    await expect(pool.look("gone", { command: "/nowhere/bin/npx" })).rejects.toThrow("gone couldn't start: its command /nowhere/bin/npx wasn't found, or the program its first line names wasn't. Check its path.");
  });

  it("given by its full path finds the program beside it, as npx does its node (issue #17)", async () => {
    // npx is a script that asks `env` for node, and sluis opened from the Dock has neither on its PATH: the same, with a node of another name.
    const bin = path.join(folder, "made-up node", "bin");
    mkdirSync(bin, { recursive: true });
    symlinkSync(process.execPath, path.join(bin, "sluis-test-node"));
    const command = path.join(bin, "made-up-npx");
    writeFileSync(command, `#!/bin/sh\nexec sluis-test-node "$@"\n`);
    chmodSync(command, 0o755);
    const look = await pool.look("beside", { command, args: [SCRIPT] });
    expect(look.tools.map((tool) => tool.name)).toContain("echo");
    // Its folder comes first, and the rest of sluis's PATH stays.
    expect(JSON.parse(textOf(await pool.call("beside", { command, args: [SCRIPT] }, "started_with", { variable: "PATH" }, { holder: "t" })))).toMatchObject({ value: `${bin}${path.delimiter}${process.env.PATH}` });
    // A PATH of the line's own is taken as it is, so here the program beside it isn't found.
    await expect(pool.look("own", { command, args: [SCRIPT], env: { PATH: "/usr/bin:/bin" } })).rejects.toThrow(/^own couldn't start: it ended before it answered\. It wrote: .*sluis-test-node.*not found/);
  });

  it("given by its name is found in the usual folders too, after sluis's own PATH (2026-12-17)", async () => {
    // As above, in a folder that isn't on sluis's PATH, as /usr/local/bin isn't on the one the Dock gives.
    const usual = path.join(folder, "usual", "bin");
    mkdirSync(usual, { recursive: true });
    symlinkSync(process.execPath, path.join(usual, "sluis-test-node"));
    writeFileSync(path.join(usual, "sluis-made-up-npx"), `#!/bin/sh\nexec sluis-test-node "$@"\n`);
    chmodSync(path.join(usual, "sluis-made-up-npx"), 0o755);
    const named: McpServer = { command: "sluis-made-up-npx", args: [SCRIPT] };
    await expect(pool.look("named", named)).rejects.toThrow(/^named couldn't start: its command sluis-made-up-npx wasn't found\./);
    pool = poolWith({}, {}, [path.dirname(process.execPath), usual]);
    expect((await pool.look("named", named)).tools.map((tool) => tool.name)).toContain("echo");
    const pathOf = async (line: McpServer) => (JSON.parse(textOf(await pool.call("named", line, "started_with", { variable: "PATH" }, { holder: "t" }))) as { value: string }).value.split(path.delimiter);
    // Last, so what's on sluis's PATH already comes first, and a folder that's on it isn't there twice.
    const own = process.env.PATH!.split(path.delimiter).filter(Boolean);
    expect(await pathOf(named)).toEqual([...own, ...[path.dirname(process.execPath), usual].filter((each) => !own.includes(each))]);
    // A PATH of the line's own is the only place it's looked for.
    await expect(pool.look("own", { ...named, env: { PATH: "/usr/bin:/bin" } })).rejects.toThrow("own couldn't start: its command sluis-made-up-npx wasn't found.");
  });

  it("that ends by itself says so, and is started again at the next call after a while", async () => {
    pool = poolWith({ retryMs: 0 });
    await pool.call("scripted", SCRIPTED, "crash", {}, { holder: "t" });
    await expect.poll(() => pool.state("scripted").kind).toBe("failed");
    expect(pool.state("scripted")).toMatchObject({ why: "scripted ended by itself. It wrote: crashing on purpose" });
    expect(textOf(await pool.call("scripted", SCRIPTED, "echo", { text: "again" }, { holder: "t" }))).toBe("again");
  });

  it("is started again when its line changed", async () => {
    await pool.look("scripted", { ...SCRIPTED, env: { PLAIN: "one" } });
    const said = JSON.parse(textOf(await pool.call("scripted", { ...SCRIPTED, env: { PLAIN: "two" } }, "started_with", { variable: "PLAIN" }, { holder: "t" }))) as { value: string };
    expect(said.value).toBe("two");
  });

  it("follows the settings: stopped when it's gone or its line changed, and after a secret changed when it names one", async () => {
    const keyed: McpServer = { ...SCRIPTED, env: { KEY: "${secret:scripted}" } };
    await pool.look("scripted", SCRIPTED);
    await pool.look("keyed", keyed);
    await pool.follow({ scripted: SCRIPTED, keyed });
    expect([pool.state("scripted").kind, pool.state("keyed").kind]).toEqual(["running", "running"]);
    await pool.follow({ scripted: SCRIPTED, keyed }, { secretsChanged: true });
    expect([pool.state("scripted").kind, pool.state("keyed").kind]).toEqual(["running", "stopped"]);
    await pool.follow({ scripted: { ...SCRIPTED, env: { PLAIN: "new" } } });
    expect(pool.state("scripted").kind).toBe("stopped");
    // A start that failed is tried again by the next call once its line changed, without waiting.
    const broken: McpServer = { command: path.join(folder, "nothing-here") };
    await pool.look("broken", broken).catch(() => undefined);
    expect(pool.state("broken").kind).toBe("failed");
    await pool.follow({ broken: SCRIPTED });
    expect(textOf(await pool.call("broken", SCRIPTED, "echo", { text: "hi" }, { holder: "t" }))).toBe("hi");
    await pool.follow({});
    expect([pool.state("scripted").kind, pool.state("broken").kind]).toEqual(["stopped", "stopped"]);
  });

  it("says when its tools changed since the look", async () => {
    await pool.look("scripted", SCRIPTED);
    await pool.call("scripted", SCRIPTED, "change", {}, { holder: "t" });
    await expect.poll(() => pool.state("scripted")).toMatchObject({ kind: "running", toolsChanged: true });
    expect((await pool.look("scripted", SCRIPTED)).tools.map((tool) => tool.name)).toContain("added_5");
    expect(pool.state("scripted")).toMatchObject({ toolsChanged: false });
  });

  it("is stopped, and stopped after a while without a call", async () => {
    pool = poolWith({ idleMs: 200 });
    await pool.look("scripted", SCRIPTED);
    await expect.poll(() => pool.state("scripted").kind, { timeout: 5000 }).toBe("stopped");
    await pool.look("scripted", SCRIPTED);
    await pool.stop("scripted");
    expect(pool.state("scripted")).toEqual({ kind: "stopped" });
  });
});

describe("a call", () => {
  it("that takes too long is answered with the limit", async () => {
    pool = poolWith({ callMs: 300 });
    const answer = await pool.call("scripted", SCRIPTED, "slow", { ms: 5000 }, { holder: "t" });
    expect(answer.ok).toBe(false);
    expect(!answer.ok && answer.problem).toMatch(/^scripted's slow took longer than \d+ seconds\.$/);
  });

  it("that's stopped says so", async () => {
    await pool.look("scripted", SCRIPTED);
    const stop = new AbortController();
    const answer = pool.call("scripted", SCRIPTED, "slow", { ms: 5000 }, { holder: "t", signal: stop.signal });
    setTimeout(() => stop.abort(), 100);
    expect(await answer).toMatchObject({ ok: false, problem: "scripted's slow was stopped." });
  });

  it("of a tool the server doesn't have is the server's own answer", async () => {
    const answer = await pool.call("scripted", SCRIPTED, "nothing", {}, { holder: "t" });
    expect(answer.ok && answer.result.isError).toBe(true);
  });
});

describe("one turn holds a server at a time", () => {
  it("so another's call waits until the first turn gives it back", async () => {
    await pool.look("scripted", SCRIPTED);
    await pool.call("scripted", SCRIPTED, "echo", { text: "first" }, { holder: "chat-1" });
    expect(pool.holderOf("scripted")).toBe("chat-1");
    let answered = false;
    const second = pool.call("scripted", SCRIPTED, "echo", { text: "second" }, { holder: "press-1" }).then((answer) => ((answered = true), answer));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(answered).toBe(false);
    // The first turn's own calls go on meanwhile.
    expect(textOf(await pool.call("scripted", SCRIPTED, "echo", { text: "more" }, { holder: "chat-1" }))).toBe("more");
    pool.release("chat-1");
    expect(textOf(await second)).toBe("second");
    expect(pool.holderOf("scripted")).toBe("press-1");
  });

  it("and the other is told it's in use when its time is up", async () => {
    pool = poolWith({ callMs: 200 });
    await pool.call("scripted", SCRIPTED, "echo", { text: "first" }, { holder: "chat-1" });
    expect(await pool.call("scripted", SCRIPTED, "echo", { text: "second" }, { holder: "press-1" })).toMatchObject({
      ok: false,
      problem: "scripted is in use by another question. Try again when that one is done.",
    });
  });

  it("until its hold lapses", async () => {
    pool = poolWith({ holdLapseMs: 100 });
    await pool.call("scripted", SCRIPTED, "echo", { text: "first" }, { holder: "chat-1" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(textOf(await pool.call("scripted", SCRIPTED, "echo", { text: "second" }, { holder: "press-1" }))).toBe("second");
  });

  it("and other servers aren't held by it", async () => {
    await pool.call("scripted", SCRIPTED, "echo", { text: "a" }, { holder: "chat-1" });
    expect(textOf(await pool.call("other", SCRIPTED, "echo", { text: "b" }, { holder: "press-1" }))).toBe("b");
  });
});

describe("a server at an address", () => {
  let http: HttpServer;
  let url: string;
  const seen: { authorization?: string }[] = [];

  beforeEach(async () => {
    seen.length = 0;
    http = createServer(async (request, response) => {
      seen.push({ authorization: request.headers.authorization });
      if (request.headers.authorization !== "Bearer made-up-scripted-key") {
        response.writeHead(401).end("No key.");
        return;
      }
      const server = new Server({ name: "at-an-address", version: "0.1.0" }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [{ name: "search", description: "Searches", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }));
      server.setRequestHandler(CallToolRequestSchema, (call) => ({ content: [{ type: "text", text: `found ${JSON.stringify(call.params.arguments)}` }] }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      response.on("close", () => void transport.close());
      await server.connect(transport);
      let body = "";
      for await (const chunk of request) body += String(chunk);
      await transport.handleRequest(request, response, body === "" ? undefined : JSON.parse(body));
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  });

  afterEach(async () => {
    await pool.close();
    await new Promise((resolve) => http.close(resolve));
  });

  it("is reached with its headers, its secrets filled in", async () => {
    const line: McpServer = { url, headers: { Authorization: "Bearer ${secret:scripted}" } };
    expect((await pool.look("search", line)).tools).toMatchObject([{ name: "search", readOnly: true }]);
    expect(textOf(await pool.call("search", line, "search", { q: "checkout" }, { holder: "t" }))).toBe('found {"q":"checkout"}');
    expect(seen.every((request) => request.authorization === "Bearer made-up-scripted-key")).toBe(true);
  });

  it("that refuses sluis says so", async () => {
    await expect(pool.look("search", { url })).rejects.toThrow("search couldn't start: it refused sluis (401). Give it the key it asks for in its headers, as a secret. sluis doesn't sign in with a browser.");
  });

  it("where nothing answers says to start it first", async () => {
    await expect(pool.look("search", { url: "http://127.0.0.1:9/mcp" })).rejects.toThrow("search couldn't start: nothing answers at its address. Start the server there first.");
  });
});

it("stops every server when sluis stops, and starts none after", async () => {
  await pool.look("scripted", SCRIPTED);
  await pool.close();
  expect(pool.state("scripted")).toEqual({ kind: "stopped" });
  expect(await pool.call("scripted", SCRIPTED, "echo", {}, { holder: "t" })).toMatchObject({ ok: false, problem: "sluis is stopping." });
});
