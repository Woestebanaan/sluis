/**
 * The desktop app's data folder (PLAN.md milestones 25 and 26): where the database is, a lock so
 * the folder is never opened by two processes at once, and the two keys that seal what the
 * settings page keeps secret. Each key is a file beside the database until the system's
 * keychain holds them (PLAN.md M27, "After M27").
 * Across versions (M27, step 9a): the version of sluis that last opened the folder, and the copy
 * of the folder kept beside it before a new version changes its database (database.ts decides
 * when). Settings' Reset clears it here: new keys, or the whole folder as on the first start.
 */
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { chmod, cp, mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { MEMORIES_FILE, MEMORIES_SCHEMA_FILE, RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE, SKILLS_FOLDER, VARIABLES_FILE, VARIABLES_SCHEMA_FILE } from "@planner/core";
import { EARLIER_SETTINGS_FILE, SETTINGS_FILE, SETTINGS_SCHEMA_FILE } from "@planner/settings";
import { z } from "zod";

/** The database's own folder, inside the data folder. */
export const DATABASE_DIR = "db";
/** A mapping.yaml from before the mapping was in the settings, when it was put in the data folder. Nothing reads it any more; a factory reset still takes it. */
const MAPPING_FILE = "mapping.yaml";
const SETTINGS_KEY_FILE = "settings.key";
const WRITE_KEY_FILE = "write.key";
const LOCK_FILE = "lock";
/** Which sluis last opened the folder, and the newest migration its database has run. */
const VERSION_FILE = "version.json";

/** SLUIS_DATA_DIR, or the place Linux keeps an app's data. macOS and Windows get theirs with the shell. */
export function dataFolder(env: Record<string, string | undefined>): string {
  if (env.SLUIS_DATA_DIR?.trim()) return path.resolve(env.SLUIS_DATA_DIR.trim());
  return path.join(env.XDG_DATA_HOME?.trim() || path.join(homedir(), ".local", "share"), "sluis");
}

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it's there, and someone else's.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The folders this process holds. A lock with this process's own number that isn't here is an old one's, left by a crash. */
const held = new Set<string>();

/**
 * Takes the folder for this process, making it when it isn't there. PGlite is one connection and
 * says nothing about a second process on the same files, so a second sluis is refused here.
 * A lock left by a process that's gone is taken over. Returns what gives the folder back.
 */
export function lockFolder(folder: string): () => void {
  mkdirSync(folder, { recursive: true });
  const lock = path.join(folder, LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const file = openSync(lock, "wx", 0o600);
      writeFileSync(file, String(process.pid));
      closeSync(file);
      held.add(lock);
      return () => {
        held.delete(lock);
        rmSync(lock, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const pid = Number(readFileSync(lock, "utf8").trim());
      if (Number.isInteger(pid) && pid > 0 && (pid === process.pid ? held.has(lock) : isRunning(pid))) {
        throw new Error(`sluis is already running on ${folder} (process ${pid}). Use that one, or stop it first: two can't share a data folder.`, { cause: error });
      }
      rmSync(lock, { force: true });
    }
  }
  throw new Error(`Couldn't take the data folder ${folder}: its lock file keeps coming back. Remove ${lock} and start again.`);
}

/** A key of 32 random bytes in a file of the folder, made at the first start and readable by me only. */
function keyFile(folder: string, name: string, lost: string): Buffer {
  const file = path.join(folder, name);
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  const text = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(text)) {
    throw new Error(`${file} isn't a key any more: it should hold 64 hex characters. Put it back from a backup, or remove it and enter ${lost} again on the settings page.`);
  }
  return Buffer.from(text, "hex");
}

/**
 * The key the read tokens and the chat model's key are sealed with.
 * The jobs and the agent's port get this one alone, so neither can open a write token.
 */
export function settingsKey(folder: string): Buffer {
  return keyFile(folder, SETTINGS_KEY_FILE, "the tokens");
}

/**
 * Both keys: `settings`, and `write`, which seals the write tokens. Only the public port's
 * settings and apply routes are handed `write` (desktop.ts). A folder from before milestone 26 gets its `write.key` at
 * the next start.
 */
export function folderKeys(folder: string): { settings: Buffer; write: Buffer } {
  const settings = settingsKey(folder);
  const write = keyFile(folder, WRITE_KEY_FILE, "the write tokens");
  if (settings.equals(write)) {
    throw new Error(`${path.join(folder, WRITE_KEY_FILE)} holds the same key as ${SETTINGS_KEY_FILE}. Remove write.key and enter the write tokens again on the settings page: the write tokens' key is the one the jobs don't get.`);
  }
  return { settings, write };
}

/**
 * New keys, with Settings' Reset of the secrets (PLAN.md M37): both go, and the next folderKeys
 * makes new ones. Only once the secrets they sealed are gone from the database (packages/db's
 * resetData): new keys can't open them. The copy kept before the last update goes too: it holds the old keys, which would still
 * open the tokens in it.
 */
export function forgetKeys(folder: string): void {
  for (const name of [SETTINGS_KEY_FILE, WRITE_KEY_FILE]) rmSync(path.join(folder, name), { force: true });
  removeCopies(folder);
}

/**
 * A factory reset: the folder as on the app's first start. Only what sluis keeps goes, by name:
 * the database, the two keys, settings.jsonc with its schema (and a settings.json from before
 * the file had that name, which the next start would take along as the settings, and the copies
 * kept beside it by Rename them and by a reset of it),
 * variables.jsonc and memories.jsonc with their schemas, the skills folder with every skill in it (PLAN.md M29), an old
 * mapping.yaml, the version that last opened it, and the copy kept beside it before the last
 * update, which holds all of those. Anything else in the folder stays. Call it holding the
 * folder's lock, with the database closed.
 */
export function emptyFolder(folder: string): void {
  for (const name of [DATABASE_DIR, SETTINGS_KEY_FILE, WRITE_KEY_FILE, SETTINGS_FILE, EARLIER_SETTINGS_FILE, SETTINGS_SCHEMA_FILE, RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE, VARIABLES_FILE, VARIABLES_SCHEMA_FILE, MEMORIES_FILE, MEMORIES_SCHEMA_FILE, SKILLS_FOLDER, MAPPING_FILE, VERSION_FILE]) {
    rmSync(path.join(folder, name), { recursive: true, force: true });
  }
  removeCopies(folder);
}

const folderVersionSchema = z.object({
  /** The version of sluis, as resources.ts has it. */
  version: z.string().min(1),
  /** The newest migration the database has run: its name in drizzle's journal, and its `when`, which orders them. */
  migration: z.object({ tag: z.string().min(1), when: z.number().int() }),
});
export type FolderVersion = z.infer<typeof folderVersionSchema>;

/**
 * Which sluis last opened the folder, and how far its database is. Nothing for a new folder, one
 * from before M27's step 9a, or a file that doesn't read: the database's own record of its
 * migrations still decides (database.ts), and the file is written again once it's open.
 */
export function readFolderVersion(folder: string): FolderVersion | undefined {
  try {
    const parsed = folderVersionSchema.safeParse(JSON.parse(readFileSync(path.join(folder, VERSION_FILE), "utf8")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Written once the database is at this version's migrations, in one go: a stop halfway leaves the file before or the file after. */
export function writeFolderVersion(folder: string, version: FolderVersion): void {
  const file = path.join(folder, VERSION_FILE);
  writeFileSync(`${file}.new`, `${JSON.stringify(version, null, 2)}\n`);
  renameSync(`${file}.new`, file);
}

/** Text that matches itself in a regular expression: a folder's name may hold a dot. */
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A version in a copy's name, as resources.ts allows it. */
const VERSION = String.raw`\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?`;

/**
 * Where the copy kept before `version` changes the folder's database goes: beside the folder,
 * with the version in its name. The desktop app's folder is `data`, so its copy is
 * `data-before-0.57.0`, and putting it back is giving it the name `data`.
 */
function copyBeside(folder: string, version: string): string {
  return path.join(path.dirname(folder), `${path.basename(folder)}-before-${version}`);
}

/**
 * The folders beside this one with sluis's name for a copy (the folder's name, `-before-`, a
 * version) and a database inside, so a folder of mine that happens to have such a name is never
 * taken for one. `copying` finds those a start stopped halfway instead.
 */
function besideFolder(folder: string, kind: "before" | "copying"): string[] {
  const parent = path.dirname(folder);
  const name = new RegExp(`^${literally(path.basename(folder))}-${kind}-${VERSION}$`);
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return [];
  }
  return names.filter((one) => name.test(one)).map((one) => path.join(parent, one)).filter((one) => kind === "copying" || existsSync(path.join(one, DATABASE_DIR)));
}

/** The copies kept beside the folder: one, the last, unless a start stopped between making a copy and removing the one before. */
export function copiesBeside(folder: string): string[] {
  return besideFolder(folder, "before");
}

/** For a factory reset and new keys: every copy beside the folder, and any a start left halfway. */
function removeCopies(folder: string): void {
  for (const copy of [...copiesBeside(folder), ...besideFolder(folder, "copying")]) rmSync(copy, { recursive: true, force: true });
}

/**
 * Copies the whole folder beside itself, before `version` changes its database: everything in it
 * but the lock. Call it holding the lock, with the database closed, so the copy is whole. It's
 * made under another name and given its own once it's complete; only then do older copies go, so
 * there's always one. The copy is readable by me only, and so are its keys.
 * Where the system can (the Mac's APFS, btrfs), files are cloned, which takes no time and no room
 * until one of the two changes. Returns where the copy is.
 */
export async function keepCopy(folder: string, version: string): Promise<string> {
  if (!new RegExp(`^${VERSION}$`).test(version)) throw new Error(`"${version}" isn't a version such as 0.57.0, so it can't name a copy of the data folder. Build sluis again.`);
  const copy = copyBeside(folder, version);
  const copying = path.join(path.dirname(folder), `${path.basename(folder)}-copying-${version}`);
  for (const left of besideFolder(folder, "copying")) await rm(left, { recursive: true, force: true });
  try {
    await mkdir(copying, { mode: 0o700 });
    const lock = path.resolve(folder, LOCK_FILE);
    await cp(folder, copying, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (source) => path.resolve(source) !== lock });
    await chmod(copying, 0o700);
    await rm(copy, { recursive: true, force: true });
    await rename(copying, copy);
  } catch (error) {
    await rm(copying, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  for (const older of copiesBeside(folder)) if (older !== copy) await rm(older, { recursive: true, force: true });
  return copy;
}
