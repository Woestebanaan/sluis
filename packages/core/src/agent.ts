/**
 * What the agent sees and sends (PLAN.md sections 9 and 14): compact rows from the api's
 * internal port, and the requests its tools make there. Compact on purpose: every byte
 * goes through the chat model's context, and a 27B model on one GPU reads slowly. Also the query
 * as a model writes it (modelQuerySchema), with what it writes for "nothing" read as left out.
 *
 * There is no request here that applies a change, makes a decision or starts a sync, and
 * none may be added (CLAUDE.md, hard rule 3).
 */
import { PAIR_SCOPES } from "./candidates";
import { z } from "zod";
import { idNow } from "./ids";
import { queryWithIdsNow } from "./query";
import { conditionsFromText, connectionsSaid, printQueryText, type QueryNames } from "./query-text";
import { cleanQuery } from "./view-url";
import { boardGroupBySchema, draftAuthorSchema, draftOpInputSchema, draftStateSchema, edgeTypeSchema, itemStatusSchema, kindSchema, flatQuerySchema, sourceSchema, viewSpecSchema, type Query, type ViewSpec } from "./schemas";

// ---------------------------------------------------------------------------
// What a model writes where it means nothing
// ---------------------------------------------------------------------------

const NOTHING = /^(?:""|''|none|null|undefined)$/i;

/**
 * Whether a model meant nothing by a value. In a field it has no use for it writes "", but also
 * the two quote marks themselves ('""'), None or null (docs/notes/agent-evals.md, 2026-12-05):
 * a check that refuses those costs a model call each time, and a tool that takes "None" as an
 * item's id or a type's name answers about nothing.
 */
export function meansNothing(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  return typeof value === "string" && (value.trim() === "" || NOTHING.test(value.trim()));
}

/**
 * A field of a tool's input that a model can leave out: what it writes for nothing is left out
 * before the check, so only a value it meant is checked. For fields that name or pick something
 * (an id, one of a few words, a date); never for text that's content, such as a title.
 */
export function said<T extends z.ZodType>(field: T): z.ZodOptional<T> {
  // Typed as the optional field it stands for: it takes more than that (anything that means nothing), and gives the same.
  return z.preprocess((value) => (meansNothing(value) ? undefined : value), field.optional()).optional() as unknown as z.ZodOptional<T>;
}

/** One item as a line in a list: enough to name it, find it and say where it is. */
export const compactRowSchema = z.object({
  id: z.string(),
  kind: kindSchema,
  title: z.string(),
  /** The tool's own state name. */
  state: z.string(),
  status: itemStatusSchema,
  project: z.string(),
  type: z.string(),
  assignee: z.string().optional(),
  parentId: z.string().optional(),
  /** Planning dates as days ("2026-11-19"): the item's own, or its sprint's when it has none, as the plan chart draws it. */
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  /** Said when the dates are its sprint's, so a draft doesn't take them for the item's own. */
  datesFrom: z.literal("sprint").optional(),
  /** A draft item, made by a draft that hasn't been applied. */
  draft: z.boolean().optional(),
});
export type CompactRow = z.infer<typeof compactRowSchema>;

/** POST /internal/query: at most 50 rows. */
export const AGENT_ROW_LIMIT = 50;
export const agentQueryResponseSchema = z.object({
  rows: z.array(compactRowSchema),
  /** More items matched than were returned. Narrow the query, or open a view. */
  truncated: z.boolean(),
  /** Something about the query the model should know: a field it sent that filters nothing. */
  note: z.string().optional(),
});
export type AgentQueryResponse = z.infer<typeof agentQueryResponseSchema>;

const compactLinkSchema = z.object({
  type: z.string(),
  /** "out": this item [type] the other one. "in": the other one [type] this item. */
  direction: z.enum(["out", "in", "both"]),
  /** An item id, or a URL for a web link. */
  other: z.string(),
  otherTitle: z.string().optional(),
  /** Stored only in this app, because the tools can't link to each other's items. */
  local: z.boolean().optional(),
  comment: z.string().optional(),
});

/** An item at the other end of a "blocks" link, with where it stands, and what the link itself carries (compactLinkSchema's `local` and `comment`). */
const blockEndSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  state: z.string().optional(),
  status: itemStatusSchema.optional(),
  local: z.boolean().optional(),
  comment: z.string().optional(),
});

/** GET /internal/items/:id: one item, with its links and a trimmed description. */
export const compactItemSchema = compactRowSchema.extend({
  url: z.string(),
  system: sourceSchema,
  description: z.string().optional(),
  priority: z.number().optional(),
  sprint: z.string().optional(),
  points: z.number().optional(),
  labels: z.array(z.string()),
  revision: z.string(),
  parent: z.object({ id: z.string(), title: z.string() }).optional(),
  children: z.array(compactRowSchema),
  /** Its links other than "blocks", which are below. */
  links: z.array(compactLinkSchema),
  /**
   * Its "blocks" links said outright, each end with where it stands, since a link's direction
   * was read backwards (docs/notes/agent-evals.md, 2026-12-05). `blockedBy`: the items that
   * block this one. `blocks`: the items this one blocks. Left out when there are none. They
   * aren't in `links` as well: with both to read, the model argued with itself in its answer.
   */
  blockedBy: z.array(blockEndSchema).optional(),
  blocks: z.array(blockEndSchema).optional(),
  /** Drafts about it that wait to be applied. */
  openDrafts: z.array(z.object({ id: z.string(), summary: z.string() })),
  /** The latest of its discussion, oldest first, each trimmed. `commentCount` says how many there are in all. */
  comments: z.array(z.object({ author: z.string().optional(), at: z.string(), text: z.string() })).default([]),
  commentCount: z.number().default(0),
});
export type CompactItem = z.infer<typeof compactItemSchema>;

/** How many of an item's latest comments the agent gets, and how much of each. */
export const AGENT_COMMENT_COUNT = 5;
export const AGENT_COMMENT_LIMIT = 600;

/** One draft that waits for the person to apply or discard it, as the agent gets it. */
const compactDraftSchema = z.object({
  id: z.string(),
  /** The change in words, as the activity says it. */
  summary: z.string(),
  /** open, or failed: the tool refused it when it was applied, and it can be tried again. */
  state: draftStateSchema,
  /** Why the tool refused it. */
  error: z.string().optional(),
  author: draftAuthorSchema,
  createdAt: z.string(),
  /** The item it changes, or for a new item the id it has until it's created (new:…). Missing for a duplicate decision. */
  itemId: z.string().optional(),
  itemTitle: z.string().optional(),
  /** It makes a new item. */
  newItem: z.boolean().optional(),
});

/** GET /internal/drafts: the drafts that wait, oldest first, at most AGENT_DRAFT_LIMIT. */
export const AGENT_DRAFT_LIMIT = 50;
export const agentDraftListSchema = z.object({
  drafts: z.array(compactDraftSchema),
  /** More drafts wait than were returned. */
  truncated: z.boolean(),
});
export type AgentDraftList = z.infer<typeof agentDraftListSchema>;

/** Characters of description the agent gets. More rarely changes an answer and costs seconds. */
export const AGENT_DESCRIPTION_LIMIT = 1_500;

/** POST /internal/traverse. */
export const traverseRequestSchema = z.strictObject({
  id: z.string().min(1),
  depth: z.literal([1, 2, 3]),
  links: z.array(edgeTypeSchema).optional(),
});
export type TraverseRequest = z.infer<typeof traverseRequestSchema>;

export const traverseResponseSchema = z.object({
  nodes: z.array(compactRowSchema),
  edges: z.array(z.object({ from: z.string(), to: z.string(), type: z.string() })),
  truncated: z.boolean(),
});
export type TraverseResponse = z.infer<typeof traverseResponseSchema>;

/** A possible duplicate pair, as the agent gets it. */
export const compactCandidateSchema = z.object({
  pairId: z.string(),
  a: z.object({ id: z.string(), title: z.string() }),
  b: z.object({ id: z.string(), title: z.string() }),
  /** "between tools", "between connections" (two of one tool), "same tool", "same project". */
  scope: z.enum(PAIR_SCOPES),
  /** The AI judge's verdict, once it has looked at the pair. */
  verdict: z.enum(["duplicate", "overlap", "related", "different"]).optional(),
  confidence: z.number().optional(),
  reason: z.string().optional(),
  /** How alike the titles are, 0 to 1. */
  score: z.number(),
  /** Mine, once I've decided. */
  decision: z.enum(["same", "different"]).optional(),
});
export type CompactCandidate = z.infer<typeof compactCandidateSchema>;

/** POST /internal/analyze's answer: the item's pairs after its scan, and a note when the judge didn't finish. */
export const duplicatesResponseSchema = z.object({ candidates: z.array(compactCandidateSchema), note: z.string().optional() });
export type DuplicatesResponse = z.infer<typeof duplicatesResponseSchema>;

/** POST /internal/analyze. */
export const analyzeRequestSchema = z.strictObject({ id: z.string().min(1) });

/** POST /internal/drafts: one agent turn's drafts, all in one batch. */
export const agentDraftsRequestSchema = z.strictObject({
  /** The turn's batch. The first call makes it; later calls in the same turn add to it. */
  batchId: z.string().min(1),
  threadId: z.string().min(1).optional(),
  /** What the turn is about, for the history. */
  summary: z.string().max(300).optional(),
  reason: z.string().min(1).max(2_000),
  /** A create's tempId is the api's to give (newItemId). Comments and files are mine to add, not the agent's to propose. */
  ops: z
    .array(draftOpInputSchema)
    .min(1)
    .max(30)
    .refine((ops) => ops.every((op) => op.kind !== "add-comment"), { error: "The agent can't propose comments: the person posts them from the item's discussion." })
    .refine((ops) => ops.every((op) => op.kind !== "add-attachment" && !(op.kind === "create" && op.attachments?.length)), {
      error: "The agent can't attach files: the person adds them from the item's details.",
    }),
});
export type AgentDraftsRequest = z.infer<typeof agentDraftsRequestSchema>;

export const agentDraftsResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), batchId: z.string(), drafts: z.array(z.object({ id: z.string(), summary: z.string() })) }),
  /** Nothing was stored. Each problem names the op by its position, from 0. */
  z.object({ ok: z.literal(false), problems: z.array(z.object({ index: z.number(), message: z.string() })) }),
]);
export type AgentDraftsResponse = z.infer<typeof agentDraftsResponseSchema>;

/** PATCH /internal/drafts/:id: the draft as the change left it, in words, and the item it's about (a new item's new:… id). Its body is a DraftEdit (drafts/edit.ts). */
export const agentDraftEditResponseSchema = z.object({ draft: z.object({ id: z.string(), summary: z.string(), itemId: z.string().optional() }) });
export type AgentDraftEditResponse = z.infer<typeof agentDraftEditResponseSchema>;


/** GET /internal/meta: projects, their types and states, boards, sprints and people, for the system prompt. */
export const agentMetaSchema = z.object({
  /** The tools in use (tools-in-use.ts): the prompt speaks only of these. Every tool, from an api that doesn't say. */
  tools: z.array(sourceSchema).default(() => [...sourceSchema.options]),
  projects: z.array(
    z.object({
      source: sourceSchema,
      /** The connection the project is read from (PLAN.md M40): said in the prompt where a tool has more than one, for a new item's target. */
      connection: z.string().optional(),
      key: z.string(),
      types: z.array(z.object({ name: z.string(), kind: kindSchema, states: z.array(z.string()) })),
    }),
  ),
  boards: z.array(z.object({ id: z.string(), source: sourceSchema, name: z.string(), columns: z.array(z.string()) })),
  sprints: z.array(z.object({ id: z.string(), source: sourceSchema, name: z.string(), state: z.string().nullable() })),
  people: z.array(z.object({ id: z.string(), name: z.string(), tools: z.array(sourceSchema) })),
  /** The people the person asking is (MY_EMAILS), for "me" and "mine". Empty when the api doesn't know. */
  me: z.array(z.string()).default([]),
});
export type AgentMeta = z.infer<typeof agentMetaSchema>;

/** The fields `where` knows, for the tools' descriptions. */
const WHERE_HELP =
  'Conditions the other fields can\'t say, as text: or between fields, not, brackets, and what an item\'s links say. Examples: (assignee = me or tag = urgent) · kind != bug and sprint is empty · not (status = done or tag in (wontfix, "tech debt")) · parent in (SHOP-1, #140) · id in (SHOP-14, #1207) · tag is not empty · blocked = yes · end < 2026-11-01. Fields: tool, connection, project, kind, status, assignee, sprint, tag, text, updated, start, end, id, parent, drafted, planned, blocked, blocking, duplicates. A field takes =, !=, in (a, b), not in (a, b), is empty or is not empty; text takes ~ "words"; updated takes >= and < a day (2026-11-01); start and end take <, <=, =, >= and > a day, and is empty; drafted, planned, blocked, blocking and duplicates take = yes or = no. start and end: the first and the last day an item is planned for (its own dates, or its sprint\'s when it has none), so end < today\'s date finds what is past its end. blocked = yes: an item that isn\'t done blocks it. blocking = yes: it isn\'t done and blocks an item that isn\'t done. duplicates = yes: a duplicate scan found possible duplicates for it that nobody has decided on yet. Join with and, or, not. People and sprints by id or name, a connection by its name; a value with spaces in quotes. It counts together with the other fields.';

/**
 * A query the way the agent's tools take it (PLAN.md M22, part 4): the flat fields, exceptions
 * (`also`), and `where` as text, since its model fills in a flat schema and the query's own
 * `where` is a tree. queryOfAgent makes it a Query.
 */
export const agentQuerySchema = flatQuerySchema.extend({
  where: z.string().max(2_000).optional().describe(WHERE_HELP),
});
export type AgentQuery = z.infer<typeof agentQuerySchema>;

const isoTime = z.iso.datetime({ offset: true });
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A day, or a date and time, as a model writes one, as the moment the api takes: a day is its
 * first moment, and a time with no zone is UTC (2026-11-28T00:00:00 was written, and refused, on
 * 2026-12-05). Undefined when it's neither.
 */
function momentSaid(value: string): string | undefined {
  const said = value.trim();
  if (DAY.test(said)) return `${said}T00:00:00Z`;
  if (isoTime.safeParse(said).success) return said;
  return isoTime.safeParse(`${said}Z`).success ? `${said}Z` : undefined;
}

const aroundSchema = z
  .strictObject({
    id: z.string().min(1).describe("The item in the middle."),
    depth: z.literal([1, 2, 3]),
    links: z.array(edgeTypeSchema).optional().describe("Which links to follow. Left out: all."),
  })
  .describe("Only the items within some steps of one item, following its parent and its links.");

/** Without an item in the middle there's no neighborhood to ask for: that's left out too. Typed as `said` is. */
const aroundSaid = z
  .preprocess((value) => (meansNothing(value) || (typeof value === "object" && value !== null && meansNothing((value as { id?: unknown }).id)) ? undefined : value), aroundSchema.optional())
  .optional() as unknown as z.ZodOptional<typeof aroundSchema>;

/**
 * The query as a model writes it: agentQuerySchema, with the fields a model fills in with
 * something that means nothing taken as left out (said), and a day where a date and time is
 * meant. The input is checked before a tool runs, so what's taken has to be said here: with the
 * api's own schema an empty updatedSince failed the call. modelQuery makes it an AgentQuery.
 * search_work_items, count_work_items and show_view all take it.
 */
export const modelQuerySchema = agentQuerySchema.extend({
  labelsMatch: said(z.enum(["any", "all"]).describe('"all" for items with every tag in labels. Left out: any of them.')),
  text: said(z.string().describe('Words to find in titles and descriptions, or an item\'s own id ("SHOP-14", "#1207", "acme/shop#12").')),
  parentId: said(z.string().describe("Only the direct children of this item.")),
  updatedSince: said(
    z
      .string()
      .refine((value) => momentSaid(value) !== undefined, "updatedSince is a day such as 2026-11-01, or a date and time such as 2026-11-01T00:00:00Z. Leave it out for any time.")
      .describe("Only items changed since then: a day such as 2026-11-01."),
  ),
  around: aroundSaid,
  where: said(z.string().max(2_000).describe(WHERE_HELP)),
});
export type ModelQuery = z.infer<typeof modelQuerySchema>;

/**
 * The model's query without what means nothing: "" and [] where it filled a field in, None or
 * the quote marks where it wrote those, a neighborhood around no item. A day becomes that day's
 * first moment, and a time without a zone is UTC. `where` stays the text it wrote.
 */
export function modelQuery(input: ModelQuery): AgentQuery {
  const { around, labelsMatch, where, text, parentId, updatedSince, ...rest } = input;
  const kept = <T,>(value: T | undefined): T | undefined => (meansNothing(value) ? undefined : value);
  const since = kept(updatedSince) ? momentSaid(updatedSince as string) : undefined;
  // cleanQuery knows the flat fields; the text goes beside them as it is.
  const { where: _tree, ...flat } = cleanQuery({
    ...rest,
    ...(kept(labelsMatch) ? { labelsMatch } : {}),
    ...(kept(text) ? { text } : {}),
    ...(kept(parentId) ? { parentId } : {}),
    ...(since ? { updatedSince: since } : {}),
    ...(around && !meansNothing(around.id) ? { around } : {}),
  });
  const conditions = kept(where)?.trim();
  return { ...flat, ...(conditions ? { where: conditions } : {}) };
}

/**
 * The agent's query as a Query: its `where` read as conditions, and its `connections` as the
 * names they are. Throws a QueryTextError when the text isn't conditions or a connection isn't
 * one, with what's wrong in words the model can act on (queryProblem).
 */
export function queryOfAgent(input: AgentQuery, names: QueryNames = {}): Query {
  const { where: text, connections, ...flat } = input;
  const where = text?.trim() ? conditionsFromText(text, names) : undefined;
  // A model fills a list in with "" as readily as it leaves it out.
  const said = (connections ?? []).filter((value) => !meansNothing(value));
  return { ...flat, ...(said.length > 0 ? { connections: connectionsSaid(said, names) } : {}), ...(where ? { where } : {}) };
}

/** A Query as the agent's tools would take it: `where` as text, ids as they are. What the note on what's on screen shows. */
export function agentQueryOf(query: Query): AgentQuery {
  const { where, ...flat } = query;
  return { ...flat, ...(where ? { where: printQueryText({ where }) } : {}) };
}

// ---------------------------------------------------------------------------
// Counting (count_work_items)
// ---------------------------------------------------------------------------

/** What count_work_items groups by. `tag` counts an item once for each of its tags. */
export const COUNT_GROUPS = ["assignee", "status", "state", "kind", "type", "project", "tool", "sprint", "tag", "parent", "priority"] as const;
export const countGroupSchema = z.enum(COUNT_GROUPS);
export type CountGroup = z.infer<typeof countGroupSchema>;

/** What it adds up: the items themselves, their story points, or their remaining hours. */
export const COUNT_MEASURES = ["items", "points", "remainingHours"] as const;
const countMeasureSchema = z.enum(COUNT_MEASURES);
export type CountMeasure = z.infer<typeof countMeasureSchema>;

/** Groups one answer holds, at most and unless asked. */
export const AGENT_COUNT_LIMIT = 100;
export const AGENT_COUNT_DEFAULT = 20;

/** POST /internal/count. */
export const countRequestSchema = z.strictObject({
  query: agentQuerySchema.default({}),
  groupBy: z.array(countGroupSchema).max(2).default([]),
  measure: countMeasureSchema.default("items"),
  /** The biggest groups first, or the smallest. */
  order: z.enum(["most", "fewest"]).default("most"),
  limit: z.number().int().min(1).max(AGENT_COUNT_LIMIT).default(AGENT_COUNT_DEFAULT),
});
export type CountRequest = z.input<typeof countRequestSchema>;

export const countResponseSchema = z.object({
  /** Every item the filters find, whatever the groups: an exact count, not a sample. */
  totalItems: z.number().int(),
  /** With a measure other than items: its sum over all of them. */
  total: z.number().optional(),
  /**
   * One row a group: each grouped field by its name on screen (and `assigneeId`, `sprintId`,
   * `parentId` for the next tool call), `items`, and the measure's sum when it isn't items.
   */
  groups: z.array(z.record(z.string(), z.union([z.string(), z.number()]))),
  /** Groups in all. */
  groupCount: z.number().int(),
  /** There are more groups than these. */
  truncated: z.boolean(),
  note: z.string().optional(),
});
export type CountResponse = z.infer<typeof countResponseSchema>;

/** The header the agent sends the api's internal port. */
export const AGENT_TOKEN_HEADER = "x-agent-token";

/** The header sluis sends the agent's MCP endpoint with a terminal's message (PLAN.md M31): the terminal's name, which its drafts say. */
export const MCP_TERMINAL_HEADER = "x-sluis-terminal";

/**
 * The header sluis sends the agent's MCP endpoint with a terminal's message: the tools that are
 * on for that terminal, by name with a comma between them (PLAN.md M31). The endpoint offers
 * those alone; without the header, every tool, as for an MCP client sluis didn't start. Only
 * sluis's own relay sets it: a program in the container writes the message, never its headers.
 */
export const MCP_TOOLS_HEADER = "x-sluis-mcp-tools";

/** The tools a message may reach, from that header: every tool when there's none. */
export function mcpToolsAllowed(header: string | null | undefined): ReadonlySet<string> | undefined {
  if (header === null || header === undefined) return undefined;
  return new Set(
    header
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean),
  );
}

/** What the drafts made over MCP say they are: from a terminal by its name, as the header carries it percent-encoded, or from another MCP client. */
export function mcpDraftsSummary(header: string | null | undefined): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(header ?? "");
  } catch {
    decoded = "";
  }
  const name = Array.from(decoded, (character) => (character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127 ? " " : character)).join("").trim().slice(0, 120);
  return name ? `Drafted in the terminal ${name}` : "Drafted through MCP";
}

/**
 * show_view's input: one object with every view's fields. A view is a union of three
 * shapes, and a tool whose input is a union has no top-level parameters, which Qwen's
 * tool-call format needs (docs/notes/llama-settings.md). viewSpecFromInput turns it into
 * the view, leaving out fields that view doesn't have.
 */
export const showViewInputSchema = z.object({
  view: z.enum(["graph", "board", "list", "plan"]).describe("graph: an item's place in its tool's tree. board: columns by state. list: a table. plan: a Gantt chart of the items with dates, with sprints."),
  query: modelQuerySchema.optional().describe("Filters, as in search_work_items."),
  focus: said(z.string().describe("The item whose details to open beside the view. On the graph, the tree also opens down to it.")),
  groupBy: said(z.string().describe("Board: none, assignee or priority. List: a column.")),
  columns: z.array(z.string()).optional().describe("List only: the columns to show."),
  sort: z.array(z.object({ field: z.string(), dir: z.enum(["asc", "desc"]) })).optional().describe("List only."),
  criticalPath: z.boolean().optional().describe("Plan only: make the chain of blocking links that decides the end date stand out. With `focus`, the chain that decides that item's end."),
});
export type ShowViewInput = z.infer<typeof showViewInputSchema>;

/** `names`: the people and sprints the query's `where` may name. Throws a QueryTextError when that text isn't conditions. */
export function viewSpecFromInput(input: ShowViewInput, names: QueryNames = {}): ViewSpec {
  // A model can fill in a parameter it means nothing by: "" and [], or None for no item.
  const query = cleanQuery(queryWithIdsNow(queryOfAgent(modelQuery(input.query ?? {}), names), names.connections));
  const focus = input.focus && !meansNothing(input.focus) ? { focus: idNow(input.focus, names.connections) } : {};
  switch (input.view) {
    case "graph":
      return viewSpecSchema.parse({ view: "graph", query, ...focus });
    case "board": {
      const groupBy = boardGroupBySchema.safeParse(input.groupBy);
      return viewSpecSchema.parse({ view: "board", query, ...focus, ...(groupBy.success ? { groupBy: groupBy.data } : {}) });
    }
    case "list":
      return viewSpecSchema.parse({ view: "list", query, ...focus, ...(input.columns ? { columns: input.columns } : {}), ...(input.sort ? { sort: input.sort } : {}), ...(input.groupBy && !meansNothing(input.groupBy) ? { groupBy: input.groupBy } : {}) });
    case "plan": {
      // The chart has its own switch for items without dates, so the filter doesn't carry it.
      const { planned: _planned, ...filters } = query;
      return viewSpecSchema.parse({ view: "plan", query: filters, ...focus, ...(input.criticalPath ? { criticalPath: true } : {}) });
    }
  }
}

/** POST /api/count: how many items a view's filters find, and how many there are with no filter at all. */
export const viewCountSchema = z.object({ items: z.number().int(), all: z.number().int() });
export type ViewCount = z.infer<typeof viewCountSchema>;

/**
 * show_view's answer. `items` is how many items the view's filters find, so the model can tell
 * a view that came out wrong (every item, where three were asked for) before it says what the
 * view shows. Missing when the view couldn't be counted, or is about one item. Over MCP nothing
 * opens: `opened` is false and `url` is the view's link.
 */
export const showViewOutputSchema = z.object({
  opened: z.boolean(),
  url: z.string().optional(),
  items: z.number().int().optional(),
  note: z.string().optional(),
});

const NOTHING_LEFT_OUT = "The filters leave nothing out: this is every item. If fewer were asked for, change the filters and open it again.";
const ALSO_ONLY_ADDS =
  "also only adds to what the filters find, and no filter leaves anything out: this is every item. If only those items were asked for, open it again with where: id in (…), or parent in (…) for what's under them.";
const UNLABELED_FALSE = "unlabeled: false filters nothing. If only items that have a tag were asked for, that's where: tag is not empty.";

/**
 * What a tool tells the model when its query has unlabeled: false and no tags. In a query that's
 * no filter, and a model means "has a tag" by it (docs/notes/agent-evals.md). It's said with the
 * result instead of read that way, since a model also fills in false where it means nothing.
 */
export function unlabeledFalseNote(query: { unlabeled?: boolean | undefined; labels?: readonly string[] | undefined } | undefined): string | undefined {
  return query?.unlabeled === false && !query.labels?.length ? UNLABELED_FALSE : undefined;
}

/**
 * What show_view tells the model about the view it opened: how many items its filters find,
 * and in words when that's every item, since a view that shows everything is what a filter
 * that didn't take looks like. `input` is what the model sent. `count` is missing when the
 * count couldn't be read: the view is open all the same.
 */
export function viewOpened(input: Pick<ShowViewInput, "query" | "focus">, count: ViewCount | undefined): { items?: number; note?: string } {
  const untagged = unlabeledFalseNote(input.query);
  const said = (items: number | undefined, ...notes: (string | undefined)[]) => {
    const note = notes.filter(Boolean).join(" ");
    return { ...(items === undefined ? {} : { items }), ...(note ? { note } : {}) };
  };
  if (!count) return said(undefined, untagged);
  if (count.items < count.all) return said(count.items, untagged);
  // Opened at one item with nothing filtered: the item is the point, not how many there are.
  if (input.focus) return {};
  if (count.all === 0) return { items: 0 };
  const also = input.query?.also;
  const adds = (also?.ids?.length ?? 0) + (also?.childrenOf?.length ?? 0) > 0;
  return said(count.items, adds ? ALSO_ONLY_ADDS : NOTHING_LEFT_OUT, untagged);
}
