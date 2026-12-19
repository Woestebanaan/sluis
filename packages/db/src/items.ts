/** GET /api/items/:id: one item with its links, history, drafts and possible duplicates, or a draft item (readDraftItemDetail). */
import {
  createDraftFor,
  draftItemDetail,
  isTempId,
  isWaitingDraft,
  itemChanges,
  namedItemIds,
  overlayDrafts,
  pairScope,
  producedVersion,
  workItemSchema,
  type CandidateRef,
  type Draft,
  type ItemComment,
  type ItemDetail,
  type Relation,
  type WorkItem,
} from "@planner/core";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { readLookups, toChangeRow, toDraftRow, type Lookups } from "./activity";
import type { Db } from "./client";
import { rowToDraft, rowToItem } from "./mapping";
import { loadRelations, overlayContext, selectItems } from "./query";
import { readItemAttachments } from "./attachments";
import { readAppliedChange, readAppliedChangesFor } from "./drafts";
import { drafts, workItemComments, workItems, workItemVersions } from "./schema";
import { isSuggestion, readItemCandidates } from "./duplicate-store";
import { readToolFieldLabels } from "./sync";

async function readHistory(db: Db, itemId: string): Promise<ItemDetail["history"]> {
  const [rows, labels] = await Promise.all([db.select().from(workItemVersions).where(eq(workItemVersions.itemId, itemId)).orderBy(desc(workItemVersions.validFrom)), readToolFieldLabels(db)]);
  return rows.map((row, index) => {
    // A version stored in an older shape can't be compared, but it still happened.
    const current = workItemSchema.safeParse(row.data);
    const previousRow = rows[index + 1];
    const previous = previousRow ? workItemSchema.safeParse(previousRow.data) : undefined;
    return {
      revision: row.revision,
      at: row.validFrom.toISOString(),
      changes: current.success && previous?.success ? itemChanges(previous.data, current.data, labels) : [],
      ...(row.syncedBy ? { job: row.syncedBy } : {}),
      ...(row.changedBy ? { by: row.changedBy } : {}),
    };
  });
}

/** Changes made from this app that touched the item, with whether each can be reverted. */
async function readChanges(db: Db, itemId: string, item: WorkItem, names: Lookups): Promise<ItemDetail["changes"]> {
  const changes = await readAppliedChangesFor(db, itemId);
  const context = { items: new Map([[item.id, item]]), ...names };
  return changes.map((change) => {
    // A link from the other end leaves this item as it was, and so does a write the tool
    // didn't count as a new revision: neither produced a version of this item.
    const produced = producedVersion(change);
    return toChangeRow(change, context, produced?.itemId === itemId ? produced.revision : undefined);
  });
}

const WAITING_STATES = ["open", "failed"] as const;

/**
 * Drafts about this item, and the ones that wait to change its children: a draft that moves
 * another item under it, or one of its children out from under it. Those are the child's
 * drafts, but the details show them under Parent and children, and Apply there applies them.
 */
async function readDraftRows(db: Db, itemId: string, childIds: readonly string[]) {
  const setsParent = sql`${drafts.op} ->> 'kind' = 'update' AND ${drafts.op} -> 'fields' -> 'parentId' IS NOT NULL`;
  const rows = await db
    .select()
    .from(drafts)
    .where(
      or(
        sql`${drafts.op} ->> 'itemId' = ${itemId}`,
        sql`${drafts.op} -> 'relation' ->> 'from' = ${itemId}`,
        sql`${drafts.op} -> 'relation' ->> 'to' = ${itemId}`,
        and(inArray(drafts.state, WAITING_STATES), setsParent, sql`${drafts.op} -> 'fields' ->> 'parentId' = ${itemId}`),
        childIds.length > 0 ? and(inArray(drafts.state, WAITING_STATES), setsParent, inArray(sql`${drafts.op} ->> 'itemId'`, [...childIds])) : undefined,
      ),
    )
    .orderBy(desc(drafts.createdAt), desc(drafts.id));
  return rows.map(rowToDraft);
}

/** Items that waiting drafts name besides this one: children they move here, and the other end of links they add. */
function draftedEnds(itemId: string, list: readonly Draft[]): string[] {
  const ids = new Set<string>();
  for (const { op } of list.filter(isWaitingDraft)) {
    if (op.kind === "update" && op.itemId !== itemId) ids.add(op.itemId);
    if (op.kind === "add-link" || op.kind === "local-link") {
      ids.add(op.relation.from);
      // A web link's far end is an address.
      if (op.relation.type !== "link") ids.add(op.relation.to);
    }
  }
  ids.delete(itemId);
  return [...ids].filter((id) => !isTempId(id));
}

/** The item as its update drafts that wait would leave it, with the names views use. Undefined when none waits. */
async function draftedItem(db: Db, item: WorkItem, rows: ItemDetail["drafts"]): Promise<ItemDetail["drafted"]> {
  const waiting = rows.flatMap((row) =>
    isWaitingDraft(row) && row.op?.kind === "update" && row.op.itemId === item.id
      ? [{ id: row.id, batchId: "", author: row.author === "agent" ? ("agent" as const) : ("me" as const), createdAt: row.createdAt, reason: row.reason, op: row.op, state: "open" as const }]
      : [],
  );
  if (waiting.length === 0) return undefined;
  const context = await overlayContext(db, { items: [item], drafts: waiting });
  return overlayDrafts({ items: [item], relations: [] }, waiting, context).items.find((other) => other.id === item.id);
}

/** Null when no such item was ever synced. */
export async function readItemDetail(db: Db, itemId: string): Promise<ItemDetail | null> {
  const [row] = await selectItems(db).where(eq(workItems.id, itemId));
  if (!row) return null;
  const item = rowToItem(row);
  // These need only the item's id, so they go out together.
  const [relations, names, history, comments, attachments] = await Promise.all([
    loadRelations(db, [itemId]),
    readLookups(db),
    readHistory(db, itemId),
    readItemComments(db, itemId),
    readItemAttachments(db, itemId),
  ]);

  // Everything at the other end of a link. A "link" relation's far end is a URL, not an item.
  const ends = new Set<string>();
  if (item.parentId) ends.add(item.parentId);
  for (const relation of relations) {
    if (relation.type === "link") continue;
    ends.add(relation.from);
    ends.add(relation.to);
  }
  ends.delete(itemId);

  const linkedRows = await selectItems(db, { omitDescription: true }).where(
    or(eq(workItems.parentId, itemId), ends.size > 0 ? inArray(workItems.id, [...ends]) : undefined),
  );
  const linked = new Map(linkedRows.map(rowToItem).map((other) => [other.id, other]));
  const childIds = [...linked.values()].filter((other) => other.parentId === itemId).map((other) => other.id);

  const [draftRows, changes] = await Promise.all([readDraftRows(db, itemId, childIds), readChanges(db, itemId, item, names)]);
  const missing = async (ids: readonly string[]) => {
    const wanted = ids.filter((id) => id !== itemId && !linked.has(id));
    if (wanted.length === 0) return;
    for (const other of (await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, wanted))).map(rowToItem)) linked.set(other.id, other);
  };
  // The items drafts move here or link to come along like the tool's, so the details can show them.
  await missing(draftedEnds(itemId, draftRows));
  const candidates = await itemCandidates(db, item, relations, linked);

  // A child's draft names the child, with its title.
  const changed = new Set(draftRows.flatMap((draft) => (draft.op.kind === "update" ? [draft.op.itemId] : [])));
  const context = { items: new Map([item, ...[...linked.values()].filter((other) => changed.has(other.id))].map((other) => [other.id, other])), ...names };
  const draftList = draftRows.map((draft) => ({ ...toDraftRow(draft, context), op: draft.op, ...(draft.baseRevision ? { baseRevision: draft.baseRevision } : {}) }));
  const drafted = await draftedItem(db, item, draftList);
  // A drafted parent shows as the parent, so it comes along like the tool's.
  if (drafted?.parentId && drafted.parentId !== itemId) await missing([drafted.parentId]);
  return {
    item,
    relations,
    linked: [...linked.values()],
    history,
    drafts: draftList,
    ...(drafted ? { drafted } : {}),
    changes,
    candidates,
    comments,
    attachments,
  };
}

/** An item's discussion as the sync stored it, oldest first. `latest` keeps only that many of the newest. */
export async function readItemComments(db: Db, itemId: string, latest?: number): Promise<ItemComment[]> {
  const rows = await db
    .select()
    .from(workItemComments)
    .where(eq(workItemComments.itemId, itemId))
    .orderBy(latest === undefined ? asc(workItemComments.createdAt) : desc(workItemComments.createdAt), asc(workItemComments.id))
    .limit(latest ?? 10_000);
  const comments = rows.map(
    (row): ItemComment => ({
      id: row.id,
      itemId: row.itemId,
      ...(row.authorName ? { author: { name: row.authorName, ...(row.authorId ? { id: row.authorId } : {}) } } : {}),
      body: row.body,
      createdAt: row.createdAt.toISOString(),
      ...(row.updatedAt ? { updatedAt: row.updatedAt.toISOString() } : {}),
    }),
  );
  return latest === undefined ? comments : comments.reverse();
}

/**
 * A draft item's details, by its tempId: the item its create draft makes (core's
 * draftItemDetail), with the same names and state categories views use. Once its draft is
 * applied, the details of the item it became. Null when its draft was discarded or rewound,
 * or no draft creates an item with that id.
 */
export async function readDraftItemDetail(db: Db, tempId: string): Promise<ItemDetail | null> {
  const rows = await db
    .select()
    .from(drafts)
    .where(and(sql`${drafts.op} ->> 'kind' = 'create'`, sql`${drafts.op} ->> 'tempId' = ${tempId}`));
  const create = createDraftFor(tempId, rows.map(rowToDraft));
  if (!create) return null;
  if (!isWaitingDraft(create)) {
    const change = create.state === "applied" && create.appliedChangeId ? await readAppliedChange(db, create.appliedChangeId) : null;
    return change ? readItemDetail(db, change.itemId) : null;
  }
  return draftItemDetailOf(db, create);
}

/**
 * The details of the item a create draft makes. The draft needn't be stored: a field's agent is
 * pressed in the New item dialog before there is one (field-presses.ts).
 */
export async function draftItemDetailOf(db: Db, create: Draft): Promise<ItemDetail> {
  // No other draft can name a draft item, so its own draft and its parent are all there is.
  const named = namedItemIds(create.op).filter((id) => !isTempId(id));
  const syncedRows = named.length > 0 ? await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, named)) : [];
  const context = await overlayContext(db, { items: syncedRows.map(rowToItem), drafts: [create] });
  const parts = draftItemDetail(create, new Map(syncedRows.map(rowToItem).map((item) => [item.id, item])), context);
  return {
    item: parts.item,
    relations: [],
    linked: parts.linked,
    history: [],
    // With its op, which the details edit in place until it's applied.
    drafts: [{ ...toDraftRow(create, { items: parts.items, people: context.people, sprints: context.sprints }), op: create.op }],
    changes: [],
    candidates: [],
    comments: [],
    // Its files are in its create draft until it's in the tool.
    attachments: [],
  };
}

/**
 * The pairs this item is in that the app shows: what the tool links as duplicates or I
 * confirmed, suggestions waiting for me (the judge's duplicate and overlap verdicts, or titles
 * very alike before it has looked), what a scan found that the judge hasn't seen, and the rest
 * it judged, which the details keep folded away. Not the pairs I said aren't the same. The
 * other items join `linked`.
 */
async function itemCandidates(db: Db, item: WorkItem, relations: readonly Relation[], linked: Map<string, WorkItem>): Promise<CandidateRef[]> {
  const rows = await readItemCandidates(db, item.id);
  const shown = rows.filter((row) => row.decision !== "different");
  const otherIds = shown.map((row) => (row.aId === item.id ? row.bId : row.aId)).filter((id) => !linked.has(id));
  if (otherIds.length > 0) {
    for (const other of (await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, otherIds))).map(rowToItem)) linked.set(other.id, other);
  }
  const refs: CandidateRef[] = [];
  for (const row of shown) {
    const other = linked.get(row.aId === item.id ? row.bId : row.aId);
    if (!other || other.status === "removed") continue;
    const confirmed = row.status === "confirmed" || row.decision === "same";
    const linkedByTool = relations.some((r) => r.type === "duplicates" && r.source.system !== "app" && (r.from === other.id || r.to === other.id));
    const unjudged = row.similarity !== null && row.similarity > row.score ? `Alike in meaning: ${Math.round(row.similarity * 100)}%` : `Titles alike: ${Math.round(row.score * 100)}%`;
    refs.push({
      id: row.pairId,
      aId: row.aId,
      bId: row.bId,
      score: row.score,
      reasons: row.reason ? [row.reason] : confirmed ? [linkedByTool ? "Linked as duplicates" : "Confirmed as the same work"] : [unjudged],
      status: confirmed ? "confirmed" : isSuggestion(row) ? "suggested" : row.verdict === null ? "unjudged" : "compared",
      scope: row.scope ?? pairScope(row.aId === item.id ? item : other, row.aId === item.id ? other : item),
      ...(row.similarity !== null ? { similarity: row.similarity } : {}),
      ...(row.verdict ? { verdict: row.verdict } : {}),
      ...(row.confidence !== null ? { confidence: row.confidence } : {}),
    });
  }
  return refs.sort((x, y) => (y.confidence ?? y.score) - (x.confidence ?? x.score));
}
