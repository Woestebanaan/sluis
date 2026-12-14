/**
 * The container's side of the MCP servers (mcp.ts), run for real: the hold, the command and a
 * session as `sh` runs them, with real pipes, in a folder that stands in for /sluis. What sluis
 * does between them, the api's terminals/mcp.ts, is played here by a few lines of Node: take
 * each session, open its stream, answer each line.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMMAND, HOLD, holdLine, isSessionName, mcpConfig, REFUSE, SERVE, SERVE_NAME, serverEnvironment, SESSION, SESSION_END } from "./mcp";

const folders: string[] = [];
const running: ChildProcessWithoutNullStreams[] = [];
/** Each program's end, kept from its start: one may end before the test waits for it. */
const ends = new WeakMap<ChildProcessWithoutNullStreams, Promise<number | null>>();
afterEach(async () => {
  // The whole of each: a hold's loop and its cat outlive the hold's own sh, waiting on a pipe no one opens again.
  for (const child of running.splice(0)) await endAll(child.pid);
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** The processes `pid` started, and theirs, as `pgrep -P` finds them, the nearest first. */
async function under(pid: number): Promise<number[]> {
  const pgrep = spawn("pgrep", ["-P", String(pid)]);
  let found = "";
  pgrep.stdout.on("data", (data: Buffer) => (found += data.toString()));
  await new Promise((resolve) => pgrep.on("close", resolve));
  const children = found.split("\n").filter(Boolean).map(Number);
  return [...children, ...(await Promise.all(children.map(under))).flat()];
}

/** A process and all it started, ended at once, as Stop ends every program in a container: no time to tidy up. */
async function endAll(pid: number | undefined): Promise<void> {
  if (pid === undefined) return;
  for (const one of [pid, ...(await under(pid))]) {
    try {
      process.kill(one, "SIGKILL");
    } catch {
      // Ended already.
    }
  }
}

/** The scripts, with a folder of the test's in place of /sluis. */
function inFolder() {
  const root = mkdtempSync(path.join(tmpdir(), "sluis-mcp-"));
  folders.push(root);
  const here = (script: string) => script.replaceAll("/sluis/.mcp", `${root}/.mcp`);
  const sh = (script: string, args: string[] = [], env: Record<string, string> = {}) => {
    const child = spawn("sh", ["-c", here(script), ...args], { env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...env } });
    child.stdin.on("error", () => undefined);
    running.push(child);
    ends.set(child, new Promise((resolve) => child.on("close", (code) => resolve(code))));
    return child;
  };
  return { root, sh };
}

const lines = (child: ChildProcessWithoutNullStreams, channel: "stdout" | "stderr", onLine: (line: string) => void) => {
  let rest = "";
  child[channel].on("data", (data: Buffer) => {
    const parts = (rest + data.toString("utf8")).split("\n");
    rest = parts.pop() ?? "";
    for (const line of parts) onLine(line);
  });
};
const ended = (child: ChildProcessWithoutNullStreams) => ends.get(child) ?? Promise.resolve(null);
const until = async (check: () => boolean, ms = 15_000) => {
  const from = Date.now();
  while (!check()) {
    if (Date.now() - from > ms) throw new Error("It didn't come in time.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/** sluis's side: the hold, and each session taken and answered as `answer` says, or refused. */
function sluis(at: ReturnType<typeof inFolder>, decide: (token: string) => string | undefined = () => undefined) {
  const hold = at.sh(HOLD);
  const said: string[] = [];
  const sessions: ChildProcessWithoutNullStreams[] = [];
  lines(hold, "stdout", (line) => {
    said.push(line);
    const opening = holdLine(line);
    if (opening?.kind !== "opening") return;
    const refusal = decide(opening.token);
    if (refusal) {
      const refuse = at.sh(REFUSE, [opening.session]);
      refuse.stdin.end(`${refusal}\n`);
      return;
    }
    const session = at.sh(SESSION, [opening.session]);
    sessions.push(session);
    lines(session, "stdout", (asked) => {
      // The program's side ended: every answer is written, so sluis ends its side too.
      if (asked === SESSION_END) {
        session.stdin.end();
        return;
      }
      if (asked === "") return;
      const message = JSON.parse(asked) as { id: number };
      session.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { echoed: asked.length } })}\n`);
    });
  });
  return { hold, said, sessions, ready: () => until(() => said.includes("ready")) };
}

/** A program that starts /sluis/mcp and asks it something, line by line. */
function program(at: ReturnType<typeof inFolder>, token = "the-token", server = "sluis") {
  // As the program runs it: /sluis/mcp is $0, and the server its first argument.
  const child = at.sh(COMMAND, ["/sluis/mcp", server], { SLUIS_MCP_TOKEN: token });
  const answers: string[] = [];
  const errors: string[] = [];
  lines(child, "stdout", (line) => answers.push(line));
  lines(child, "stderr", (line) => errors.push(line));
  return { child, answers, errors };
}

describe("the container's side of sluis's MCP servers, run by sh", () => {
  it("passes two programs' lines to sluis at once, a long one too, and each gets its own answers back", { timeout: 30_000 }, async () => {
    const at = inFolder();
    const side = sluis(at);
    await side.ready();
    const first = program(at);
    const second = program(at);
    const long = "x".repeat(300_000);
    first.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    second.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { text: long } })}\n`);
    first.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n`);
    await until(() => first.answers.length === 2 && second.answers.length === 1);
    expect(first.answers.map((line) => (JSON.parse(line) as { id: number }).id)).toEqual([1, 2]);
    expect((JSON.parse(second.answers[0] ?? "") as { id: number; result: { echoed: number } }).result.echoed).toBeGreaterThan(300_000);

    // A program that's done ends its session, and its folder goes.
    first.child.stdin.end();
    second.child.stdin.end();
    expect(await ended(first.child)).toBe(0);
    expect(await ended(second.child)).toBe(0);
    await Promise.all(side.sessions.map(ended));
    expect(readdirSync(path.join(at.root, ".mcp")).filter(isSessionName)).toEqual([]);
  });

  it("ends the program's server when sluis lets go of its session, and says it isn't connected while there's no hold", async () => {
    const at = inFolder();
    const side = sluis(at);
    await side.ready();
    const one = program(at);
    one.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })}\n`);
    await until(() => one.answers.length === 1);
    // sluis stops: its streams end.
    for (const session of side.sessions) {
      session.stdin.end();
      session.stdout.destroy();
    }
    side.hold.stdin.end();
    expect(await ended(one.child)).toBe(0);
    expect(await ended(side.hold)).toBe(0);
    expect(readdirSync(path.join(at.root, ".mcp"))).toEqual([]);

    const later = program(at);
    expect(await ended(later.child)).toBe(1);
    expect(later.errors.join(" ")).toMatch(/isn't connected to this terminal now/);
  }, 20_000);

  // A container is Linux, which has /proc; a Mac, where this may run, has none, and the command then waits for its answer instead.
  it.skipIf(!existsSync("/proc/self"))("says at once that it isn't connected when the hold was ended for good and left its pipe behind", async () => {
    const at = inFolder();
    const side = sluis(at);
    await side.ready();
    await endAll(side.hold.pid);
    await ended(side.hold);
    expect(readdirSync(path.join(at.root, ".mcp"))).toContain("relay");
    const from = Date.now();
    const later = program(at);
    expect(await ended(later.child)).toBe(1);
    expect(later.errors.join(" ")).toMatch(/isn't connected to this terminal now/);
    expect(Date.now() - from).toBeLessThan(3000);
  }, 20_000);

  it("shows sluis's refusal and ends, and a newer hold takes over from one sluis left behind", async () => {
    const at = inFolder();
    const old = sluis(at);
    await old.ready();
    // sluis started again while the old hold's connection hadn't ended yet.
    const side = sluis(at, (token) => (token === "the-token" ? undefined : "SLUIS_MCP_TOKEN in this terminal isn't the one sluis gave it."));
    await side.ready();
    const wrong = program(at, "another");
    expect(await ended(wrong.child)).toBe(1);
    expect(wrong.errors.join(" ")).toBe("sluis: SLUIS_MCP_TOKEN in this terminal isn't the one sluis gave it.");
    const right = program(at);
    right.child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}\n`);
    await until(() => right.answers.length === 1);
    expect(old.said.filter((line) => line.startsWith("s."))).toEqual([]);
    // The old one goes once its input ends, and leaves the newer one in place.
    old.hold.stdin.end();
    expect(await ended(old.hold)).toBe(0);
    expect(readdirSync(path.join(at.root, ".mcp"))).toContain("relay");
  }, 20_000);
});

describe("a server I added, in the container", () => {
  it("opens a session by the server's name, a name I gave it with capitals and underscores too", async () => {
    const at = inFolder();
    const relay = sluis(at);
    await relay.ready();
    const asking = program(at, "the-token", "Play_wright-2");
    asking.child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
    await until(() => asking.answers.length === 1);
    expect(relay.said.map(holdLine).find((line) => line?.kind === "opening")).toMatchObject({ server: "Play_wright-2", token: "the-token" });
    asking.child.stdin.end();
    expect(await ended(asking.child)).toBe(0);
    // A name the hold can't carry is refused by the command itself.
    const odd = program(at, "the-token", "a.b");
    expect(await ended(odd.child)).toBe(2);
    expect(odd.errors.join(" ")).toContain("there's no MCP server named a.b here");
  });

  it("starts by its command and arguments, each a word no shell reads, with its environment from its input and without sluis's token", async () => {
    const at = inFolder();
    // A command whose words a shell would read otherwise: a $ and a ; in an argument.
    const serve = at.sh(SERVE.replaceAll("/workspace", at.root), [SERVE_NAME, "sh", "-c", 'printf "%s|%s|%s|%s|%s\\n" "$TOKEN" "$OTHER" "${SLUIS_MCP_TOKEN:-unset}" "$(pwd)" "$1"; cat', "the-server", "a $b; c"], { SLUIS_MCP_TOKEN: "sluis's own" });
    const out: string[] = [];
    lines(serve, "stdout", (line) => out.push(line));
    serve.stdin.write(serverEnvironment({ TOKEN: "made-up key with $HOME and spaces", OTHER: "two" }));
    serve.stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
    serve.stdin.end();
    expect(await ended(serve)).toBe(0);
    expect(out).toEqual([`made-up key with $HOME and spaces|two|unset|${at.root}|a $b; c`, '{"jsonrpc":"2.0","id":1,"method":"initialize"}']);
  });

  it("says its environment a line each, and refuses a name a shell can't take or a value with a line break", () => {
    expect(serverEnvironment({})).toBe("\n");
    expect(serverEnvironment({ A: "1", B_2: "x=y" })).toBe("A=1\nB_2=x=y\n\n");
    expect(() => serverEnvironment({ "A-B": "1" })).toThrow("A-B isn't a variable's name a shell takes.");
    expect(() => serverEnvironment({ KEY: "one\ntwo" })).toThrow("The value of KEY has a line break");
  });
});

describe("what the hold says, and the servers' file", () => {
  it("reads ready, an image without a program, and a session with its server and token", () => {
    expect(holdLine("ready")).toEqual({ kind: "ready" });
    expect(holdLine("no-mkfifo")).toEqual({ kind: "lacks", program: "mkfifo" });
    expect(holdLine("s.Ab12Cd34 sluis 0123abcd")).toEqual({ kind: "opening", session: "s.Ab12Cd34", server: "sluis", token: "0123abcd" });
    expect(holdLine("s.../etc sluis x")).toBeUndefined();
    expect(holdLine("s.Ab12Cd34 sluis")).toBeUndefined();
    expect(holdLine("s.Ab12Cd34 Play_wright-2 tok")).toMatchObject({ kind: "opening", server: "Play_wright-2" });
    expect(holdLine("s.Ab12Cd34 a/b tok")).toBeUndefined();
  });

  it("names each server as /sluis/mcp with its name, in the shape Claude Code and Qwen Code read, and none when none is on", () => {
    expect(JSON.parse(mcpConfig(["sluis"]))).toEqual({ mcpServers: { sluis: { command: "/sluis/mcp", args: ["sluis"] } } });
    expect(JSON.parse(mcpConfig([]))).toEqual({ mcpServers: {} });
    expect(JSON.parse(mcpConfig(["sluis", "playwright"]))).toEqual({ mcpServers: { sluis: { command: "/sluis/mcp", args: ["sluis"] }, playwright: { command: "/sluis/mcp", args: ["playwright"] } } });
  });
});
