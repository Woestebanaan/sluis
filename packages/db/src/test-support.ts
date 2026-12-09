/**
 * A migrated, empty database for tests: PGlite in memory, with the extensions the desktop app's
 * database has, so `pnpm test` needs no server.
 */
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { NO_AI } from "@planner/core";
import type { Connection, Db } from "./client";
import { MIGRATIONS_FOLDER } from "./migrations-folder";
import * as schema from "./schema";
import { saveAiSettings } from "./settings";

/** Turns duplicate detection on or off as the settings page would, with no model named. */
export async function setDuplicates(db: Db, on: boolean): Promise<void> {
  await saveAiSettings(db, {}, { ...NO_AI, duplicates: on }, new Date());
}

export async function createTestDb(): Promise<Connection & { migrate(): Promise<void> }> {
  const client = new PGlite({ extensions: { vector, pg_trgm } });
  const db = drizzlePglite(client, { schema });
  const migrate = () => migratePglite(db, { migrationsFolder: MIGRATIONS_FOLDER });
  await migrate();
  return {
    db,
    migrate,
    close: () => client.close(),
    listen: async (channel, onMessage, onConnected) => {
      await client.listen(channel, onMessage);
      onConnected?.();
    },
  };
}
