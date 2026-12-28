/**
 * The database (PLAN.md section 7).
 *
 * Snapshot tables (work_items, work_item_versions, relations) are written only by
 * the worker's sync jobs and the re-sync after an apply, and emptied whole only by
 * Settings' Reset (reset.ts). Every change starts as a row in drafts (CLAUDE.md,
 * hard rule 4).
 *
 * There are few foreign keys on snapshot tables on purpose: a sync can see a child
 * before its parent, or an assignee before the people table is refreshed.
 */
import type { BoardConfig, PairScope, ChangedBy, ChatMessage, McpCallBy, CopiedFolder, DraftOp, JobOutcome, Kind, MemoryChangeStatus, MemoryName, MemoryOp, Source, SprintState, ItemStatus, SettingsProposalLine, SettingsProposalStatus, SkillChangeStatus, SkillOp, TerminalItem, TerminalProposalStatus, TerminalMcp, TerminalProfile, TerminalSecret, TerminalStage, TerminalState, ToolFieldOption, ToolFieldType, ToolFieldValue, VersionJob, WorkflowState } from "@planner/core";
import { sql } from "drizzle-orm";
import { toolOrder } from "./tool-order";
import {
  boolean,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  vector,
  check,
} from "drizzle-orm/pg-core";

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

/** Bytes, as Postgres' bytea, read as a plain Uint8Array. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (value) => new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
});

/**
 * Qwen3-Embedding 0.6B gives vectors of up to 1024 dimensions. Another model's are fitted to
 * this width before they're kept (`fitEmbedding` in core). See docs/notes/embeddings.md.
 */
export const EMBEDDING_DIMENSIONS = 1024;

// ---------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------

export const workItems = pgTable(
  "work_items",
  {
    id: text("id").primaryKey(),
    source: text("source").$type<Source>().notNull(),
    /** The connection it's read from, by its name in settings.jsonc (PLAN.md M40). `source` is that connection's tool. */
    connection: text("connection").notNull(),
    project: text("project").notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    kind: text("kind").$type<Kind>().notNull(),
    /** The tool's own type name: "Story", "User Story". */
    type: text("type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status").$type<ItemStatus>().notNull(),
    /** The tool's own state name: "In Review", "Active". */
    state: text("state").notNull(),
    parentId: text("parent_id"),
    assigneeId: text("assignee_id"),
    priority: smallint("priority").$type<1 | 2 | 3 | 4>(),
    sprintId: text("sprint_id"),
    rank: text("rank"),
    labels: text("labels").array().notNull().default(sql`'{}'::text[]`),
    points: doublePrecision("points"),
    remainingHours: doublePrecision("remaining_hours"),
    /** Planning dates as calendar days, "2026-11-19" (PLAN.md M20). Written by the sync like every column here. */
    startDate: date("start_date"),
    endDate: date("end_date"),
    createdAt: timestamptz("created_at").notNull(),
    updatedAt: timestamptz("updated_at").notNull(),
    revision: text("revision").notNull(),
    /**
     * The tool's own fields' values by key (PLAN.md M35, core's WorkItem.fields), written by the
     * sync like every column here; null until the project's fields are read. Not in a view's
     * columns (mapping.ts's ItemRow): the details read it.
     */
    fields: jsonb("fields").$type<Record<string, ToolFieldValue>>(),
    raw: jsonb("raw"),
    syncedAt: timestamptz("synced_at").notNull().defaultNow(),
    removedAt: timestamptz("removed_at"),
    /** Full-text over title and description. English stemming also leaves other languages searchable by exact word. */
    search: tsvector("search").generatedAlwaysAs(
      sql`setweight(to_tsvector('english', "title"), 'A') || setweight(to_tsvector('english', coalesce("description", '')), 'B')`,
    ),
    /**
     * The rank as text that sorts in the tool's order byte by byte (COLLATE "C"): Azure DevOps'
     * numeric ranks zero-padded, Jira's LexoRank as it is, "~" (after both) without one. The
     * graph's order, as compareItems in packages/core: tool, rank, priority, title.
     */
    rankKey: text("rank_key").generatedAlwaysAs(
      sql`coalesce(CASE WHEN "rank" ~ '^[0-9]{1,20}([.][0-9]+)?$' THEN lpad(split_part("rank", '.', 1), 20, '0') || '.' || split_part("rank", '.', 2) ELSE "rank" END, '~')`,
    ),
    /*
     * The graph's tree (PLAN.md milestone 9), kept by triggers whenever an item is written
     * (migration 0009, work_items_tree_refresh), so the api can serve one branch at a time.
     * Removed items are outside the tree: no tree parent, an empty path, no top.
     */
    /** The parent in the graph: a stored, live parent; "group:jira:bug" for items without a parent that aren't epics; null for top-level cards. */
    treeParent: text("tree_parent"),
    /** Ancestors in the graph, top first, the group included: the tree parent is the last. */
    path: text("path").array().notNull().default(sql`'{}'::text[]`),
    /** The top-level card it sits under: path[1], or itself at the top. */
    topId: text("top_id"),
    /*
     * Where the item's card sits on the board (PLAN.md milestone 11): its first placement by
     * board (source, name, id), as buildBoard picks it. Kept by triggers on placements and boards
     * (migration 0010, work_items_card_refresh), so the api can serve one cell at a time. Null
     * when the item is on no board.
     */
    boardId: text("board_id"),
    /** The native column on that board. */
    boardColumn: text("board_column"),
  },
  (t) => [
    index("work_items_search_idx").using("gin", t.search),
    // Words inside titles, as in "northgate" for "NorthGateDock" (titleMatch in query.ts). pg_trgm, migration 0014.
    index("work_items_title_trgm_idx").using("gin", t.title.op("gin_trgm_ops")),
    // One level of the graph in order, a page at a time, and its cards' child counts (index only).
    index("work_items_tree_idx")
      .on(
        t.treeParent,
        toolOrder(t.source),
        sql`(${t.rankKey} COLLATE "C")`,
        sql`coalesce(${t.priority}, 5)`,
        sql`(${t.title} COLLATE "C")`,
        sql`(${t.id} COLLATE "C")`,
        t.status,
        t.type,
      )
      .where(sql`${t.status} <> 'removed'`),
    // Matches below an item or group, for filters in the graph.
    index("work_items_path_idx").using("gin", t.path),
    // Looking an item up by its key ("SHOP-14"), as idMatch in query.ts does.
    index("work_items_external_id_idx").on(sql`lower(${t.externalId})`),
    index("work_items_source_project_idx").on(t.source, t.project),
    // A connection's project, as the sync reads and settles it.
    index("work_items_connection_project_idx").on(t.connection, t.project),
    index("work_items_parent_idx").on(t.parentId),
    index("work_items_assignee_idx").on(t.assigneeId),
    index("work_items_sprint_idx").on(t.sprintId),
    // The tag filter: any of (&&) and all of (@>) some tags (labelsFilter in query.ts; PLAN.md M17).
    index("work_items_labels_idx").using("gin", t.labels),
    index("work_items_status_idx").on(t.status),
    index("work_items_updated_idx").on(t.updatedAt),
    // One board column's cards in order, a page at a time, and the board's column totals (index only).
    index("work_items_card_idx")
      .on(
        t.boardId,
        t.boardColumn,
        toolOrder(t.source),
        sql`(${t.rankKey} COLLATE "C")`,
        sql`coalesce(${t.priority}, 5)`,
        sql`(${t.title} COLLATE "C")`,
        sql`(${t.id} COLLATE "C")`,
      )
      .where(sql`${t.status} <> 'removed' AND ${t.boardId} IS NOT NULL`),
    // The board's lanes by assignee, a page at a time, counted from the index alone: with the card's board and column, so cards in a
    // column their board doesn't have can be left out. The one by parent was made for lanes by parent, gone since 2026-11-26, and
    // stays: as the smallest index of the cards it carries the board's column totals and its counts under a filter, and the stacks
    // read a parent's hidden children by it (measured 2026-12-23: docs/notes/board-list-scale.md, "The index by parent").
    index("work_items_card_parent_idx").on(t.treeParent, t.boardId, t.boardColumn).where(sql`${t.status} <> 'removed' AND ${t.boardId} IS NOT NULL`),
    index("work_items_card_assignee_idx").on(t.assigneeId, t.boardId, t.boardColumn).where(sql`${t.status} <> 'removed' AND ${t.boardId} IS NOT NULL`),
    // How many items of a view are on no board, without reading the table.
    index("work_items_unplaced_idx").on(t.kind).where(sql`${t.status} <> 'removed' AND ${t.boardId} IS NULL`),
    // The board's stacks bring in items on no board, in the first column of their status: one status's cards in order, a page at a time.
    index("work_items_loose_card_idx")
      .on(
        t.status,
        toolOrder(t.source),
        sql`(${t.rankKey} COLLATE "C")`,
        sql`coalesce(${t.priority}, 5)`,
        sql`(${t.title} COLLATE "C")`,
        sql`(${t.id} COLLATE "C")`,
      )
      .where(sql`${t.status} <> 'removed' AND ${t.boardId} IS NULL`),
    // The list sorted by title or by when items were created, a page at a time.
    index("work_items_title_sort_idx").on(sql`(lower(${t.title}) COLLATE "C")`).where(sql`${t.status} <> 'removed'`),
    index("work_items_created_idx").on(t.createdAt),
    // The list grouped by parent: each parent's most recently changed child, from the index alone.
    index("work_items_parent_updated_idx").on(t.parentId, t.updatedAt).where(sql`${t.status} <> 'removed'`),
  ],
);

export const workItemVersions = pgTable(
  "work_item_versions",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "cascade" }),
    revision: text("revision").notNull(),
    data: jsonb("data").notNull(),
    validFrom: timestamptz("valid_from").notNull(),
    /** Which job stored it: the sync of changes, the full sync, or the read after an apply. Null before the app kept that. */
    syncedBy: text("synced_by").$type<VersionJob>(),
    /** Who made the change in the tool, when the tool says (Azure DevOps' System.ChangedBy). */
    changedBy: jsonb("changed_by").$type<ChangedBy>(),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.revision] }),
    // Activity reads the newest versions of all items (activity.ts).
    index("work_item_versions_valid_from_idx").on(t.validFrom),
  ],
);

/** Links from the tools, and (with source_system = 'app') links that only this app stores. */
const linkColumns = () => ({
  id: text("id").primaryKey(),
  fromId: text("from_id").notNull(),
  /** An item id, or a URL when type is "link". */
  toId: text("to_id").notNull(),
  type: text("type").notNull(),
  sourceSystem: text("source_system").notNull(),
  rawType: text("raw_type").notNull(),
  linkId: text("link_id"),
  comment: text("comment"),
  syncedAt: timestamptz("synced_at").notNull().defaultNow(),
});

export const relations = pgTable("relations", linkColumns(), (t) => [
  index("relations_from_idx").on(t.fromId),
  index("relations_to_idx").on(t.toId),
]);

export const localLinks = pgTable("local_links", linkColumns(), (t) => [
  index("local_links_from_idx").on(t.fromId),
  index("local_links_to_idx").on(t.toId),
  check("local_links_source_system_check", sql`${t.sourceSystem} = 'app'`),
]);

/**
 * Each item's discussion, as the tool has it (PLAN.md section 15, "Discussion"). Written only
 * by the sync and by the re-read after posting a comment, like the other snapshot tables
 * (CLAUDE.md, hard rule 4): a synced item that carries its comments replaces what's here.
 */
export const workItemComments = pgTable(
  "work_item_comments",
  {
    /** The item's id and the tool's comment id: ado:azureDevOps/1207/45, jira:work/SHOP-14/10001. */
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "cascade" }),
    authorId: text("author_id"),
    authorName: text("author_name"),
    /** Markdown, converted from the tool's own format. */
    body: text("body").notNull(),
    createdAt: timestamptz("created_at").notNull(),
    updatedAt: timestamptz("updated_at"),
    syncedAt: timestamptz("synced_at").notNull().defaultNow(),
  },
  (t) => [index("work_item_comments_item_idx").on(t.itemId, t.createdAt)],
);

/**
 * The files attached to each item, as the tool has them (PLAN.md section 15, "Attachments"). A
 * snapshot table: written only by the sync and by the re-read after attaching a file (CLAUDE.md,
 * hard rule 4). A synced item that carries its attachments replaces what's here.
 */
export const workItemAttachments = pgTable(
  "work_item_attachments",
  {
    /** The item's id and the tool's id for the file: ado:azureDevOps/1207/<guid>, jira:work/SHOP-14/10000. */
    id: text("id").primaryKey(),
    itemId: text("item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    size: doublePrecision("size"),
    mimeType: text("mime_type"),
    /** Where it opens in the tool. */
    url: text("url").notNull(),
    authorId: text("author_id"),
    authorName: text("author_name"),
    createdAt: timestamptz("created_at"),
    syncedAt: timestamptz("synced_at").notNull().defaultNow(),
  },
  (t) => [index("work_item_attachments_item_idx").on(t.itemId)],
);

/**
 * Files I added here that wait to go to their tool: uploaded first, then named by a draft (a new
 * item's create draft, or an add-attachment change), and sent when that draft is applied. Not
 * synced data: the apply path deletes a file once its tool has it, and files no waiting draft
 * names are cleared away after a day (pruneAttachmentFiles).
 */
export const attachmentFiles = pgTable(
  "attachment_files",
  {
    /** att_… */
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: doublePrecision("size").notNull(),
    content: bytea("content").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [index("attachment_files_created_idx").on(t.createdAt)],
);

export const people = pgTable("people", {
  /** Lowercased email when known. */
  id: text("id").primaryKey(),
  name: text("name").notNull(),
});

/**
 * What each connection knows a person by (PLAN.md M40): Jira's account id, Azure DevOps's unique
 * name, GitHub's login. A row for each connection the sync saw them in; only there can they be
 * assigned.
 */
export const personAccounts = pgTable(
  "person_accounts",
  {
    personId: text("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    /** The connection that knows them by this account, by its name. */
    connection: text("connection").notNull(),
    source: text("source").$type<Source>().notNull(),
    account: text("account").notNull(),
  },
  (t) => [primaryKey({ columns: [t.personId, t.connection] })],
);

export const sprints = pgTable("sprints", {
  id: text("id").primaryKey(),
  source: text("source").$type<Source>().notNull(),
  /** The connection it's read from (PLAN.md M40). */
  connection: text("connection").notNull(),
  name: text("name").notNull(),
  start: timestamptz("start"),
  end: timestamptz("end"),
  /** One set for both tools. normalizeSprintState turns each tool's own word into this. */
  state: text("state").$type<SprintState>(),
});

export const boards = pgTable("boards", {
  id: text("id").primaryKey(),
  source: text("source").$type<Source>().notNull(),
  /** The connection it's read from (PLAN.md M40). */
  connection: text("connection").notNull(),
  name: text("name").notNull(),
  /** Columns with states, Azure DevOps field names. */
  config: jsonb("config").$type<BoardConfig>().notNull(),
});

/**
 * Issue types and work item types per project, with their workflow states. Refreshed
 * by sync.full. Drafts and /api/meta use these, so a proposed state is a real one.
 */
export const workItemTypes = pgTable(
  "work_item_types",
  {
    source: text("source").$type<Source>().notNull(),
    /** The connection it's read from, by its name in settings.jsonc (PLAN.md M40). `source` is that connection's tool. */
    connection: text("connection").notNull(),
    project: text("project").notNull(),
    /** The tool's own name: "Story", "User Story". */
    name: text("name").notNull(),
    kind: text("kind").$type<Kind>().notNull(),
    states: jsonb("states").$type<WorkflowState[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.connection, t.project, t.name] })],
);

/**
 * Each project's own fields per work item type, beyond sluis's twelve (PLAN.md M35, "The
 * catalog"; core's tool-fields.ts): a Jira type's create screen, an Azure DevOps type's fields.
 * Refreshed by sync.full with the types: a project read whole replaces its rows, so a field gone
 * from its tool leaves the table. Only the sync writes it.
 */
export const toolFields = pgTable(
  "tool_fields",
  {
    source: text("source").$type<Source>().notNull(),
    /** The connection it's read from, by its name in settings.jsonc (PLAN.md M40). `source` is that connection's tool. */
    connection: text("connection").notNull(),
    project: text("project").notNull(),
    /** The work item type's own name, as in work_item_types. */
    type: text("type").notNull(),
    /** The tool's own id: customfield_10001, Custom.Team. */
    fieldId: text("field_id").notNull(),
    name: text("name").notNull(),
    fieldType: text("field_type").$type<ToolFieldType>().notNull(),
    /** What the tool calls its type, as it says it. */
    toolType: text("tool_type").notNull(),
    /** The values it offers, in the tool's order; null when it gives none. */
    options: jsonb("options").$type<ToolFieldOption[]>(),
    writable: boolean("writable").notNull(),
    required: boolean("required").notNull(),
  },
  (t) => [primaryKey({ columns: [t.connection, t.project, t.type, t.fieldId] })],
);

export const placements = pgTable(
  "placements",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "cascade" }),
    boardId: text("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    column: text("column").notNull(),
  },
  // By board: placements.rebuild writes one board at a time.
  (t) => [primaryKey({ columns: [t.itemId, t.boardId] }), index("placements_board_idx").on(t.boardId)],
);

/**
 * The tags in use (PLAN.md M17): each tag of a project, on how many items, and its color on the
 * boards. Rebuilt whole by the worker after every sync that changed something (rebuildTags in
 * tags.ts), from work_items and boards; nothing else writes it.
 */
export const tags = pgTable(
  "tags",
  {
    source: text("source").$type<Source>().notNull(),
    /** The connection it's read from, by its name in settings.jsonc (PLAN.md M40). `source` is that connection's tool. */
    connection: text("connection").notNull(),
    project: text("project").notNull(),
    name: text("name").notNull(),
    /** Items that aren't removed. */
    items: integer("items").notNull(),
    /** Of those, to do or in progress. */
    openItems: integer("open_items").notNull(),
    /** The color most boards give it, as CSS colors; null without one. */
    background: text("background"),
    text: text("text"),
  },
  (t) => [primaryKey({ columns: [t.connection, t.project, t.name] })],
);

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export const draftBatches = pgTable("draft_batches", {
  id: text("id").primaryKey(),
  author: text("author").$type<"agent" | "me">().notNull(),
  threadId: text("thread_id"),
  summary: text("summary"),
  createdAt: timestamptz("created_at").notNull().defaultNow(),
});

export const drafts = pgTable(
  "drafts",
  {
    id: text("id").primaryKey(),
    batchId: text("batch_id")
      .notNull()
      .references(() => draftBatches.id),
    author: text("author").$type<"agent" | "me">().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    reason: text("reason").notNull(),
    op: jsonb("op").$type<DraftOp>().notNull(),
    baseRevision: text("base_revision"),
    state: text("state").$type<"open" | "applied" | "discarded" | "failed" | "out_of_date">().notNull().default("open"),
    error: text("error"),
    appliedChangeId: text("applied_change_id"),
  },
  (t) => [index("drafts_state_idx").on(t.state), index("drafts_batch_idx").on(t.batchId)],
);

export const appliedChanges = pgTable(
  "applied_changes",
  {
    id: text("id").primaryKey(),
    draftId: text("draft_id")
      .notNull()
      .references(() => drafts.id),
    at: timestamptz("at").notNull().defaultNow(),
    system: text("system").$type<Source | "app">().notNull(),
    itemId: text("item_id").notNull(),
    op: jsonb("op").$type<DraftOp>().notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    response: jsonb("response"),
  },
  (t) => [index("applied_changes_draft_idx").on(t.draftId), index("applied_changes_item_idx").on(t.itemId)],
);

// ---------------------------------------------------------------------------
// Duplicates, embeddings, sync, saved views
// ---------------------------------------------------------------------------

export const duplicateCandidates = pgTable(
  "duplicate_candidates",
  {
    pairId: text("pair_id").primaryKey(),
    aId: text("a_id").notNull(),
    bId: text("b_id").notNull(),
    /** How alike the titles are, 0 to 1, by their letters (pg_trgm's similarity). */
    score: doublePrecision("score").notNull(),
    /** How alike by meaning: 1 minus the cosine distance of their vectors, when both have one. */
    similarity: doublePrecision("similarity"),
    /** "between-tools", "between-connections", "same-tool" or "same-project" (core's PairScope). Null on a pair stored by a decision without a scan. */
    scope: text("scope").$type<PairScope>(),
    /** "confirmed" when the tool links the pair as duplicates. */
    status: text("status").$type<"candidate" | "confirmed">().notNull().default("candidate"),
    /** Null until the AI judge has looked at the pair. */
    verdict: text("verdict").$type<"duplicate" | "overlap" | "related" | "different">(),
    confidence: doublePrecision("confidence"),
    reason: text("reason"),
    /** What the judge read, hashed: a scan that finds the same pairs unchanged keeps their verdicts. */
    pairHash: text("pair_hash"),
    computedAt: timestamptz("computed_at").notNull().defaultNow(),
    /** Mine to make. Null until I decide. */
    decision: text("decision").$type<"same" | "different">(),
  },
  (t) => [
    index("duplicate_candidates_a_idx").on(t.aId),
    index("duplicate_candidates_b_idx").on(t.bId),
  ],
);

/**
 * When each item was last scanned for duplicates, by its own scan or the scan of every open item,
 * and how many pairs that scan kept (PLAN.md section 13): the details say "Scanned 3 min ago"
 * from it whichever scan it was, also when it found nothing. One row an item, each scan's own.
 */
export const itemScans = pgTable("item_scans", {
  itemId: text("item_id").primaryKey(),
  scannedAt: timestamptz("scanned_at").notNull(),
  found: integer("found").notNull(),
});

export const embeddings = pgTable(
  "embeddings",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => workItems.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    textHash: text("text_hash").notNull(),
    vector: vector("vector", { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
    /**
     * The item's revision and its parent's title when the text was last checked. While both
     * still match, the item isn't read again, so a run only touches what a sync changed.
     */
    itemRevision: text("item_revision"),
    parentTitle: text("parent_title"),
    /** When the vector was last made. Newer than the item's duplicate scan: look for its neighbours again. */
    embeddedAt: timestamptz("embedded_at").notNull().defaultNow(),
  },
  // No vector index: a scan compares the item with every vector, exactly, which takes about
  // 240 ms at 20,000 open items on PGlite (docs/notes/duplicate-scan.md) and misses nothing.
  (t) => [primaryKey({ columns: [t.itemId, t.model] })],
);

export const syncState = pgTable(
  "sync_state",
  {
    source: text("source").$type<Source>().notNull(),
    /** The connection it's read from, by its name in settings.jsonc (PLAN.md M40). `source` is that connection's tool. */
    connection: text("connection").notNull(),
    project: text("project").notNull(),
    cursor: text("cursor"),
    lastPollAt: timestamptz("last_poll_at"),
    lastFullAt: timestamptz("last_full_at"),
    lastError: text("last_error"),
  },
  (t) => [primaryKey({ columns: [t.connection, t.project] })],
);

/** The chat panel's conversations, as TanStack AI's chat keeps them. Written only from the web app. */
export const chatThreads = pgTable(
  "chat_threads",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    messages: jsonb("messages").$type<ChatMessage[]>().notNull(),
    createdAt: timestamptz("created_at").notNull(),
    updatedAt: timestamptz("updated_at").notNull(),
  },
  (t) => [index("chat_threads_updated_at_idx").on(t.updatedAt)],
);

/**
 * A change to a memory that the chat agent proposed with `remember` (PLAN.md M30): to a field's
 * memory, or to what the agent itself knows (`field` is then "knowledge"). It waits here, as it
 * was shown, until I save it or drop it in the app's own window; while I've switched asking off
 * it's kept as saved and not seen, so the page can say what the agent changed since I looked.
 * The memory itself is in memories.jsonc in the data folder (packages/memories), not in the
 * database: the table field_memories held the fields' until 0.64. Only
 * packages/db/src/memory-changes.ts reads or writes it.
 */
export const memoryChanges = pgTable(
  "memory_changes",
  {
    id: text("id").primaryKey(),
    field: text("field").$type<MemoryName>().notNull(),
    /** The change, with the entry it's about by its id and the words that entry had. */
    op: jsonb("op").$type<MemoryOp>().notNull(),
    /** What was there and what there would be, as it was when proposed. */
    was: text("was"),
    becomes: text("becomes"),
    reason: text("reason"),
    status: text("status").$type<MemoryChangeStatus>().notNull(),
    /** The conversation it was proposed in. */
    threadId: text("thread_id"),
    createdAt: timestamptz("created_at").notNull(),
    decidedAt: timestamptz("decided_at"),
    /** Null while it wants looking at: it waits, or it was saved without asking and I haven't said I saw it. */
    seenAt: timestamptz("seen_at"),
  },
  (t) => [index("memory_changes_seen_at_idx").on(t.seenAt, t.createdAt)],
);

/**
 * A change to a skill that the agent proposed with `propose_skill` (PLAN.md M29): a new one, or a
 * passage or the description of one there is. It waits here, as it was shown, until I save it or
 * drop it in the app's own window; while I've switched asking off it's kept as saved and not
 * seen. The skill itself is a folder in skills/ in the data folder (packages/skills). Only
 * packages/db/src/skills.ts reads or writes it.
 */
export const skillChanges = pgTable(
  "skill_changes",
  {
    id: text("id").primaryKey(),
    /** The skill's name, which is its folder's. */
    name: text("name").notNull(),
    op: jsonb("op").$type<SkillOp>().notNull(),
    reason: text("reason"),
    status: text("status").$type<SkillChangeStatus>().notNull(),
    /** The conversation it was proposed in. */
    threadId: text("thread_id"),
    createdAt: timestamptz("created_at").notNull(),
    decidedAt: timestamptz("decided_at"),
    /** Null while it wants looking at: it waits, or it was saved without asking and I haven't said I saw it. */
    seenAt: timestamptz("seen_at"),
  },
  (t) => [index("skill_changes_seen_at_idx").on(t.seenAt, t.createdAt)],
);

/** How often the agent was given a skill, by itself or because I named it, and when last: Settings, under AI, Skills shows it. Only packages/db/src/skills.ts reads or writes it. */
export const skillLoads = pgTable("skill_loads", {
  name: text("name").primaryKey(),
  loads: integer("loads").notNull(),
  loadedAt: timestamptz("loaded_at").notNull(),
});

/**
 * A terminal I started (PLAN.md M31): what the cluster doesn't keep about it. The item, the kind
 * as it was, the cluster by its context's name and the address it had, what was copied in, and
 * where it is in its life. Its secrets are here by name and never by value, and nothing of what
 * it shows is here. Only packages/db/src/terminals.ts reads or writes it.
 */
export const terminals = pgTable(
  "terminals",
  {
    /** Short, small letters and digits: the Job on the cluster is `sluis-<id>`. */
    id: text("id").primaryKey(),
    /** The item it was started on, as it was then. */
    item: jsonb("item").$type<TerminalItem>(),
    /** The kind it was started from, as it was then. */
    profile: jsonb("profile").$type<TerminalProfile>().notNull(),
    /** The secrets that went in: the kind's, less the ones I left out, and the ones I added to this start. */
    secrets: jsonb("secrets").$type<TerminalSecret[]>().notNull(),
    /** The MCP servers sluis passes through to it: the kind's, or what I chose for this start. */
    mcp: jsonb("mcp").$type<TerminalMcp>().notNull().default({}),
    context: text("context").notNull(),
    /** The cluster's address when it was started: its context is used for it only while it still has this one. */
    server: text("server").notNull(),
    namespace: text("namespace").notNull(),
    /** The pod's name on the cluster, once it has one. */
    pod: text("pod"),
    folders: jsonb("folders").$type<CopiedFolder[]>().notNull(),
    /** What went in, file by file: [path under /workspace, size, seconds of its last change, the start of its SHA-256]. For telling what's new and what changed. */
    manifest: jsonb("manifest").$type<[string, number, number, string?][]>(),
    /** The task's file as it was written, and what was cut from it. */
    task: text("task"),
    taskCut: jsonb("task_cut").$type<string[]>(),
    state: text("state").$type<TerminalState>().notNull(),
    stage: text("stage").$type<TerminalStage>(),
    said: text("said"),
    /** How long its container stays once it ended, in seconds. */
    keepSeconds: integer("keep_seconds").notNull(),
    startedAt: timestamptz("started_at").notNull(),
    endedAt: timestamptz("ended_at"),
    exitCode: integer("exit_code"),
    ranTooLong: boolean("ran_too_long").notNull().default(false),
    stopped: boolean("stopped").notNull().default(false),
    goneAt: timestamptz("gone_at"),
    /** When it last rang its bell or ended, and when I last looked: it wants me while the first is later. */
    rangAt: timestamptz("rang_at"),
    seenAt: timestamptz("seen_at"),
    /** Whether the cluster held it to its network when sluis tried. Null: not tried, or the image had nothing to try with. */
    networkHeld: boolean("network_held"),
  },
  (t) => [index("terminals_started_at_idx").on(t.startedAt)],
);

/**
 * The terminals the agent proposed (PLAN.md M31, "The agent proposes and starts nothing"): its
 * text, a kind by name and an item by id, never a folder or a secret. Written by the agent's
 * port, and decided on the public port by my Start or Don't start: nothing here starts one.
 */
export const terminalProposals = pgTable(
  "terminal_proposals",
  {
    id: text("id").primaryKey(),
    task: text("task").notNull(),
    kind: text("kind").notNull(),
    itemId: text("item_id"),
    status: text("status").$type<TerminalProposalStatus>().notNull(),
    /** The terminal my Start started from it. */
    terminalId: text("terminal_id"),
    /** The conversation it was proposed in. */
    threadId: text("thread_id"),
    createdAt: timestamptz("created_at").notNull(),
    decidedAt: timestamptz("decided_at"),
  },
  (t) => [index("terminal_proposals_status_idx").on(t.status, t.createdAt)],
);

/**
 * Changes to sluis's own settings the chat agent proposed (PLAN.md M33): each line with the value
 * in use when proposed and the one proposed, waiting for my Apply on the public port, which
 * writes them through the settings store as a change on the settings page does. Nothing here
 * changes a setting. Emptied with the conversations at a reset.
 */
export const settingsProposals = pgTable(
  "settings_proposals",
  {
    id: text("id").primaryKey(),
    lines: jsonb("lines").$type<SettingsProposalLine[]>().notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<SettingsProposalStatus>().notNull(),
    /** The conversation it was proposed in. */
    threadId: text("thread_id"),
    createdAt: timestamptz("created_at").notNull(),
    decidedAt: timestamptz("decided_at"),
  },
  (t) => [index("settings_proposals_status_idx").on(t.status, t.createdAt)],
);

/**
 * Whether a cluster holds a terminal to its network (PLAN.md M31, "Does the cluster hold the
 * network?"), by its context's name and the address it had: as the test container sluis starts on
 * my click in Settings found it, or a terminal once it was up, whichever was last. `held` is null
 * when the last test couldn't tell, and `said` then says why. Only packages/db/src/cluster-networks.ts
 * reads or writes it.
 */
export const clusterNetworks = pgTable(
  "cluster_networks",
  {
    context: text("context").notNull(),
    server: text("server").notNull(),
    held: boolean("held"),
    said: text("said"),
    by: text("by").$type<"test" | "terminal">().notNull(),
    at: timestamptz("at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.context, t.server] })],
);

// ---------------------------------------------------------------------------
// MCP servers
// ---------------------------------------------------------------------------

/**
 * The calls the chat's and the fields' agents made to an MCP server I added (PLAN.md M32, "And a
 * call is kept"): when, for which conversation or field's press, the server, the tool, what was
 * sent, how long it took and how much came back, or why it failed. Never what came back. A turn
 * goes on after its window closed, and its answer isn't kept then, so this is where I see what an
 * agent opened. Kept MCP_CALLS_KEPT_DAYS days: what's older is cleared away when a call is
 * written (mcp-calls.ts). A terminal's calls aren't here: its program isn't sluis's agent.
 */
export const mcpCalls = pgTable(
  "mcp_calls",
  {
    id: text("id").primaryKey(),
    at: timestamptz("at").notNull(),
    server: text("server").notNull(),
    tool: text("tool").notNull(),
    by: text("by").$type<McpCallBy>().notNull(),
    /** The conversation it was in, for the chat's. */
    threadId: text("thread_id"),
    /** The item and the field of a field's press. */
    itemId: text("item_id"),
    field: text("field"),
    /** What was sent, as JSON, cut to MCP_CALL_SENT_MAX characters. */
    sent: text("sent").notNull(),
    ms: integer("ms").notNull(),
    /** How many characters came back. Null when it failed. */
    answerChars: integer("answer_chars"),
    /** Why it failed, in words. Null when it didn't. */
    problem: text("problem"),
  },
  (t) => [index("mcp_calls_at_idx").on(t.at)],
);

// ---------------------------------------------------------------------------
// Settings and the jobs' runs
// ---------------------------------------------------------------------------

/**
 * What the database keeps beside settings.jsonc, by name (packages/db/src/settings.ts; PLAN.md
 * milestone 28): what sluis found in the tools ("mapping-found", "me-found", "model-efforts"),
 * which restricted settings I said yes to ("settings-confirmed"), and "settings-revision",
 * which counts the changes of the secrets and of what was found. The settings themselves are
 * the file's. Nothing secret: tokens are in app_secrets.
 */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamptz("updated_at").notNull().defaultNow(),
});

/**
 * What Settings keeps secret (PLAN.md milestone 24): the tools' tokens and the chat model's key,
 * each sealed with a key that isn't in the database (packages/db/src/secrets.ts), so a copy of
 * the database holds no token anyone can use. Only packages/db/src/settings.ts reads or writes it.
 */
export const appSecrets = pgTable("app_secrets", {
  /** The secret's name, as a setting names it: "jira.read", "chat.key", or one of my own (packages/core/src/secrets.ts). */
  name: text("name").primaryKey(),
  /** Which key sealed it: "settings", or "write" for a secret that's for changing, which only the public port's routes hold. */
  key: text("key").notNull(),
  /** AES-256-GCM: the nonce, and the sealed value with its tag, both in base64. */
  nonce: text("nonce").notNull(),
  sealed: text("sealed").notNull(),
  /** The day it runs out, as I gave it on Settings › Secrets (milestone 28). Null: I gave none. */
  expiresAt: date("expires_at"),
  updatedAt: timestamptz("updated_at").notNull().defaultNow(),
});

/**
 * Each run of a worker job, for the settings page: when it started and ended, how, and what it
 * did. The worker writes them and keeps the last few of each job (packages/db/src/jobs.ts).
 */
export const jobRuns = pgTable(
  "job_runs",
  {
    id: text("id").primaryKey(),
    queue: text("queue").notNull(),
    startedAt: timestamptz("started_at").notNull(),
    finishedAt: timestamptz("finished_at"),
    /** Null while it runs. */
    outcome: text("outcome").$type<JobOutcome>(),
    summary: text("summary"),
    problem: text("problem"),
  },
  (t) => [index("job_runs_queue_started_idx").on(t.queue, t.startedAt)],
);
