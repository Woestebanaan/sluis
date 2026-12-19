/**
 * A kind of terminal's last test on each cluster (PLAN.md M33, "A kind tested, on my click"): one
 * row for each kind, context and address, as the test container found it. Nothing here talks to
 * a cluster: the api's terminals part does, and writes what it found. A test that couldn't run
 * takes the place of the one before, so the page says why.
 */
import type { KindTest } from "@planner/core";
import type { Db } from "./client";
import { kindTests } from "./schema";

/** Every kind's last test on each cluster. */
export async function readKindTests(db: Db): Promise<KindTest[]> {
  const rows = await db.select().from(kindTests);
  return rows.map((row) => ({
    kind: row.kind,
    context: row.context,
    server: row.server,
    at: row.at.toISOString(),
    network: row.network,
    tried: row.tried,
    ...(row.held !== null ? { held: row.held } : {}),
    ...(row.said !== null ? { said: row.said } : {}),
  }));
}

/** What a kind's test found, in place of the last one on that cluster. */
export async function writeKindTest(db: Db, test: KindTest): Promise<void> {
  const values = { network: test.network, tried: test.tried, held: test.held ?? null, said: test.said ?? null, at: new Date(test.at) };
  await db
    .insert(kindTests)
    .values({ kind: test.kind, context: test.context, server: test.server, ...values })
    .onConflictDoUpdate({ target: [kindTests.kind, kindTests.context, kindTests.server], set: values });
}
