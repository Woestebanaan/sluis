/**
 * The drafts' side of the database (PLAN.md sections 9, 11 and 15): listing drafts with
 * their words and diffs, making drafts by hand or for the agent, editing them, and
 * reconciling open drafts with what the last sync found.
 *
 * Nothing here reaches a tool. Applying a draft is the apply path's job (apps/api/src/apply).
 */
import {
  withIds,
  baseRevisionFor,
  checkDrafts,
  displayId,
  draftLine,
  draftSubject,
  agentChangingFields,
  editedOp,
  editKeepsSubject,
  namedItemIds,
  planFieldEdit,
  reconcileDrafts,
  reconcileItemIds,
  systemOfItemId,
  systemOfOp,
  versionKey,
  withNewItemId,
  workItemSchema,
  type ActivityItem,
  type Draft,
  type DraftEdit,
  type DraftAuthor,
  type DraftEntry,
  type DraftFacts,
  type DraftList,
  type DraftOp,
  type DraftOpInput,
  type DraftProblem,
  type DraftState,
  type EditableFields,
  type EditDraftRequest,
  type FieldEditPlan,
  type FieldEditRequest,
  type ReconcileUpdate,
  type WorkItem,
} from "@planner/core";
import { and, asc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { readLookups } from "./activity";
import { storedAttachmentFileIds } from "./attachments";
import type { Db } from "./client";
import { idsNowIn } from "./ids";
import { readAllBoards } from "./apply-reads";
import { createBatch, insertDrafts, readDrafts } from "./drafts";
import { rowToDraft, rowToItem } from "./mapping";
import { loadRelations, selectItems } from "./query";
import { draftBatches, drafts, placements, workItems, workItemVersions } from "./schema";
import { readMeta } from "./meta";

// ---------------------------------------------------------------------------
// Drafts in words
// ---------------------------------------------------------------------------

async function readItemsById(db: Db, ids: Iterable<string>): Promise<Map<string, WorkItem>> {
  const list = [...new Set(ids)];
  if (list.length === 0) return new Map();
  const rows = await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, list));
  return new Map(rows.map(rowToItem).map((item) => [item.id, item]));
}

/** Drafts the way the panel shows them, and the items they name. */
export async function draftEntries(db: Db, list: readonly Draft[]): Promise<{ entries: DraftEntry[]; items: WorkItem[] }> {
  const items = await readItemsById(
    db,
    list.flatMap((draft) => namedItemIds(draft.op)),
  );
  const lookups = await readLookups(db);
  const context = { items, ...lookups };
  const ref = (id: string | null): ActivityItem | undefined => {
    const item = id ? items.get(id) : undefined;
    return item ? { id: item.id, system: item.source.system, displayId: displayId(item), title: item.title } : undefined;
  };

  const entries = list.map((draft): DraftEntry => {
    const subject = draftSubject(draft.op);
    const item = ref(subject);
    return {
      id: draft.id,
      batchId: draft.batchId,
      author: draft.author,
      createdAt: draft.createdAt,
      reason: draft.reason,
      state: draft.state,
      ...(draft.error ? { error: draft.error } : {}),
      op: draft.op,
      ...(draft.baseRevision ? { baseRevision: draft.baseRevision } : {}),
      summary: draftLine(draft, context),
      system: systemOfOp(draft.op),
      ...(item ? { item } : {}),
    };
  });
  return { entries, items: [...items.values()] };
}

export interface DraftFilter {
  /** Default: open and failed, the drafts that wait for me. */
  states?: DraftState[];
  /** Only one batch's drafts, in any state unless `states` says which. */
  batchId?: string;
}

/** GET /api/drafts: oldest first, the order they apply in. */
export async function listDrafts(db: Db, filter: DraftFilter = {}): Promise<DraftList> {
  const states = filter.states ?? (filter.batchId ? undefined : (["open", "failed"] as DraftState[]));
  const conditions: SQL[] = [];
  if (states) conditions.push(inArray(drafts.state, states));
  if (filter.batchId) conditions.push(eq(drafts.batchId, filter.batchId));
  const rows = await db
    .select()
    .from(drafts)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(drafts.createdAt), asc(drafts.id))
    .limit(1_000);
  const { entries, items } = await draftEntries(db, rows.map(rowToDraft));
  return { drafts: entries, items };
}

// ---------------------------------------------------------------------------
// Making and editing drafts
// ---------------------------------------------------------------------------

export interface Clock {
  now: () => Date;
  newId: (prefix: string) => string;
}

export type StoreResult<T> = { ok: true; value: T } | { ok: false; status: 400 | 404 | 409; error: string };

/**
 * The parent of each item from the parents these ops name up to the top, as the drafts that wait
 * would leave it: what checkDrafts looks for a loop in. A level at a time: a chain is a few long.
 */
async function parentsAbove(db: Db, ops: readonly DraftOp[]): Promise<Map<string, string | null>> {
  const parents = new Map<string, string | null>();
  let ids = ops.flatMap((op) => (op.kind === "update" && op.fields.parentId ? [op.fields.parentId] : []));
  if (ids.length === 0) return parents;
  const waiting = (
    await db
      .select()
      .from(drafts)
      .where(and(inArray(drafts.state, ["open", "failed"]), sql`${drafts.op} ->> 'kind' = 'update'`, sql`${drafts.op} -> 'fields' ? 'parentId'`))
      .orderBy(asc(drafts.createdAt), asc(drafts.id))
  ).map(rowToDraft);
  // Oldest first, so the newest draft's parent is the one that stays.
  const drafted = new Map(waiting.flatMap(({ op }) => (op.kind === "update" && op.fields.parentId !== undefined ? [[op.itemId, op.fields.parentId] as const] : [])));
  while (ids.length > 0) {
    const rows = await db.select({ id: workItems.id, parentId: workItems.parentId }).from(workItems).where(inArray(workItems.id, ids));
    for (const { id, parentId } of rows) {
      const draftedParent = drafted.get(id);
      // Null is a parent a draft takes away.
      parents.set(id, draftedParent === undefined ? parentId : draftedParent);
    }
    ids = [...new Set(rows.flatMap(({ id }) => parents.get(id) ?? []))].filter((id) => !parents.has(id));
  }
  return parents;
}

/** What the checks in checkDrafts need to know about the items and catalog the ops name. */
async function loadDraftFacts(db: Db, ops: readonly DraftOp[]): Promise<DraftFacts> {
  // An item a tool holds, whichever tool: not a draft's new item, nor an address.
  const ids = [...new Set(ops.flatMap((op) => namedItemIds(op)))].filter((id) => systemOfItemId(id) !== undefined);
  const fileIds = ops.flatMap((op) => (op.kind === "add-attachment" ? [op.file.id] : op.kind === "create" ? (op.attachments ?? []).map((file) => file.id) : []));
  const [items, meta, boards, files, parents] = await Promise.all([readItemsById(db, ids), readMeta(db), readAllBoards(db), storedAttachmentFileIds(db, fileIds), parentsAbove(db, ops)]);
  const [relations, placementRows] = await Promise.all([
    loadRelations(db, ids),
    ids.length > 0 ? db.select().from(placements).where(inArray(placements.itemId, ids)) : Promise.resolve([]),
  ]);
  return {
    items,
    relations,
    projects: meta.projects,
    boards,
    placements: placementRows.map((row) => ({
      itemId: row.itemId,
      boardId: row.boardId,
      column: row.column,
    })),
    people: new Map(meta.people.map((person) => [person.id, { name: person.name, tools: person.tools }])),
    sprints: new Map(meta.sprints.map((sprint) => [sprint.id, { source: sprint.source, name: sprint.name }])),
    parents,
    files,
  };
}

export interface NewDraft {
  /** A create's tempId is given here, from its draft's id (newItemId). */
  op: DraftOpInput;
  reason?: string | undefined;
  /** The revision the change was made against. Default: what the item is now. */
  baseRevision?: string | undefined;
}

export type SaveDraftsResult = { ok: true; batchId: string; drafts: Draft[] } | { ok: false; problems: DraftProblem[] };

/**
 * Checks drafts and stores them as one batch: one agent turn, or one thing I did. Nothing
 * is stored when any of them has a problem.
 */
export async function saveDrafts(
  db: Db,
  input: { author: DraftAuthor; drafts: readonly NewDraft[]; summary?: string | undefined; threadId?: string | undefined; batchId?: string | undefined },
  clock: Clock,
): Promise<SaveDraftsResult> {
  // Each new item goes by its own draft's id, so two batches' new items never share one.
  const ids = input.drafts.map(() => clock.newId("dft"));
  // An id written the short way, as before ids said their connection, means its item in whichever connection holds it.
  const named: string[] = [];
  for (const draft of input.drafts) withIds(draft.op, (id) => (named.push(id), id));
  const now = await idsNowIn(db, named);
  const written = input.drafts.map((draft, index) => withNewItemId(withIds(draft.op, now), ids[index]!));
  const facts = await loadDraftFacts(db, written);
  // A new item's project is one connection's: said with it from here on, where it's the only one of its tool with that key.
  const ops = written.map((op) => {
    if (op.kind !== "create" || op.target.connection !== undefined) return op;
    const keyed = facts.projects.filter((project) => project.source === op.target.system && project.key === op.target.project);
    return keyed.length === 1 && keyed[0] ? { ...op, target: { ...op.target, connection: keyed[0].connection } } : op;
  });
  const problems = checkDrafts(ops, facts);
  if (problems.length > 0) return { ok: false, problems };

  const at = clock.now();
  const existing = input.batchId ? await db.select({ id: draftBatches.id, author: draftBatches.author }).from(draftBatches).where(eq(draftBatches.id, input.batchId)) : [];
  const batchId = existing[0]?.id ?? input.batchId ?? clock.newId("bat");
  if (existing[0] && existing[0].author !== input.author) {
    return { ok: false, problems: [{ index: 0, message: `The batch ${batchId} belongs to someone else. Start a new one.` }] };
  }
  const list: Draft[] = input.drafts.map((draft, index) => {
    const op = ops[index]!;
    const baseRevision = draft.baseRevision ?? baseRevisionFor(op, facts);
    return {
      id: ids[index]!,
      batchId,
      author: input.author,
      createdAt: at.toISOString(),
      reason: draft.reason?.trim() ?? "",
      op,
      ...(baseRevision ? { baseRevision } : {}),
      state: "open",
    };
  });
  await db.transaction(async (tx) => {
    // "Unless it's there": an agent's turn can draft two new items in one step, and both calls
    // arrive before either has made the turn's batch. The second then adds to the first's.
    if (!existing[0]) await createBatch(tx, { id: batchId, author: input.author, createdAt: at, ...(input.summary ? { summary: input.summary } : {}), ...(input.threadId ? { threadId: input.threadId } : {}) }, { unlessThere: true });
    await insertDrafts(tx, list);
  });
  return { ok: true, batchId, drafts: list };
}

/**
 * PATCH /api/drafts/:id: changes what a draft does, or its reason. A draft that failed or
 * went out of date is open again afterwards, based on what the item is now, since I've
 * just looked at it again.
 */
export async function editDraft(db: Db, id: string, patch: EditDraftRequest): Promise<StoreResult<Draft>> {
  const [draft] = await readDrafts(db, [id]);
  if (!draft) return { ok: false, status: 404, error: `There's no draft ${id}.` };
  if (draft.state === "applied") return { ok: false, status: 409, error: "This draft was already applied. Revert the change, or make a new draft." };
  if (draft.state === "discarded") return { ok: false, status: 409, error: "This draft was discarded. Make a new one instead." };

  // A new item keeps the id it has, which views and links to it use.
  const op: DraftOp = !patch.op ? draft.op : patch.op.kind === "create" && draft.op.kind === "create" ? { ...patch.op, tempId: draft.op.tempId } : withNewItemId(patch.op, draft.id);
  const changed = patch.op ? editKeepsSubject(draft.op, op) : null;
  if (changed) return { ok: false, status: 400, error: changed };
  const reopen = draft.state === "failed" || draft.state === "out_of_date";
  // What the check and the base revision are read against, loaded once.
  const facts = patch.op || reopen ? await loadDraftFacts(db, [op]) : undefined;
  if (patch.op && facts) {
    const problems = checkDrafts([op], facts);
    if (problems.length > 0) return { ok: false, status: 400, error: problems.map((p) => p.message).join("\n") };
  }
  const baseRevision = reopen && facts ? baseRevisionFor(op, facts) : undefined;
  await db
    .update(drafts)
    .set({
      op,
      ...(patch.reason !== undefined ? { reason: patch.reason.trim() } : {}),
      ...(reopen ? { state: "open" as const, error: null } : {}),
      ...(baseRevision ? { baseRevision } : {}),
    })
    .where(eq(drafts.id, id));
  const [updated] = await readDrafts(db, [id]);
  return updated ? { ok: true, value: updated } : { ok: false, status: 404, error: `There's no draft ${id}.` };
}

/**
 * POST /internal/drafts/:id/edit: the agent's change to a draft that waits, mine or its own
 * (core's editedOp), checked like any edit (editDraft). The draft keeps its author.
 */
export async function editDraftWith(db: Db, id: string, change: DraftEdit): Promise<StoreResult<Draft>> {
  const [draft] = await readDrafts(db, [id]);
  if (!draft) return { ok: false, status: 404, error: `There's no draft ${id}. list_drafts names the drafts that wait.` };
  // Fields the agent filled in with what they already are change nothing (agentChangingFields).
  let edit = change;
  if (edit.fields && (draft.op.kind === "update" || draft.op.kind === "create")) {
    const current = draft.op.kind === "create" ? draft.op.fields : await toolItem(db, draft.op.itemId);
    if (current) edit = { ...edit, fields: agentChangingFields(edit.fields, current) };
    if (Object.keys(edit.fields ?? {}).length === 0 && !edit.remove?.length && edit.type === undefined && edit.reason === undefined) {
      return { ok: false, status: 400, error: "Every field in that change already has that value, so it changes nothing. Send only the fields to change." };
    }
  }
  const next = editedOp(draft.op, edit);
  if ("problem" in next) return { ok: false, status: 400, error: next.problem };
  return editDraft(db, id, { ...(next.op !== draft.op ? { op: next.op } : {}), ...(edit.reason !== undefined ? { reason: edit.reason } : {}) });
}

/** The item as its tool has it, to compare a change with. */
async function toolItem(db: Db, itemId: string): Promise<WorkItem | undefined> {
  const [row] = await selectItems(db).where(eq(workItems.id, itemId));
  return row ? rowToItem(row) : undefined;
}

/**
 * The agent's proposed changes without the fields it set to what the item already has, or to the
 * trimmed description it was given (agentChangingFields). An update left with nothing is refused
 * when it's checked, as changing nothing.
 */
export async function withoutAgentNoOps<T extends DraftOpInput>(db: Db, ops: readonly T[]): Promise<T[]> {
  const ids = [...new Set(ops.flatMap((op) => (op.kind === "update" ? [op.itemId] : [])))];
  if (ids.length === 0) return [...ops];
  const items = new Map((await selectItems(db).where(inArray(workItems.id, ids))).map((row) => [row.id, rowToItem(row)]));
  return ops.map((op) => {
    const item = op.kind === "update" ? items.get(op.itemId) : undefined;
    return op.kind === "update" && item ? { ...op, fields: agentChangingFields(op.fields, item) } : op;
  });
}

export interface FieldEditResult {
  /** The drafts this made or changed, as they are now. */
  drafts: Draft[];
  /** The drafts it discarded, with nothing left to change. */
  discarded: string[];
}

/** The update drafts that wait for an item, failed ones among them. */
const waitingUpdates = async (tx: Db, itemId: string) =>
  (
    await tx
      .select()
      .from(drafts)
      .where(and(inArray(drafts.state, ["open", "failed"]), sql`${drafts.op} ->> 'kind' = 'update'`, sql`${drafts.op} ->> 'itemId' = ${itemId}`))
  ).map(rowToDraft);

/** The drafts a field edit's plan would leave, as the checks read them. */
const plannedOps = (plan: FieldEditPlan, itemId: string) =>
  [...plan.updates.map(({ fields }) => fields), ...(plan.create ? [plan.create] : [])].map((fields): DraftOp => ({ kind: "update", itemId, fields }));

/**
 * What's wrong with an edit in an item's details, without storing it, or null: the plan and the
 * checks editItemFields runs. For a value a field's agent suggests (field-presses.ts), so what
 * I'm shown at the field is something Use can draft.
 */
export async function fieldEditProblem(db: Db, item: WorkItem, fields: EditableFields): Promise<string | null> {
  const ops = plannedOps(planFieldEdit(item, await waitingUpdates(db, item.id), { fields }), item.id);
  const problems = checkDrafts(ops, await loadDraftFacts(db, ops));
  return problems.length > 0 ? [...new Set(problems.map((problem) => problem.message))].join("\n") : null;
}

/**
 * What's wrong with a new item's draft as it would be stored, without storing it, or null: the
 * checks saveDrafts and editDraft run. For a value a field's agent suggests for an item that
 * isn't in a tool yet (field-presses.ts).
 */
export async function newItemProblem(db: Db, op: DraftOp): Promise<string | null> {
  const problems = checkDrafts([op], await loadDraftFacts(db, [op]));
  return problems.length > 0 ? [...new Set(problems.map((problem) => problem.message))].join("\n") : null;
}

/**
 * POST /api/items/:id/draft: an edit in an item's details, draft first (PLAN.md, M14). The
 * fields go into the drafts that wait for the item by core's rules (planFieldEdit): into
 * the draft that sets each one, or my draft for the item. Every resulting draft is checked
 * first, and nothing is stored when one has a problem. It changes drafts only.
 */
export async function editItemFields(db: Db, itemId: string, request: FieldEditRequest, clock: Clock): Promise<StoreResult<FieldEditResult>> {
  const [row] = await selectItems(db).where(eq(workItems.id, itemId));
  if (!row) return { ok: false, status: 404, error: `There's no item ${itemId}. A new item that's still a draft changes with its own draft.` };
  const item = rowToItem(row);
  if (item.status === "removed") return { ok: false, status: 409, error: `${displayId(item)} is gone from its tool, so there's nothing to change.` };

  const reason = request.reason?.trim();
  const at = clock.now();
  return db.transaction(async (tx): Promise<StoreResult<FieldEditResult>> => {
    // One edit of an item at a time: a second one waits here, then plans from what the first left.
    await tx.select({ id: workItems.id }).from(workItems).where(eq(workItems.id, itemId)).for("update");
    const waiting = await waitingUpdates(tx, itemId);
    const plan = planFieldEdit(item, waiting, request);
    const ops = plannedOps(plan, itemId);
    const facts = await loadDraftFacts(tx, ops);
    const problems = checkDrafts(ops, facts);
    if (problems.length > 0) return { ok: false, status: 400, error: [...new Set(problems.map((p) => p.message))].join("\n") };

    const byId = new Map(waiting.map((draft) => [draft.id, draft]));
    const changed: string[] = [];
    for (const { draftId, fields } of plan.updates) {
      const before = byId.get(draftId)!;
      const op: DraftOp = { kind: "update", itemId, fields };
      // A draft that failed is open again, based on what the item is now, as an edit of it does (editDraft).
      const reopen = before.state === "failed";
      const baseRevision = reopen ? baseRevisionFor(op, facts) : undefined;
      await tx
        .update(drafts)
        .set({
          op,
          ...(reason !== undefined && draftId === plan.mineId ? { reason } : {}),
          ...(reopen ? { state: "open" as const, error: null } : {}),
          ...(baseRevision ? { baseRevision } : {}),
        })
        .where(eq(drafts.id, draftId));
      changed.push(draftId);
    }
    if (plan.discards.length > 0) await tx.update(drafts).set({ state: "discarded" }).where(inArray(drafts.id, plan.discards));
    if (plan.create) {
      const draft: Draft = {
        id: clock.newId("dft"),
        batchId: clock.newId("bat"),
        author: "me",
        createdAt: at.toISOString(),
        reason: reason ?? "",
        op: { kind: "update", itemId, fields: plan.create },
        baseRevision: request.baseRevision ?? item.source.revision,
        state: "open",
      };
      await createBatch(tx, { id: draft.batchId, author: "me", createdAt: at });
      await insertDrafts(tx, [draft]);
      changed.push(draft.id);
    }
    return { ok: true, value: { drafts: changed.length > 0 ? await readDrafts(tx, changed) : [], discarded: plan.discards } };
  });
}

// ---------------------------------------------------------------------------
// Reconcile
// ---------------------------------------------------------------------------

/**
 * drafts.reconcile: after a sync, marks open drafts the tool already matches as applied,
 * and the ones it no longer fits as out of date (PLAN.md section 11). Returns what changed.
 */
export async function reconcileOpenDrafts(db: Db): Promise<ReconcileUpdate[]> {
  const waiting = (await db.select().from(drafts).where(inArray(drafts.state, ["open", "failed"]))).map(rowToDraft);
  if (waiting.length === 0) return [];
  const ids = reconcileItemIds(waiting);
  const items = new Map<string, WorkItem>();
  if (ids.length > 0) for (const row of await selectItems(db).where(inArray(workItems.id, ids))) items.set(row.id, rowToItem(row));
  const bases = waiting.flatMap((draft) => {
    const id = draft.op.kind === "update" || draft.op.kind === "move" ? draft.op.itemId : undefined;
    return id && draft.baseRevision ? [{ id, revision: draft.baseRevision }] : [];
  });
  const versionRows =
    bases.length === 0
      ? []
      : await db
          .select()
          .from(workItemVersions)
          .where(or(...bases.map((base) => and(eq(workItemVersions.itemId, base.id), eq(workItemVersions.revision, base.revision)))));
  const versions = new Map<string, WorkItem>();
  for (const row of versionRows) {
    const parsed = workItemSchema.safeParse(row.data);
    if (parsed.success) versions.set(versionKey(row.itemId, row.revision), parsed.data);
  }
  const relations = (await loadRelations(db, ids)).filter((relation) => relation.source.system !== "app");
  const placementRows = ids.length > 0 ? await db.select().from(placements).where(inArray(placements.itemId, ids)) : [];

  const updates = reconcileDrafts(waiting, {
    items,
    relations,
    placements: placementRows.map((row) => ({ itemId: row.itemId, boardId: row.boardId, column: row.column })),
    versions,
  });
  for (const update of updates) {
    // Only if it still waits: an apply may have got there first.
    await db
      .update(drafts)
      .set({ state: update.state, error: update.note })
      .where(and(eq(drafts.id, update.draftId), inArray(drafts.state, ["open", "failed"]), isNull(drafts.appliedChangeId)));
  }
  return updates;
}
