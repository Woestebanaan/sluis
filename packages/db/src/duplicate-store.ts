/**
 * Duplicate detection's tables (PLAN.md section 13): embeddings, a scan's searches over them and
 * over the words, the pairs a scan keeps, the judge's verdicts, the open items the scan of every
 * open item goes through, and what the app shows of them.
 * The worker's jobs call these; decisions are mine, made in the app.
 */
import {
  SUGGESTED_VERDICTS,
  UNJUDGED_SUGGESTION_SCORE,
  type Candidate,
  type JudgeExample,
  type Relation,
  type Verdict,
  type WorkItem,
} from "@planner/core";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Db } from "./client";
import { rowToItem } from "./mapping";
import { duplicatesFilter, loadRelations, selectItems } from "./query";
import { rowsOf } from "./raw";
import { duplicateCandidates, embeddings, itemScans, workItems } from "./schema";

// ---------------------------------------------------------------------------
// Embeddings
// ---------------------------------------------------------------------------

/**
 * Items duplicate detection looks at: live, and not finished. Done and removed items aren't
 * embedded, searched or judged, so a big project's history costs nothing here.
 */
const isOpen = (item: typeof workItems = workItems) => and(isNull(item.removedAt), notInArray(item.status, ["done", "removed"]));

/** One input of the embedding job: an item, its parent's title, and the hash of the text it was last embedded from. */
export interface EmbeddingInput {
  item: WorkItem;
  parentTitle?: string;
  textHash?: string;
}

/**
 * The next open items that may need embedding, after `after` in id order: never embedded, or
 * changed since (another revision, or the parent's title). One query over the index decides,
 * so a run reads only what a sync changed, however many items there are.
 */
export async function readStaleEmbeddingInputs(db: Db, model: string, page: { after?: string; limit: number; ids?: readonly string[] }): Promise<EmbeddingInput[]> {
  const parent = alias(workItems, "parent");
  const stale = await db
    .select({ id: workItems.id, textHash: embeddings.textHash, parentTitle: parent.title })
    .from(workItems)
    .leftJoin(embeddings, and(eq(embeddings.itemId, workItems.id), eq(embeddings.model, model)))
    .leftJoin(parent, and(eq(parent.id, workItems.parentId), isNull(parent.removedAt)))
    .where(
      and(
        isOpen(),
        page.after === undefined ? undefined : gt(workItems.id, page.after),
        page.ids === undefined ? undefined : inArray(workItems.id, [...page.ids]),
        or(
          isNull(embeddings.itemId),
          sql`${embeddings.itemRevision} IS DISTINCT FROM ${workItems.revision}`,
          sql`${embeddings.parentTitle} IS DISTINCT FROM ${parent.title}`,
        ),
      ),
    )
    .orderBy(asc(workItems.id))
    .limit(page.limit);
  if (stale.length === 0) return [];
  const items = new Map((await selectItems(db).where(inArray(workItems.id, stale.map((row) => row.id)))).map(rowToItem).map((item) => [item.id, item]));
  return stale.flatMap((row) => {
    const item = items.get(row.id);
    return item ? [{ item, ...(row.parentTitle ? { parentTitle: row.parentTitle } : {}), ...(row.textHash ? { textHash: row.textHash } : {}) }] : [];
  });
}

export interface EmbeddingRow {
  itemId: string;
  model: string;
  textHash: string;
  vector: number[];
  itemRevision: string;
  parentTitle: string | null;
}

/** The value the insert tried to store, for ON CONFLICT DO UPDATE on many rows at once. */
const proposed = (column: { name: string }) => sql.raw(`excluded."${column.name}"`);

/** Stores new vectors, one statement for all of them. */
export async function saveEmbeddings(db: Db, rows: readonly EmbeddingRow[], now: Date): Promise<void> {
  // One row an item and model: Postgres refuses to update a row twice in one statement.
  const unique = [...new Map(rows.map((row) => [`${row.itemId}\n${row.model}`, row])).values()];
  if (unique.length === 0) return;
  await db
    .insert(embeddings)
    .values(unique.map((row) => ({ ...row, embeddedAt: now })))
    .onConflictDoUpdate({
      target: [embeddings.itemId, embeddings.model],
      set: {
        textHash: proposed(embeddings.textHash),
        vector: proposed(embeddings.vector),
        itemRevision: proposed(embeddings.itemRevision),
        parentTitle: proposed(embeddings.parentTitle),
        embeddedAt: proposed(embeddings.embeddedAt),
      },
    });
}

/** Items whose text didn't change with their revision (a new state, say): remembered as checked, the vector kept. */
export async function markEmbeddingsChecked(db: Db, model: string, rows: readonly { itemId: string; itemRevision: string; parentTitle: string | null }[]): Promise<void> {
  if (rows.length === 0) return;
  const checked = sql.join(
    rows.map((row) => sql`(${row.itemId}, ${row.itemRevision}, ${row.parentTitle}::text)`),
    sql`, `,
  );
  await db.execute(sql`
    UPDATE ${embeddings} AS e SET item_revision = x.item_revision, parent_title = x.parent_title
    FROM (VALUES ${checked}) AS x(item_id, item_revision, parent_title)
    WHERE e.item_id = x.item_id AND e.model = ${model}`);
}

/** Drops the vectors of items that are done, removed or gone, so they're never anyone's neighbour. */
export async function dropFinishedEmbeddings(db: Db): Promise<number> {
  const dropped = await db
    .delete(embeddings)
    .where(sql`NOT EXISTS (SELECT 1 FROM ${workItems} w WHERE w.id = ${embeddings.itemId} AND w.removed_at IS NULL AND w.status NOT IN ('done', 'removed'))`)
    .returning({ itemId: embeddings.itemId });
  return dropped.length;
}

// ---------------------------------------------------------------------------
// A scan's searches
// ---------------------------------------------------------------------------

export interface MeaningMatch {
  id: string;
  /** 1 minus the cosine distance. */
  similarity: number;
}

const openItem = sql`w.removed_at IS NULL AND w.status NOT IN ('done', 'removed')`;

/**
 * The open items nearest to `itemId` by meaning: `perConnection` from each connection of each
 * tool, compared with every vector, exactly (no index, so nothing is missed: about 240 ms at
 * 20,000 open items on PGlite). A list for each, so close neighbours in one tool, or in one of a
 * tool's two sites (PLAN.md M40), can't crowd out a match in another. Empty when the item has no
 * vector yet.
 */
export async function nearestByMeaning(db: Db, model: string, itemId: string, options: { perConnection: number; minSimilarity: number }): Promise<MeaningMatch[]> {
  const places = await rowsOf<{ source: string; connection: string }>(db, sql`SELECT DISTINCT w.source, w.connection FROM work_items w WHERE ${openItem} ORDER BY w.source, w.connection`);
  if (places.length === 0) return [];
  const nearest = (place: { source: string; connection: string }) => sql`
    (SELECT e.item_id, 1 - (e.vector <=> q.vector) AS similarity
      FROM embeddings e JOIN work_items w ON w.id = e.item_id, q
      WHERE e.model = ${model} AND e.item_id <> ${itemId} AND w.source = ${place.source} AND w.connection = ${place.connection} AND ${openItem}
      ORDER BY e.vector <=> q.vector LIMIT ${options.perConnection})`;
  const rows = await rowsOf<{ item_id: string; similarity: number }>(
    db,
    sql`
      WITH q AS (SELECT vector FROM embeddings WHERE item_id = ${itemId} AND model = ${model})
      SELECT item_id, similarity FROM (${sql.join(places.map(nearest), sql` UNION ALL `)}) n
      WHERE similarity >= ${options.minSimilarity}
      ORDER BY similarity DESC`,
  );
  return rows.map((row) => ({ id: row.item_id, similarity: Number(row.similarity) }));
}

/**
 * The open items most alike to `itemId` by its words, best first, two ways: the full-text index
 * over title and description, asked for any of the item's own words (its title's first, then the
 * ones its description repeats most, at most 40); and the title's letters (pg_trgm), which also
 * catch spelling and word forms the stemmer doesn't.
 */
export async function wordMatches(db: Db, itemId: string, limit: number): Promise<{ fullText: string[]; titles: string[] }> {
  const fullText = await rowsOf<{ id: string }>(
    db,
    sql`
      WITH terms AS (
        SELECT u.lexeme FROM work_items s, unnest(s.search) u
        WHERE s.id = ${itemId}
        ORDER BY ('A' = ANY(u.weights)) DESC, cardinality(u.positions) DESC, u.lexeme
        LIMIT 40
      ), q AS (SELECT string_agg(quote_literal(lexeme), ' | ')::tsquery AS query FROM terms)
      SELECT w.id FROM work_items w, q
      WHERE q.query IS NOT NULL AND w.search @@ q.query AND w.id <> ${itemId} AND ${openItem}
      ORDER BY ts_rank(w.search, q.query) DESC, w.id
      LIMIT ${limit}`,
  );
  const titles = await rowsOf<{ id: string }>(
    db,
    sql`
      SELECT w.id FROM work_items w, (SELECT title FROM work_items WHERE id = ${itemId}) t
      WHERE w.title % t.title AND w.id <> ${itemId} AND ${openItem}
      ORDER BY similarity(w.title, t.title) DESC, w.id
      LIMIT ${limit}`,
  );
  return { fullText: fullText.map((row) => row.id), titles: titles.map((row) => row.id) };
}

/** How alike each of `ids`' titles is to the item's, 0 to 1, by their letters: what a pair shows before the judge has looked. */
export async function titleSimilarities(db: Db, itemId: string, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await rowsOf<{ id: string; score: number }>(
    db,
    sql`
      SELECT w.id, similarity(w.title, t.title) AS score
      FROM work_items w, (SELECT title FROM work_items WHERE id = ${itemId}) t
      WHERE w.id IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})`,
  );
  return new Map(rows.map((row) => [row.id, Number(row.score)]));
}

/** Everything the rules need about the pairs of `ids`: those items and their partners, their ancestors, relations and decisions. */
export async function readScanFacts(db: Db, ids: readonly string[]): Promise<{ items: Map<string, WorkItem>; relations: Relation[]; decided: Set<string> }> {
  const items = new Map<string, WorkItem>();
  const load = async (wanted: readonly string[]) => {
    const missing = [...new Set(wanted)].filter((id) => !items.has(id));
    if (missing.length === 0) return;
    for (const item of (await selectItems(db, { omitDescription: true }).where(and(isNull(workItems.removedAt), inArray(workItems.id, missing)))).map(rowToItem)) {
      items.set(item.id, item);
    }
  };
  await load(ids);
  const relations = await loadRelations(db, [...items.keys()]);
  // The other ends of "duplicates" links, so a pair linked in the tool shows as confirmed.
  await load(relations.filter((relation) => relation.type === "duplicates").flatMap((relation) => [relation.from, relation.to]));
  // Ancestors, for the rule that an item is never a duplicate of its own parent. Hierarchies are shallow.
  for (let depth = 0; depth < 10; depth++) {
    const parents = [...items.values()].flatMap((item) => (item.parentId && !items.has(item.parentId) ? [item.parentId] : []));
    if (parents.length === 0) break;
    const before = items.size;
    await load(parents);
    if (items.size === before) break;
  }
  const decided = new Set(
    (
      await db
        .select({ pairId: duplicateCandidates.pairId })
        .from(duplicateCandidates)
        .where(and(isNotNull(duplicateCandidates.decision), or(inArray(duplicateCandidates.aId, [...ids]), inArray(duplicateCandidates.bId, [...ids]))))
    ).map((row) => row.pairId),
  );
  return { items, relations, decided };
}

// ---------------------------------------------------------------------------
// The pairs a scan keeps, and the judge's verdicts
// ---------------------------------------------------------------------------

/**
 * Stores the pairs a scan of `itemId` kept, best first. A pair found before keeps its verdict
 * until the judge says otherwise; the item's other undecided pairs go, so the details show what
 * this scan found. Decided pairs stay, as history.
 */
export async function saveItemPairs(db: Db, itemId: string, candidates: readonly Candidate[], now: Date): Promise<{ added: number; removed: number }> {
  const touches = or(eq(duplicateCandidates.aId, itemId), eq(duplicateCandidates.bId, itemId));
  const existing = new Set((await db.select({ pairId: duplicateCandidates.pairId }).from(duplicateCandidates).where(touches)).map((row) => row.pairId));
  const pairs = [...new Map(candidates.map((candidate) => [candidate.pairId, candidate])).values()];
  const added = pairs.filter((candidate) => !existing.has(candidate.pairId)).length;
  if (pairs.length > 0) {
    await db
      .insert(duplicateCandidates)
      .values(
        pairs.map((candidate) => ({
          pairId: candidate.pairId,
          aId: candidate.aId,
          bId: candidate.bId,
          score: candidate.wordScore ?? 0,
          similarity: candidate.similarity ?? null,
          scope: candidate.scope,
          status: candidate.status,
          computedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: duplicateCandidates.pairId,
        set: {
          score: proposed(duplicateCandidates.score),
          similarity: proposed(duplicateCandidates.similarity),
          scope: proposed(duplicateCandidates.scope),
          status: proposed(duplicateCandidates.status),
          computedAt: proposed(duplicateCandidates.computedAt),
        },
      });
  }
  const keep = pairs.map((candidate) => candidate.pairId);
  const removed = await db
    .delete(duplicateCandidates)
    .where(and(touches, isNull(duplicateCandidates.decision), keep.length > 0 ? notInArray(duplicateCandidates.pairId, keep) : undefined))
    .returning({ pairId: duplicateCandidates.pairId });
  return { added, removed: removed.length };
}

/** Records that an item was scanned just now, and how many pairs the scan kept: whichever scan it was, the details say when. */
export async function recordItemScan(db: Db, itemId: string, scan: { found: number; at: Date }): Promise<void> {
  await db
    .insert(itemScans)
    .values({ itemId, scannedAt: scan.at, found: scan.found })
    .onConflictDoUpdate({ target: itemScans.itemId, set: { scannedAt: scan.at, found: scan.found } });
}

/** When an item was last scanned, and how many pairs that scan kept. Undefined before its first. */
export async function readItemScan(db: Db, itemId: string): Promise<{ scannedAt: Date; found: number } | undefined> {
  const [row] = await db.select({ scannedAt: itemScans.scannedAt, found: itemScans.found }).from(itemScans).where(eq(itemScans.itemId, itemId));
  return row;
}

/** Drops undecided pairs with an item that's done, removed or gone. Decisions stay, as history. */
export async function dropFinishedCandidates(db: Db): Promise<number> {
  const open = (column: typeof duplicateCandidates.aId | typeof duplicateCandidates.bId) =>
    sql`EXISTS (SELECT 1 FROM ${workItems} w WHERE w.id = ${column} AND w.removed_at IS NULL AND w.status NOT IN ('done', 'removed'))`;
  const dropped = await db
    .delete(duplicateCandidates)
    .where(and(isNull(duplicateCandidates.decision), or(sql`NOT ${open(duplicateCandidates.aId)}`, sql`NOT ${open(duplicateCandidates.bId)}`)))
    .returning({ pairId: duplicateCandidates.pairId });
  return dropped.length;
}

/** What the judge last read for each pair, hashed, and whether it gave a verdict then. */
export async function readPairHashes(db: Db, pairIds: readonly string[]): Promise<Map<string, string>> {
  if (pairIds.length === 0) return new Map();
  const rows = await db
    .select({ pairId: duplicateCandidates.pairId, pairHash: duplicateCandidates.pairHash })
    .from(duplicateCandidates)
    .where(and(inArray(duplicateCandidates.pairId, [...pairIds]), isNotNull(duplicateCandidates.verdict)));
  return new Map(rows.flatMap((row) => (row.pairHash ? [[row.pairId, row.pairHash] as const] : [])));
}

/** For the judge: each item whole, with its parent's title and its links with the other end's title. */
export async function readJudgeSides(db: Db, ids: readonly string[]): Promise<Map<string, { item: WorkItem; parentTitle?: string; links: string[] }>> {
  if (ids.length === 0) return new Map();
  const items = (await selectItems(db).where(and(isNull(workItems.removedAt), inArray(workItems.id, [...ids])))).map(rowToItem);
  const relations = (await loadRelations(db, [...ids])).filter((relation) => relation.type !== "link");
  const others = [...new Set([...items.flatMap((item) => (item.parentId ? [item.parentId] : [])), ...relations.flatMap((relation) => [relation.from, relation.to])])];
  const titles = new Map(
    others.length === 0
      ? []
      : (await db.select({ id: workItems.id, title: workItems.title }).from(workItems).where(and(isNull(workItems.removedAt), inArray(workItems.id, others)))).map((row) => [row.id, row.title]),
  );
  const sides = new Map<string, { item: WorkItem; parentTitle?: string; links: string[] }>();
  for (const item of items) {
    const parentTitle = item.parentId ? titles.get(item.parentId) : undefined;
    const links = relations
      .filter((relation) => relation.from === item.id || relation.to === item.id)
      .flatMap((relation) => {
        const other = titles.get(relation.from === item.id ? relation.to : relation.from);
        return other ? [`${relation.from === item.id ? relation.type : `${relation.type} (by)`} "${other}"`] : [];
      });
    sides.set(item.id, { item, ...(parentTitle ? { parentTitle } : {}), links });
  }
  return sides;
}

export async function saveVerdict(db: Db, pairId: string, verdict: Verdict, judged: { pairHash: string }): Promise<void> {
  await db
    .update(duplicateCandidates)
    .set({ verdict: verdict.verdict, confidence: verdict.confidence, reason: verdict.reason, pairHash: judged.pairHash })
    .where(eq(duplicateCandidates.pairId, pairId));
}

/**
 * Up to five pairs I decided on, the most recently decided first, mixing "same" and "not the
 * same", as the judge's examples. A decision's time is its applied change's (the applier records
 * one with the pair as its item); a pair decided without one, like the sample's, comes last.
 */
export async function readJudgeExamples(db: Db): Promise<JudgeExample[]> {
  const rows = await db
    .select({ aId: duplicateCandidates.aId, bId: duplicateCandidates.bId, decision: duplicateCandidates.decision })
    .from(duplicateCandidates)
    .where(isNotNull(duplicateCandidates.decision))
    .orderBy(sql`(SELECT max(c.at) FROM applied_changes c WHERE c.item_id = ${duplicateCandidates.pairId}) DESC NULLS LAST`, desc(duplicateCandidates.computedAt))
    .limit(40);
  const ids = [...new Set(rows.flatMap((row) => [row.aId, row.bId]))];
  const titles = new Map(ids.length > 0 ? (await db.select({ id: workItems.id, title: workItems.title }).from(workItems).where(inArray(workItems.id, ids))).map((row) => [row.id, row.title]) : []);
  const examples = rows.flatMap((row) => {
    const a = titles.get(row.aId);
    const b = titles.get(row.bId);
    return a && b && row.decision ? [{ a, b, decision: row.decision }] : [];
  });
  const same = examples.filter((e) => e.decision === "same").slice(0, 3);
  const different = examples.filter((e) => e.decision === "different").slice(0, 5 - same.length);
  return [...same, ...different];
}

// ---------------------------------------------------------------------------
// The scan of every open item
// ---------------------------------------------------------------------------

/** The next open items after `after`, in id order: the scan of every open item goes through them a page at a time. */
export async function readOpenItemIds(db: Db, page: { after?: string | undefined; limit: number }): Promise<string[]> {
  const rows = await db
    .select({ id: workItems.id })
    .from(workItems)
    .where(and(isOpen(), page.after === undefined ? undefined : gt(workItems.id, page.after)))
    .orderBy(asc(workItems.id))
    .limit(page.limit);
  return rows.map((row) => row.id);
}

/** How many items are open: what the scan of every open item has ahead of it when it starts. */
export async function countOpenItems(db: Db): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(workItems).where(isOpen());
  return row?.count ?? 0;
}

/** How many open items have a vector from this model: what the embeddings job says the index holds, beside how many are open. */
export async function countIndexedOpenItems(db: Db, model: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(workItems)
    .innerJoin(embeddings, and(eq(embeddings.itemId, workItems.id), eq(embeddings.model, model)))
    .where(isOpen());
  return row?.count ?? 0;
}

/** How many open items have a possible duplicate I haven't decided on: what that scan ends by saying. */
export async function countItemsWithPossibleDuplicates(db: Db): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(workItems).where(and(isOpen(), duplicatesFilter()));
  return row?.count ?? 0;
}

// ---------------------------------------------------------------------------
// What the app shows
// ---------------------------------------------------------------------------

/**
 * A pair is a suggestion when the judge says duplicate or overlap, or, before it has looked (or
 * without a chat model), when the titles are alike enough. `duplicatesFilter` in query.ts says
 * the same in SQL, for the query's `duplicates`.
 */
export const isSuggestion = (row: { verdict: string | null; score: number; status: string; decision: string | null }) =>
  row.status === "candidate" &&
  row.decision === null &&
  (row.verdict !== null ? (SUGGESTED_VERDICTS as readonly string[]).includes(row.verdict) : row.score >= UNJUDGED_SUGGESTION_SCORE);

export type CandidateRow = typeof duplicateCandidates.$inferSelect;

/** Every stored pair that has this item in it. */
export async function readItemCandidates(db: Db, itemId: string): Promise<CandidateRow[]> {
  return db.select().from(duplicateCandidates).where(or(eq(duplicateCandidates.aId, itemId), eq(duplicateCandidates.bId, itemId)));
}
