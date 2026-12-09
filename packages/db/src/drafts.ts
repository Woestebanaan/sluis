/**
 * The rows behind a change (PLAN.md sections 10 and 11): drafts and their batches, applied
 * changes, and the app's own links and duplicate decisions. Every change starts as a row in
 * drafts (CLAUDE.md, hard rule 4); this is where the apply path records what happened to it.
 *
 * What a draft means (listing, checking, editing, reconciling) is draft-store.ts. What the
 * apply path reads of the snapshot is apply-reads.ts.
 */
import {
  DUPLICATE_PAIR_SEPARATOR,
  draftOpSchema,
  normalizeRelation,
  sourceSchema,
  workItemSchema,
  type AppliedChange,
  type AppliedState,
  type Draft,
  type DraftAuthor,
  type Relation,
} from "@planner/core";
import { asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { Db } from "./client";
import { linkRowId, relationToRow, rowToDraft, rowToRelation,
} from "./mapping";
import { appliedChanges,  draftBatches, drafts, duplicateCandidates, localLinks,
} from "./schema";

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

/** `unlessThere`: a batch with this id may be there already, and then stays as it is. */
export async function createBatch(
  db: Db,
  batch: { id: string; author: DraftAuthor; summary?: string; threadId?: string; createdAt: Date },
  options: { unlessThere?: boolean } = {},
): Promise<void> {
  const insert = db.insert(draftBatches).values({
    id: batch.id,
    author: batch.author,
    summary: batch.summary ?? null,
    threadId: batch.threadId ?? null,
    createdAt: batch.createdAt,
  });
  await (options.unlessThere ? insert.onConflictDoNothing({ target: draftBatches.id }) : insert);
}

export async function insertDrafts(db: Db, list: readonly Draft[]): Promise<void> {
  if (list.length === 0) return;
  await db.insert(drafts).values(
    list.map((draft) => ({
      id: draft.id,
      batchId: draft.batchId,
      author: draft.author,
      createdAt: new Date(draft.createdAt),
      reason: draft.reason,
      op: draft.op,
      baseRevision: draft.baseRevision ?? null,
      state: draft.state,
      error: draft.error ?? null,
      appliedChangeId: draft.appliedChangeId ?? null,
    })),
  );
}

/** In the order they were created, which is the order they apply in. */
export async function readDrafts(db: Db, ids: readonly string[]): Promise<Draft[]> {
  if (ids.length === 0) return [];
  const rows = await db.select().from(drafts).where(inArray(drafts.id, [...ids])).orderBy(asc(drafts.createdAt), asc(drafts.id));
  return rows.map(rowToDraft);
}

export async function readBatchDrafts(db: Db, batchId: string): Promise<Draft[]> {
  const rows = await db.select().from(drafts).where(eq(drafts.batchId, batchId)).orderBy(asc(drafts.createdAt), asc(drafts.id));
  return rows.map(rowToDraft);
}

export interface DraftPatch {
  state?: Draft["state"];
  /** Null clears it. */
  error?: string | null;
  appliedChangeId?: string;
  baseRevision?: string;
  op?: Draft["op"];
}

export async function updateDraft(db: Db, id: string, patch: DraftPatch): Promise<void> {
  if (patch.op) draftOpSchema.parse(patch.op);
  await db
    .update(drafts)
    .set({
      ...(patch.state ? { state: patch.state } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
      ...(patch.appliedChangeId ? { appliedChangeId: patch.appliedChangeId } : {}),
      ...(patch.baseRevision ? { baseRevision: patch.baseRevision } : {}),
      ...(patch.op ? { op: patch.op } : {}),
    })
    .where(eq(drafts.id, id));
}

// ---------------------------------------------------------------------------
// Applied changes: the audit trail
// ---------------------------------------------------------------------------

export interface StoredChange extends AppliedChange {
  at: string;
}

export async function insertAppliedChange(db: Db, change: AppliedChange & { at: Date; response: unknown }): Promise<void> {
  await db.insert(appliedChanges).values({
    id: change.id,
    draftId: change.draftId,
    at: change.at,
    system: change.system,
    itemId: change.itemId,
    op: change.op,
    before: change.before,
    after: change.after,
    response: auditResponse(change.response),
  });
}

/** The writers already keep their answers short. Anything unexpectedly large is left out, not cut. */
function auditResponse(response: unknown): unknown {
  if (response === undefined) return null;
  const text = JSON.stringify(response);
  return text.length <= 20_000 ? response : { omitted: `The tool's answer was ${text.length} characters long.` };
}

function rowToChange(row: typeof appliedChanges.$inferSelect): StoredChange {
  const state = (value: unknown): AppliedState => {
    const raw = (value ?? {}) as AppliedState;
    const item = raw.item ? workItemSchema.safeParse(raw.item) : undefined;
    return { ...raw, ...(item ? (item.success ? { item: item.data } : {}) : {}) };
  };
  return {
    id: row.id,
    draftId: row.draftId,
    at: row.at.toISOString(),
    system: row.system === "app" ? "app" : sourceSchema.parse(row.system),
    itemId: row.itemId,
    op: draftOpSchema.parse(row.op),
    before: state(row.before),
    after: state(row.after),
  };
}

export async function readAppliedChangesById(db: Db, ids: readonly string[]): Promise<StoredChange[]> {
  if (ids.length === 0) return [];
  const rows = await db.select().from(appliedChanges).where(inArray(appliedChanges.id, [...ids]));
  return rows.map(rowToChange);
}

export async function readAppliedChange(db: Db, id: string): Promise<StoredChange | null> {
  const [row] = await db.select().from(appliedChanges).where(eq(appliedChanges.id, id));
  return row ? rowToChange(row) : null;
}

/** Changes made from here that touched an item, newest first: its own, and links at either end. */
export async function readAppliedChangesFor(db: Db, itemId: string, limit = 50): Promise<StoredChange[]> {
  const rows = await db
    .select()
    .from(appliedChanges)
    .where(
      or(
        eq(appliedChanges.itemId, itemId),
        sql`${appliedChanges.op} -> 'relation' ->> 'from' = ${itemId}`,
        sql`${appliedChanges.op} -> 'relation' ->> 'to' = ${itemId}`,
      ),
    )
    .orderBy(desc(appliedChanges.at), desc(appliedChanges.id))
    .limit(limit);
  return rows.map(rowToChange);
}

// ---------------------------------------------------------------------------
// The app's own links and duplicate decisions
// ---------------------------------------------------------------------------

/** Adds a link only this app stores. Returns it as stored. */
export async function addLocalLink(db: Db, relation: Relation): Promise<Relation> {
  const stored = normalizeRelation({ ...relation, source: { ...relation.source, system: "app" } });
  await db
    .insert(localLinks)
    .values(relationToRow(stored))
    .onConflictDoUpdate({ target: localLinks.id, set: { comment: stored.comment ?? null, rawType: stored.source.rawType } });
  return stored;
}

/** Removes a link only this app stores. Returns what was there, or null. */
export async function removeLocalLink(db: Db, relation: Relation): Promise<Relation | null> {
  const id = linkRowId(normalizeRelation({ ...relation, source: { ...relation.source, system: "app" } }));
  const [removed] = await db.delete(localLinks).where(eq(localLinks.id, id)).returning();
  return removed ? rowToRelation(removed) : null;
}

/** Records "same work" or "not the same". Returns the decision it replaced, if any. */
export async function recordDuplicateDecision(db: Db, pairId: string, decision: "same" | "different"): Promise<"same" | "different" | null> {
  const [existing] = await db.select().from(duplicateCandidates).where(eq(duplicateCandidates.pairId, pairId));
  if (existing) {
    await db.update(duplicateCandidates).set({ decision }).where(eq(duplicateCandidates.pairId, pairId));
    return existing.decision ?? null;
  }
  // A decision can be about a pair no scan stored.
  const [aId = pairId, bId = ""] = pairId.split(DUPLICATE_PAIR_SEPARATOR);
  await db.insert(duplicateCandidates).values({ pairId, aId, bId, score: 0, decision });
  return null;
}
