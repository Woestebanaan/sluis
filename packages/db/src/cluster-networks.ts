/**
 * Whether a cluster holds a terminal to its network (PLAN.md M31, "Does the cluster hold the
 * network?"): one row for each context by its name and address, as the last test container or
 * terminal found it. Nothing here talks to a cluster: the api's terminals part does, and writes
 * what it found. A test that couldn't tell keeps what was known before, and says why beside it.
 */
import type { ClusterNetwork } from "@planner/core";
import { sql } from "drizzle-orm";
import type { Db } from "./client";
import { clusterNetworks } from "./schema";

/** A cluster's network as kept: its context's name and address, and what was found. */
export interface StoredClusterNetwork extends ClusterNetwork {
  context: string;
  server: string;
}

/** Every cluster's, as last found. */
export async function readClusterNetworks(db: Db): Promise<StoredClusterNetwork[]> {
  const rows = await db.select().from(clusterNetworks);
  return rows.map((row) => ({
    context: row.context,
    server: row.server,
    ...(row.held !== null ? { held: row.held } : {}),
    ...(row.said !== null ? { said: row.said } : {}),
    at: row.at.toISOString(),
    by: row.by,
  }));
}

/**
 * What a test or a terminal found. Found held or not, it's what's known now; couldn't tell
 * (`held` missing), the last finding stays and `said` is beside it.
 */
export async function writeClusterNetwork(db: Db, found: StoredClusterNetwork): Promise<void> {
  const at = new Date(found.at);
  const known = found.held !== undefined;
  await db
    .insert(clusterNetworks)
    .values({ context: found.context, server: found.server, held: found.held ?? null, said: found.said ?? null, by: found.by, at })
    .onConflictDoUpdate({
      target: [clusterNetworks.context, clusterNetworks.server],
      set: known ? { held: found.held ?? null, said: null, by: found.by, at } : { said: found.said ?? null, by: sql`${clusterNetworks.by}`, at: sql`${clusterNetworks.at}` },
    });
}
