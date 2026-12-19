/**
 * The terminals I started (PLAN.md M31, "A terminal"): the table that keeps what the cluster
 * doesn't. A row is made at a start, follows the terminal through its life, and goes when I
 * remove it. The list leaves out what's big (what went in file by file, and the task's text),
 * which is read for one terminal when it's asked for.
 *
 * Nothing here talks to a cluster: the api's terminals part does (apps/api/src/terminals), and
 * writes what it saw. No secret's value is in a row, only its name.
 */
import type { CopiedFolder, TaskSource, Terminal, TerminalItem, TerminalMcp, TerminalProfile, TerminalSecret, TerminalStage, TerminalState, WorkItem } from "@planner/core";
import { secretsInFiles } from "@planner/core";
import { desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client";
import { readItemDetail } from "./items";
import { rowToItem } from "./mapping";
import { selectItems } from "./query";
import { terminals, workItems } from "./schema";

type Row = typeof terminals.$inferSelect;

/** A terminal as the api works with it: the row, with the kind as it was. */
export interface StoredTerminal {
  id: string;
  item?: TerminalItem;
  profile: TerminalProfile;
  secrets: TerminalSecret[];
  mcp: TerminalMcp;
  context: string;
  server: string;
  namespace: string;
  pod?: string;
  folders: CopiedFolder[];
  state: TerminalState;
  stage?: TerminalStage;
  said?: string;
  keepSeconds: number;
  startedAt: Date;
  endedAt?: Date;
  exitCode?: number;
  ranTooLong: boolean;
  stopped: boolean;
  goneAt?: Date;
  rangAt?: Date;
  seenAt?: Date;
  networkHeld?: boolean;
  hasTask: boolean;
}

/** What a start writes down. */
export interface NewTerminal {
  id: string;
  item?: TerminalItem;
  profile: TerminalProfile;
  secrets: TerminalSecret[];
  mcp: TerminalMcp;
  context: string;
  server: string;
  namespace: string;
  folders: CopiedFolder[];
  manifest?: [string, number, number, string?][];
  task?: string;
  taskCut?: string[];
  keepSeconds: number;
  startedAt: Date;
}

/** What changes about a terminal after its start. `null` takes a value away. */
export interface TerminalChange {
  pod?: string;
  state?: TerminalState;
  stage?: TerminalStage | null;
  said?: string | null;
  endedAt?: Date;
  exitCode?: number;
  ranTooLong?: boolean;
  stopped?: boolean;
  goneAt?: Date;
  rangAt?: Date;
  seenAt?: Date;
  networkHeld?: boolean;
  folders?: CopiedFolder[];
  manifest?: [string, number, number, string?][];
}

/** Everything but the two big columns, and whether there's a task. */
const light = {
  id: terminals.id,
  item: terminals.item,
  profile: terminals.profile,
  secrets: terminals.secrets,
  mcp: terminals.mcp,
  context: terminals.context,
  server: terminals.server,
  namespace: terminals.namespace,
  pod: terminals.pod,
  folders: terminals.folders,
  state: terminals.state,
  stage: terminals.stage,
  said: terminals.said,
  keepSeconds: terminals.keepSeconds,
  startedAt: terminals.startedAt,
  endedAt: terminals.endedAt,
  exitCode: terminals.exitCode,
  ranTooLong: terminals.ranTooLong,
  stopped: terminals.stopped,
  goneAt: terminals.goneAt,
  rangAt: terminals.rangAt,
  seenAt: terminals.seenAt,
  networkHeld: terminals.networkHeld,
  hasTask: sql<boolean>`${terminals.task} is not null`,
};
type LightRow = Omit<Row, "manifest" | "task" | "taskCut"> & { hasTask: boolean };

function stored(row: LightRow): StoredTerminal {
  return {
    id: row.id,
    profile: row.profile,
    secrets: row.secrets,
    mcp: row.mcp,
    context: row.context,
    server: row.server,
    namespace: row.namespace,
    folders: row.folders,
    state: row.state,
    keepSeconds: row.keepSeconds,
    startedAt: row.startedAt,
    ranTooLong: row.ranTooLong,
    stopped: row.stopped,
    hasTask: row.hasTask,
    ...(row.item ? { item: row.item } : {}),
    ...(row.pod ? { pod: row.pod } : {}),
    ...(row.stage ? { stage: row.stage } : {}),
    ...(row.said ? { said: row.said } : {}),
    ...(row.endedAt ? { endedAt: row.endedAt } : {}),
    ...(row.exitCode !== null ? { exitCode: row.exitCode } : {}),
    ...(row.goneAt ? { goneAt: row.goneAt } : {}),
    ...(row.rangAt ? { rangAt: row.rangAt } : {}),
    ...(row.seenAt ? { seenAt: row.seenAt } : {}),
    ...(row.networkHeld !== null ? { networkHeld: row.networkHeld } : {}),
  };
}

/** A terminal as the page lists it. It wants me while it rang or ended after I last looked. */
export function terminalView(terminal: StoredTerminal): Terminal {
  const fileSecrets = secretsInFiles(terminal.profile.files).map((one) => one.secret);
  const wantsMe = terminal.rangAt !== undefined && terminal.state !== "gone" && (terminal.seenAt === undefined || terminal.rangAt > terminal.seenAt);
  return {
    id: terminal.id,
    kind: terminal.profile.name,
    image: terminal.profile.image,
    command: terminal.profile.command,
    // A kind saved before 2026-12-18 has no config files.
    configFiles: (terminal.profile.files ?? []).map((file) => file.path),
    network: terminal.profile.network,
    addresses: terminal.profile.addresses ?? [],
    context: terminal.context,
    namespace: terminal.namespace,
    secrets: terminal.secrets.map(({ as, secret }) => ({ as, secret })),
    ...(fileSecrets.length > 0 ? { fileSecrets } : {}),
    mcp: terminal.mcp,
    folders: terminal.folders,
    hasTask: terminal.hasTask,
    state: terminal.state,
    startedAt: terminal.startedAt.toISOString(),
    wantsMe,
    ...(terminal.item ? { item: terminal.item } : {}),
    ...(terminal.stage && terminal.state === "starting" ? { stage: terminal.stage } : {}),
    ...(terminal.said ? { said: terminal.said } : {}),
    ...(terminal.endedAt ? { endedAt: terminal.endedAt.toISOString(), removedAfter: new Date(terminal.endedAt.getTime() + terminal.keepSeconds * 1000).toISOString() } : {}),
    ...(terminal.exitCode !== undefined ? { exitCode: terminal.exitCode } : {}),
    ...(terminal.ranTooLong ? { ranTooLong: true } : {}),
    ...(terminal.stopped ? { stopped: true } : {}),
    ...(terminal.goneAt ? { goneAt: terminal.goneAt.toISOString() } : {}),
    ...(terminal.networkHeld !== undefined ? { networkHeld: terminal.networkHeld } : {}),
  };
}

export async function insertTerminal(db: Db, terminal: NewTerminal): Promise<StoredTerminal> {
  const [row] = await db
    .insert(terminals)
    .values({
      id: terminal.id,
      item: terminal.item ?? null,
      profile: terminal.profile,
      secrets: terminal.secrets,
      mcp: terminal.mcp,
      context: terminal.context,
      server: terminal.server,
      namespace: terminal.namespace,
      folders: terminal.folders,
      manifest: terminal.manifest ?? null,
      task: terminal.task ?? null,
      taskCut: terminal.taskCut ?? null,
      state: "starting",
      stage: "waiting",
      keepSeconds: terminal.keepSeconds,
      startedAt: terminal.startedAt,
    })
    .returning(light);
  if (!row) throw new Error("The terminal couldn't be written down.");
  return stored(row);
}

/** Every terminal, newest first. */
export async function listTerminals(db: Db): Promise<StoredTerminal[]> {
  return (await db.select(light).from(terminals).orderBy(desc(terminals.startedAt), terminals.id)).map(stored);
}

export async function readTerminal(db: Db, id: string): Promise<StoredTerminal | null> {
  const [row] = await db.select(light).from(terminals).where(eq(terminals.id, id));
  return row ? stored(row) : null;
}

/** The task's file as it was written for a terminal, with what was cut from it. Null for a terminal without one, or none. */
export async function readTerminalTask(db: Db, id: string): Promise<{ text: string; cut: string[] } | null> {
  const [row] = await db.select({ task: terminals.task, cut: terminals.taskCut }).from(terminals).where(eq(terminals.id, id));
  return row?.task ? { text: row.task, cut: row.cut ?? [] } : null;
}

/** What went into a terminal, file by file. Empty for one that got no copies. */
export async function readTerminalManifest(db: Db, id: string): Promise<[string, number, number, string?][]> {
  const [row] = await db.select({ manifest: terminals.manifest }).from(terminals).where(eq(terminals.id, id));
  return row?.manifest ?? [];
}

/** Writes down what changed about a terminal. Nothing for one that was removed meanwhile. */
export async function changeTerminal(db: Db, id: string, change: TerminalChange): Promise<StoredTerminal | null> {
  const set = Object.fromEntries(Object.entries(change).filter(([, value]) => value !== undefined));
  if (Object.keys(set).length === 0) return readTerminal(db, id);
  const [row] = await db.update(terminals).set(set).where(eq(terminals.id, id)).returning(light);
  return row ? stored(row) : null;
}

/** Takes a terminal's row away. Says whether there was one. */
export async function deleteTerminal(db: Db, id: string): Promise<boolean> {
  return (await db.delete(terminals).where(eq(terminals.id, id)).returning({ id: terminals.id })).length > 0;
}

/** The terminals in one of these states, oldest first. */
export async function terminalsIn(db: Db, states: readonly TerminalState[]): Promise<StoredTerminal[]> {
  if (states.length === 0) return [];
  return (await db.select(light).from(terminals).where(inArray(terminals.state, [...states])).orderBy(terminals.startedAt)).map(stored);
}

/** How far up an item's parents are followed for its task: hierarchies are shallow, and a loop in one ends here. */
const MOST_PARENTS = 12;

/**
 * An item with what's around it, for its task's file (core's task-file.ts): the item as the tool
 * has it, without what drafts would change, its parents up to the top, its children, its links
 * with the items they name, and its discussion. Null for an item that was never synced.
 */
export async function readTaskSource(db: Db, itemId: string): Promise<TaskSource | null> {
  const detail = await readItemDetail(db, itemId);
  if (!detail) return null;
  const parents: WorkItem[] = [];
  const seen = new Set([itemId]);
  let next = detail.item.parentId;
  while (next && !seen.has(next) && parents.length < MOST_PARENTS) {
    seen.add(next);
    const [row] = await selectItems(db, { omitDescription: true }).where(eq(workItems.id, next));
    if (!row) break;
    const parent = rowToItem(row);
    parents.push(parent);
    next = parent.parentId;
  }
  return { item: detail.item, parents, linked: detail.linked, relations: detail.relations, comments: detail.comments };
}
