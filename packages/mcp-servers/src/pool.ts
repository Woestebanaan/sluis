/**
 * The MCP servers I added, as sluis holds them (PLAN.md M32, "One place for the servers"): it
 * starts a server that has a command, reaches one at an address, lists its tools, makes a call
 * with a time limit, and stops it again. This package is the only place that does, and only the
 * api's own part for it (`apps/api/src/mcp-servers/`) imports it; the agent, its tools and the
 * worker's jobs never reach it (`.dependency-cruiser.cjs`).
 *
 * - **Started as the SDK starts one**: without a shell, with the few variables a program needs
 *   (the SDK's own list: the home folder, `PATH`, the user, the shell and the terminal) and what
 *   its line's `env` adds, never sluis's own. In a folder of its own (`folderOf`), outside the
 *   data folder. A start, an end or a call that failed for the lack of a screen or of the proxy
 *   sluis goes through says so (core's `mcpEnvironmentHint`): its line's `env` adds them. One
 *   process for each server, started at the first look or call, stopped after `idleMs` without
 *   one, and when sluis stops.
 * - **A command is looked for on sluis's `PATH`, then in the usual folders** (`startPath`,
 *   `USUAL_FOLDERS`): opened from the Dock, sluis has the system's short `PATH`, without
 *   Homebrew's folder or the one Node's own installer uses, so `npx` wasn't found there as it is
 *   in a shell (asked for on 2026-12-17). One given by its full path has its own folder first,
 *   since an `npx` started by its path looks for `node`, which is beside it. A `PATH` in the
 *   line's `env` is taken as it is.
 * - **Its secrets** are opened for reading only (`openSecrets`), filled in where its line names
 *   them, and go into its environment, headers or address and nowhere else (CLAUDE.md, hard rule
 *   7). What it writes to its error output is kept here alone, its last lines, with each such
 *   value put back as its name (error-lines.ts).
 * - **One turn holds a server at a time** (hold.ts): a call of another waits, and is answered
 *   that the server is busy once its time is up.
 * - **A start has a limit of its own** (`startMs`), longer than a call's (`callMs`), since a first
 *   `npx` downloads the package. A start that failed isn't tried again by a call for `retryMs`;
 *   a look, which is my click, always tries.
 * - **Nothing a server asks of sluis is taken**: sluis offers it no capability, so it can't ask
 *   for the model, a question to me or folders.
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { agentToolNameOf, fillSecrets, isCommandServer, mcpEnvironmentHint, mcpToolSize, secretsOfMcpServer, variablesMissing, type McpServer } from "@planner/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError, ToolListChangedNotificationSchema, type CallToolResult, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { ErrorLines } from "./error-lines";
import { Holds } from "./hold";

interface Limits {
  /** How long a start may take: the process, the handshake and nothing more. */
  startMs: number;
  /** How long a call, or a listing of the tools, may take. Also how long a call waits for a server another turn holds. */
  callMs: number;
  /** A server nobody called for this long is stopped. */
  idleMs: number;
  /** A turn's hold on a server lapses after this long without a call. */
  holdLapseMs: number;
  /** A start that failed isn't tried again by a call for this long. */
  retryMs: number;
}

/** Proposed in PLAN.md M32, until they're measured. */
const DEFAULT_LIMITS: Limits = { startMs: 120_000, callMs: 60_000, idleMs: 10 * 60_000, holdLapseMs: 5 * 60_000, retryMs: 60_000 };

export interface PoolOptions {
  /** The folder a server with a command runs in: its own, outside the data folder. Made when it starts. */
  folderOf: (server: string) => string;
  /** Opens the secrets a server's line names: only ones saved for reading (packages/db's readMcpServerSecrets). */
  openSecrets: (names: readonly string[]) => Promise<{ values: Map<string, string>; problems: string[] }>;
  limits?: Partial<Limits>;
  /** sluis's version, which it gives in the handshake. */
  version?: string;
  now?: () => number;
  /** sluis's own environment, read only to say what a server that failed was started without. Left out: `process.env`. */
  environment?: Readonly<Record<string, string | undefined>>;
  /** The folders a command is looked for in after sluis's `PATH`. Left out: USUAL_FOLDERS. For tests. */
  usualFolders?: readonly string[];
}

/** How a server is now. */
type ServerState =
  | { kind: "stopped" }
  | { kind: "starting"; since: number }
  | { kind: "running"; since: number; toolsChanged: boolean }
  | { kind: "failed"; at: number; why: string; errorLines: string[] };

/** A tool as a server offers it, with what it takes of a request. */
interface OfferedTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server's own word on it, which sluis can't check. */
  readOnly?: boolean;
  destructive?: boolean;
  /** Characters of every request it's offered in, by its name for the model (`<server>_<tool>`). */
  size: number;
}

/** What a look at a server found. */
interface Look {
  tools: OfferedTool[];
  /** What the server says of itself: never given to the model. */
  instructions?: string;
  server?: { name: string; version: string };
}

/** A call's answer: the server's, or why there's none, in words. */
export type CallAnswer = { ok: true; result: CallToolResult; ms: number } | { ok: false; problem: string; ms: number };

/** What a call is for: the turn or the press that holds the server while it runs. */
interface CallFor {
  holder: string;
  signal?: AbortSignal;
  /** A call I made with Try it: starts the server as a look does, also right after a start that failed. */
  always?: boolean;
}

/** A start that failed, with why in words. */
class StartError extends Error {}

interface Connection {
  /** The line it was started with, to see whether it changed since. */
  line: string;
  client: Client;
  transport: Transport;
  errors: ErrorLines;
  since: number;
  toolsChanged: boolean;
  /** Set when sluis stops it, so its end isn't taken for a failure. */
  stopping: boolean;
}

interface Slot {
  state: ServerState;
  /** The line it was last started with, as JSON, whether that went well or not. */
  line?: string;
  connection?: Connection;
  /** The start under way, which every call that comes meanwhile waits for. */
  starting?: Promise<Connection>;
  idle?: ReturnType<typeof setTimeout>;
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} seconds`;

/** A text for what went wrong, without a stack. */
/** An error's whole text, for what it says of a screen or a proxy. */
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split("\n")[0]!.trim() || "It failed without saying why.";

export class ServerPool {
  readonly #slots = new Map<string, Slot>();
  readonly #options: PoolOptions;
  readonly #limits: Limits;
  readonly #now: () => number;
  readonly #holds: Holds;
  #closed = false;

  constructor(options: PoolOptions) {
    this.#options = options;
    this.#limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.#now = options.now ?? Date.now;
    this.#holds = new Holds({ lapseMs: this.#limits.holdLapseMs, now: this.#now });
  }

  /** How a server is now. */
  state(server: string): ServerState {
    return this.#slots.get(server)?.state ?? { kind: "stopped" };
  }

  /** The last lines a running server wrote to its error output, its secrets hidden. */
  errorLines(server: string): string[] {
    const slot = this.#slots.get(server);
    if (slot?.state.kind === "failed") return slot.state.errorLines;
    return slot?.connection?.errors.lines() ?? [];
  }

  /** Who holds a server now, if anyone does. */
  holderOf(server: string): string | undefined {
    return this.#holds.holderOf(server);
  }

  /**
   * My look at a server: starts it when it isn't running, even after a start that failed, and
   * lists every tool it offers now. What it says of itself comes back, never to the model.
   */
  async look(server: string, line: McpServer): Promise<Look> {
    const connection = await this.#running(server, line, { always: true });
    try {
      const tools: Tool[] = [];
      let cursor: string | undefined;
      do {
        const page = await connection.client.listTools(cursor ? { cursor } : undefined, { timeout: this.#limits.callMs });
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor && tools.length < 1000);
      connection.toolsChanged = false;
      this.#setRunning(server, connection);
      const info = connection.client.getServerVersion();
      const instructions = connection.client.getInstructions();
      return {
        tools: tools.map((tool) => offered(server, tool)),
        ...(instructions ? { instructions } : {}),
        ...(info ? { server: { name: info.name, version: info.version } } : {}),
      };
    } catch (error) {
      throw new StartError(`${server} started, but listing its tools ${this.#callProblem(error)}`);
    } finally {
      this.#rest(server);
    }
  }

  /**
   * A call of one tool, for a turn or a press that holds the server while it runs. Never throws:
   * a call that can't be made, failed or ran out of time is a problem in words, which the agent
   * reads as the tool's answer.
   */
  async call(server: string, line: McpServer, tool: string, input: Record<string, unknown>, how: CallFor): Promise<CallAnswer> {
    const started = this.#now();
    const ms = () => this.#now() - started;
    if (this.#closed) return { ok: false, problem: "sluis is stopping.", ms: 0 };
    const held = await this.#holds.take(server, how.holder, this.#limits.callMs, how.signal);
    if (!held) {
      return how.signal?.aborted
        ? { ok: false, problem: "Stopped before it was made.", ms: ms() }
        : { ok: false, problem: `${server} is in use by another question. Try again when that one is done.`, ms: ms() };
    }
    try {
      const connection = await this.#running(server, line, { always: how.always === true });
      const result = (await connection.client.callTool({ name: tool, arguments: input }, undefined, {
        timeout: this.#limits.callMs,
        maxTotalTimeout: this.#limits.callMs,
        ...(how.signal ? { signal: how.signal } : {}),
      })) as CallToolResult;
      return { ok: true, result, ms: ms() };
    } catch (error) {
      if (error instanceof StartError) return { ok: false, problem: error.message, ms: ms() };
      // The SDK gives a stopped call the same error as one that ran out of time.
      if (how.signal?.aborted) return { ok: false, problem: `${server}'s ${tool} was stopped.`, ms: ms() };
      const lines = this.#slots.get(server)?.connection?.errors.lines() ?? [];
      return { ok: false, problem: `${server}'s ${tool} ${this.#callProblem(error)}${this.#hint([errorText(error), ...lines], line)}`, ms: ms() };
    } finally {
      this.#holds.touch(server, how.holder);
      this.#rest(server);
    }
  }

  /** A turn or a press ended: every server it held goes to the next in line. */
  release(holder: string): void {
    this.#holds.release(holder);
  }

  /** Stops a server: its process ends, or its session at an address does. */
  async stop(server: string): Promise<void> {
    const slot = this.#slots.get(server);
    if (!slot) return;
    clearTimeout(slot.idle);
    const connection = slot.connection ?? (await slot.starting?.catch(() => undefined));
    slot.connection = undefined;
    slot.starting = undefined;
    slot.state = { kind: "stopped" };
    if (connection) await this.#end(connection);
  }

  /**
   * The settings changed: a server that's no longer there is stopped and forgotten, and one whose
   * line changed is stopped, so the next look or call starts it as its line says now, also after
   * a start that failed. After a secret changed, so is every server that names one.
   */
  async follow(lines: Readonly<Record<string, McpServer>>, how: { secretsChanged?: boolean } = {}): Promise<void> {
    await Promise.all(
      [...this.#slots.entries()].map(async ([server, slot]) => {
        const line = lines[server];
        if (!line) {
          await this.stop(server);
          this.#slots.delete(server);
          return;
        }
        const changed = slot.line !== undefined && slot.line !== JSON.stringify(line);
        if (changed || (how.secretsChanged && secretsOfMcpServer(line).length > 0)) await this.stop(server);
      }),
    );
  }

  /** Stops every server, for when sluis stops. */
  async close(): Promise<void> {
    this.#closed = true;
    this.#holds.clear();
    await Promise.all([...this.#slots.keys()].map((server) => this.stop(server)));
  }

  /** The server running with this line: started when it isn't, or when its line changed since. */
  async #running(server: string, line: McpServer, how: { always: boolean }): Promise<Connection> {
    if (this.#closed) throw new StartError("sluis is stopping.");
    const slot = this.#slot(server);
    const written = JSON.stringify(line);
    if (slot.connection && slot.connection.line === written) return slot.connection;
    if (slot.starting) {
      const connection = await slot.starting;
      if (connection.line === written) return connection;
    }
    if (slot.connection) await this.stop(server);
    if (!how.always && slot.state.kind === "failed" && this.#now() - slot.state.at < this.#limits.retryMs) {
      throw new StartError(`${slot.state.why} Look at it on the settings page to try again.`);
    }
    const startedAt = this.#now();
    slot.line = written;
    slot.state = { kind: "starting", since: startedAt };
    const starting = this.#start(server, line, written, startedAt);
    slot.starting = starting;
    try {
      const connection = await starting;
      if (slot.starting === starting) {
        slot.starting = undefined;
        slot.connection = connection;
        this.#setRunning(server, connection);
      }
      return connection;
    } catch (error) {
      if (slot.starting === starting) {
        slot.starting = undefined;
        const why = error instanceof StartError ? error.message : `${server} couldn't start: ${this.#startProblem(error, line)}`;
        slot.state = { kind: "failed", at: this.#now(), why, errorLines: error instanceof StartWithLines ? error.lines : [] };
        throw error instanceof StartError ? error : new StartError(why);
      }
      throw error;
    }
  }

  async #start(server: string, line: McpServer, written: string, since: number): Promise<Connection> {
    // The settings fill the variables in; one that's still named has no value (core's variables.ts). How a terminal starts it is no matter here.
    const missing = variablesMissing({ ...line, container: undefined });
    if (missing) throw new StartError(`${server} couldn't start: ${missing}`);
    const { values, problems } = await this.#options.openSecrets(secretsOfMcpServer(line));
    if (problems.length > 0) throw new StartError(`${server} couldn't start: ${problems.join(" ")}`);
    const errors = new ErrorLines(values);
    const transport = await this.#transport(server, line, values, errors);
    // No capability is offered, so a server can't ask for the model, a question to me, or folders.
    const client = new Client({ name: "sluis", version: this.#options.version ?? "0.0.0" }, { capabilities: {} });
    const connection: Connection = { line: written, client, transport, errors, since, toolsChanged: false, stopping: false };
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      connection.toolsChanged = true;
      const slot = this.#slots.get(server);
      if (slot?.connection === connection) this.#setRunning(server, connection);
    });
    client.onclose = () => this.#ended(server, connection);
    try {
      await connection.client.connect(transport, { timeout: this.#limits.startMs, maxTotalTimeout: this.#limits.startMs });
    } catch (error) {
      connection.stopping = true;
      await client.close().catch(() => undefined);
      const lines = errors.lines();
      const said = lines.length > 0 ? ` It wrote: ${lines.at(-1)}` : "";
      throw new StartWithLines(`${server} couldn't start: ${this.#startProblem(error, line)}${said}${this.#hint([errorText(error), ...lines], line)}`, lines);
    }
    return connection;
  }

  async #transport(server: string, line: McpServer, values: ReadonlyMap<string, string>, errors: ErrorLines): Promise<Transport> {
    if (isCommandServer(line)) {
      const folder = this.#options.folderOf(server);
      await mkdir(folder, { recursive: true });
      const env = Object.fromEntries(Object.entries(line.env ?? {}).map(([name, value]) => [name, fillSecrets(value, values)]));
      const transport = new StdioClientTransport({ command: line.command, args: line.args ?? [], env: { ...startPath(line.command, env, this.#options.usualFolders ?? USUAL_FOLDERS), ...env }, cwd: folder, stderr: "pipe" });
      transport.stderr?.on("data", (chunk: Buffer | string) => errors.add(String(chunk)));
      return transport;
    }
    const headers = Object.fromEntries(Object.entries(line.headers ?? {}).map(([name, value]) => [name, fillSecrets(value, values)]));
    return new StreamableHTTPClientTransport(new URL(fillSecrets(line.url!, values)), { requestInit: { headers } });
  }

  /** A connection ended: by sluis's stop, or by itself. */
  #ended(server: string, connection: Connection): void {
    const slot = this.#slots.get(server);
    if (!slot || slot.connection !== connection) return;
    slot.connection = undefined;
    clearTimeout(slot.idle);
    if (connection.stopping) return;
    const lines = connection.errors.lines();
    const hint = this.#hint(lines, JSON.parse(connection.line) as McpServer);
    slot.state = { kind: "failed", at: this.#now(), why: `${server} ended by itself.${lines.length > 0 ? ` It wrote: ${lines.at(-1)}` : ""}${hint}`, errorLines: lines };
  }

  async #end(connection: Connection): Promise<void> {
    connection.stopping = true;
    if (connection.transport instanceof StreamableHTTPClientTransport) await connection.transport.terminateSession().catch(() => undefined);
    await connection.client.close().catch(() => undefined);
  }

  #setRunning(server: string, connection: Connection): void {
    const slot = this.#slot(server);
    slot.state = { kind: "running", since: connection.since, toolsChanged: connection.toolsChanged };
  }

  /** The server rests: it's stopped once nobody called it for `idleMs`. */
  #rest(server: string): void {
    const slot = this.#slots.get(server);
    if (!slot) return;
    clearTimeout(slot.idle);
    slot.idle = setTimeout(() => void this.stop(server), this.#limits.idleMs);
    slot.idle.unref?.();
  }

  #slot(server: string): Slot {
    let slot = this.#slots.get(server);
    if (!slot) {
      slot = { state: { kind: "stopped" } };
      this.#slots.set(server, slot);
    }
    return slot;
  }

  /** What a failure says of a screen or a proxy the server was started without, as a sentence after it, or nothing. */
  #hint(said: readonly string[], line: McpServer): string {
    const hint = mcpEnvironmentHint(said.join("\n"), line, this.#options.environment ?? process.env);
    return hint ? ` ${hint}` : "";
  }

  /** Why a start failed, as a sentence after "<server> couldn't start:". */
  #startProblem(error: unknown, line: McpServer): string {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOENT") return notFound(line.command ?? "");
    if (code === "EACCES") return `its command ${line.command ?? ""} can't be run.`;
    if (code === "ECONNREFUSED" || /fetch failed|ECONNREFUSED/i.test(wordsOf(error))) return "nothing answers at its address. Start the server there first.";
    if (code === 401 || code === 403 || error instanceof UnauthorizedError) return `it refused sluis${typeof code === "number" ? ` (${code})` : ""}. Give it the key it asks for in its headers, as a secret. sluis doesn't sign in with a browser.`;
    if (timedOut(error)) return `it didn't answer within ${seconds(this.#limits.startMs)}.`;
    if (error instanceof McpError && error.code === ErrorCode.ConnectionClosed) return "it ended before it answered.";
    return `it failed: ${wordsOf(error)}`;
  }

  /** What went wrong with a call, as words after "<server>'s <tool>". */
  #callProblem(error: unknown): string {
    if (timedOut(error)) return `took longer than ${seconds(this.#limits.callMs)}.`;
    if (error instanceof McpError && error.code === ErrorCode.ConnectionClosed) return "ended before it answered: its server stopped.";
    return `failed: ${wordsOf(error)}`;
  }
}

/**
 * Where programs are that a Mac's short `PATH` leaves out: Homebrew's folder on Apple's chips
 * first, as its own shell line has it, then the one Node's installer and Homebrew on Intel use.
 * Not a version manager's, such as nvm's, where sluis would have to choose a version.
 */
const USUAL_FOLDERS: readonly string[] = process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"];

/**
 * The `PATH` a command is started with, which is also where it's looked for: its own folder when
 * it's given by its full path, then sluis's `PATH`, then the folders of `usual` that aren't on
 * it, so nothing on sluis's is passed over. Nothing when that's sluis's own, or when its line's
 * `env` has a `PATH` (Windows takes the name in any case).
 */
function startPath(command: string, env: Readonly<Record<string, string>>, usual: readonly string[]): Record<string, string> {
  const given = Object.keys(env).some((name) => (process.platform === "win32" ? name.toUpperCase() : name) === "PATH");
  if (given) return {};
  const own = (getDefaultEnvironment().PATH ?? "").split(path.delimiter).filter(Boolean);
  const beside = path.isAbsolute(command) ? [path.dirname(command)] : [];
  const added = usual.filter((folder) => !own.includes(folder) && !beside.includes(folder));
  return beside.length + added.length > 0 ? { PATH: [...beside, ...own, ...added].join(path.delimiter) } : {};
}

/** A command that isn't there, as a sentence after "<server> couldn't start:", with where its full path is to be read. */
function notFound(command: string): string {
  // The system says the same of a script that's there and whose own first line names a program that isn't.
  if (path.isAbsolute(command)) return `its command ${command} wasn't found, or the program its first line names wasn't. Check its path.`;
  return `its command ${command} wasn't found. Give its full path as the command: what "${process.platform === "win32" ? "where" : "which"} ${command}" says in a terminal.`;
}

const timedOut = (error: unknown) => error instanceof McpError && error.code === ErrorCode.RequestTimeout;

/** A start that failed, with the last lines the server wrote. */
class StartWithLines extends StartError {
  constructor(
    message: string,
    readonly lines: string[],
  ) {
    super(message);
  }
}

/** A tool as the page shows it, measured by its name for the model. */
function offered(server: string, tool: Tool): OfferedTool {
  const title = tool.title ?? tool.annotations?.title;
  return {
    name: tool.name,
    ...(title ? { title } : {}),
    description: tool.description ?? "",
    inputSchema: tool.inputSchema as Record<string, unknown>,
    ...(tool.annotations?.readOnlyHint !== undefined ? { readOnly: tool.annotations.readOnlyHint } : {}),
    ...(tool.annotations?.destructiveHint !== undefined ? { destructive: tool.annotations.destructiveHint } : {}),
    size: mcpToolSize(agentToolNameOf(server, tool.name), tool),
  };
}
