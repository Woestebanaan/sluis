/**
 * What the read connectors hand to the worker's sync jobs, and what GET /api/meta
 * returns. These live here because packages/connectors and packages/db both use
 * them and neither depends on the other.
 */
import { z } from "zod";
import { daysUntil, RUNS_OUT_SOON_DAYS } from "./dates";
import {
  kindSchema,
  sourceSchema,
  statusCategorySchema,
  itemStatusSchema,
  type ItemAttachment,
  type ItemComment,
  type Kind,
  type Person,
  type Relation,
  type Source,
  type ItemStatus,
  type WorkItem,
} from "./schemas";
import type { ProjectToolFields } from "./tool-fields";

// ---------------------------------------------------------------------------
// One read from a tool
// ---------------------------------------------------------------------------

/**
 * A person as one tool reports them. The lowercased email is the id, which is what
 * joins the same person across Jira and Azure DevOps. A tool that hides the email
 * gets an id of its own, so that person stays separate rather than being guessed at.
 */
export interface PersonSighting {
  id: string;
  name: string;
  /**
   * What the connection that saw them knows them by: Jira's account id, Azure DevOps's unique
   * name, GitHub's login. Kept by connection (PLAN.md M40): another site has another.
   */
  account?: string;
}

/**
 * The email in a person id, if it is one. The ids given to people whose email is
 * hidden start with a prefix like "ado-user:", and can still contain an @.
 */
function emailFromPersonId(id: string): string | undefined {
  return /^[^\s@:#]+@[^\s@:#]+$/.test(id) ? id : undefined;
}

/** A person by id and name, with the email when the id is one. */
export function personById(id: string, name: string): Person {
  const email = emailFromPersonId(id);
  return { id, name, ...(email ? { email } : {}) };
}

/** One set of sprint states for both tools. Jira's words, because they read best. */
const sprintStateSchema = z.enum(["closed", "active", "future"]);
export type SprintState = z.infer<typeof sprintStateSchema>;

const SPRINT_STATES: Record<string, SprintState> = {
  // Jira
  closed: "closed",
  active: "active",
  future: "future",
  // Azure DevOps' timeFrame
  past: "closed",
  current: "active",
};

/** A tool's own word for a sprint's state. Undefined for a word we don't know, so it's never guessed at. */
export function normalizeSprintState(state: string | null | undefined): SprintState | undefined {
  return state ? SPRINT_STATES[state.trim().toLowerCase()] : undefined;
}

export interface SprintSighting {
  id: string;
  source: Source;
  name: string;
  /** ISO timestamps. */
  start?: string;
  end?: string;
  state?: SprintState;
}

export interface SyncedItem {
  workItem: WorkItem;
  /** Every link the tool reports on this item, normalized. */
  relations: Relation[];
  /** The tool's response for this item, kept for fields we don't map yet. */
  raw: unknown;
  people: PersonSighting[];
  sprints: SprintSighting[];
  /**
   * Who made the item's last change, when the tool says: Azure DevOps' System.ChangedBy. Jira's
   * search doesn't, so it's undefined there. Notifications use it to leave out my own changes.
   */
  changedBy?: { id: string; name: string };
  /**
   * True when the reader didn't read the item's place this time, so the rank the sync stored
   * stays as it is: a GitHub item's place is where it comes in its Project's whole list, and a
   * read of what changed has only those items (PLAN.md M34).
   */
  rankUnread?: true;
  /**
   * The item's discussion, oldest first, when the reader read it: the sync replaces what it
   * stored. Undefined leaves the stored comments as they are.
   */
  comments?: ItemComment[];
  /**
   * The files attached to the item, when the reader read them: the sync replaces what it
   * stored. Undefined leaves the stored attachments as they are.
   */
  attachments?: ItemAttachment[];
}

/** An item we saw but couldn't read. It still exists in the tool, so a full sync must not mark it removed. */
export interface SkippedItem {
  externalId: string;
  itemId: string;
  reason: string;
}

export interface ItemPage {
  items: SyncedItem[];
  skipped: SkippedItem[];
  /** Items of a type we deliberately don't sync, such as Azure DevOps test cases. */
  ignored: number;
  /**
   * When the tool ran the query behind this page. An item that changes later has a
   * later timestamp, so the cursor must not pass this point.
   */
  asOf?: string;
}

// ---------------------------------------------------------------------------
// Catalog: types, workflow states, boards, and each project's own fields
// ---------------------------------------------------------------------------

const workflowStateSchema = z.object({ name: z.string(), category: itemStatusSchema });
export type WorkflowState = z.infer<typeof workflowStateSchema>;

export interface TypeSnapshot {
  source: Source;
  project: string;
  /** The tool's own name: "Story", "User Story". */
  name: string;
  kind: Kind;
  states: { name: string; category: ItemStatus }[];
}

const boardColumnSchema = z.object({ name: z.string(), category: statusCategorySchema });

type BoardColumn = z.infer<typeof boardColumnSchema>;

interface JiraBoardConfig {
  tool: "jira";
  /** "scrum" or "kanban". */
  type: string;
  /** Projects the board reads from. Items in these projects whose status has a column are on the board. */
  projects: string[];
  columns: (BoardColumn & { statusIds: string[] })[];
  /** The board in Jira, for a link (docs/notes/board-links.md). Boards synced before 2026-11-26 have none until the next full sync. */
  url?: string | undefined;
}

interface AdoBoardConfig {
  tool: "azure-devops";
  project: string;
  team: string;
  /** The backlog level the board shows: "Stories", "Features". */
  backlog: string;
  columns: (BoardColumn & {
    /** Work item type to the state that this column means for it. */
    stateMappings: Record<string, string>;
    isSplit: boolean;
  })[];
  /** Per-board field names that hold each item's column and done flag. */
  fields: { column: string; done?: string | undefined };
  /** The board's tag colors (Board settings, Tag colors; docs/notes/tags.md), enabled ones only. */
  tagColors?: { tag: string; background: string; text?: string | undefined }[] | undefined;
  /** The board in Azure DevOps, for a link (docs/notes/board-links.md). Boards synced before 2026-11-26 have none until the next full sync. */
  url?: string | undefined;
}

interface GithubBoardConfig {
  tool: "github";
  /** The Project the board is: its owner and number, "acme/1". */
  project: string;
  /** The Project's Status field: its id in GitHub, and its name there. */
  field: { id: string; name: string };
  /** The Status field's options, in the Project's order. An item without a Status is on no column. */
  columns: (BoardColumn & { optionId: string })[];
  /** The Project on GitHub, for a link. */
  url?: string | undefined;
}

/** A board's own settings, as the sync stores them (boards.config). Nothing validates them: only the connectors write them. */
export type BoardConfig = JiraBoardConfig | AdoBoardConfig | GithubBoardConfig;

export interface BoardSnapshot {
  id: string;
  source: Source;
  name: string;
  config: BoardConfig;
}

export interface ToolCatalog {
  types: TypeSnapshot[];
  /** Each project's own fields, beyond sluis's twelve (PLAN.md M35, tool-fields.ts): one entry for each project whose fields were read whole. */
  fields: ProjectToolFields[];
  boards: BoardSnapshot[];
  sprints: SprintSighting[];
  /** False when a board couldn't be read. Then a board missing from the list may still exist, so it must not be deleted. */
  boardsComplete: boolean;
  /** What couldn't be read, in plain words. Everything that could be read is still returned. */
  errors: string[];
}

// ---------------------------------------------------------------------------
// GET /api/meta
// ---------------------------------------------------------------------------

export const metaSchema = z.object({
  /**
   * The tools in use, in the app's order (tools-in-use.ts): those connected on the settings page
   * and those whose items are here. The app speaks only of these (PLAN.md M40, part 2). An api
   * from before it says nothing, which is every tool, as the app showed then.
   */
  tools: z.array(sourceSchema).default(() => [...sourceSchema.options]),
  projects: z.array(
    z.object({
      source: sourceSchema,
      /** The connection the project is read from, by its name (PLAN.md M40). */
      connection: z.string(),
      key: z.string(),
      types: z.array(z.object({ name: z.string(), kind: kindSchema, states: z.array(workflowStateSchema) })),
      lastPollAt: z.string().nullable(),
      lastFullAt: z.string().nullable(),
      lastError: z.string().nullable(),
    }),
  ),
  boards: z.array(
    z.object({
      id: z.string(),
      source: sourceSchema,
      name: z.string(),
      columns: z.array(boardColumnSchema),
    }),
  ),
  sprints: z.array(
    z.object({
      id: z.string(),
      source: sourceSchema,
      name: z.string(),
      start: z.string().nullable(),
      end: z.string().nullable(),
      state: sprintStateSchema.nullable(),
    }),
  ),
  people: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      email: z.string().optional(),
      /** The tools the sync has seen this person in. Only those can assign them. */
      tools: z.array(sourceSchema),
      /** The connections that know them by an account, by name: where a tool has several, only those sites can assign them (PLAN.md M40). */
      connections: z.array(z.string()).optional(),
    }),
  ),
  /**
   * The connections that are read (PLAN.md M40), by name, each with what it's called and its
   * tool: whether the api holds a write token for it, so the app can make changes there, and the
   * date its tokens run out, like 2027-03-01, as I gave it with them in Settings (the earlier of
   * its read and write token; null when I gave none), which drives the expiry banner.
   */
  connections: z.array(z.object({ name: z.string(), tool: sourceSchema, title: z.string(), writable: z.boolean(), tokenExpiry: z.string().nullable() })).default([]),
  /** Whether duplicate detection is on in Settings. Off, the app shows no possible duplicates. */
  duplicates: z.boolean(),
  /**
   * Whether AI is on: whether Settings has a chat model (settings.ts, aiOn). Off, the app shows no
   * agent: no sidebar, no agent mode, no Ask the agent, and no button that has it write. An api
   * from before it says nothing, which is off.
   */
  ai: z.boolean().default(false),
  /**
   * The people I am, in each tool: whom the settings page names under each connection, found
   * from the read token's owner unless I chose someone. Mine and the agent's "me" go by
   * them. Empty while nobody is found or chosen, or the sync hasn't seen them.
   */
  me: z.array(z.string()),
});
export type Meta = z.infer<typeof metaSchema>;

/**
 * Which of `people` I am: those whose id is one of `mine` (the settings page's "This is me",
 * packages/core/src/settings.ts), compared without case. Someone the sync hasn't seen is left out.
 */
export function peopleWhoAreMe(people: readonly { id: string }[], mine: readonly string[]): string[] {
  const wanted = new Set(mine.map((id) => id.trim().toLowerCase()));
  return people.filter((person) => wanted.has(person.id.toLowerCase())).map((person) => person.id);
}

export interface ExpiringToken {
  /** The connection the token is of, by its name, and what it's called. */
  connection: string;
  title: string;
  tool: Source;
  /** The date as configured: 2027-03-01. */
  date: string;
  /** Whole days left. Zero or less means it has expired. */
  daysLeft: number;
}

/** The tokens to warn about, soonest first. A token is good through its expiry date. */
export function expiringTokens(connections: readonly Pick<Meta["connections"][number], "name" | "title" | "tool" | "tokenExpiry">[], now: Date, withinDays = RUNS_OUT_SOON_DAYS): ExpiringToken[] {
  const found: ExpiringToken[] = [];
  for (const { name, title, tool, tokenExpiry: date } of connections) {
    const daysLeft = date ? daysUntil(date, now) : undefined;
    if (date && daysLeft !== undefined && daysLeft <= withinDays) found.push({ connection: name, title, tool, date, daysLeft });
  }
  return found.sort((a, b) => a.daysLeft - b.daysLeft);
}

/** When any project last finished reading from its tool. Null before the first sync. */
export function lastSyncAt(meta: Pick<Meta, "projects">): string | null {
  let latest: string | null = null;
  for (const project of meta.projects) {
    for (const at of [project.lastPollAt, project.lastFullAt]) {
      if (at && (!latest || Date.parse(at) > Date.parse(latest))) latest = at;
    }
  }
  return latest;
}

// ---------------------------------------------------------------------------
// Jobs and live updates
// ---------------------------------------------------------------------------

/** The worker's pg-boss queues. The api queues sync.poll for "Sync now". */
export const JOB_QUEUES = {
  poll: "sync.poll",
  full: "sync.full",
  placements: "placements.rebuild",
  reconcile: "drafts.reconcile",
  embeddings: "embeddings.update",
  /** One item's duplicates, because I asked or the agent did (PLAN.md section 13). */
  scanItem: "duplicates.scan-item",
  /** Every open item's duplicates in turn, because I clicked Run now: one item's scan each, a step at a time (PLAN.md section 13). */
  scanAll: "duplicates.scan-all",
  /** One notification found (PLAN.md milestone 16), shown by the desktop app's shell (M27, step 8). */
  notify: "notify",
  /** Once a day: tokens close to running out. */
  notifyDaily: "notify.daily",
} as const;

/** The Postgres channel the worker and the apply path NOTIFY, and the api LISTENs on. */
export const PLANNER_EVENTS_CHANNEL = "planner_events";

/** Stays small: NOTIFY payloads are limited to 8,000 bytes. */
export const plannerEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("sync.finished"),
    /** Whether any item changed. When false only the last sync time moved. */
    changed: z.boolean(),
  }),
  /** A change was applied, or a draft was created, edited or discarded. Views and the item's details refresh. */
  z.object({ type: z.literal("drafts.changed") }),
  /** New duplicate candidates or verdicts. Item pages and the duplicates list refresh. */
  z.object({ type: z.literal("duplicates.changed") }),
  /**
   * A conversation with the agent was saved or deleted (`id`), or all of them were (no id), on
   * any window. Every open agent catches up, so every window shows the same one.
   */
  z.object({ type: z.literal("chats.changed"), id: z.string().optional() }),
  /**
   * A connection or a model was saved or removed on the settings page (PLAN.md milestone 24).
   * The api's writers follow it, and every open settings page and the status banner read again.
   */
  z.object({ type: z.literal("settings.changed") }),
  /** A field's memory was defined, changed or taken away (PLAN.md M30). The fields' buttons and the Memories page read again. */
  z.object({ type: z.literal("memories.changed") }),
  /** A skill was written, removed or given to the agent, or the agent proposed one (PLAN.md M29). Settings, under AI, Skills reads again. */
  z.object({ type: z.literal("skills.changed") }),
  /** A terminal was started, changed where it is in its life, rang its bell or was removed (PLAN.md M31). The page and the menu's count read again. */
  z.object({ type: z.literal("terminals.changed") }),
]);
export type PlannerEvent = z.infer<typeof plannerEventSchema>;

/** The earliest of some dates like 2027-03-01, as written. Null when none is set. Unreadable dates are skipped. */
export function earliestDate(...dates: (string | null | undefined)[]): string | null {
  let earliest: string | null = null;
  for (const date of dates) {
    if (!date || Number.isNaN(Date.parse(date))) continue;
    if (earliest === null || Date.parse(date) < Date.parse(earliest)) earliest = date;
  }
  return earliest;
}
