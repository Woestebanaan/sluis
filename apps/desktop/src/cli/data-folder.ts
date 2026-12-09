/**
 * For the command-line tools (`pnpm sync:check`, `pnpm sync:verify`, `pnpm fixtures:record` and
 * the duplicate scan's eval): the data folder's database, and the key that opens its read tokens,
 * never the write tokens'. The folder is SLUIS_DATA_DIR's, else ~/.local/share/sluis as for
 * `pnpm desktop`; the root's scripts point it at `pnpm dev`'s (scripts/dev.mjs). One process has
 * the folder at a time, so stop sluis first.
 */
import type { Db } from "@planner/db";
import { openFolderDatabase } from "../database";
import { loadDesktopEnv } from "../env";
import { lockFolder, settingsKey } from "../folder";
import { resources } from "../resources";

export interface DataFolder {
  folder: string;
  db: Db;
  keys: { settings: Buffer };
  close(): Promise<void>;
}

export async function openDataFolder(env: Record<string, string | undefined> = process.env): Promise<DataFolder> {
  const { folder } = loadDesktopEnv(env);
  const release = lockFolder(folder);
  try {
    // As sluis opens it: a copy first when these migrations change it, and no newer sluis's database.
    const { database } = await openFolderDatabase(folder, resources);
    return {
      folder,
      db: database.db,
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
