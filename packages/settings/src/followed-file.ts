/**
 * A file in the data folder that sluis follows and writes whole (PLAN.md milestone 28, M38):
 * what settings.jsonc's store (store.ts) and variables.jsonc's (variables-store.ts) do alike, in
 * one place, so the two files are followed and written the same way. The stores say what a
 * reading means and put their own words to what goes wrong.
 */
import { unwatchFile, watch, watchFile } from "node:fs";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** How long after the file changed it's read: an editor's save is often several writes. */
const SETTLE_MS = 100;
/** How often the file is looked at besides, for a change the watch didn't tell of. */
const LOOK_MS = 2_000;

/** Without the byte order mark some editors put at a file's start, which isn't JSON. */
export const withoutMark = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
export const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
export const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** One thing at a time: a reading never runs through a write, nor one write through another. */
export function turns(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

/** Puts `text` in the place of the file's, in one move. When it can't, the file is as it was, and what kept it is thrown. */
export async function writeWhole(file: string, text: string): Promise<void> {
  // A file that's a link to another place stays one: what it points at is replaced.
  const target = await realpath(file).catch(() => file);
  const mode = await stat(target).then((stats) => stats.mode & 0o777, () => 0o600);
  const beside = `${target}.${process.pid}.writing`;
  try {
    await writeFile(beside, text, { mode });
    await rename(beside, target);
  } catch (error) {
    await rm(beside, { force: true });
    throw error;
  }
}

/** Writes a file's schema, and again only when what's there isn't this version's. */
export async function keepSchema(file: string, schema: object): Promise<void> {
  const text = `${JSON.stringify(schema, null, 2)}\n`;
  if ((await readFile(file, "utf8").catch(() => undefined)) !== text) await writeFile(file, text, { mode: 0o600 });
}

/** Tells `changed` a moment after `name` in `folder` changed, and `lost` when the watch ended. Returns what stops both. */
export function follow(folder: string, name: string, changed: () => void, lost: (error: Error) => void): () => void {
  const file = path.join(folder, name);
  let settling: NodeJS.Timeout | undefined;
  const soon = (): void => {
    clearTimeout(settling);
    settling = setTimeout(changed, SETTLE_MS);
  };
  // The folder, not the file: an editor that saves through a new file and a rename leaves a watch on the old one behind.
  // Neither watch keeps the process going by itself.
  const watcher = watch(folder, { persistent: false }, (_event, changedName) => {
    if (changedName === null || changedName === name) soon();
  });
  watcher.on("error", lost);
  // And a slower look at the file itself: a watch misses what happens while it starts, some file
  // systems tell it nothing, and a file that's a link changes somewhere else.
  watchFile(file, { interval: LOOK_MS, persistent: false }, soon);
  return () => {
    clearTimeout(settling);
    watcher.close();
    unwatchFile(file, soon);
  };
}
