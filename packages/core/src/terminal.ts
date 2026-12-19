/**
 * A terminal (PLAN.md M31, "A terminal"): what the api, the database and the page share about
 * one. Where it is in its life, what a start asks for, the row the page lists, and the lines
 * sluis writes on its screen before the container writes any. Pure.
 *
 * Nothing here holds a secret's value or a cluster's sign-in: a terminal names its secrets as
 * its programs see them, and its cluster by the context's name (CLAUDE.md, hard rules 7 and 9).
 * Where it may run and what starts in it are in terminals.ts.
 */
import { z } from "zod";
import { displayId } from "./board";
import { kindSchema, sourceSchema, type WorkItem } from "./schemas";
import { secretNameSchema } from "./secrets";
import { START_WORDS_MAX } from "./task-file";
import { isSluisServer, MCP_CONFIG_PATH, mcpServersOn, mcpToolNamesOn, mcpToolsOf, networkEntriesSchema, networkNameOf, reachesNothing, TERMINAL_MCP_WORDS, TERMINAL_NETWORK_WORDS, TERMINAL_NETWORKS, terminalMcpSchema, terminalSecretsSchema } from "./terminals";

/**
 * Where a terminal is in its life:
 * - "starting": the cluster makes its container, the copies go in, the setup runs (`stage`)
 * - "running": its command runs
 * - "ended": the command ended or I stopped it; the container waits, so its files can be fetched
 * - "failed": it didn't come up, and `said` says why; what the cluster made of it may still be there
 * - "gone": the cluster no longer has it, and nothing of it is left but this row
 */
const TERMINAL_STATES = ["starting", "running", "ended", "failed", "gone"] as const;
export type TerminalState = (typeof TERMINAL_STATES)[number];

/** How far a start is: no place for it on the cluster yet, its image being fetched, the copies going in, its setup running. */
const TERMINAL_STAGES = ["waiting", "fetching", "copying", "settingUp"] as const;
export type TerminalStage = (typeof TERMINAL_STAGES)[number];

export const TERMINAL_STAGE_WORDS: Record<TerminalStage, string> = {
  waiting: "Waiting for room on the cluster",
  fetching: "Fetching the image",
  copying: "Copying the files in",
  settingUp: "Setting up",
};

/** The most folders one start copies in. */
const MOST_FOLDERS = 8;

/** A folder of mine to copy in, by its path on this machine. */
export const startFolderSchema = z.strictObject({
  path: z.string().trim().min(1, { error: "Give the folder's path." }).max(1000, { error: "That path is too long for a folder." }),
  /** Its `.git/config` goes in with the sign-ins sluis found in it. Left out, they're taken out of the copy. */
  withSignIns: z.boolean().optional(),
});

/** Above this, New terminal asks whether the copies go in, all of a start's together (2026-12-19). There's no size it refuses. */
export const COPIES_ASK_BYTES = 1_000_000_000;

/**
 * What a start asks for, all of it my own choice in New terminal: a kind by its name, a cluster
 * by its context's name, the item it's for, my own words for it, the folders to copy, and the
 * environment: the kind's own secrets and texts, less the ones I left out of this start, and the
 * secrets I added to it alone.
 */
export const terminalStartSchema = z.strictObject({
  kind: z.string().trim().min(1, { error: "Choose what starts." }).max(60),
  context: z.string().trim().min(1, { error: "Choose where it runs." }).max(253),
  itemId: z.string().min(1).max(200).optional(),
  /** My own words for it, from New terminal's Context: at the top of its task's file, or its task when there's nothing else. */
  words: z
    .string()
    .max(START_WORDS_MAX, { error: `Context holds at most ${START_WORDS_MAX.toLocaleString("en-US")} characters. Say it shorter, or put the rest in a file you copy in.` })
    .optional(),
  folders: z.array(startFolderSchema).max(MOST_FOLDERS, { error: `A terminal takes at most ${MOST_FOLDERS} folders.` }).default([]),
  /** I said yes to copies of more than `COPIES_ASK_BYTES` together. */
  largeCopies: z.boolean().optional(),
  /** What of the kind's environment is left out of this start, a secret or a text, each by its name in the container. */
  without: z.array(z.string().max(200)).max(96).default([]),
  /** Secrets added to this start alone. */
  secrets: terminalSecretsSchema.default([]),
  /** The agent's proposal I started this from: its task's text goes in, read where sluis keeps it (terminal-proposal.ts). */
  proposal: z.string().min(1).max(40).optional(),
  /** The MCP servers sluis passes through to this start, each with its tools that are on: sluis's own and the ones I added. None when not said. */
  mcp: terminalMcpSchema.optional(),
  /** This start's network, chosen in New terminal: the kind's when not said (2026-12-18). The list is for "addresses" alone; none listed, it reaches nothing. */
  network: z.enum(TERMINAL_NETWORKS).optional(),
  addresses: networkEntriesSchema.optional(),
});
export type TerminalStart = z.infer<typeof terminalStartSchema>;

const moment = z.iso.datetime({ offset: true });

/** The item a terminal was started on, as it was then: enough to name it and open its details. */
export const terminalItemSchema = z.object({
  id: z.string(),
  /** "SHOP-14" or "#1207". */
  displayId: z.string(),
  title: z.string(),
  system: sourceSchema,
  /** What the tool calls its type ("Story"), and what sluis takes that for: for its icon. */
  type: z.string(),
  kind: kindSchema,
});
export type TerminalItem = z.infer<typeof terminalItemSchema>;

/** An item as a terminal, or a proposal of one, names it. */
export function terminalItemOf(item: WorkItem): TerminalItem {
  return { id: item.id, displayId: displayId(item), title: item.title, system: item.source.system, type: item.source.type, kind: item.kind };
}

/** A folder that was copied in: the name it has in the container, under /workspace, and how much went in. */
const copiedFolderSchema = z.object({
  name: z.string(),
  /** Where it is on this machine. */
  path: z.string(),
  files: z.number().int().nonnegative(),
  bytes: z.number().nonnegative(),
});
export type CopiedFolder = z.infer<typeof copiedFolderSchema>;

/** A folder as New terminal shows it before my Start (POST /api/terminals/folder): where it is, its name under /workspace, and how much goes in. */
export const folderLookSchema = z.object({
  path: z.string(),
  name: z.string(),
  files: z.number().int().nonnegative(),
  bytes: z.number().nonnegative(),
  /** Some of it stays out of the copy, as its own ignore files say. Not there when all of it goes in. */
  leftOut: z.literal(true).optional(),
  /** What its `.git` holds of sign-ins, which go in only when I say so. Not there when it holds none. */
  signIns: z.object({ addresses: z.number().int().nonnegative(), headers: z.number().int().nonnegative() }).optional(),
});
export type FolderLook = z.infer<typeof folderLookSchema>;

/** A terminal's files, for the Files panel (GET /api/terminals/:id/files): each marked against what went in. */
export const terminalFilesSchema = z.object({
  files: z.array(
    z.object({
      path: z.string(),
      size: z.number().nonnegative(),
      mtime: z.number(),
      /** New since the start, changed, or as it went in. */
      mark: z.enum(["new", "changed", "same"]),
    }),
  ),
  /** What went in and isn't there now. */
  removed: z.array(z.string()),
  /** Whether there were more files than a list holds. */
  more: z.boolean(),
  /** Said when the list can't be made: its image lacks a program it needs. */
  cant: z.string().optional(),
});
export type TerminalFiles = z.infer<typeof terminalFilesSchema>;

/** The most files one download of ticked files, or one Update originals, takes. */
const MOST_TICKED = 5000;

/** Ticked files, by their paths under /workspace. */
const tickedSchema = z.array(z.string().min(1)).min(1, { error: "Tick a file first." }).max(MOST_TICKED, { error: `Tick at most ${MOST_TICKED} files at a time.` });

/**
 * The ticked files kept for one download (POST /api/terminals/:id/files/ticked): an address holds
 * only so many paths, so the download's names them by `list`, for a few minutes.
 */
export const tickedRequestSchema = z.object({ paths: tickedSchema });
export const tickedListSchema = z.object({ list: z.string() });

/** What the page asks before Update originals (POST /api/terminals/:id/files/home/look): the ticked files. */
export const homeLookRequestSchema = z.object({ paths: tickedSchema });

/**
 * Where each ticked file goes home to, and what's there now, for Update originals' yes
 * (PLAN.md M31, "How the work comes home"):
 * - `made`: there's no file there now, so it's made;
 * - `replaces`: the file there is as it went in, and the container's takes its place;
 * - `yours`: the file there changed since the start (`here` says how), and the container's
 *   overwrites it when I say so;
 * - `not`: it doesn't go home, and `why` says why.
 */
export const homeLookSchema = z.object({
  files: z.array(
    z.object({
      path: z.string(),
      /** The file on this machine it's written as. Not there for one that doesn't go home. */
      to: z.string().optional(),
      state: z.enum(["made", "replaces", "yours", "not"]),
      here: z.enum(["changed", "made", "removed"]).optional(),
      why: z.string().optional(),
    }),
  ),
});
export type HomeLook = z.infer<typeof homeLookSchema>;

/** My Update originals (POST /api/terminals/:id/files/home): the ticked files, and those of them I said may overwrite a file of mine that changed since the start. */
export const homeRequestSchema = z.object({ paths: tickedSchema, overwrite: z.array(z.string()).max(MOST_TICKED).default([]) });

/** What Update originals did: the files written, and the ones it left, each with why. */
export const homeResultSchema = z.object({
  written: z.array(z.object({ path: z.string(), to: z.string() })),
  skipped: z.array(z.object({ path: z.string(), why: z.string() })),
});
export type HomeResult = z.infer<typeof homeResultSchema>;

/** A terminal as the page lists it. */
export const terminalSchema = z.object({
  id: z.string(),
  item: terminalItemSchema.optional(),
  /** The kind it was started from, as it was then: its name, its image, its command and its config files' paths. */
  kind: z.string(),
  image: z.string(),
  command: z.string(),
  configFiles: z.array(z.string()).default([]),
  /** Its network, the kind's or the one its start chose, with the list for "addresses" as it was given: names as names. */
  network: z.enum(TERMINAL_NETWORKS),
  addresses: z.array(z.string()).default([]),
  /** Where it runs: the context's name and its namespace. */
  context: z.string(),
  namespace: z.string(),
  /** The secrets in its container, each by the name its programs see and the name it has in Settings › Secrets. Never a value. */
  secrets: z.array(z.object({ as: z.string(), secret: secretNameSchema })),
  /** The secrets its config files name, filled in there when it started. Not there when they name none. */
  fileSecrets: z.array(secretNameSchema).optional(),
  /** The MCP servers sluis passes through to it, each with its tools that are on. */
  mcp: terminalMcpSchema.default({}),
  folders: z.array(copiedFolderSchema),
  /** Whether it has a task's file. */
  hasTask: z.boolean(),
  state: z.enum(TERMINAL_STATES),
  stage: z.enum(TERMINAL_STAGES).optional(),
  /** Why it failed, or what the cluster says it's waiting for, in the cluster's words where it has any. Of one that runs or ended: what sluis ended in it for its memory. */
  said: z.string().optional(),
  startedAt: moment,
  endedAt: moment.optional(),
  /** The command's exit code, once it ended. */
  exitCode: z.number().int().optional(),
  /** It was ended for running as long as its kind may. */
  ranTooLong: z.boolean().optional(),
  /** It ended because I stopped it. */
  stopped: z.boolean().optional(),
  /** When the cluster removes it by itself, once it ended. */
  removedAfter: moment.optional(),
  goneAt: moment.optional(),
  /** It rang its bell, or it ended, since I last looked at it. */
  wantsMe: z.boolean(),
  /** False: the cluster didn't hold it to its network when sluis tried. Not there when that couldn't be tried. */
  networkHeld: z.boolean().optional(),
});
export type Terminal = z.infer<typeof terminalSchema>;

export const terminalsViewSchema = z.object({ terminals: z.array(terminalSchema) });
export type TerminalsView = z.infer<typeof terminalsViewSchema>;

/**
 * What's said over a terminal of its network, or nothing (2026-12-19: "add a green header that
 * informs you when the terminal is NOT allowed on the internet"). `held`: it's kept off the
 * internet, by its own check at its start or else by its cluster's last test: only a cluster that
 * holds it makes that so. `loose`: it was to be kept off and isn't. With the internet chosen
 * there's nothing to say here: New terminal says what that is on its cluster.
 */
export function terminalNetworkLine(terminal: Pick<Terminal, "network" | "addresses" | "networkHeld" | "context" | "mcp">, clusterHeld: boolean | undefined): { held: boolean; text: string } | undefined {
  if (terminal.network === "internet") return undefined;
  const held = terminal.networkHeld ?? clusterHeld;
  if (held === undefined) return undefined;
  if (!held) return { held, text: `${terminal.context} doesn't hold it to its network, so it can reach anything, the internet too.` };
  const mcp = Object.keys(terminal.mcp).length > 0 ? " What its MCP servers reach goes through sluis, not its network." : "";
  return { held, text: `Not allowed on the internet: it reaches ${reachesNothing(terminal) ? "nothing outside its container" : `only ${terminal.addresses.join(", ")}`}.${mcp}` };
}

/** What a terminal is called in the list: its item, or else its kind. */
export const terminalName = (terminal: Pick<Terminal, "item" | "kind">): string => (terminal.item ? `${terminal.item.displayId} ${terminal.item.title}` : terminal.kind);

/** Whether its container is still there, as far as sluis knows: it can be stopped, looked into and removed from the cluster. */
export const terminalIsThere = (state: TerminalState): boolean => state !== "gone";
/** Whether a program can be typed to. */
export const terminalTakesInput = (state: TerminalState): boolean => state === "starting" || state === "running" || state === "ended";

/** The terminals that want me, for the menu's count. */
export const terminalsWantingMe = (terminals: readonly Pick<Terminal, "wantsMe">[]): number => terminals.filter((terminal) => terminal.wantsMe).length;

/** The list's order: the ones that still run first, newest first, and then the others, newest first. */
export function inListOrder<T extends Pick<Terminal, "state" | "startedAt">>(terminals: readonly T[]): T[] {
  const live = (terminal: T) => (terminal.state === "starting" || terminal.state === "running" ? 0 : 1);
  return [...terminals].sort((a, b) => live(a) - live(b) || b.startedAt.localeCompare(a.startedAt));
}

/** A size in words: "12 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value >= 100 || Number.isInteger(value) ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

const filesText = (files: number) => `${files.toLocaleString("en-US")} ${files === 1 ? "file" : "files"}`;

/**
 * The first lines on a terminal's screen, which sluis writes before the container writes any:
 * what it was given. The secrets by the names its programs see, and nothing of their values.
 * `cut` is what the task's file leaves out (task-file.ts); `found`, the addresses each name in
 * its network's list had in its container when it started.
 */
export function firstLines(
  terminal: Pick<Terminal, "item" | "image" | "network" | "secrets" | "folders" | "hasTask" | "mcp"> & { configFiles?: readonly string[] | undefined; fileSecrets?: readonly string[] | undefined; addresses?: readonly string[] | undefined },
  cut: readonly string[] = [],
  found: ReadonlyMap<string, readonly string[]> = new Map(),
): string[] {
  const lines = [`Image    ${terminal.image}`];
  // A task from a proposal of the agent's or my own words alone has no item to name: the file says whose it is.
  lines.push(terminal.hasTask ? `Task     /sluis/task.md${terminal.item ? `, from ${terminal.item.displayId}` : ""}${cut.length > 0 ? `. ${cut.join(" ")}` : ""}` : "Task     none, which /sluis/task.md says");
  for (const path of terminal.configFiles ?? []) lines.push(`Config   ${path}`);
  for (const folder of terminal.folders) lines.push(`Copy     /workspace/${folder.name} (${filesText(folder.files)}, ${sizeText(folder.bytes)})`);
  if (terminal.folders.length === 0) lines.push("Copy     nothing: /workspace is empty");
  const secrets = [...terminal.secrets.map((secret) => secret.as), ...(terminal.fileSecrets ?? []).map((name) => `${name} in a config file`)];
  lines.push(`Secrets  ${secrets.length > 0 ? secrets.join(", ") : "none"}`);
  const entryText = (text: string) => {
    const name = networkNameOf(text)?.name;
    const addresses = name ? found.get(name) : undefined;
    if (!addresses) return text;
    return `${text} (${addresses.length > 0 ? addresses.join(", ") : "not found in the container"})`;
  };
  const listed = terminal.network === "addresses" ? `: ${(terminal.addresses ?? []).map(entryText).join(", ")}` : "";
  lines.push(`Network  ${reachesNothing(terminal) ? "nothing: no address is listed" : `${TERMINAL_NETWORK_WORDS[terminal.network].label.toLowerCase()}${listed}`}`);
  const servers = mcpServersOn(terminal.mcp);
  const toolsText = (count: number) => `${count} ${count === 1 ? "tool" : "tools"}`;
  const serverText = (server: string) =>
    isSluisServer(server) ? `${TERMINAL_MCP_WORDS[server].label} (${mcpToolNamesOn(terminal.mcp, server).length} of ${mcpToolsOf(server).length} tools)` : `${server} (${toolsText(mcpToolNamesOn(terminal.mcp, server).length)})`;
  if (servers.length > 0) lines.push(`MCP      ${servers.map(serverText).join(", ")}, in ${MCP_CONFIG_PATH}`);
  return lines.map((line) => `[sluis] ${line}`);
}

/** How a terminal's end reads: "Ended with code 2", "Stopped", "Ended: it ran as long as its pod may". */
export function endWords(terminal: Pick<Terminal, "exitCode" | "ranTooLong" | "stopped">): string {
  if (terminal.ranTooLong) return "Ended: it ran as long as its pod may";
  if (terminal.stopped) return "Stopped";
  return terminal.exitCode === undefined || terminal.exitCode === 0 ? "Ended" : `Ended with code ${terminal.exitCode}`;
}
