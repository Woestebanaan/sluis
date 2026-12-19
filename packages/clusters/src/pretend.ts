/**
 * A pretend cluster, for the browser tests and for `pnpm dev` without a cluster (PLAN.md M31;
 * as the connectors' fake-tool.ts is for Jira and Azure DevOps). It's everything `Clusters` is
 * and talks to nothing: its contexts are made up, a start makes a terminal in memory, and the
 * program in it is a few lines here that echo what's typed and know a handful of commands.
 *
 * It keeps a secret's name and never shows its value: `env` prints the names. `mcp-tools` stands
 * in for a harness that asks an MCP server for its tools through /sluis/mcp, over the pretend
 * container's side of the hold (mcp.ts), and prints their names; `mcp-call` calls one of them
 * and prints its answer. sluis's own is answered by the api, as in a real container. A server I
 * added that has a command is one here, whatever its command (`pretendServer`): the scripted
 * server's tools, answered in memory, and never a value of its environment.
 *
 * A name in a terminal's network is looked up in memory, as its container would: the cluster's
 * name server knows `model.example.com`, with two addresses of the documentation range, and no
 * other. `network` prints what the terminal may reach, its policies added up, and `hog` uses
 * more memory than it may.
 */
import { MCP_CONFIG_PATH, MCP_TOKEN_NAME, type NetworkAddress, TASK_FILE_PATH } from "@planner/core";
import type { Clusters, KubeconfigLook } from "./clusters";
import { ClusterError, type ContainerStream } from "./client";
import { createHash } from "node:crypto";
import { mcpConfig, type McpOpening } from "./mcp";
import { pathInside, readTar, tarEnd, tarHeader, tarPadding } from "./tar";
import { type McpCommand, type McpHold, outOfMemoryWords, type PodLook, type Progress, type TerminalCluster, type TerminalSpec } from "./terminal";

/** The made-up contexts: one made ready, one that isn't, one that signs in through a program. */
const PRETEND_CONTEXTS: KubeconfigLook["contexts"] = [
  { name: "sluis-pretend", cluster: "pretend", user: "pretend", server: "https://pretend.example.com:6443", namespace: "sluis", file: "~/.kube/config", signIn: ["token"], tokenRunsOut: "2027-06-01T00:00:00.000Z" },
  { name: "pretend", cluster: "pretend", user: "pretend", server: "https://pretend.example.com:6443", namespace: "default", file: "~/.kube/config", signIn: ["token"], tokenRunsOut: "2027-06-01T00:00:00.000Z" },
  { name: "work", cluster: "work", user: "me@work", server: "https://k8s.work.example.com", namespace: "default", file: "~/.kube/work.yaml", signIn: ["program"], program: "aws", cant: "It signs in through a program, which sluis doesn't run yet." },
];

interface Pretended {
  spec: TerminalSpec;
  pod: string;
  /** How many times it was looked at: it comes up at the second. */
  looks: number;
  progress: Progress;
  /** All it wrote, for a stream attached later and for what it wrote before. */
  written: string;
  listeners: Set<(data: Buffer) => void>;
  /** What's typed and not yet entered. */
  line: string;
  size: { columns: number; rows: number };
  /** The task's file, once it was written. */
  task?: string;
  /** The kind's config files, by their paths as the kind writes them. */
  configFiles: Map<string, string>;
  /** What its names reached, added to its network after it came up. */
  allowed: NetworkAddress[];
  /** What's in its /workspace: each file's bytes, each folder, and each link with where it points, by its path there. */
  files: Map<string, { type: "file"; bytes: Buffer; runs: boolean; mtime: number } | { type: "folder" } | { type: "link"; linkTo: string }>;
  /** Ends every stream attached to it: the container is gone. */
  closers: Set<() => void>;
  /** It used more memory than it may, so the cluster ended its container. */
  outOfMemory?: boolean;
  /** /sluis/mcp.json, once it was written, and the servers in it. */
  mcp?: { servers: readonly string[]; config: string };
  /** sluis's hold on its MCP servers, while there is one. */
  hold?: (opening: McpOpening) => void;
  /** The session `mcp-tools` or `mcp-call` opened and waits on: its name, what it asks once started, and what it says of the answer. */
  session?: { name: string; timer: NodeJS.Timeout; ask: object; said: (answer: PretendAnswer) => string; answer?: (line: string) => void; out?: (line: string) => void; end?: () => void };
}

/** An answer as `mcp-tools` and `mcp-call` read it. */
interface PretendAnswer {
  id?: number;
  result?: { tools?: { name: string }[]; content?: { type: string; text?: string }[]; isError?: boolean };
  error?: { message?: string };
}

/** The lines a harness writes to start, before it asks. */
const MCP_START = [
  { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-tools", version: "1" } } },
  { jsonrpc: "2.0", method: "notifications/initialized" },
];

/** A server I added that has a command, as the pretend container runs it: the scripted server's tools (packages/mcp-servers' test/scripted-server.mjs). */
const PRETEND_SERVER_TOOLS = [
  { name: "echo", description: "Says back what it was sent", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
  { name: "slow", description: "Answers after a while", inputSchema: { type: "object", properties: { ms: { type: "number" } } } },
  { name: "crash", description: "Ends the server", inputSchema: { type: "object" } },
  { name: "started_with", description: "What the server was started with", inputSchema: { type: "object", properties: { variable: { type: "string" } } } },
  { name: "change", description: "Adds a tool, and says the list changed", inputSchema: { type: "object" } },
];

/**
 * One server's answer to one message, as the pretend container's server gives it, or `end`
 * when it ends. A variable it was started with is said to be set, never what it holds.
 */
function pretendServer(command: McpCommand, line: string): string | "end" | undefined {
  const message = JSON.parse(line) as { id?: unknown; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
  if (message.id === undefined || message.method === undefined) return undefined;
  const answer = (result: object) => JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize") return answer({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "pretend", version: "1" } });
  if (message.method === "tools/list") return answer({ tools: PRETEND_SERVER_TOOLS });
  if (message.method !== "tools/call") return JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: `No method ${message.method}.` } });
  const input = message.params?.arguments ?? {};
  const text = (said: string) => answer({ content: [{ type: "text", text: said }] });
  if (message.params?.name === "echo") return text(String(input.text ?? ""));
  if (message.params?.name === "crash") return "end";
  if (message.params?.name === "started_with") return text(typeof input.variable === "string" && input.variable in command.env ? `${input.variable} is set` : `${String(input.variable)} isn't set`);
  return answer({ content: [{ type: "text", text: `No tool ${String(message.params?.name)}.` }], isError: true });
}

const NO_IMAGE = /no-such-image/;
const PROMPT = "/workspace # ";

/** Everything `Clusters` is, in memory. One per process: what's started stays until it's removed. */
export function pretendClusters(): Clusters {
  const terminals = new Map<string, Pretended>();
  const byPod = (pod: string): Pretended => {
    const found = [...terminals.values()].find((terminal) => terminal.pod === pod);
    if (!found) throw new ClusterError("missing", `The cluster said: pods "${pod}" not found`, 404);
    return found;
  };
  const write = (terminal: Pretended, text: string) => {
    terminal.written = (terminal.written + text).slice(-200_000);
    for (const listener of terminal.listeners) listener(Buffer.from(text));
  };
  const end = (terminal: Pretended, code: number, why = "") => {
    if (terminal.progress.exit !== undefined) return;
    terminal.progress = { ...terminal.progress, exit: code };
    write(terminal, `${why}\r\n[sluis] Ended with code ${code}. The files stay until this terminal is removed.\r\n`);
  };

  /** A path as the program is given it, as one under /workspace. */
  const inWorkspace = (given: string) => given.replace(/^\/workspace\/?/, "").replace(/^\.\//, "");
  /** The program: echo, env, network, size, bell, ask, where (which asks its terminal for the cursor's place), ls, cat, write, rm, exit, and "not found" for the rest. */
  const enter = (terminal: Pretended, line: string) => {
    const [command = "", ...rest] = line.trim().split(/\s+/);
    if (command === "echo") write(terminal, `${rest.join(" ")}\r\n`);
    else if (command === "env") write(terminal, `${[...Object.entries(terminal.spec.env ?? {}).map(([name, text]) => `${name}=${text}`), ...Object.keys(terminal.spec.secrets).map((name) => `${name}=(a secret)`)].join("\r\n")}\r\n`);
    else if (command === "network") {
      const { network } = terminal.spec;
      const to = network.kind === "addresses" ? [...network.to, ...terminal.allowed] : [];
      write(terminal, `${network.kind === "addresses" ? to.map((one) => (one.port ? `${one.cidr}:${one.port}` : one.cidr)).join(" ") || "the name server alone" : network.kind}\r\n`);
    } else if (command === "size") write(terminal, `${terminal.size.rows} ${terminal.size.columns}\r\n`);
    else if (command === "bell") write(terminal, "\u0007");
    else if (command === "ask") write(terminal, "Do you want to go on? (y/n) \u0007");
    else if (command === "where") {
      // Asks its terminal, and says what it was told once the answer is typed back.
      write(terminal, "\u001b[6n");
      return;
    }
    else if (command === "cat" && rest[0] === MCP_CONFIG_PATH) write(terminal, terminal.mcp ? `${terminal.mcp.config.replace(/\n/g, "\r\n")}` : `cat: can't open '${MCP_CONFIG_PATH}': No such file or directory\r\n`);
    else if (command === "mcp-tools") {
      askServer(terminal, rest[0] ?? "sluis", { method: "tools/list" }, (answer, label) =>
        answer.error ? `${label} said: ${answer.error.message ?? "an error"}` : `${label} has ${answer.result?.tools?.length ?? 0} tools: ${(answer.result?.tools ?? []).map((tool) => tool.name).join(", ")}`,
      );
      return;
    } else if (command === "mcp-call" && rest[0] && rest[1]) {
      // mcp-call <server> <tool> [text]: one call, with the text as `text` and `variable`.
      const said = rest.slice(2).join(" ");
      askServer(terminal, rest[0], { method: "tools/call", params: { name: rest[1], arguments: { text: said, variable: said } } }, (answer, label) =>
        answer.error ? `${label} said: ${answer.error.message ?? "an error"}` : `${label}${answer.result?.isError ? " failed" : ""}: ${(answer.result?.content ?? []).map((part) => part.text ?? "").join(" ")}`,
      );
      return;
    } else if (command === "cat" && terminal.configFiles.has(rest[0] ?? "")) write(terminal, `${(terminal.configFiles.get(rest[0] ?? "") ?? "").replace(/\n/g, "\r\n")}\r\n`);
    else if (command === "cat" && rest[0] === TASK_FILE_PATH) write(terminal, terminal.task === undefined ? `cat: can't open '${TASK_FILE_PATH}': No such file or directory\r\n` : `${terminal.task.replace(/\n/g, "\r\n")}\r\n`);
    // Its /workspace: what's in it, a file's text, and a file written or removed, as a program in it would.
    else if (command === "ls") write(terminal, [...terminal.files.keys()].sort().map((at) => `${at}\r\n`).join(""));
    else if (command === "cat") {
      const found = terminal.files.get(inWorkspace(rest[0] ?? ""));
      write(terminal, found?.type === "file" ? `${found.bytes.toString("utf8").replace(/\n/g, "\r\n")}\r\n` : `cat: can't open '${rest[0] ?? ""}': No such file or directory\r\n`);
    } else if (command === "write" && rest[0]) {
      const at = inWorkspace(rest[0]);
      const parts = at.split("/");
      for (let depth = 1; depth < parts.length; depth++) if (!terminal.files.has(parts.slice(0, depth).join("/"))) terminal.files.set(parts.slice(0, depth).join("/"), { type: "folder" });
      terminal.files.set(at, { type: "file", bytes: Buffer.from(`${rest.slice(1).join(" ")}\n`), runs: false, mtime: Math.floor(Date.now() / 1000) });
    } else if (command === "rm" && rest[0]) terminal.files.delete(inWorkspace(rest[0]));
    else if (command === "hog") {
      // As the cluster ends a container at its limit: without a word on the screen, and everything in it with it.
      terminal.outOfMemory = true;
      for (const close of [...terminal.closers]) close();
      return;
    } else if (command === "greedy") {
      // As the guard on its memory ends a command: the shell says so, and the terminal goes on.
      terminal.progress = { ...terminal.progress, endedForMemory: { name: "greedy", mb: 3480, at: Math.floor(Date.now() / 1000) } };
      write(terminal, "Killed\r\n");
    } else if (command === "exit") {
      end(terminal, /^\d{1,3}$/.test(rest[0] ?? "") ? Number(rest[0]) : 0);
      return;
    } else if (command !== "") write(terminal, `sh: ${command}: not found\r\n`);
    write(terminal, PROMPT);
  };
  /** A harness asks an MCP server one thing: a session opened through the hold, and what it says of the answer printed. */
  const askServer = (terminal: Pretended, server: string, ask: object, said: (answer: PretendAnswer, label: string) => string) => {
    const done = (text: string) => {
      if (terminal.session) clearTimeout(terminal.session.timer);
      terminal.session = undefined;
      write(terminal, `${text}\r\n${PROMPT}`);
    };
    if (!terminal.mcp || terminal.mcp.servers.length === 0 || !terminal.hold) {
      done("sluis: its MCP server isn't connected to this terminal now. It is while sluis runs with this terminal in its list.");
      return;
    }
    const label = server === "sluis" ? "sluis's MCP server" : server;
    const name = `s.${Math.random().toString(36).slice(2, 10).padEnd(8, "x")}`;
    terminal.session = { name, timer: setTimeout(() => done(`sluis: ${label} didn't answer.`), 10_000), ask, said: (answer) => said(answer, label) };
    terminal.hold({ session: name, server, token: terminal.spec.secrets[MCP_TOKEN_NAME] ?? "none" });
  };

  const type = (terminal: Pretended, text: string) => {
    if (!terminal.progress.running || terminal.progress.exit !== undefined) return;
    // A terminal's answer to "where's the cursor?": escape, then [row;columnR.
    const place = text.startsWith("\u001b[") ? /^(\d+);(\d+)R$/.exec(text.slice(2)) : null;
    if (place) {
      write(terminal, `at ${place[1]} ${place[2]}\r\n${PROMPT}`);
      return;
    }
    for (const key of text) {
      if (key === "\r" || key === "\n") {
        write(terminal, "\r\n");
        const line = terminal.line;
        terminal.line = "";
        enter(terminal, line);
        if (terminal.progress.exit !== undefined) return;
      } else if (key === "\u007f") {
        if (terminal.line.length > 0) {
          terminal.line = terminal.line.slice(0, -1);
          write(terminal, "\b \b");
        }
      } else if (key === "\u0003") {
        terminal.line = "";
        write(terminal, `^C\r\n${PROMPT}`);
      } else if (key >= " ") {
        terminal.line += key;
        write(terminal, key);
      }
    }
  };

  const cluster = (ready: boolean): TerminalCluster => ({
    look: async () => (ready ? { state: "ready" } : { state: "notReady" }),
    // The quota Make it ready sets, on machines of sixteen processors.
    limits: async () => ({ memoryGb: 24, processors: 16 }),
    start: async (spec) => {
      if (!ready) throw new ClusterError("rejected", "The cluster said: this namespace wasn't made ready.");
      if (terminals.has(spec.name)) throw new ClusterError("conflict", `The cluster said: jobs.batch "${spec.name}" already exists`, 409);
      terminals.set(spec.name, { spec, pod: `${spec.name}-pod`, looks: 0, progress: { running: false, tooLong: false }, written: "", listeners: new Set(), line: "", size: { columns: 80, rows: 24 }, closers: new Set(), files: new Map(), configFiles: new Map(), allowed: [] });
    },
    lookAt: async (name): Promise<PodLook> => {
      const terminal = terminals.get(name);
      if (!terminal) return { stage: "gone" };
      terminal.looks += 1;
      if (terminal.outOfMemory) return { stage: "over", pod: terminal.pod, why: outOfMemoryWords(`${terminal.spec.memoryGb}Gi`) };
      if (NO_IMAGE.test(terminal.spec.image)) return { stage: "stuck", pod: terminal.pod, said: `failed to pull and unpack image "${terminal.spec.image}": pull access denied, repository does not exist or may require authorization` };
      return { stage: terminal.looks < 2 ? "fetching" : "up", pod: terminal.pod };
    },
    there: async () => [...terminals.keys()],
    attach: (pod): ContainerStream => {
      let listener: ((data: Buffer) => void) | undefined;
      let done: (end: { code?: number }) => void = () => undefined;
      const closed = new Promise<{ code?: number }>((resolve) => {
        done = resolve;
      });
      const terminal = [...terminals.values()].find((one) => one.pod === pod);
      const opened: Promise<void> = terminal ? Promise.resolve() : Promise.reject(new ClusterError("missing", `The cluster said: pods "${pod}" not found`, 404));
      opened.catch(() => undefined);
      const close = () => {
        if (listener) terminal?.listeners.delete(listener);
        terminal?.closers.delete(close);
        done({});
      };
      terminal?.closers.add(close);
      if (!terminal) done({});
      return {
        opened,
        closed,
        onOutput: (take) => {
          listener = (data) => take(1, data);
          terminal?.listeners.add(listener);
        },
        write: async (data) => {
          if (terminal) type(terminal, data.toString());
        },
        resize: (columns, rows) => {
          if (terminal) terminal.size = { columns, rows };
        },
        endInput: () => undefined,
        pause: () => undefined,
        resume: () => undefined,
        close,
      };
    },
    writtenBefore: async (pod, bytes) => byPod(pod).written.replace(/\r/g, "").slice(-bytes),
    writeTask: async (pod, text) => void (byPod(pod).task = text),
    writeConfigFile: async (pod, path, text) => void byPod(pod).configFiles.set(path, text),
    writeMcp: async (pod, servers) => void (byPod(pod).mcp = { servers: [...servers], config: mcpConfig(servers) }),
    holdMcp: (pod, onOpening): McpHold => {
      const terminal = byPod(pod);
      terminal.hold = onOpening;
      let over: () => void = () => undefined;
      const ended = new Promise<void>((resolve) => {
        over = resolve;
      });
      const stop = () => {
        if (terminal.hold === onOpening) terminal.hold = undefined;
        terminal.closers.delete(stop);
        over();
      };
      terminal.closers.add(stop);
      return { ready: Promise.resolve(undefined), ended, stop };
    },
    mcpSession: (pod, session): ContainerStream => {
      const terminal = byPod(pod);
      const waiting = terminal.session?.name === session ? terminal.session : undefined;
      let done: (end: { code?: number }) => void = () => undefined;
      const closed = new Promise<{ code?: number }>((resolve) => {
        done = resolve;
      });
      if (!waiting) done({ code: 3 });
      const end = () => {
        if (terminal.session === waiting && waiting) {
          clearTimeout(waiting.timer);
          terminal.session = undefined;
        }
        done({ code: 0 });
      };
      if (waiting) {
        waiting.end = end;
        waiting.answer = (line) => {
          const answer = JSON.parse(line) as PretendAnswer;
          if (answer.id === 1) {
            waiting.out?.(JSON.stringify(MCP_START[1]));
            waiting.out?.(JSON.stringify({ jsonrpc: "2.0", id: 2, ...waiting.ask }));
          }
          if (answer.id !== 2) return;
          write(terminal, `${waiting.said(answer)}\r\n${PROMPT}`);
          end();
        };
      }
      return {
        opened: Promise.resolve(),
        closed,
        onOutput: (take) => {
          if (!waiting) return;
          waiting.out = (line) => take(1, Buffer.from(`${line}\n`));
          // As the command does: the harness's first line, once sluis took the session.
          setTimeout(() => waiting.out?.(JSON.stringify(MCP_START[0])), 0);
        },
        write: async (data) => {
          for (const line of data.toString("utf8").split("\n")) if (line.trim()) waiting?.answer?.(line);
        },
        resize: () => undefined,
        endInput: () => undefined,
        pause: () => undefined,
        resume: () => undefined,
        close: end,
      };
    },
    mcpServe: (pod, server): ContainerStream => {
      const terminal = byPod(pod);
      let take: ((channel: 1 | 2, data: Buffer) => void) | undefined;
      let done: (end: { code?: number }) => void = () => undefined;
      const closed = new Promise<{ code?: number }>((resolve) => {
        done = resolve;
      });
      const end = (code: number) => {
        terminal.closers.delete(close);
        done({ code });
      };
      const close = () => end(137);
      terminal.closers.add(close);
      // A command the pretend image doesn't have ends as a shell's exec does.
      const lacks = /no-such-program/.test(server.command);
      if (lacks)
        setTimeout(() => {
          take?.(2, Buffer.from(`sh: exec: ${server.command}: not found\n`));
          end(127);
        }, 0);
      return {
        opened: Promise.resolve(),
        closed,
        onOutput: (listener) => void (take = listener),
        write: async (data) => {
          for (const line of data.toString("utf8").split("\n")) {
            if (!line.trim() || lacks) continue;
            const answer = pretendServer(server, line);
            if (answer === "end") {
              take?.(2, Buffer.from("crashed, as asked\n"));
              end(1);
            } else if (answer) setTimeout(() => take?.(1, Buffer.from(`${answer}\n`)), 0);
          }
        },
        resize: () => undefined,
        endInput: () => end(0),
        pause: () => undefined,
        resume: () => undefined,
        close,
      };
    },
    refuseMcp: async (pod, session, words) => {
      const terminal = byPod(pod);
      if (terminal.session?.name !== session) return;
      clearTimeout(terminal.session.timer);
      terminal.session = undefined;
      write(terminal, `sluis: ${words}\r\n${PROMPT}`);
    },
    listFiles: async (pod) => {
      const terminal = byPod(pod);
      const files = [...terminal.files].flatMap(([path, entry]) => (entry.type === "file" && !path.split("/").includes(".git") ? [{ path, size: entry.bytes.length, mtime: entry.mtime }] : []));
      return { files: files.sort((a, b) => (a.path < b.path ? -1 : 1)), more: false };
    },
    checksums: async (pod, paths) => {
      const terminal = byPod(pod);
      const sums = new Map<string, string>();
      for (const path of paths) {
        const entry = terminal.files.get(path);
        if (entry?.type === "file") sums.set(path, createHash("sha256").update(entry.bytes).digest("hex"));
      }
      return sums;
    },
    archiveOut: async (pod, paths, onPiece) => {
      const terminal = byPod(pod);
      const wanted = paths ? new Set(paths) : undefined;
      const missing: string[] = [];
      for (const path of paths ?? []) if (!terminal.files.has(path)) missing.push(path);
      for (const [path, entry] of [...terminal.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (wanted && !wanted.has(path)) continue;
        if (entry.type === "file") await onPiece(Buffer.concat([tarHeader({ path: `./${path}`, type: "file", size: entry.bytes.length, runs: entry.runs, mtime: entry.mtime }), entry.bytes, tarPadding(entry.bytes.length)]));
        else if (entry.type === "link") await onPiece(tarHeader({ path: `./${path}`, type: "link", size: 0, runs: false, mtime: 0, linkTo: entry.linkTo }));
        else await onPiece(tarHeader({ path: `./${path}`, type: "folder", size: 0, runs: true, mtime: 0 }));
      }
      await onPiece(tarEnd());
      return missing.length > 0 ? { said: missing.map((path) => `tar: ./${path}: Cannot stat: No such file or directory`).join("\n") } : {};
    },
    fileOut: async (pod, path, onPiece) => {
      // As a real cluster does, an empty piece as the stream opens.
      await onPiece(Buffer.alloc(0));
      const entry = byPod(pod).files.get(path);
      if (entry?.type !== "file") throw new ClusterError("missing", `The container couldn't read ${path}: cat: can't open './${path}': No such file or directory`);
      for (let at = 0; at < entry.bytes.length || at === 0; at += 64 * 1024) {
        await onPiece(entry.bytes.subarray(at, at + 64 * 1024));
        if (entry.bytes.length === 0) break;
      }
    },
    copyIn: async (pod, archive) => {
      const terminal = byPod(pod);
      let now: { path: string; runs: boolean; mtime: number; pieces: Buffer[] } | undefined;
      const reader = readTar({
        entry: (entry) => {
          const at = pathInside(entry.path);
          if (!at) return false;
          if (entry.type === "folder") terminal.files.set(at, { type: "folder" });
          else if (entry.type === "link") terminal.files.set(at, { type: "link", linkTo: entry.linkTo ?? "" });
          else now = { path: at, runs: entry.runs, mtime: entry.mtime, pieces: [] };
          return entry.type === "file";
        },
        data: (chunk) => void now?.pieces.push(Buffer.from(chunk)),
        done: () => {
          if (now) terminal.files.set(now.path, { type: "file", bytes: Buffer.concat(now.pieces), runs: now.runs, mtime: now.mtime });
          now = undefined;
        },
      });
      for await (const piece of archive) reader.write(piece);
      reader.finish();
    },
    // A pretend Job has no time to come up in.
    cameUp: async () => undefined,
    go: async (pod) => {
      const terminal = byPod(pod);
      if (terminal.progress.running) return;
      if (terminal.spec.setup) write(terminal, "set up\r\n");
      terminal.progress = { ...terminal.progress, running: true };
      write(terminal, PROMPT);
    },
    progress: async (pod) => ({ ...byPod(pod).progress }),
    watch: (pod, onProgress) => {
      let stopped = false;
      let said = "";
      const ended = (async () => {
        while (!stopped) {
          const terminal = [...terminals.values()].find((one) => one.pod === pod);
          if (!terminal) return;
          const now = JSON.stringify(terminal.progress);
          if (now !== said && (terminal.progress.running || terminal.progress.exit !== undefined)) {
            said = now;
            onProgress({ ...terminal.progress });
          }
          if (terminal.progress.exit !== undefined) return;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      })();
      return { ended, stop: () => void (stopped = true) };
    },
    stop: async (pod) => end(byPod(pod), 143, "Terminated"),
    remove: async (name) => {
      const terminal = terminals.get(name);
      terminals.delete(name);
      for (const close of [...(terminal?.closers ?? [])]) close();
    },
    holdsNetwork: async () => true,
    // A pretend cluster holds its terminals to their network, as one with a network plugin does.
    testNetwork: async () => true,
    lookUp: async (_pod, names) => new Map(names.map((name) => [name, name === "model.example.com" ? ["192.0.2.10", "192.0.2.11"] : []])),
    allow: async (name, to) => {
      const terminal = terminals.get(name);
      if (!terminal) throw new ClusterError("missing", `The cluster said: jobs.batch "${name}" not found`, 404);
      terminal.allowed.push(...to);
    },
  });

  return {
    read: async (files) => ({ files: files.map((path) => ({ path })), contexts: PRETEND_CONTEXTS, sensitive: [] }),
    on: (_files, context) => cluster(context.name === "sluis-pretend"),
  };
}
