/**
 * The database in a folder (PLAN.md milestone 25): PGlite, a PostgreSQL that runs inside this
 * process, with pgvector and pg_trgm, on files that survive a restart. It's brought up to date
 * with packages/db's migrations when it opens.
 *
 * Across versions (M27, step 9a): migrating has no way back, so before a version changes a
 * database something is already in, the folder is copied beside itself, with the database
 * closed. And a database with migrations this version doesn't know, which a newer sluis ran, is
 * refused: drizzle's migrator would say nothing and this version would run on it. What decides
 * is the database's own record of its migrations; the folder's version.json (folder.ts) refuses
 * before the database even opens, and names the version for the message.
 *
 * It's one connection: every query of the api, the jobs and the queue goes through it in turn,
 * and a query holds the whole process while it runs (docs/notes/desktop.md has what that costs).
 *
 * Two things a Postgres server does by itself and PGlite doesn't, so they're done here
 * (docs/notes/desktop.md, "What PGlite leaves to the app"): the write-ahead log is kept small,
 * and `tidy` does autovacuum's work, which nothing else would.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { safeErrorText, type Connection, type Db } from "@planner/db";
import * as schema from "@planner/db/schema";
import { log } from "@planner/telemetry";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { copiesBeside, DATABASE_DIR, keepCopy, readFolderVersion, writeFolderVersion, type FolderVersion } from "./folder";

interface FolderDatabase extends Connection {
  /** The database itself, for the job queue, which talks to it without drizzle. */
  client: PGlite;
  /**
   * Autovacuum's work: frees the rows a sync replaced and counts the tables again, so the folder
   * doesn't keep growing and the planner knows what's in them. Resolves with how long it took.
   */
  tidy(): Promise<number>;
}

/**
 * PGlite starts with a server's limits: up to 1 GB of write-ahead log, which a first sync fills
 * and which then stays on disk. 64 MB is plenty for one user's writes.
 */
const SETTINGS = ["max_wal_size = 64MB", "min_wal_size = 32MB"];

/** A turn of the event loop: requests that came in meanwhile are taken up before the next statement runs. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Makes every statement wait a turn of the event loop first. PGlite runs a statement inside the
 * call, and answers with a promise that's already settled, so a job that only awaits the
 * database never lets go of the process: a page's request would wait for the whole job, not for
 * one statement (measured: docs/notes/desktop.md, "One connection").
 */
function breathing(client: PGlite): void {
  const query = client.query.bind(client);
  const exec = client.exec.bind(client);
  const transaction = client.transaction.bind(client);
  client.query = (async (...args: Parameters<typeof query>) => {
    await breathe();
    return query(...args);
  }) as typeof client.query;
  client.exec = (async (...args: Parameters<typeof exec>) => {
    await breathe();
    return exec(...args);
  }) as typeof client.exec;
  // Inside a transaction too: nothing else can use the database until it ends, but the pages'
  // files, the event stream and the chat's proxy can go on.
  client.transaction = ((callback: Parameters<typeof transaction>[0]) =>
    transaction(async (tx) => {
      const inside = tx.query.bind(tx);
      tx.query = (async (...args: Parameters<typeof inside>) => {
        await breathe();
        return inside(...args);
      }) as typeof tx.query;
      return callback(tx);
    })) as typeof client.transaction;
}

/** PGlite on `dir`, made when it isn't there. Not migrated yet. */
async function openClient(dir: string): Promise<PGlite> {
  const client = new PGlite({ dataDir: dir, extensions: { vector, pg_trgm }, postgresqlconf: SETTINGS });
  await client.waitReady;
  breathing(client);
  return client;
}

type Migration = FolderVersion["migration"];

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string().min(1), when: z.number().int() })).min(1) });

/** The migrations this sluis brings, in the order drizzle's journal has them, oldest first. */
function bundledMigrations(migrationsFolder: string): Migration[] {
  const file = path.join(migrationsFolder, "meta", "_journal.json");
  const parsed = journalSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(`${file} isn't the list of migrations sluis expects, so the database wasn't opened. Build sluis again.`);
  return parsed.data.entries.map(({ tag, when }) => ({ tag, when }));
}

/**
 * When each migration the database has run was written, oldest first: drizzle's migrator keeps a
 * migration's `when` from the journal as `created_at`, and runs those with a later `when` than the
 * last. Nothing for a new database.
 */
async function migrationsRun(client: PGlite): Promise<number[]> {
  const table = await client.query<{ found: string | null }>(`select to_regclass('drizzle.__drizzle_migrations')::text as found`);
  if (!table.rows[0]?.found) return [];
  const rows = await client.query<{ created_at: string | null }>(`select created_at::text as created_at from drizzle.__drizzle_migrations order by created_at`);
  return rows.rows.flatMap((row) => (row.created_at === null ? [] : [Number(row.created_at)]));
}

/** Why a database a newer sluis changed isn't opened, and the two ways on: that version, or the copy it kept. */
function newerThanThis(folder: string, version: string, lastOpenedBy: string | undefined): string {
  const copies = copiesBeside(folder);
  const copy = copies.find((one) => lastOpenedBy !== undefined && path.basename(one).endsWith(`-before-${lastOpenedBy}`)) ?? (copies.length === 1 ? copies[0] : undefined);
  const by = lastOpenedBy ? `sluis ${lastOpenedBy}` : "a newer sluis";
  return [
    `The data in ${folder} was last opened by ${by}, which changed its database in a way this sluis (${version}) doesn't know, so it isn't opened.`,
    lastOpenedBy ? `Install sluis ${lastOpenedBy} or newer to go on with it.` : "Install the newest sluis to go on with it.",
    ...(copy ? [`Or, to stay on ${version}, quit sluis, move ${folder} aside and give ${copy} its name: that copy is the data from before ${by} changed it, so what was done since is lost.`] : []),
  ].join(" ");
}

/** The copy before the migrations run, said in the log, since on a big folder it takes a while. */
async function copyFirst(folder: string, version: string, migrations: number): Promise<string> {
  log.info(`sluis ${version} has ${migrations === 1 ? "a change" : `${migrations} changes`} to make to the database in ${folder}, with no way back. Keeping a copy of the folder first.`);
  const started = performance.now();
  try {
    const copy = await keepCopy(folder, version);
    log.info(`Kept a copy of the data from before ${version} in ${copy}, in ${Math.round(performance.now() - started)} ms. To go back to it, quit sluis, move ${folder} aside and give the copy its name.`);
    return copy;
  } catch (error) {
    throw new Error(
      `Couldn't keep a copy of ${folder} before sluis ${version} changes its database, so nothing in it was changed: ${safeErrorText(error)} Make room on the disk for a second copy of the folder, and check that sluis may write in ${path.dirname(folder)}; then start sluis again.`,
      { cause: error },
    );
  }
}

export interface OpenedFolder {
  database: FolderDatabase;
  /** The version the folder says opened it before this start, if it says: What's new compares it with this one (M27, 9d). */
  lastOpenedBy?: string;
  /** Where the copy kept at this start is, when this start migrated a database that had something in it. */
  copy?: string;
}

/**
 * Opens the data folder's database for this version of sluis (`version`, with its
 * `migrations`), or makes it. A newer sluis's database is refused; one this version is about to
 * migrate is copied beside the folder first. Call it holding the folder's lock (folder.ts). Close
 * the database before the process ends, so the files are left clean.
 */
export async function openFolderDatabase(
  folder: string,
  sluis: { version: string; migrations: string },
  /** `beforeMigrating`: runs on the database as the version before left it, once it's copied: for what a migration is about to take away. */
  hooks: { beforeMigrating?: (db: Db) => Promise<void> } = {},
): Promise<OpenedFolder> {
  const bundled = bundledMigrations(sluis.migrations);
  const newest = bundled[bundled.length - 1]!;
  const kept = readFolderVersion(folder);
  // Before the database opens: the folder says a newer sluis changed it.
  if (kept && kept.migration.when > newest.when) throw new Error(newerThanThis(folder, sluis.version, kept.version));

  const dir = path.join(folder, DATABASE_DIR);
  let open: PGlite | undefined;
  let copy: string | undefined;
  try {
    open = await openClient(dir);
    // What decides: the folder's file may be missing, or older than the database. Then it can't
    // say which version changed it either.
    const last = (await migrationsRun(open)).at(-1);
    if (last !== undefined && last > newest.when) throw new Error(newerThanThis(folder, sluis.version, undefined));
    const toRun = bundled.filter((migration) => last === undefined || migration.when > last);
    // A new database has nothing to keep. One with something in it is copied while nothing holds it open.
    if (last !== undefined && toRun.length > 0) {
      await open.close();
      open = undefined;
      copy = await copyFirst(folder, sluis.version, toRun.length);
      open = await openClient(dir);
    }
    const db = drizzle(open, { schema });
    if (last !== undefined && toRun.length > 0) await hooks.beforeMigrating?.(db);
    await migrate(db, { migrationsFolder: sluis.migrations });
    if (kept?.version !== sluis.version || kept.migration.when !== newest.when) writeFolderVersion(folder, { version: sluis.version, migration: newest });
    return { database: folderDatabase(open, db), ...(kept ? { lastOpenedBy: kept.version } : {}), ...(copy ? { copy } : {}) };
  } catch (error) {
    await open?.close().catch(() => undefined);
    throw error;
  }
}

/** The database as the rest of sluis uses it. */
function folderDatabase(client: PGlite, db: ReturnType<typeof drizzle<typeof schema>>): FolderDatabase {
  return {
    db,
    client,
    close: () => client.close(),
    tidy: async () => {
      const started = performance.now();
      // A table at a time, so a page's request waits for one table at most, not for all of them.
      const tables = await client.query<{ name: string }>(
        `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname in ('public', 'pgboss', 'drizzle') order by 1`,
      );
      for (const { name } of tables.rows) await client.exec(`VACUUM (ANALYZE) ${name}`);
      return Math.round(performance.now() - started);
    },
    // In-process: nothing drops, so it's listening as soon as this returns.
    listen: async (channel, onMessage, onConnected) => {
      await client.listen(channel, onMessage);
      onConnected?.();
    },
  };
}
