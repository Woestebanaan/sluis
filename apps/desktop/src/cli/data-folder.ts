/**
 * For the command-line tools (`pnpm sync:check`, `pnpm sync:verify`, `pnpm fixtures:record` and
 * the duplicate scan's eval): the data folder's database, its settings as settings.jsonc and what
 * sluis found in the tools give them (read once, never changed), and the key that opens its
 * read tokens, never the write tokens'. The folder is SLUIS_DATA_DIR's, else ~/.local/share/sluis as for
 * `pnpm desktop`; the root's scripts point it at `pnpm dev`'s (scripts/dev.mjs). One process has
 * the folder at a time, so stop sluis first.
 */
import type { SettingsValues } from "@planner/core";
import { confirmedSettings, readFoundSettings, type Db } from "@planner/db";
import { openSettingsStore } from "@planner/settings";
import { openFolderDatabase } from "../database";
import { loadDesktopEnv } from "../env";
import { lockFolder, settingsKey } from "../folder";
import { resources } from "../resources";

export interface DataFolder {
  folder: string;
  db: Db;
  /** The settings in use, as sluis would have them at its start: a restricted line I never said yes to in the app isn't among them. */
  values: SettingsValues;
  keys: { settings: Buffer };
  close(): Promise<void>;
}

export async function openDataFolder(env: Record<string, string | undefined> = process.env): Promise<DataFolder> {
  const { folder } = loadDesktopEnv(env);
  const release = lockFolder(folder);
  try {
    // As sluis opens it: a copy first when these migrations change it, and no newer sluis's database.
    const { database } = await openFolderDatabase(folder, resources);
    const store = await openSettingsStore({ folder, watch: false, confirmed: confirmedSettings(database.db), found: await readFoundSettings(database.db) });
    const { values, problems } = store.state();
    store.close();
    for (const problem of problems) console.error(`settings.jsonc${problem.line ? `, line ${problem.line}` : ""}: ${problem.message}`);
    return {
      folder,
      db: database.db,
      values,
      keys: { settings: settingsKey(folder) },
      close: async () => {
        try {
          await database.close();
        } finally {
          release();
        }
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
