/**
 * `pnpm --filter @planner/desktop seed:scale --items 20000 [--replace]`: fills a data folder
 * with generated work items, for measuring the desktop spike (PLAN.md milestone 25,
 * docs/notes/desktop.md). The generator (packages/db/src/seed-scale.ts) on the one
 * connection PGlite has: the items with their dates, sprints and links, boards and cards, 250
 * open drafts, and one stored version an item so the activity has something to page through.
 *
 * It replaces every work item in the folder, so it only fills a folder that's empty or already
 * generated unless --replace is given, and sluis mustn't be running on it.
 */
import { parseArgs } from "node:util";
import { safeErrorText } from "@planner/db";
import { countRealItems, seedScale, seedScaleBoards } from "@planner/db/seed-scale";
import { sql } from "drizzle-orm";
import { openFolderDatabase } from "../database";
import { dataFolder, lockFolder } from "../folder";
import { resources } from "../resources";

const { values } = parseArgs({ options: { items: { type: "string", default: "20000" }, replace: { type: "boolean", default: false } } });
const items = Number(values.items);
if (!Number.isInteger(items) || items < 100) {
  console.error(`--items must be a whole number of at least 100, not "${values.items}".`);
  process.exit(1);
}

const folder = dataFolder(process.env);
const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`;
let release: (() => void) | undefined;
let close: (() => Promise<void>) | undefined;
try {
  release = lockFolder(folder);
  const { database } = await openFolderDatabase(folder, resources);
  close = database.close;
  const { db } = database;

  const real = await countRealItems(db);
  if (real > 0 && !values.replace) {
    throw new Error(`${folder} has ${real.toLocaleString("en")} work items that weren't generated. Use another folder (SLUIS_DATA_DIR), or run with --replace to delete them.`);
  }

  let started = performance.now();
  console.log(`Generating ${items.toLocaleString("en")} work items in ${folder}, on one connection.`);
  const counts = await seedScale(db, { items, concurrency: 1 });
  for (const row of counts.bySourceAndKind) console.log(`  ${row.source.padEnd(13)} ${row.kind.padEnd(8)} ${row.count.toLocaleString("en")}`);
  console.log(`Loaded ${counts.items.toLocaleString("en")} work items in ${seconds(started)}.`);

  started = performance.now();
  const made = await seedScaleBoards(db, { rawBytes: 2000, drafts: 50, concurrency: 1 });
  console.log(`Made ${made.boards} boards with ${made.placements.toLocaleString("en")} cards and ${made.drafts} open drafts in ${seconds(started)}.`);

  // What a first full sync leaves: one version an item, as the item is, read at its last change.
  started = performance.now();
  await db.execute(sql`delete from work_item_versions`);
  await db.execute(sql`
    insert into work_item_versions (item_id, revision, data, valid_from, synced_by)
    select w.id, w.revision, to_jsonb(w) - 'raw' - 'search' - 'embedding', w.updated_at, 'full' from work_items w`);
  await db.execute(sql`analyze work_item_versions`);
  console.log(`Stored a version of each item in ${seconds(started)}.`);
} catch (error) {
  console.error(safeErrorText(error));
  process.exitCode = 1;
} finally {
  await close?.();
  release?.();
}
