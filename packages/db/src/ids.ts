/**
 * Ids written the short way, at the database (PLAN.md M40, "Several connections of one tool"):
 * `jira:SHOP-14`, as every id was before ids said their connection, and as an old conversation,
 * a memory or an address still has it. Core's ids.ts takes one as the first of its tool's
 * connections; here the items are at hand, so a short id is of the connection that holds its
 * item, whichever that is.
 */
import { idConnectionsOf, idNow, idsNow } from "@planner/core";
import { inArray } from "drizzle-orm";
import type { Db } from "./client";
import { syncState, workItems } from "./schema";

/**
 * How ids are written now, for a set of them: one that says its connection, or needs none,
 * stays; a short one is its item's id in the connection that holds it (one that isn't removed
 * before one that is), and the first of its tool's connections that are read or hold items when
 * none does.
 * An id that wasn't among `ids` gets the first connection too.
 */
export async function idsNowIn(db: Db, ids: readonly string[]): Promise<(id: string) => string> {
  const short = [...new Set(ids.filter((id) => idNow(id) !== id))];
  if (short.length === 0) return (id) => idNow(id);
  // The connections that are read, and those that hold items: one that's no longer read keeps what it held until a reset.
  const [reading, holding] = await Promise.all([
    db.selectDistinct({ source: syncState.source, connection: syncState.connection }).from(syncState),
    db.selectDistinct({ source: workItems.source, connection: workItems.connection }).from(workItems),
  ]);
  const read = idConnectionsOf([...reading, ...holding]);
  const candidates = new Map(short.map((id) => [id, idsNow(id, read)]));
  const rows = await db
    .select({ id: workItems.id, removedAt: workItems.removedAt })
    .from(workItems)
    .where(inArray(workItems.id, [...candidates.values()].flat()));
  const here = new Map(rows.map((row) => [row.id, row.removedAt === null]));
  const now = new Map(
    [...candidates].map(([id, among]) => [id, among.find((candidate) => here.get(candidate) === true) ?? among.find((candidate) => here.has(candidate)) ?? among[0] ?? id]),
  );
  return (id) => now.get(id) ?? idNow(id, read);
}

/** One id as it's written now: a short one where its item is. */
export async function itemIdNow(db: Db, id: string): Promise<string> {
  return (await idsNowIn(db, [id]))(id);
}
