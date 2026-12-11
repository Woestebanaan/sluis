/**
 * A migrated, empty database for tests: PGlite in memory, with the extensions the desktop app's
 * database has, so `pnpm test` needs no server. Each starts from a copy of one migrated once per
 * test process, which is several times faster than PGlite's own start and every migration (65 ms
 * against 410 ms on the Mac, 2026-12-11), and many test files make one for every test.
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

const extensions = { vector, pg_trgm };

/** The data folder of a database just migrated, made the first time a test asks for one. */
let migrated: Promise<Blob> | undefined;
function migratedDataFolder(): Promise<Blob> {
  migrated ??= (async () => {
    const client = new PGlite({ extensions });
    try {
      await migratePglite(drizzlePglite(client, { schema }), { migrationsFolder: MIGRATIONS_FOLDER });
      return await client.dumpDataDir("none");
    } finally {
      await client.close();
    }
  })().catch((error: unknown) => {
    migrated = undefined;
    throw error;
  });
  return migrated;
}

export async function createTestDb(): Promise<Connection & { migrate(): Promise<void> }> {
  const client = await PGlite.create({ extensions, loadDataDir: await migratedDataFolder() });
  const db = drizzlePglite(client, { schema });
  const migrate = () => migratePglite(db, { migrationsFolder: MIGRATIONS_FOLDER });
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
