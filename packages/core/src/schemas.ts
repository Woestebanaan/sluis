/**
 * The domain model (PLAN.md section 6). Types are derived from these zod
 * schemas, so the web app's route search params, the api and the agent's tools
 * all share one definition.
 *
 * Anything a person or the model fills in uses a strict object: a field name
 * that doesn't exist is an error to fix, not something to drop silently.
 */
import { z } from "zod";
import { byTool } from "./tools";

const timestamp = z.iso.datetime({ offset: true });
/** A calendar day, "2026-11-19": a planning date has no time and no time zone (dates.ts). */
export const daySchema = z.iso.date();


// ---------------------------------------------------------------------------
// Work items
// ---------------------------------------------------------------------------

export const sourceSchema = z.enum(["jira", "azure-devops", "github"]);
export type Source = z.infer<typeof sourceSchema>;

/** How an id starts, by its tool: `jira:`, `ado:`, `gh:`. What follows, and the connection in it, is ids.ts's. */
export const SOURCE_PREFIX: Record<Source, string> = byTool((tool) => tool.id.prefix);

/** The tool an item's id names, by how it starts; undefined for anything else, such as a draft's new item or an address. */
export const systemOfItemId = (id: string): Source | undefined => sourceSchema.options.find((source) => id.startsWith(`${SOURCE_PREFIX[source]}:`));

/**
 * The tools that can be connected, and so the ones the app offers: in the filter's Tool, the
 * query line's `tool =`, a problem report. A tool with a place in the code and no reader stays
 * out of this list, and shows nowhere, until it has one (PLAN.md M34).
 */
export const OFFERED_SOURCES: readonly Source[] = sourceSchema.options;

/** A tool's slot wherever each tool has one of its own by name: the connections, the mapping's parts, `Meta.writable`. */
export const SOURCE_SLOT = { jira: "jira", "azure-devops": "azureDevOps", github: "github" } as const satisfies Record<Source, string>;

export const kindSchema = z.enum(["epic", "feature", "story", "task", "bug"]);
export type Kind = z.infer<typeof kindSchema>;

export const statusCategorySchema = z.enum(["todo", "in_progress", "done"]);
export type StatusCategory = z.infer<typeof statusCategorySchema>;

export const itemStatusSchema = z.enum(["todo", "in_progress", "done", "removed"]);
export type ItemStatus = z.infer<typeof itemStatusSchema>;

export const prioritySchema = z.literal([1, 2, 3, 4]);
export type Priority = z.infer<typeof prioritySchema>;

const personSchema = z.object({
  /** Lowercased email when known. */
  id: z.string().min(1),
  name: z.string(),
  email: z.string().optional(),
});
export type Person = z.infer<typeof personSchema>;

const sprintRefSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  /** The sprint's first and last day, when it has dates: what plans an item without dates of its own (PLAN.md M20). */
  start: daySchema.optional(),
  end: daySchema.optional(),
});
export type SprintRef = z.infer<typeof sprintRefSchema>;

/** A choice a tool's field holds: an option, a person, by the tool's id or the person's and the name shown. */
const toolFieldChoiceSchema = z.object({ id: z.string(), name: z.string() });

/**
 * A value of a tool's own field (PLAN.md M35), by the field's kind (tool-fields.ts): text, long
 * text (Markdown) and a work item's id as a string, a number, yes or no, a day ("2026-11-19") or
 * a moment (ISO) as a string, one of a list or a person as a choice, several of a list or people
 * as choices, tags as strings.
 */
const toolFieldValueSchema = z.union([z.string(), z.number(), z.boolean(), toolFieldChoiceSchema, z.array(z.union([z.string(), toolFieldChoiceSchema]))]);
export type ToolFieldValue = z.infer<typeof toolFieldValueSchema>;

export const workItemSchema = z.object({
  /** Its tool, its connection where the tool's ids are a site's, and the tool's own id: "jira:work/SHOP-14", "ado:azureDevOps/1207", "gh:owner/repo#12" (ids.ts). */
  id: z.string().min(1),
  kind: kindSchema,
  title: z.string(),
  /** Markdown, converted from ADF (Jira) or HTML (Azure DevOps). */
  description: z.string().optional(),
  status: itemStatusSchema,
  parentId: z.string().optional(),
  assignee: personSchema.optional(),
  priority: prioritySchema.optional(),
  sprint: sprintRefSchema.optional(),
  /** Opaque. Comparable only within one tool. */
  rank: z.string().optional(),
  estimate: z.object({ points: z.number().optional(), remainingHours: z.number().optional() }).optional(),
  /** Jira labels, Azure DevOps tags. */
  labels: z.array(z.string()),
  /** The day work on it starts, when the tool has one. */
  startDate: daySchema.optional(),
  /** The day it should be finished: Azure DevOps' Target Date (or Due Date, Finish Date), Jira's due date. */
  endDate: daySchema.optional(),
  /**
   * The values of the tool's own fields, beyond these twelve (PLAN.md M35), by the field's key
   * (`jira:work/customfield_10050`, `ado:azureDevOps/Custom.Team`): each field of the item's type in the catalog
   * that has a value. Absent when the project's fields weren't read yet.
   */
  fields: z.record(z.string(), toolFieldValueSchema).optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
  source: z.object({
    system: sourceSchema,
    /**
     * The connection that holds the item, by its name (PLAN.md M40): what's stored says it, and a
     * drafted new item where its target does. Absent on what a reader hands over: the store
     * knows whose read it was.
     */
    connection: z.string().optional(),
    project: z.string(),
    /** "SHOP-14" | "1207". */
    externalId: z.string(),
    url: z.string(),
    /** "Story", "User Story". */
    type: z.string(),
    /** "In Review", "Active". */
    state: z.string(),
    /** Jira: updated timestamp. Azure DevOps: rev number. */
    revision: z.string(),
  }),
});
export type WorkItem = z.infer<typeof workItemSchema>;

export const relationTypeSchema = z.enum(["relates", "blocks", "duplicates", "clones", "tests", "link"]);
export type RelationType = z.infer<typeof relationTypeSchema>;

/**
 * Stored once in a fixed direction ("from blocks to"). Undirected types store
 * sorted ends; see normalizeRelation. Parent/child is WorkItem.parentId, not a relation.
 */
export const relationSchema = z.strictObject({
  from: z.string().min(1),
  /** Item id, or a URL when type is "link". */
  to: z.string().min(1),
  type: relationTypeSchema,
  comment: z.string().optional(),
  source: z.strictObject({
    system: z.enum([...sourceSchema.options, "app"]),
    /** "System.LinkTypes.Dependency-Forward", "Blocks", ... */
    rawType: z.string(),
    /** Jira link id. Azure DevOps links have none. */
    linkId: z.string().optional(),
  }),
});
export type Relation = z.infer<typeof relationSchema>;

/**
 * A comment in an item's discussion, as the tool has it. The sync stores them; posting one
 * is an `add-comment` change. Newest last.
 */
export const itemCommentSchema = z.object({
  /** The item's id and the tool's own id for the comment: ado:azureDevOps/1207/45, jira:work/SHOP-14/10001. */
  id: z.string().min(1),
  itemId: z.string().min(1),
  /** Who wrote it: a person id as the sync names people, and their name. */
  author: z.object({ id: z.string().optional(), name: z.string() }).optional(),
  /** Markdown, converted from the tool's own format as a description is. */
  body: z.string(),
  createdAt: timestamp,
  /** Set when it was edited after it was written. */
  updatedAt: timestamp.optional(),
});
export type ItemComment = z.infer<typeof itemCommentSchema>;

/** The longest comment the app posts. Jira's limit is 32,767 characters; Azure DevOps takes more. */
export const COMMENT_LIMIT = 30_000;

/**
 * A file attached to an item, as the tool has it. The sync stores them; attaching one from
 * here is an `add-attachment` change, or part of a new item's create draft.
 */
export const itemAttachmentSchema = z.object({
  /** The item's id and the tool's own id for the file: ado:azureDevOps/1207/<guid>, jira:work/SHOP-14/10000. */
  id: z.string().min(1),
  itemId: z.string().min(1),
  /** The file's name, as it was attached. */
  name: z.string(),
  /** In bytes, when the tool says. */
  size: z.number().int().nonnegative().optional(),
  /** Jira says; Azure DevOps doesn't. */
  mimeType: z.string().optional(),
  /** Where the file opens in the tool, for someone signed in to it there. */
  url: z.string(),
  /** Who attached it: a person id as the sync names people, and their name. Azure DevOps doesn't say. */
  author: z.object({ id: z.string().optional(), name: z.string() }).optional(),
  createdAt: timestamp.optional(),
});
export type ItemAttachment = z.infer<typeof itemAttachmentSchema>;

/**
 * The largest file the app takes. Azure DevOps takes up to 60 MB, but a file passes through the
 * api's memory a few times over on its way in and out of Postgres, where the driver sends it as
 * hex text, and the api runs in 512 MiB (docs/notes/attachments.md). Bigger files go to the tool directly.
 */
export const ATTACHMENT_SIZE_LIMIT = 25 * 1024 * 1024;
/** How many files one new item's draft can carry. Azure DevOps takes 100 per item. */
export const ATTACHMENTS_PER_DRAFT = 20;

/**
 * A file stored in this app until it goes to the tool: uploaded to the api first, then named by
 * a draft (a new item's create draft, or an add-attachment change). Its bytes stay in the api's
 * database; the draft only names it.
 */
export const attachmentFileSchema = z.strictObject({
  /** The api gives it: att_… */
  id: z.string().min(1),
  name: z.string().trim().min(1, { error: "A file needs a name." }).max(255, { error: "A file's name can be at most 255 characters." }),
  size: z.number().int().nonnegative().max(ATTACHMENT_SIZE_LIMIT),
  contentType: z.string().min(1),
});
export type AttachmentFile = z.infer<typeof attachmentFileSchema>;

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export const editableFieldsSchema = z.strictObject({
  title: z.string().min(1).optional(),
  /** Markdown. */
  description: z.string().optional(),
  /**
   * Another type from the item's project: "Bug", "User Story". It needs a state of that type too,
   * unless the item's state is one (typeChangeProblem). A new item has none here: its type is its
   * draft's target.
   */
  type: z
    .string()
    .min(1)
    .optional()
    .describe("Another type name from the item's project, to change what the item is. Give a state of that type too, unless its state is one."),
  /** A real state or status name in the target project's workflow. */
  state: z.string().min(1).optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  priority: prioritySchema.optional().describe("1 is Critical, 2 High, 3 Medium, 4 Low."),
  sprintId: z.string().min(1).nullable().optional(),
  labels: z.array(z.string()).optional(),
  points: z.number().nonnegative().nullable().optional(),
  parentId: z.string().min(1).nullable().optional(),
  /** Planning dates as days ("2026-11-19"); null clears one (PLAN.md M20). */
  startDate: daySchema.nullable().optional().describe('The day work starts, as "2026-11-19". null clears it.'),
  endDate: daySchema.nullable().optional().describe('The day it should be finished (Azure DevOps\' Target Date, Jira\'s due date), as "2026-11-19". null clears it.'),
});
export type EditableFields = z.infer<typeof editableFieldsSchema>;

/** A new item's fields: a title, and anything else but a type, which is its draft's target. */
export const newItemFieldsSchema = editableFieldsSchema.omit({ type: true }).extend({ title: z.string().min(1) });
export type NewItemFields = z.infer<typeof newItemFieldsSchema>;

export const draftTargetSchema = z.strictObject({
  system: sourceSchema,
  /**
   * The connection the project is of, by its name (PLAN.md M40): two connections of a tool can
   * each have a project of one key. Filled in when the draft is stored, where the project is one
   * connection's; a draft from before says none, and is of the first of its tool's connections
   * that has the project (ids.ts, projectIn).
   */
  connection: z.string().min(1).optional(),
  project: z.string().min(1),
  type: z.string().min(1),
});
export type DraftTarget = z.infer<typeof draftTargetSchema>;

/**
 * A new item, as a draft stores it. Its tempId is the api's to give when the draft is stored
 * (newItemId): it names the draft item in views and the details until the draft is applied.
 * No other draft can name a draft item (draftItemProblem), so nothing needs it earlier.
 */
const createOpSchema = z.strictObject({
  kind: z.literal("create"),
  tempId: z.string().min(1),
  target: draftTargetSchema,
  fields: newItemFieldsSchema,
  /** Files stored here, attached once the item is in its tool. Only I add them; the agent can't. */
  attachments: z
    .array(attachmentFileSchema)
    .max(ATTACHMENTS_PER_DRAFT, { error: `A new item can carry at most ${ATTACHMENTS_PER_DRAFT} files. Attach more once it's in its tool.` })
    .optional(),
});

const updateOpSchema = z.strictObject({ kind: z.literal("update"), itemId: z.string().min(1), fields: editableFieldsSchema });
const moveOpSchema = z.strictObject({
  kind: z.literal("move"),
  itemId: z.string().min(1),
  boardId: z.string().min(1),
  column: z.string().min(1),
});
const rankOpSchema = z
  .strictObject({
    kind: z.literal("rank"),
    itemId: z.string().min(1),
    beforeId: z.string().min(1).optional(),
    afterId: z.string().min(1).optional(),
  })
  .refine((op) => op.beforeId !== undefined || op.afterId !== undefined, {
    error: "A rank change needs beforeId or afterId: say which item it goes next to.",
  });
const deleteOpSchema = z.strictObject({ kind: z.literal("delete"), itemId: z.string().min(1) });
/** A comment in the item's discussion, in Markdown. Posted when I click Comment; the agent can't propose one. */
const addCommentOpSchema = z.strictObject({
  kind: z.literal("add-comment"),
  itemId: z.string().min(1),
  body: z.string().trim().min(1, { error: "A comment needs some text." }).max(COMMENT_LIMIT, { error: `A comment can be at most ${COMMENT_LIMIT.toLocaleString("en")} characters.` }),
});
/** A file stored here, attached to an item in its tool. Sent when I add it; the agent can't propose one. */
const addAttachmentOpSchema = z.strictObject({
  kind: z.literal("add-attachment"),
  itemId: z.string().min(1),
  file: attachmentFileSchema,
});
const linkOpSchemas = [
  z.strictObject({ kind: z.literal("add-link"), relation: relationSchema }),
  z.strictObject({ kind: z.literal("remove-link"), relation: relationSchema }),
  /** Cross-tool link, stored only in this app. */
  z.strictObject({ kind: z.literal("local-link"), relation: relationSchema }),
] as const;
const decisionOpSchema = z.strictObject({
  kind: z.literal("duplicate-decision"),
  pairId: z.string().min(1),
  decision: z.enum(["same", "different"]),
});

export const draftOpSchema = z.discriminatedUnion("kind", [
  updateOpSchema,
  moveOpSchema,
  rankOpSchema,
  createOpSchema,
  deleteOpSchema,
  ...linkOpSchemas,
  decisionOpSchema,
  addCommentOpSchema,
  addAttachmentOpSchema,
]);
export type DraftOp = z.infer<typeof draftOpSchema>;

/** An op as a request sends it: a create may leave out its tempId, and the api replaces one that's sent (newItemId). */
export const draftOpInputSchema = z.discriminatedUnion("kind", [
  updateOpSchema,
  moveOpSchema,
  rankOpSchema,
  createOpSchema.extend({ tempId: z.string().min(1).optional() }),
  deleteOpSchema,
  ...linkOpSchemas,
  decisionOpSchema,
  addCommentOpSchema,
  addAttachmentOpSchema,
]);
export type DraftOpInput = z.infer<typeof draftOpInputSchema>;

export const draftStateSchema = z.enum(["open", "applied", "discarded", "failed", "out_of_date"]);
export type DraftState = z.infer<typeof draftStateSchema>;

export const draftAuthorSchema = z.enum(["agent", "me"]);
export type DraftAuthor = z.infer<typeof draftAuthorSchema>;

export const draftSchema = z.object({
  id: z.string().min(1),
  /** One agent turn or one UI action. */
  batchId: z.string().min(1),
  author: draftAuthorSchema,
  createdAt: timestamp,
  /** Why. Shown in the panel and in copied text. */
  reason: z.string(),
  op: draftOpSchema,
  /** source.revision when drafted, for conflict checks. */
  baseRevision: z.string().optional(),
  state: draftStateSchema,
  error: z.string().optional(),
  appliedChangeId: z.string().optional(),
});
export type Draft = z.infer<typeof draftSchema>;

// ---------------------------------------------------------------------------
// Views and queries
// ---------------------------------------------------------------------------

export const edgeTypeSchema = z.enum(["parent", "relates", "blocks", "duplicates", "clones", "tests", "possible-duplicate"]);
export type EdgeType = z.infer<typeof edgeTypeSchema>;

/** Exceptions a view takes of each kind, at most (PLAN.md M21): they live in the view's address. */
export const ALSO_MAX = 100;

/**
 * Exceptions (PLAN.md M21): items that show whatever the filters say. They aren't filters: they
 * stay when a filter changes, and a view opened without filters doesn't get them back.
 */
const alsoSchema = z.strictObject({
  /** These items show whatever the filters say. */
  ids: z.array(z.string().min(1)).max(ALSO_MAX).optional().describe("Items to add to what the other filters find. It only adds: with no other filter everything shows anyway. For these items and nothing else, use where: id in (SHOP-14, #1207). Ids a tool returned or the person gave."),
  /** So do the children of these: an item's, or a graph group's ("group:jira:bug"). */
  childrenOf: z.array(z.string().min(1)).max(ALSO_MAX).optional().describe("Items whose direct children are added to what the other filters find. It only adds: for an item's children and nothing else, use parentId, or where: parent in (SHOP-1, #140) for several."),
});

/** Values one condition of `where` names, at most. */
export const WHERE_MAX_VALUES = 100;
/** Conditions in one `where`, and how deep `and`, `or` and `not` nest, at most. */
const WHERE_MAX_CONDITIONS = 50;
const WHERE_MAX_DEPTH = 4;

const whereValues = <T extends z.ZodType>(value: T) => z.array(value).min(1).max(WHERE_MAX_VALUES);

/** How `start` and `end` compare with a day. */
export const DAY_COMPARISONS = ["<", "<=", "=", ">=", ">"] as const;
export type DayComparison = (typeof DAY_COMPARISONS)[number];

/**
 * One condition of `where` (PLAN.md M22), over the same fields the filter bar has. `in` is any of
 * the values; "not one of them" is `not` around it.
 */
const conditionSchema = z.union([
  z.strictObject({ field: z.literal("tool"), in: whereValues(sourceSchema) }),
  z.strictObject({ field: z.literal("kind"), in: whereValues(kindSchema) }),
  z.strictObject({ field: z.literal("status"), in: whereValues(itemStatusSchema) }),
  /** A connection by its name, people and sprints by id, tags as written, items by id; `parent` is the item's parent in its tool. */
  z.strictObject({ field: z.enum(["connection", "project", "assignee", "sprint", "tag", "id", "parent"]), in: whereValues(z.string().min(1)) }),
  /** Without one: no assignee, no sprint, no tags, no parent, no first or last day. */
  z.strictObject({ field: z.enum(["assignee", "sprint", "tag", "parent", "start", "end"]), empty: z.literal(true) }),
  /**
   * `start` and `end`: the first and the last day of an item's bar on the plan chart (planSpan in
   * dates.ts), which is its own dates, or its sprint's when it has none. Compared with a day:
   * `end < 2026-12-05` is every item whose last day is before 5 December. An item without that
   * day matches no comparison.
   */
  z.strictObject({ field: z.enum(["start", "end"]), compare: z.enum(DAY_COMPARISONS), day: daySchema }),
  /** The words, as the flat `text` finds them. */
  z.strictObject({ field: z.literal("text"), has: z.string().trim().min(1).max(500) }),
  z.strictObject({ field: z.literal("updated"), since: timestamp }),
  z.strictObject({ field: z.literal("updated"), before: timestamp }),
  /**
   * `blocked`: an item that isn't done blocks it, as the details say ("Blocked by 1 open item").
   * `blocking`: it isn't done itself and blocks an item that isn't done. By the links the tools
   * and this app hold: a link that's only drafted doesn't count yet. `duplicates`: a scan found
   * it a possible duplicate I haven't decided on, as its details suggest (PLAN.md section 13).
   */
  z.strictObject({ field: z.enum(["drafted", "planned", "blocked", "blocking", "duplicates"]), is: z.literal(true) }),
]);
export type Condition = z.infer<typeof conditionSchema>;

/** Conditions joined by `and`, `or` and `not` (PLAN.md M22): what the flat fields can't say. */
export type Where = { and: Where[] } | { or: Where[] } | { not: Where } | Condition;

const whereSchema: z.ZodType<Where> = z.lazy(() =>
  z.union([
    z.strictObject({ and: z.array(whereSchema).min(1).max(WHERE_MAX_CONDITIONS) }),
    z.strictObject({ or: z.array(whereSchema).min(1).max(WHERE_MAX_CONDITIONS) }),
    z.strictObject({ not: whereSchema }),
    conditionSchema,
  ]),
);

/** The conditions of a `where`, in the order they're written. */
export function conditionsOf(where: Where): Condition[] {
  if ("and" in where) return where.and.flatMap(conditionsOf);
  if ("or" in where) return where.or.flatMap(conditionsOf);
  if ("not" in where) return conditionsOf(where.not);
  return [where];
}

/** How deep `and`, `or` and `not` nest: 0 for one condition. */
function whereDepth(where: Where): number {
  if ("and" in where) return 1 + Math.max(0, ...where.and.map(whereDepth));
  if ("or" in where) return 1 + Math.max(0, ...where.or.map(whereDepth));
  if ("not" in where) return 1 + whereDepth(where.not);
  return 0;
}

/**
 * The query without `where`: what the agent's tools take, since its model fills in a flat
 * schema field by field and `where` is a tree (PLAN.md M22, part 4).
 */
export const flatQuerySchema = z.strictObject({
  sources: z.array(sourceSchema).optional(),
  /**
   * Connections by name (PLAN.md M40): one site, organization or account of a tool. Two of a tool
   * can each have a project of one key, which `projects` alone takes together.
   */
  connections: z.array(z.string()).optional().describe("Connections by name, as the projects' list says them: only the items read through one of these."),
  projects: z.array(z.string()).optional(),
  kinds: z.array(kindSchema).optional(),
  status: z.array(itemStatusSchema).optional(),
  /** People's ids. UNASSIGNED ("unassigned") among them also matches items without an assignee. */
  assigneeIds: z.array(z.string()).optional().describe('People\'s ids. "unassigned" matches items without an assignee.'),
  sprintIds: z.array(z.string()).optional(),
  /** Tags (Azure DevOps) and labels (Jira, GitHub), as written: items with any of them, or all of them with labelsMatch "all". */
  labels: z.array(z.string()).optional().describe('Tags (Azure DevOps) or labels (Jira, GitHub), exactly as written. Items with any of them, or all of them with labelsMatch "all".'),
  labelsMatch: z.enum(["any", "all"]).optional().describe('"any" (the default) or "all" of labels.'),
  /** Items without tags. With labels, items with those tags or without any. */
  unlabeled: z.boolean().optional().describe("True for only the items without tags (with labels: items with those tags or without any). False is no filter: for items that have a tag, use where: tag is not empty."),
  /** Full-text over title and description, or an item's own id ("SHOP-14", "#1207", "acme/shop#12"). */
  text: z.string().optional(),
  /** Direct children. */
  parentId: z.string().optional(),
  /** Neighborhood traversal. */
  around: z
    .strictObject({
      id: z.string().min(1),
      depth: z.literal([1, 2, 3]),
      links: z.array(edgeTypeSchema).optional(),
    })
    .optional(),
  updatedSince: timestamp.optional(),
  /** Overlay open drafts (ghost changes, draft items). */
  includeDrafts: z.boolean().optional(),
  /** Only items an open draft changes or creates. */
  drafted: z.boolean().optional(),
  /** Only planned items: a start or end date of their own, or a sprint that has dates. */
  planned: z.boolean().optional().describe("Only items with a start or end date, or in a sprint that has dates."),
  /**
   * True: only items a duplicate scan found possible duplicates for that I haven't decided on, as
   * their details suggest. False: only the items without. The Filter menu's Possible duplicates.
   */
  duplicates: z
    .boolean()
    .optional()
    .describe("True for only the items that a duplicate scan found possible duplicates for, not decided yet; false for only the items without. Leave it out for both."),
  /** Default 500. */
  limit: z.number().int().min(1).max(10_000).optional(),
  /** Exceptions: items that show whatever the filters above say (PLAN.md M21). */
  also: alsoSchema.optional(),
});

export const querySchema = flatQuerySchema.extend({
  /**
   * What the flat fields can't say: `or` between fields, `not`, brackets (PLAN.md M22). It counts
   * together with the flat fields: an item passes both. The query line writes it.
   */
  where: whereSchema
    .refine((where) => conditionsOf(where).length <= WHERE_MAX_CONDITIONS && whereDepth(where) <= WHERE_MAX_DEPTH, {
      message: `A query takes at most ${WHERE_MAX_CONDITIONS} conditions, with and, or and not at most ${WHERE_MAX_DEPTH} deep. Make it simpler.`,
    })
    .optional(),
});
export type Query = z.infer<typeof querySchema>;


export const planZoomSchema = z.enum(["week", "month", "quarter"]);
export type PlanZoom = z.infer<typeof planZoomSchema>;

/** The board's lanes. Lanes by tool, project and parent were taken out on 2026-11-26; an old link opens without lanes. */
export const boardGroupBySchema = z.enum(["none", "assignee", "priority"]);
export type GroupBy = z.infer<typeof boardGroupBySchema>;

/** The selected item, whose details are open beside the view. */
const focusSchema = z.string().optional();

export const viewSpecSchema = z.discriminatedUnion("view", [
  z.strictObject({
    view: z.literal("graph"),
    query: querySchema,
    /** The selected item: its details are open, and the tree is opened down to it. */
    focus: focusSchema,
  }),
  z.strictObject({
    view: z.literal("board"),
    query: querySchema,
    focus: focusSchema,
    groupBy: boardGroupBySchema.optional(),
    /** To do, In progress and Done even when one board is in view, which otherwise keeps its own columns. */
    statusColumns: z.boolean().optional(),
    /** Each card on its own, instead of stacked under its parent in its column. */
    unstacked: z.boolean().optional(),
  }),
  z.strictObject({
    view: z.literal("list"),
    query: querySchema,
    focus: focusSchema,
    columns: z.array(z.string()).optional(),
    sort: z.array(z.strictObject({ field: z.string(), dir: z.enum(["asc", "desc"]) })).optional(),
    groupBy: z.string().optional(),
  }),
  // Planning (PLAN.md M20): the tree as an outline with bars on a time axis. Each switch is named for
  // what isn't the first look, since a view's address leaves out what's false.
  z.strictObject({
    view: z.literal("plan"),
    query: querySchema,
    /** The selected item: its details are open, and the outline is opened down to its bar. */
    focus: focusSchema,
    /** How much time a screen holds. "month" when left out. */
    zoom: planZoomSchema.optional(),
    /** The chain of blocking links that decides the last end date stands out. */
    criticalPath: z.boolean().optional(),
    /** The sprints' bands are off. */
    hideSprints: z.boolean().optional(),
    /** Every row shows, also the items without dates or a sprint with dates. */
    allItems: z.boolean().optional(),
  }),
]);
export type ViewSpec = z.infer<typeof viewSpecSchema>;
