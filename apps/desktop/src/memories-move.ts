/**
 * The memories of a database from before they were a file (PLAN.md M30, "Where they're kept"):
 * until 0.64 the table field_memories held what I changed about each field's agent. They're
 * written to memories.jsonc in the data folder here, once, before the migration that takes the
 * table away runs (database.ts), so a start that stops halfway loses nothing: the file is
 * there first. A field the file already says something about keeps what the file says.
 *
 * Should the file not take them, the start goes on, and says where they still are: in the copy
 * of the database kept beside the folder before this version changed it.
 */
import { asSluisCameWithIt, FIELD_AGENTS, FIELD_NAMES, type StoredMemories } from "@planner/core";
import { fieldMemoriesBeforeTheFile, safeErrorText, type Db } from "@planner/db";
import { openMemoriesStore } from "@planner/memories";
import { log } from "@planner/telemetry";

export async function moveMemoriesToFile(db: Db, folder: string): Promise<void> {
  const kept = await fieldMemoriesBeforeTheFile(db);
  if (!kept) return;
  const fields: StoredMemories["fields"] = {};
  for (const field of FIELD_NAMES) {
    const memory = kept[field];
    // A row that says nothing sluis doesn't say itself, and one without the task its field needs, has nothing to move.
    if (!memory || asSluisCameWithIt(memory) || (memory.task === null && !FIELD_AGENTS[field].fromStart)) continue;
    fields[field] = memory;
  }
  const count = Object.keys(fields).length;
  if (count === 0) return;
  const store = await openMemoriesStore({ folder, watch: false, warn: (message) => log.warn(message) });
  try {
    await store.update((stored) => ({ next: { ...stored, fields: { ...fields, ...stored.fields } }, done: () => undefined }));
    log.info(`The memories of ${count === 1 ? "one field" : `${count} fields`} are in ${store.file} from now on: sluis keeps them in that file, which is yours to edit.`);
  } catch (error) {
    log.warn(
      `The fields' memories couldn't be written to ${store.file}: ${safeErrorText(error)} They're no longer in the database after this start; the copy kept beside the data folder before this version still has them.`,
    );
  } finally {
    store.close();
  }
}
