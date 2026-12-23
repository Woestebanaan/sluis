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
import { resolveSettings, SETTINGS, type SettingId, type SettingsReader, type TreeLevel, type TreeLevelsRequest } from "@planner/core";
import type { Connection, Db } from "./client";
import { readTreeLevels } from "./graph";
import { MIGRATIONS_FOLDER } from "./migrations-folder";
import * as schema from "./schema";
import { readFoundSettings } from "./settings";

/**
 * Settings for a test, in memory: `lines` are what settings.jsonc would hold, and `set` changes
 * them as a change in the window would, counting the revision on. `refound` reads what the
 * database keeps as found in the tools again, as the settings store does when the worker tells it.
 */
export function testSettings(lines: Partial<Record<SettingId, unknown>> = {}, db?: Db): SettingsReader & { set(lines: Partial<Record<SettingId, unknown>>): void; refound(): Promise<void> } {
  let file = { ...lines };
  let found: Partial<Record<SettingId, unknown>> = {};
  let revision = 0;
  return {
    values: () => resolveSettings(SETTINGS, { file, found }).values,
    revision: () => revision,
    set: (next) => {
      file = Object.fromEntries(Object.entries({ ...file, ...next }).filter(([, value]) => value !== undefined));
      revision += 1;
    },
    refound: async () => {
      if (!db) return;
      found = await readFoundSettings(db);
      revision += 1;
    },
  };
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
    listen: async (channel, onMessage) => {
      await client.listen(channel, onMessage);
    },
  };
}

/** One page of one level of the tree: what a test asks for most, through the several-pages read the app uses. */
export type TreeLevelRequest = Omit<TreeLevelsRequest, "pages"> & { parent: string | null; after?: string };
export async function readTreeLevel(db: Db, { parent, after, ...view }: TreeLevelRequest): Promise<TreeLevel> {
  const [level] = await readTreeLevels(db, { ...view, pages: [{ parent, ...(after ? { after } : {}) }] });
  return level!;
}
