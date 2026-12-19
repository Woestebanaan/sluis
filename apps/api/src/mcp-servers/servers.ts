/**
 * The MCP servers I added, as the api holds them (PLAN.md M32): the one place in the api that
 * imports `packages/mcp-servers`, with `routes.ts` beside it (`.dependency-cruiser.cjs`). It keeps
 * one pool of servers for this run, and what Settings › AI › MCP servers does with them: list them
 * with how each is now, look at one (my click, which starts it), switch its tools for the agents,
 * add servers from a pasted config, change one, remove one, and try one of its tools.
 *
 * - **Only the app's own window gets here**: the public port's routes. Switching a tool on writes
 *   `ai.mcp.tools` and what I saw of each tool that's on, which is what the model reads of it from
 *   then on. It asks the chat model's server first whether it takes the tools being switched on
 *   in a request, and one it refuses isn't switched on, with what it said (model-check.ts). Adding writes `ai.mcp.servers`, after the values I chose to keep secret are saved under
 *   Secrets, for reading, and named in their place (CLAUDE.md, hard rule 7). sluis adds no server
 *   and switches on no tool by itself (hard rule 3). Try it is one call of a tool I choose, on or
 *   not, which starts the server as a look does; it's kept with the agents' calls, as mine.
 * - **A server's secrets are opened for reading only**, with the key the agent's port gets too,
 *   never the one for changing.
 * - **Each server has a folder of its own**, `<data folder>-mcp-servers/<name>`: outside the data
 *   folder, so a server never reads the database or the keys (hard rule 8), and what it keeps
 *   there (a browser's profile, its snapshots) stays when the data folder is reset.
 * - **For the agents** (handed to the agent's port, which can't import this): the tools that are
 *   on, each as I saw it, and a call, which is checked at each call against the settings in use:
 *   a tool I switched off, or of a server I removed, isn't called. One turn of the chat, or one
 *   press of a field's agent, holds a server while it runs (packages/mcp-servers' hold.ts), and
 *   gives it back at its end (`release`). Each call is kept in `mcp_calls`, with what was sent
 *   and never what came back, and its result reaches the model framed and cut to the length the
 *   agent asked for, which the model's context sets (core's `mcpResultText` and
 *   `resultMaxChars`). A server's `instructions` are never given to the model.
 * - **What follows the settings**: a server removed, or whose line changed, is stopped; after a
 *   secret changed, so is every server that names one (settings-follow.ts calls `follow`).
 * - **For a terminal** (handed to the terminals' part, which can't import this either): a
 *   server's form for a container with the tools my last look saw, and a passage to one at an
 *   address for one session of a program there. The pool isn't used: a terminal's program is
 *   its own client, and its server isn't the agents'.
 */
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import {
  agentToolNameOf,
  asWritten,
  checkMcpServer,
  fillVariables,
  isCommandServer,
  mcpServersAddSchema,
  mcpCallProblemText,
  mcpNotOnText,
  mcpToolProblem,
  secretNameSchema,
  secretsOfMcpServer,
  serverNameProblem,
  mcpEnvironmentHint,
  mcpResultPlain,
  mcpResultText,
  mcpToolTrySchema,
  MCP_TRY_SHOWN_CHARS,
  secretsOfTerminalForm,
  terminalFormOf,
  variablesMissing,
  type AgentMcpAnswer,
  type AgentMcpCall,
  type AgentMcpTool,
  type McpLook,
  type McpServer,
  type McpServersView,
  type McpServerView,
  type McpToolSeen,
  type McpToolView,
  type McpTryAnswer,
  type McpCallBy,
  type SettingsValues,
  type TerminalServerForm,
} from "@planner/core";
import { listMcpCalls, listSecrets, readAgentModel, readMcpLooks, readMcpServerSecrets, readMcpToolsSeen, recordMcpCall, removeNamedSecret, safeErrorText, saveMcpLook, saveMcpToolsSeen, saveNamedSecret, type Db, type SettingsKeys } from "@planner/db";
import { log } from "@planner/telemetry";
import { openPassage, ServerPool, type Passage, type PoolOptions } from "@planner/mcp-servers";
import type { SettingsStore } from "@planner/settings";
import type { z } from "zod";
import { modelTakesTools } from "./model-check";

export interface McpServersDeps {
  db: Db;
  /** The key secrets saved for reading are sealed with. Without it no server that names a secret starts. */
  keys: Pick<SettingsKeys, "settings">;
  /** The settings in use: the servers and the tools that are on. */
  values: () => SettingsValues;
  /** Writes the two settings, for a change in the app's own window. */
  store: Pick<SettingsStore, "change" | "state">;
  /** Where each server's own folder goes: `<this>/<name>`. Outside the data folder. */
  folder: string;
  /** sluis's version, which a server is told. */
  version?: string;
  /** The pool's limits, for the tests. */
  limits?: PoolOptions["limits"];
  /** sluis's own environment, read only to say what a server that failed was started without (core's mcpEnvironmentHint). Left out: `process.env`. */
  environment?: Readonly<Record<string, string | undefined>>;
  /** How the chat model's server is asked whether it takes a tool (model-check.ts), for the tests; false asks nothing. */
  modelCheck?: { send?: typeof fetch; timeoutMs?: number } | false;
  now?: () => Date;
}

/** A refusal of something I asked for on the page, with the status its answer gets. */
export class McpServersError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502,
  ) {
    super(message);
    this.name = "McpServersError";
  }
}

export interface McpServers {
  view(): Promise<McpServersView>;
  /** My look at a server: starts it, lists its tools, and keeps what it saw. */
  look(name: string): Promise<McpServersView>;
  /** The tools of a server that are on for the agents after my switch. */
  switchTools(name: string, tools: readonly string[]): Promise<McpServersView>;
  /** Adds servers from a pasted config, after saving the values I chose to keep secret. */
  add(body: unknown): Promise<McpServersView>;
  /** A server's line in place of the one it has, its tools left as they are. */
  change(name: string, body: unknown): Promise<McpServersView>;
  /** Takes a server away, with its tools' switches and what was kept of them, and empties its folder. Its secrets stay under Secrets. */
  remove(name: string): Promise<McpServersView>;
  /** Stops a server that has a command and empties its folder: it starts with an empty one at its next call or look. */
  emptyFolder(name: string): Promise<McpServersView>;
  /** One call of a tool the last look saw, on or not, on my click (Try it): what it said, whole up to MCP_TRY_SHOWN_CHARS. */
  tryTool(name: string, body: unknown): Promise<McpTryAnswer>;
  /** The settings changed (settings-follow.ts). */
  follow(how?: { secretsChanged?: boolean }): Promise<void>;
  /** The tools that are on for the agents, each as I saw it when I switched it on, in a fixed order. */
  agentTools(): Promise<AgentMcpTool[]>;
  /** A call an agent asked for, if that tool is on now. Never throws: a problem is the answer the model reads. */
  agentCall(call: AgentMcpCall, signal?: AbortSignal): Promise<AgentMcpAnswer>;
  /** A turn or a press ended: the servers it held go to the next in line. */
  release(holder: string): void;
  /**
   * A server I added as a terminal gets it (PLAN.md M32, "In a terminal"): its form there, the
   * secrets that form names, and its tools as my last look saw them; or why it can't be. Read
   * from the settings in use, at a start and at each session a program opens. Its secrets are
   * the terminals' part's to open, as a terminal's are.
   */
  terminalLine(name: string): Promise<{ form: TerminalServerForm; secrets: string[]; tools: string[] } | { problem: string }>;
  /** A passage for one session of a terminal's program to a server at an address, its secrets filled in: they go to that address alone. */
  reach(url: string, headers: Readonly<Record<string, string>>): Passage;
  close(): Promise<void>;
}

/** The folder beside the data folder that holds each server's own. */
export const mcpServersFolderOf = (dataFolder: string): string => path.join(path.dirname(dataFolder), `${path.basename(dataFolder)}-mcp-servers`);

const SERVERS = "ai.mcp.servers";
const TOOLS = "ai.mcp.tools";

const differs = (seen: McpToolSeen, now: Omit<McpToolSeen, "seenAt">): boolean =>
  seen.description !== now.description || (seen.title ?? "") !== (now.title ?? "") || JSON.stringify(seen.inputSchema) !== JSON.stringify(now.inputSchema);

export function createMcpServers(deps: McpServersDeps): McpServers {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const pool = new ServerPool({
    folderOf: (server) => path.join(deps.folder, server),
    openSecrets: (names) => readMcpServerSecrets(db, deps.keys, names),
    ...(deps.limits ? { limits: deps.limits } : {}),
    ...(deps.environment ? { environment: deps.environment } : {}),
    ...(deps.version ? { version: deps.version } : {}),
  });
  const servers = (): Record<string, McpServer> => deps.values()[SERVERS];
  /** The same as the file has them, with their variables by name (M38): what a change is made to. */
  const written = (): Record<string, McpServer> => (deps.store.state().written?.[SERVERS] as Record<string, McpServer> | undefined) ?? servers();
  const toolsOn = (): Record<string, string[]> => deps.values()[TOOLS];
  const lineOf = (name: string): McpServer => {
    const line = servers()[name];
    if (!line) throw new McpServersError(`There's no MCP server called ${name}. It may have been removed in settings.jsonc.`, 404);
    return line;
  };
  /** A line waiting for my yes would be lost under a change written from the page. */
  const notHeld = (what: string) => {
    const held = deps.store.state().held;
    if (Object.hasOwn(held, SERVERS) || (what === TOOLS && Object.hasOwn(held, TOOLS))) {
      throw new McpServersError("settings.jsonc has a change of the MCP servers that waits for your yes. Say yes or no to it first, at the top of the page.", 409);
    }
  };
  const iso = (ms: number) => new Date(ms).toISOString();
  /** A server's folder, gone: its name was checked where it was written, so it's a folder of the servers' folder and no other. */
  const emptied = async (name: string) => {
    try {
      await rm(path.join(deps.folder, name), { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      throw new McpServersError(`sluis couldn't empty ${path.join(deps.folder, name)}: ${safeErrorText(error)}. Close what has a file of it open, and try again.`, 409);
    }
  };
  /**
   * The names for the model that the tools of the other servers that are on have: server a_b's
   * tool c and server a's b_c would both be a_b_c. A second one can't be switched on.
   */
  const namesTakenBeside = (server: string): Map<string, string> => {
    const taken = new Map<string, string>();
    for (const [other, tools] of Object.entries(toolsOn())) {
      if (other === server || !servers()[other]) continue;
      for (const tool of tools) taken.set(agentToolNameOf(other, tool), `${other}'s ${tool}`);
    }
    return taken;
  };
  const sameNameProblem = (server: string, tool: string, taken: Map<string, string>): string | undefined => {
    const holder = taken.get(agentToolNameOf(server, tool));
    return holder ? `Its name for the model, ${agentToolNameOf(server, tool)}, is ${holder}'s too. Switch that one off, or give one of the two servers another name.` : undefined;
  };

  const serverView = (name: string, line: McpServer, look: McpLook | undefined, seen: Record<string, McpToolSeen>, on: readonly string[]): McpServerView => {
    const state = pool.state(name);
    const taken = namesTakenBeside(name);
    const tools: McpToolView[] = (look?.tools ?? []).map((tool) => {
      const problem = mcpToolProblem(name, tool) ?? (on.includes(tool.name) ? undefined : sameNameProblem(name, tool.name, taken));
      const isOn = on.includes(tool.name);
      const kept = seen[tool.name];
      return {
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        ...(tool.readOnly !== undefined ? { readOnly: tool.readOnly } : {}),
        ...(tool.destructive !== undefined ? { destructive: tool.destructive } : {}),
        size: tool.size,
        on: isOn,
        ...(problem ? { problem } : {}),
        ...(isOn && kept && differs(kept, tool) ? { changed: true } : {}),
        inputSchema: tool.inputSchema,
      };
    });
    // A tool that's on and that the last look didn't see, or that was switched on before any look.
    for (const tool of on) {
      if (tools.some((listed) => listed.name === tool)) continue;
      const kept = seen[tool];
      tools.push({ name: tool, description: kept?.description ?? "", size: kept?.size ?? 0, on: true, ...(look ? { gone: true } : {}), ...(kept?.readOnly !== undefined ? { readOnly: kept.readOnly } : {}) });
    }
    return {
      name,
      line,
      how: isCommandServer(line) ? "command" : "address",
      ...(isCommandServer(line) ? { folder: path.join(deps.folder, name) } : {}),
      state:
        state.kind === "stopped"
          ? { kind: "stopped" }
          : state.kind === "starting"
            ? { kind: "starting", since: iso(state.since) }
            : state.kind === "running"
              ? { kind: "running", since: iso(state.since), toolsChanged: state.toolsChanged }
              : { kind: "failed", at: iso(state.at), why: state.why },
      errorLines: pool.errorLines(name),
      ...(look ? { looked: { at: look.at, ...(look.server ? { server: look.server } : {}) } } : {}),
      tools,
      secrets: secretsOfMcpServer(line),
    };
  };

  const view = async (): Promise<McpServersView> => {
    const [looks, seen, calls] = await Promise.all([readMcpLooks(db), readMcpToolsSeen(db), listMcpCalls(db)]);
    const on = toolsOn();
    return {
      servers: Object.entries(servers()).map(([name, line]) => serverView(name, written()[name] ?? line, looks[name], seen[name] ?? {}, on[name] ?? [])),
      calls,
      folder: deps.folder,
    };
  };

  /** Writes settings, with the store's refusal as mine. */
  const write = async (set: Record<string, unknown>): Promise<void> => {
    try {
      await deps.store.change({ set });
    } catch (error) {
      throw new McpServersError(error instanceof Error ? error.message : String(error), 409);
    }
  };

  /** The servers and secrets a body of Add or a change sends, checked, with the secrets it saves. */
  const checkedBody = async (body: unknown, options: { replacing?: string }) => {
    const parsed = mcpServersAddSchema.safeParse(body);
    if (!parsed.success) throw new McpServersError(parsed.error.issues[0]?.message ?? "That isn't a server's config.", 400);
    const { servers: lines, secrets } = parsed.data as z.output<typeof mcpServersAddSchema>;
    const names = Object.keys(lines);
    if (names.length === 0) throw new McpServersError("There's no server in it.", 400);
    if (options.replacing !== undefined && (names.length !== 1 || names[0] !== options.replacing)) {
      throw new McpServersError(`A change is of ${options.replacing} alone. To give a server another name, remove it and add it again.`, 400);
    }
    const there = Object.keys(servers()).map((name) => name.toLowerCase());
    const problems: string[] = [];
    const checked: Record<string, McpServer> = {};
    for (const [name, line] of Object.entries(lines)) {
      const nameProblem = serverNameProblem(name);
      if (nameProblem) problems.push(nameProblem);
      else if (options.replacing === undefined && there.includes(name.toLowerCase())) problems.push(`There's a server called ${name} already. Give this one another name, or remove that one first.`);
      // Checked as it would be used, and kept as it's written.
      const { mine = {}, system = {} } = deps.store.state().variables ?? {};
      const result = checkMcpServer(fillVariables(line, { ...mine, ...system }));
      if ("problems" in result) problems.push(...result.problems.map((problem) => `${name}: ${problem}`));
      else checked[name] = asWritten(line, result.line) as McpServer;
    }
    const named = new Set(Object.values(checked).flatMap(secretsOfMcpServer));
    const saved = new Set((await listSecrets(db)).map((secret) => secret.name));
    const given = new Set<string>();
    for (const secret of secrets) {
      const name = secretNameSchema.safeParse(secret.name);
      if (!name.success) problems.push(name.error.issues[0]?.message ?? "That isn't a name for a secret.");
      else if (given.has(name.data)) problems.push(`Two values are to be saved as ${name.data}. Give each its own name.`);
      else if (saved.has(name.data)) problems.push(`A secret called ${name.data} is saved already. Give this one another name, or write \${secret:${name.data}} in the config to use that one.`);
      else if (!named.has(name.data)) problems.push(`No server names the secret ${name.data}, so it isn't saved.`);
      if (name.success) given.add(name.data);
    }
    if (problems.length > 0) throw new McpServersError(`${[...new Set(problems)].join(" ")} Nothing was saved.`, 400);
    return { lines: checked, secrets };
  };

  /**
   * Throws when the chat model's server refuses a request that offers these tools as the agent
   * would send them: with one on, every question would fail. Without a chat model there's nothing
   * to ask; and when the server can't say (it's not there, or the key is wrong), the tools are
   * switched on unasked, which the log says.
   */
  const notRefused = async (server: string, tools: readonly (readonly [string, McpToolSeen])[]): Promise<void> => {
    if (tools.length === 0 || deps.modelCheck === false) return;
    const chat = (await readAgentModel(db, deps.keys, deps.values())).chat;
    if (!chat) return;
    const check = (pairs: readonly (readonly [string, McpToolSeen])[], takenWithout = false) =>
      modelTakesTools(
        chat,
        pairs.map(([tool, kept]) => ({ name: agentToolNameOf(server, tool), description: kept.description, parameters: kept.inputSchema })),
        { ...(deps.modelCheck || {}), takenWithout },
      );
    const all = await check(tools);
    if ("taken" in all) return;
    if ("unchecked" in all) {
      log.warn(`${server}'s tools were switched on without knowing whether the chat model's server takes them. ${all.unchecked}`);
      return;
    }
    // Which: each alone, when there are several. None alone: it's them together.
    const refused: string[] = [];
    if (tools.length > 1) {
      for (const pair of tools) {
        const one = await check([pair], true);
        if ("refused" in one) refused.push(`${pair[0]} (it said: ${one.refused})`);
      }
    }
    const said = refused.length > 0 ? refused.join(", ") : `${tools.map(([tool]) => tool).join(", ")} (it said: ${all.refused})`;
    throw new McpServersError(
      `The chat model's server refuses a request that offers ${said}, so every question would fail while ${refused.length === 1 || tools.length === 1 ? "it's" : "they're"} on. Nothing was switched.`,
      400,
    );
  };

  /** What a tool's answer that it failed says of a screen or a proxy the server was started without. */
  const hintOf = (said: string, line: McpServer): { hint?: string } => {
    const hint = mcpEnvironmentHint(said, line, deps.environment ?? process.env);
    return hint ? { hint } : {};
  };

  /**
   * Keeps a call in the list, with how long it took and how much came back, or why it failed:
   * never what came back. A tool's answer that it failed is kept as that, with what it says of
   * the server's environment, which is sluis's words and not the tool's.
   */
  const kept = async (
    call: { server: string; tool: string; by: McpCallBy; threadId?: string; itemId?: string; field?: string; input: unknown },
    ms: number,
    outcome: { chars: number; failed: boolean; hint?: string } | { problem: string },
  ): Promise<void> => {
    await recordMcpCall(
      db,
      {
        ...call,
        ms,
        outcome:
          "problem" in outcome
            ? { problem: outcome.problem }
            : outcome.failed
              ? { problem: `It answered that it failed (${outcome.chars.toLocaleString("en-US")} characters).${outcome.hint ? ` ${outcome.hint}` : ""}` }
              : { answerChars: outcome.chars },
      },
      now(),
    ).catch((error: unknown) => log.warn(`A call of ${call.server}'s ${call.tool} couldn't be kept in the list of calls: ${safeErrorText(error)}`));
  };

  /** Saves the secrets, then writes the servers; takes the secrets away again when that fails. */
  const saveWith = async (secrets: readonly { name: string; value: string }[], set: Record<string, unknown>): Promise<void> => {
    if (secrets.length > 0 && !deps.keys.settings) throw new McpServersError("This sluis has no key to save a secret with. Start sluis again, and add the server once more. Nothing was saved.", 409);
    const done: string[] = [];
    try {
      for (const secret of secrets) {
        await saveNamedSecret(db, deps.keys, { name: secret.name, use: "read", value: secret.value }, now());
        done.push(secret.name);
      }
      await write(set);
    } catch (error) {
      for (const name of done) await removeNamedSecret(db, name, now()).catch(() => undefined);
      throw error;
    }
  };

  return {
    view,

    async look(name) {
      const line = lineOf(name);
      try {
        const look = await pool.look(name, line);
        const at = now().toISOString();
        await saveMcpLook(db, name, { at, tools: look.tools.map(({ name: tool, title, description, inputSchema, readOnly, destructive, size }) => ({ name: tool, ...(title ? { title } : {}), description, inputSchema, ...(readOnly !== undefined ? { readOnly } : {}), ...(destructive !== undefined ? { destructive } : {}), size })), ...(look.server ? { server: look.server } : {}) }, now());
      } catch (error) {
        throw new McpServersError(error instanceof Error ? error.message : String(error), 502);
      }
      return view();
    },

    async switchTools(name, tools) {
      lineOf(name);
      notHeld(TOOLS);
      const look = (await readMcpLooks(db))[name];
      const seenBefore = (await readMcpToolsSeen(db))[name] ?? {};
      const wanted = [...new Set(tools)];
      const problems: string[] = [];
      const seen: Record<string, McpToolSeen> = {};
      const at = now().toISOString();
      const taken = namesTakenBeside(name);
      for (const tool of wanted) {
        const clash = sameNameProblem(name, tool, taken);
        if (clash) {
          problems.push(`${tool}: ${clash}`);
          continue;
        }
        const listed = look?.tools.find((candidate) => candidate.name === tool);
        if (!listed) {
          // One that's on already and that the last look didn't see stays as I saw it; a new one has to be looked at first.
          if (seenBefore[tool]) seen[tool] = seenBefore[tool];
          else problems.push(`${name} has no tool ${tool} that sluis saw. Look at its tools again.`);
          continue;
        }
        const problem = mcpToolProblem(name, listed);
        if (problem) {
          problems.push(`${tool}: ${problem}`);
          continue;
        }
        // What I saw is what the page showed me when I switched: the last look.
        const { name: _name, ...rest } = listed;
        seen[tool] = { ...rest, seenAt: at };
      }
      if (problems.length > 0) throw new McpServersError(`${problems.join(" ")} Nothing was switched.`, 400);
      // A tool that's new, or whose input changed since I switched it on, is offered to the chat model's server first.
      await notRefused(
        name,
        wanted.flatMap((tool) => (seen[tool] && (!seenBefore[tool] || JSON.stringify(seenBefore[tool].inputSchema) !== JSON.stringify(seen[tool].inputSchema)) ? [[tool, seen[tool]] as const] : [])),
      );
      const { [name]: _before, ...others } = toolsOn();
      await write({ [TOOLS]: wanted.length > 0 ? { ...others, [name]: wanted } : others });
      await saveMcpToolsSeen(db, name, seen, now());
      return view();
    },

    async add(body) {
      notHeld(SERVERS);
      const { lines, secrets } = await checkedBody(body, {});
      await saveWith(secrets, { [SERVERS]: { ...written(), ...lines } });
      return view();
    },

    async change(name, body) {
      lineOf(name);
      notHeld(SERVERS);
      const { lines, secrets } = await checkedBody(body, { replacing: name });
      await saveWith(secrets, { [SERVERS]: { ...written(), ...lines } });
      return view();
    },

    async remove(name) {
      lineOf(name);
      notHeld(TOOLS);
      const { [name]: _line, ...others } = written();
      const { [name]: _tools, ...othersOn } = toolsOn();
      await write({ [SERVERS]: others, [TOOLS]: othersOn });
      await saveMcpToolsSeen(db, name, {}, now());
      await saveMcpLook(db, name, undefined, now());
      await pool.follow(servers());
      await emptied(name);
      return view();
    },

    async emptyFolder(name) {
      if (!isCommandServer(lineOf(name))) throw new McpServersError(`${name} runs where you started it, so sluis keeps no folder for it.`, 400);
      await pool.stop(name);
      await emptied(name);
      return view();
    },

    follow: (how = {}) => pool.follow(servers(), how),
    close: () => pool.close(),

    async agentTools() {
      const seen = await readMcpToolsSeen(db);
      const on = toolsOn();
      const offered = new Set<string>();
      return Object.keys(servers()).flatMap((server) =>
        [...(on[server] ?? [])].sort().flatMap((tool): AgentMcpTool[] => {
          const kept = seen[server]?.[tool];
          // One switched on in the file and never looked at, or that can't be a model's tool, isn't offered; nor a second of one name, switched on in the file.
          if (!kept || mcpToolProblem(server, { name: tool, inputSchema: kept.inputSchema }) || offered.has(agentToolNameOf(server, tool))) return [];
          offered.add(agentToolNameOf(server, tool));
          return [{ name: agentToolNameOf(server, tool), server, tool, description: kept.description, inputSchema: kept.inputSchema, ...(kept.readOnly !== undefined ? { readOnly: kept.readOnly } : {}) }];
        }),
      );
    },

    async agentCall(call, signal) {
      const line = servers()[call.server];
      const seen = line ? (await readMcpToolsSeen(db))[call.server]?.[call.tool] : undefined;
      if (!line || !(toolsOn()[call.server] ?? []).includes(call.tool) || !seen) {
        return { text: mcpNotOnText(call.server, call.tool), failed: true };
      }
      const answer = await pool.call(call.server, line, call.tool, call.input, { holder: call.holder, ...(signal ? { signal } : {}) });
      const said = answer.ok ? mcpResultText(call.server, call.tool, answer.result, call.maxChars) : undefined;
      await kept(
        { server: call.server, tool: call.tool, by: call.by, ...(call.threadId ? { threadId: call.threadId } : {}), ...(call.itemId ? { itemId: call.itemId } : {}), ...(call.field ? { field: call.field } : {}), input: call.input },
        answer.ms,
        said ? { chars: said.chars, failed: said.failed, ...(said.failed && answer.ok ? hintOf(mcpResultPlain(answer.result).text, line) : {}) } : { problem: answer.ok ? "" : answer.problem },
      );
      if (said) return { text: said.text, failed: said.failed };
      return { text: mcpCallProblemText(call.server, call.tool, answer.ok ? "" : answer.problem), failed: true };
    },

    async tryTool(name, body) {
      const line = lineOf(name);
      const asked = mcpToolTrySchema.safeParse(body);
      if (!asked.success) throw new McpServersError('Send the tool and what it gets, as { "tool": "…", "input": { … } }.', 400);
      const { tool, input } = asked.data;
      if (!(await readMcpLooks(db))[name]?.tools.some((one) => one.name === tool)) throw new McpServersError(`${name} has no tool ${tool} that sluis saw. Look at its tools again.`, 400);
      // A holder of its own, given back at once: a turn that holds the server goes first.
      const holder = `try-${randomUUID()}`;
      try {
        const answer = await pool.call(name, line, tool, input, { holder, always: true });
        const said = answer.ok ? mcpResultPlain(answer.result) : undefined;
        const hint = said?.failed ? hintOf(said.text, line) : {};
        await kept({ server: name, tool, by: "me", input }, answer.ms, said ? { chars: said.text.length, failed: said.failed, ...hint } : { problem: answer.ok ? "" : answer.problem });
        return {
          ms: answer.ms,
          answer: said
            ? { kind: "said", text: said.text.length > MCP_TRY_SHOWN_CHARS ? said.text.slice(0, MCP_TRY_SHOWN_CHARS) : said.text, chars: said.text.length, failed: said.failed, ...hint }
            : { kind: "problem", problem: answer.ok ? "" : answer.problem },
          view: await view(),
        };
      } finally {
        pool.release(holder);
      }
    },

    release: (holder) => pool.release(holder),

    terminalLine: async (name) => {
      const line = servers()[name];
      if (!line) return { problem: `${name} isn't among your MCP servers any more. Add it again in Settings, under AI, MCP servers, or start the terminal without it.` };
      const look = (await readMcpLooks(db))[name];
      if (!look) return { problem: `sluis hasn't looked at ${name} yet, so it doesn't know its tools. Look at it in Settings, under AI, MCP servers.` };
      const form = terminalFormOf(line);
      const missing = variablesMissing(form);
      if (missing) return { problem: `${name}: ${missing}` };
      return { form, secrets: secretsOfTerminalForm(form), tools: look.tools.map((tool) => tool.name) };
    },

    reach: (url, headers) => openPassage(url, headers),
  };
}
