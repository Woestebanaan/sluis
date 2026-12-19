/**
 * What the apply path (apps/api/src/apply) reads of the snapshot before and after it writes to
 * a tool: an item as stored, where it sits on boards, the boards, people's accounts, a type's
 * states, a link, a version. And the one write the re-sync after an apply needs here: an item's
 * placements (CLAUDE.md, hard rule 4).
 */
import { relationKey, workItemSchema, type BoardSnapshot, type Kind, type Placement, type Relation, type Source, type WorkflowState, type WorkItem } from "@planner/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client";
import { rowToItem } from "./mapping";
import { loadRelations, selectItems } from "./query";
import { boards, people, placements, workItemTypes, workItems, workItemVersions } from "./schema";

export async function readItem(db: Db, id: string): Promise<WorkItem | null> {
  const [row] = await selectItems(db).where(eq(workItems.id, id));
  return row ? rowToItem(row) : null;
}

/** An item as the database holds it, with its links and raw response. */
export async function readStoredItem(db: Db, id: string): Promise<{ item: WorkItem; raw: unknown; relations: Relation[]; placements: Placement[] } | null> {
  const [item, [rawRow], relations, placed] = await Promise.all([
    readItem(db, id),
    db.select({ raw: workItems.raw, fields: workItems.fields }).from(workItems).where(eq(workItems.id, id)),
    loadRelations(db, [id]),
    readItemPlacements(db, id),
  ]);
  // With the tool's own fields' values, which a view's item leaves out: a pretend tool starts from this, and keeps them.
  return item ? { item: { ...item, ...(rawRow?.fields ? { fields: rawRow.fields } : {}) }, raw: rawRow?.raw ?? null, relations, placements: placed } : null;
}

export async function readItemPlacements(db: Db, itemId: string): Promise<Placement[]> {
  const rows = await db.select().from(placements).where(eq(placements.itemId, itemId));
  return rows.map((row) => ({
    itemId: row.itemId,
    boardId: row.boardId,
    column: row.column,
    ...(row.doneHalf !== null ? { doneHalf: row.doneHalf } : {}),
  }));
}

/** Replaces one item's placements, after a change moved it. Only boards that still exist are kept. */
export async function replaceItemPlacements(db: Db, itemId: string, rows: readonly Placement[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(placements).where(eq(placements.itemId, itemId));
    if (rows.length === 0) return;
    const known = new Set((await tx.select({ id: boards.id }).from(boards).where(inArray(boards.id, rows.map((row) => row.boardId)))).map((b) => b.id));
    const kept = rows.filter((row) => known.has(row.boardId));
    if (kept.length === 0) return;
    await tx.insert(placements).values(
      kept.map((row) => ({ itemId, boardId: row.boardId, column: row.column, doneHalf: row.doneHalf ?? null })),
    );
  });
}

/** Every board, in the order an item's card picks its board by (source, name, id; migration 0010). */
export async function readAllBoards(db: Db): Promise<BoardSnapshot[]> {
  const rows = await db.select().from(boards).orderBy(asc(boards.source), asc(boards.name), asc(boards.id));
  return rows.map((row) => ({ id: row.id, source: row.source, name: row.name, config: row.config }));
}

export interface PersonAccounts {
  name: string;
  jiraAccountId: string | null;
  adoUniqueName: string | null;
  githubLogin: string | null;
}

/** Where a person's account in each tool is kept: what the tool knows them by. */
const ACCOUNT: Record<Source, (person: Omit<PersonAccounts, "name">) => string | null> = {
  jira: (person) => person.jiraAccountId,
  "azure-devops": (person) => person.adoUniqueName,
  github: (person) => person.githubLogin,
};

/** A person's account in a tool; null when they haven't been seen there. */
export const accountIn = (person: Omit<PersonAccounts, "name">, system: Source): string | null => ACCOUNT[system](person);

export async function readPeopleAccounts(db: Db, ids: readonly string[]): Promise<Map<string, PersonAccounts>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(people).where(inArray(people.id, [...ids]));
  return new Map(rows.map((row) => [row.id, { name: row.name, jiraAccountId: row.jiraAccountId, adoUniqueName: row.adoUniqueName, githubLogin: row.githubLogin }]));
}

export async function readTypeInfo(db: Db, source: Source, project: string, type: string): Promise<{ kind: Kind; states: WorkflowState[] } | null> {
  const [row] = await db
    .select()
    .from(workItemTypes)
    .where(and(eq(workItemTypes.source, source), eq(workItemTypes.project, project), eq(workItemTypes.name, type)));
  return row ? { kind: row.kind, states: row.states } : null;
}

/**
 * The cards right above and below one card in its board column, among cards from the
 * same tool, by rank. That's where a revert puts a ranked card back. Two reads along
 * work_items_card_idx: a column can hold a hundred thousand cards.
 */
export async function columnNeighbors(db: Db, itemId: string, boardId: string): Promise<{ beforeId?: string; afterId?: string }> {
  const [own] = await db.select().from(placements).where(and(eq(placements.itemId, itemId), eq(placements.boardId, boardId)));
  if (!own) return {};
  const [me] = await db.select({ source: workItems.source, rank: workItems.rank, rankKey: workItems.rankKey }).from(workItems).where(eq(workItems.id, itemId));
  if (!me || me.rank === null || me.rankKey === null) return {};
  const key = sql`(${workItems.rankKey} COLLATE "C", ${workItems.id} COLLATE "C")`;
  const mine = sql`(${me.rankKey}::text COLLATE "C", ${itemId}::text COLLATE "C")`;
  const neighbour = (side: "above" | "below") =>
    db
      .select({ id: workItems.id })
      .from(workItems)
      .where(
        and(
          eq(workItems.boardId, boardId),
          eq(workItems.boardColumn, own.column),
          sql`${workItems.status} <> 'removed'`,
          eq(workItems.source, me.source),
          sql`${workItems.rank} IS NOT NULL`,
          side === "above" ? sql`${key} < ${mine}` : sql`${key} > ${mine}`,
        ),
      )
      .orderBy(...(side === "above" ? [sql`${workItems.rankKey} COLLATE "C" DESC`, sql`${workItems.id} COLLATE "C" DESC`] : [sql`${workItems.rankKey} COLLATE "C"`, sql`${workItems.id} COLLATE "C"`]))
      .limit(1);
  const [[above], [below]] = await Promise.all([neighbour("above"), neighbour("below")]);
  return { ...(below ? { beforeId: below.id } : {}), ...(above ? { afterId: above.id } : {}) };
}

/** A link as the database holds it, with the tool's link id, so it can be removed by id. */
export async function findStoredRelation(db: Db, relation: Relation): Promise<Relation | null> {
  const key = relationKey(relation);
  const found = (await loadRelations(db, [relation.from])).find((candidate) => relationKey(candidate) === key && candidate.source.system === relation.source.system);
  return found ?? null;
}

/** The stored version of an item at a revision, to show what changed in the tool since a draft was made. */
export async function readVersion(db: Db, itemId: string, revision: string): Promise<WorkItem | null> {
  const [row] = await db
    .select({ data: workItemVersions.data })
    .from(workItemVersions)
    .where(and(eq(workItemVersions.itemId, itemId), eq(workItemVersions.revision, revision)));
  const parsed = row ? workItemSchema.safeParse(row.data) : undefined;
  return parsed?.success ? parsed.data : null;
}
