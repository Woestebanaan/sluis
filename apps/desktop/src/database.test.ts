/**
 * The data folder across versions (PLAN.md M27, step 9a), on PGlite in real folders: the copy
 * kept before a version migrates, the refusal of a database a newer version changed, and the
 * version kept in the folder. An older sluis is this one's migrations with the journal cut short.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MIGRATIONS_FOLDER } from "@planner/db";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { openFolderDatabase, type OpenedFolder } from "./database";
import { emptyFolder, folderKeys, forgetKeys, lockFolder } from "./folder";

const scratch = mkdtempSync(path.join(tmpdir(), "sluis-versions-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const journal = JSON.parse(readFileSync(path.join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
const total = journal.entries.length;

/** A sluis of `version` whose migrations end `missing` before this one's. */
function sluis(version: string, missing = 0): { version: string; migrations: string } {
  if (missing === 0) return { version, migrations: MIGRATIONS_FOLDER };
  const migrations = path.join(scratch, `migrations-${version}`);
  if (!existsSync(migrations)) {
    cpSync(MIGRATIONS_FOLDER, migrations, { recursive: true });
    writeFileSync(path.join(migrations, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.slice(0, total - missing) }));
  }
  return { version, migrations };
}
const older = sluis("0.1.0", 2);
const before = sluis("0.2.0", 1);
const current = sluis("0.3.0");

/** Opens the folder as `version` does when it starts, holding the lock, and gives everything back. */
async function start(
  folder: string,
  version: { version: string; migrations: string },
  use?: (opened: OpenedFolder) => Promise<void>,
  hooks?: Parameters<typeof openFolderDatabase>[2],
): Promise<Omit<OpenedFolder, "database">> {
  const release = lockFolder(folder);
  try {
    const opened = await openFolderDatabase(folder, version, hooks);
    try {
      await use?.(opened);
    } finally {
      await opened.database.close();
    }
    return { ...(opened.lastOpenedBy ? { lastOpenedBy: opened.lastOpenedBy } : {}), ...(opened.copy ? { copy: opened.copy } : {}) };
  } finally {
    release();
  }
}
const migrationsIn = async (opened: OpenedFolder) => Number((await opened.database.client.query<{ n: string }>("select count(*)::text as n from drizzle.__drizzle_migrations")).rows[0]?.n);
const versionIn = (folder: string) => JSON.parse(readFileSync(path.join(folder, "version.json"), "utf8")) as { version: string; migration: { tag: string; when: number } };
/** A folder of its own for each test, inside a parent of its own: the copies go beside it. */
const newFolder = (name: string) => path.join(mkdtempSync(path.join(scratch, `${name}-`)), "data");
const beside = (folder: string) => readdirSync(path.dirname(folder)).sort();

describe("the data folder across versions", () => {
  it("keeps the version in a new folder, and copies nothing: there's nothing in it to lose", async () => {
    const folder = newFolder("new");
    expect(await start(folder, current)).toEqual({});
    const { tag, when } = journal.entries[total - 1]!;
    expect(versionIn(folder)).toEqual({ version: "0.3.0", migration: { tag, when } });
    expect(beside(folder)).toEqual(["data"]);

    // The next start of the same version: nothing to run, nothing copied, and it knows who was here.
    expect(await start(folder, current)).toEqual({ lastOpenedBy: "0.3.0" });
    expect(beside(folder)).toEqual(["data"]);
  }, 60_000);

  it("copies the whole folder beside it before a new version migrates, with the database as the version before left it", async () => {
    const folder = newFolder("update");
    await start(folder, older);
    folderKeys(folder);
    writeFileSync(path.join(folder, "my-notes.txt"), "mine");

    const opened = await start(folder, current, async (database) => expect(await migrationsIn(database)).toBe(total));
    const copy = path.join(path.dirname(folder), "data-before-0.3.0");
    expect(opened).toEqual({ lastOpenedBy: "0.1.0", copy });
    expect(versionIn(folder).version).toBe("0.3.0");

    // Everything but the lock, and the version file as the older sluis wrote it.
    expect(readdirSync(copy).sort()).toEqual(["db", "my-notes.txt", "settings.key", "version.json", "write.key"]);
    expect(versionIn(copy).version).toBe("0.1.0");
    for (const name of ["settings.key", "write.key"]) expect(readFileSync(path.join(copy, name), "utf8")).toBe(readFileSync(path.join(folder, name), "utf8"));
    if (process.platform !== "win32") {
      expect(statSync(copy).mode & 0o777).toBe(0o700);
      for (const name of ["settings.key", "write.key"]) expect([name, statSync(path.join(copy, name)).mode & 0o777]).toEqual([name, 0o600]);
    }
    // Whole: the older sluis opens it as it was, with nothing to run.
    expect(await start(copy, older, async (database) => expect(await migrationsIn(database)).toBe(total - 2))).toEqual({ lastOpenedBy: "0.1.0" });
  }, 120_000);

  it("keeps only the last copy, takes away one a start left halfway, and leaves a folder of mine with a name like a copy's", async () => {
    const folder = newFolder("last");
    const parent = path.dirname(folder);
    await start(folder, older);
    await start(folder, before);
    expect(beside(folder)).toEqual(["data", "data-before-0.2.0"]);

    mkdirSync(path.join(parent, "data-copying-0.3.0", "db"), { recursive: true });
    mkdirSync(path.join(parent, "data-before-1.0.0-mine"));
    writeFileSync(path.join(parent, "data-before-1.0.0-mine", "notes.txt"), "mine");
    await start(folder, current);
    expect(beside(folder)).toEqual(["data", "data-before-0.3.0", "data-before-1.0.0-mine"]);
  }, 120_000);

  it("refuses a database a newer sluis changed, before it opens, and says which version to install or which copy to put back", async () => {
    const folder = newFolder("newer");
    await start(folder, before);
    await start(folder, current);
    const copy = path.join(path.dirname(folder), "data-before-0.3.0");

    const refused = start(folder, before);
    await expect(refused).rejects.toThrow(`The data in ${folder} was last opened by sluis 0.3.0, which changed its database in a way this sluis (0.2.0) doesn't know, so it isn't opened.`);
    await expect(refused).rejects.toThrow(`Install sluis 0.3.0 or newer to go on with it. Or, to stay on 0.2.0, quit sluis, move ${folder} aside and give ${copy} its name`);
    // Nothing changed: the folder still says 0.3.0, and 0.3.0 opens it with nothing to run.
    expect(versionIn(folder).version).toBe("0.3.0");
    expect(await start(folder, current)).toEqual({ lastOpenedBy: "0.3.0" });
  }, 120_000);

  it("refuses it by the database's own record too, when the folder doesn't say or says an older version", async () => {
    const folder = newFolder("unsaid");
    await start(folder, current);
    rmSync(path.join(folder, "version.json"));
    await expect(start(folder, older)).rejects.toThrow(/last opened by a newer sluis, .* Install the newest sluis to go on with it\.$/);
    // Nothing written, and the database closed again: the version that knows it opens it.
    expect(existsSync(path.join(folder, "version.json"))).toBe(false);
    expect(await start(folder, current)).toEqual({});

    // A file a newer version didn't get to write after migrating: it names a version that can't be the one.
    writeFileSync(path.join(folder, "version.json"), JSON.stringify({ version: "0.1.0", migration: journal.entries[total - 3] }));
    await expect(start(folder, older)).rejects.toThrow(/last opened by a newer sluis, which changed its database in a way this sluis \(0\.1\.0\) doesn't know/);
  }, 60_000);

  it("opens a folder an older version of the same migrations can run: going back across a release with no new migrations works", async () => {
    const folder = newFolder("same");
    await start(folder, current);
    expect(await start(folder, sluis("0.2.9"))).toEqual({ lastOpenedBy: "0.3.0" });
    expect(versionIn(folder).version).toBe("0.2.9");
    expect(beside(folder)).toEqual(["data"]);
  }, 60_000);

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "changes nothing when the copy can't be made, and says why",
    async () => {
      const folder = newFolder("nocopy");
      const parent = path.dirname(folder);
      await start(folder, older);
      chmodSync(parent, 0o500);
      try {
        await expect(start(folder, current)).rejects.toThrow(`Couldn't keep a copy of ${folder} before sluis 0.3.0 changes its database, so nothing in it was changed:`);
      } finally {
        chmodSync(parent, 0o700);
      }
      expect(await start(folder, older, async (database) => expect(await migrationsIn(database)).toBe(total - 2))).toEqual({ lastOpenedBy: "0.1.0" });
      expect(beside(folder)).toEqual(["data"]);
    },
    60_000,
  );

  it("runs what comes before the migrations only on a database a version before left, before they run: there's nothing to take along from a new one", async () => {
    const folder = newFolder("before");
    /** How many migrations the database had run when the hook ran, at each start. */
    const seen: number[] = [];
    const hooks = {
      beforeMigrating: async (db: Parameters<NonNullable<NonNullable<Parameters<typeof openFolderDatabase>[2]>["beforeMigrating"]>>[0]) => {
        const { rows } = await db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
        seen.push(rows[0]!.n);
      },
    };
    // A new folder: nothing was there before.
    await start(folder, older, undefined, hooks);
    expect(seen).toEqual([]);
    // The same version again: nothing to run.
    await start(folder, older, undefined, hooks);
    expect(seen).toEqual([]);
    // A newer version: once, on the database as the version before left it, and the migrations ran after.
    await start(folder, current, async (database) => expect(await migrationsIn(database)).toBe(total), hooks);
    expect(seen).toEqual([total - 2]);
  }, 60_000);

  it("lets no copy outlive a factory reset or new keys: each holds the keys and the tokens they sealed", async () => {
    const folder = newFolder("reset");
    await start(folder, older);
    await start(folder, current);
    expect(beside(folder)).toEqual(["data", "data-before-0.3.0"]);
    forgetKeys(folder);
    expect(beside(folder)).toEqual(["data"]);

    mkdirSync(path.join(path.dirname(folder), "data-before-0.2.0", "db"), { recursive: true });
    // The settings, and a file by their name from before it said the file takes comments, which the next start would take along as the settings.
    // The memories too, with their schema: what the agent knows and the fields' memories go with a factory reset.
    for (const name of ["settings.jsonc", "settings.json", "settings.schema.json", "variables.jsonc", "variables.schema.json", "memories.jsonc", "memories.schema.json"]) writeFileSync(path.join(folder, name), "{}\n");
    writeFileSync(path.join(folder, "notes-of-mine.txt"), "mine\n");
    emptyFolder(folder);
    expect([beside(folder), readdirSync(folder).sort()]).toEqual([["data"], ["notes-of-mine.txt"]]);
  }, 60_000);
});
