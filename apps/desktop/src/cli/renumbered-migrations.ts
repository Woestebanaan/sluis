/**
 * `pnpm db:renumbered`: once, for a data folder whose database ran the `github` branch's three
 * migrations under the numbers they had before main's 0.71.0 was merged into the branch
 * (docs/progress-log.md, 2026-12-19, "main's 0.71.0 is merged into `github`"). Main had shipped
 * 0040 and 0041, so the branch's `tool_fields`, `item_fields` and `third_tool` became 0042 to
 * 0044, with later times in the journal. drizzle's migrator runs what's later than the last
 * migration a database ran, so on such a database the merged build runs main's two and then
 * `tool_fields` again, which fails, and the folder isn't opened.
 *
 * What this does, in one transaction, after a copy of the folder is kept beside it: the records
 * of the three take their new times, and main's two, which that database never ran, are run from
 * their own files and recorded. Then the database is what a new one is, and sluis opens it.
 * It changes nothing in a database that isn't in that state, and says so.
 *
 * The folder is SLUIS_DATA_DIR's, else ~/.local/share/sluis; the root's script points it at
 * `pnpm dev`'s (scripts/dev.mjs). Stop sluis first. Remove this file and its two scripts once
 * every such folder has been through it.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { safeErrorText } from "@planner/db";
import { z } from "zod";
import { DATABASE_DIR, dataFolder, keepCopy, lockFolder } from "../folder";
import { resources } from "../resources";

/** The branch's three: the time each had in the journal before the merge, and its name since. */
const RENUMBERED = [
  { was: 1797666930688, tag: "0042_tool_fields" },
  { was: 1797666931171, tag: "0043_item_fields" },
  { was: 1797671676846, tag: "0044_third_tool" },
];
/** Main's two, which a database of the branch never ran. */
const MAINS = ["0040_drop_kind_tests", "0041_network_none_is_an_empty_list"];

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string().min(1), when: z.number().int() })).min(1) });

/** When each migration of this build was written, by its name in drizzle's journal. */
function journalTimes(): Map<string, number> {
  const file = path.join(resources.migrations, "meta", "_journal.json");
  const parsed = journalSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error(`${file} isn't the list of migrations sluis expects. Check out the branch again.`);
  const times = new Map(parsed.data.entries.map(({ tag, when }) => [tag, when]));
  const missing = [...MAINS, ...RENUMBERED.map((one) => one.tag)].filter((tag) => !times.has(tag));
  if (missing.length > 0) throw new Error(`This build has no migration ${missing.join(", ")}, so it isn't the one this is for: \`github\` with main's 0.71.0 merged in. Check out that branch and run this again.`);
  return times;
}

async function openClient(folder: string): Promise<PGlite> {
  const client = new PGlite({ dataDir: path.join(folder, DATABASE_DIR), extensions: { vector, pg_trgm } });
  await client.waitReady;
  return client;
}

/** When each migration the database ran was written, as drizzle recorded it. */
async function timesRun(client: PGlite): Promise<number[]> {
  const table = await client.query<{ found: string | null }>(`select to_regclass('drizzle.__drizzle_migrations')::text as found`);
  if (!table.rows[0]?.found) return [];
  const rows = await client.query<{ created_at: string | null }>(`select created_at::text as created_at from drizzle.__drizzle_migrations order by created_at`);
  return rows.rows.flatMap((row) => (row.created_at === null ? [] : [Number(row.created_at)]));
}

async function main(): Promise<void> {
  const folder = dataFolder(process.env);
  if (!existsSync(path.join(folder, DATABASE_DIR))) {
    console.log(`There's no database in ${folder}, so there's nothing to do. sluis makes one when it starts.`);
    return;
  }
  const times = journalTimes();
  const timeOf = (tag: string) => times.get(tag)!;
  const release = lockFolder(folder);
  let client: PGlite | undefined;
  try {
    client = await openClient(folder);
    const run = await timesRun(client);
    const old = RENUMBERED.filter((one) => run.includes(one.was));
    if (old.length === 0) {
      console.log(`The database in ${folder} didn't run the three migrations under their old numbers, or was already put right, so nothing was changed. Start sluis as usual.`);
      return;
    }
    // Only the states the branch could have left: its migrations in order, and nothing this build doesn't know.
    const known = new Set([...times.values(), ...RENUMBERED.map((one) => one.was)]);
    const unknown = run.filter((time) => !known.has(time));
    const inOrder = old.every((one, index) => one === RENUMBERED[index]);
    const already = RENUMBERED.filter((one) => run.includes(timeOf(one.tag)));
    if (unknown.length > 0 || !inOrder || already.length > 0) {
      throw new Error(
        `The database in ${folder} isn't as the \`github\` branch left it before the merge (${unknown.length > 0 ? `it ran ${unknown.length === 1 ? "a migration" : `${unknown.length} migrations`} this build doesn't know` : !inOrder ? "it ran a later one of the three without an earlier one" : "it has some of the three under both their old and new times"}), so nothing was changed. Move the folder aside and start sluis on a new one, or ask for a look at this one.`,
      );
    }
    const mains = MAINS.filter((tag) => !run.includes(timeOf(tag)));

    // As sluis does before a migration: a copy of the folder, made while nothing holds the database open.
    await client.close();
    client = undefined;
    const copy = await keepCopy(folder, resources.version);
    console.log(`Kept a copy of ${folder} in ${copy}. To go back to it, move the folder aside and give the copy its name.`);
    client = await openClient(folder);

    await client.transaction(async (tx) => {
      for (const tag of mains) {
        const text = readFileSync(path.join(resources.migrations, `${tag}.sql`), "utf8");
        for (const statement of text.split("--> statement-breakpoint")) await tx.exec(statement);
        // As drizzle records one: the file's hash, and its time in the journal.
        await tx.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)`, [createHash("sha256").update(text).digest("hex"), timeOf(tag)]);
      }
      for (const one of old) await tx.query(`update drizzle.__drizzle_migrations set created_at = $1 where created_at = $2`, [timeOf(one.tag), one.was]);
    });

    const after = await timesRun(client);
    const left = [...times].filter(([, when]) => !after.includes(when)).map(([tag]) => tag);
    console.log(`Put right: ${old.map((one) => one.tag).join(", ")} ${old.length === 1 ? "has its new time" : "have their new times"}${mains.length > 0 ? `, and ${mains.join(" and ")} ${mains.length === 1 ? "was" : "were"} run and recorded` : ""}.`);
    console.log(left.length > 0 ? `Start sluis as usual: it runs ${left.join(", ")}, which this database hadn't yet.` : "Start sluis as usual: the database has every migration of this build.");
  } finally {
    await client?.close().catch(() => undefined);
    release();
  }
}

main().catch((error: unknown) => {
  console.error(safeErrorText(error));
  process.exitCode = 1;
});
