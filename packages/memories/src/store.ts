/**
 * The memories' store (PLAN.md M30, "Where they're kept"): the one thing that reads, watches
 * and writes memories.jsonc in the data folder, where what the agent knows and each field's
 * memory are kept. The file is mine to open in an editor, so the store follows it as it's
 * saved, and keeps every comment where it is when it changes a line (file.ts). No token or key
 * is in it (CLAUDE.md, hard rule 7): a sentence that reads like one is refused, in the file and
 * in a change.
 *
 * - It reads the file when it opens and whenever the file changes, mine or an editor's (a watch
 *   on the folder, and a look at the file every two seconds for what a watch misses). Whoever
 *   shows the memories hears that they changed.
 * - No file: every memory is as sluis comes with it. One is made at the first change, with
 *   comments that say what goes where (core's NEW_MEMORIES_FILE), or by `create`, so there's
 *   something to open in an editor. Nothing makes one only to say that nothing is kept.
 * - A file that can't be read changes nothing: the memories read before stay in use, the page
 *   is told where the mistake is, and the store never writes over a file it can't read.
 * - A memory with a mistake of its own keeps what was read of it before, and the other
 *   memories are read. A change of that memory is refused until the file is fixed; a change of
 *   another leaves its lines as I wrote them.
 * - `update` is the only way a memory is written, one change at a time: all of it or none,
 *   through a file beside it and a rename, so the file is never half written. What it's asked
 *   to keep is checked by the rules the file is read by, so it never writes what it wouldn't
 *   read.
 * - It writes memories.schema.json beside the file, so any editor completes and checks it.
 */
import { unwatchFile, watch, watchFile, type FSWatcher } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  FIELD_NAMES,
  fieldFileValue,
  KNOWLEDGE,
  KNOWLEDGE_LABEL,
  knowledgeFileValue,
  MEMORIES_FILE,
  MEMORIES_SCHEMA_FILE,
  MemoriesFileError,
  memoriesJsonSchema,
  MEMORY_NAMES,
  memoryLabel,
  NEW_MEMORIES_FILE,
  NO_MEMORIES,
  readMemoriesValue,
  sameMemory,
  type MemoriesAccess,
  type MemoriesProblem,
  type MemoriesReading,
  type MemoriesUpdate,
  type MemoryName,
  type StoredMemories,
} from "@planner/core";
import { changeMemoriesText, readMemoriesText } from "./file";

/** How long after the file changed it's read: an editor's save is often several writes. */
const SETTLE_MS = 100;
/** How often the file is looked at besides, for a change the watch didn't tell of. */
const LOOK_MS = 2_000;

export interface MemoriesState {
  /** Every memory in use: the file's, and for one with a mistake in the file, what was read of it before. */
  memories: StoredMemories;
  /** What's wrong in the file, each with its line when it has one, and the memory it keeps from being read. */
  problems: MemoriesProblem[];
  /** Whether there's a file. Without one every memory is as sluis comes with it. */
  exists: boolean;
}

export interface MemoriesStore extends MemoriesAccess {
  /** Where memories.jsonc is. */
  readonly file: string;
  state(): MemoriesState;
  /** Tells the listener after every change of the state. Returns what stops that. */
  onChange(listener: () => void): () => void;
  /** Makes the file when there's none, with the comments a new one starts with, so there's something to open in an editor. */
  create(): Promise<void>;
  /** Removes the file: every memory is as sluis comes with it. For a reset I start in the app's own window. */
  clear(): Promise<void>;
  /** Reads the file again now, without waiting to be told it changed. */
  reload(): Promise<void>;
  close(): void;
}

export interface MemoriesStoreOptions {
  /** The data folder. */
  folder: string;
  /** Whether to follow the file while it's open. Off for a tool that reads once. */
  watch?: boolean;
  /** Told what the store can't tell anyone else: a listener that threw, a folder it can't watch. */
  warn?: (message: string) => void;
}

/** Without the byte order mark some editors put at a file's start, which isn't JSON. */
const withoutMark = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const sameState = (a: MemoriesState, b: MemoriesState): boolean => JSON.stringify(a) === JSON.stringify(b);
const differ = (a: StoredMemories, b: StoredMemories, names: readonly MemoryName[] = MEMORY_NAMES): boolean => names.some((name) => !sameMemory(a, b, name));

/** The memories with each one taken from where it counts, in the fields' own order: two readings that say the same are the same. */
function memoriesFrom(source: (name: MemoryName) => StoredMemories): StoredMemories {
  const fields: StoredMemories["fields"] = {};
  for (const field of FIELD_NAMES) {
    const stored = source(field).fields[field];
    if (stored) fields[field] = stored;
  }
  return { knowledge: source(KNOWLEDGE).knowledge, fields };
}

/** What the file would hold for these memories, without the ones it has a mistake at: for checking a change by the rules the file is read by. */
function fileValueOf(memories: StoredMemories, without: readonly MemoryName[]): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const field of FIELD_NAMES) {
    const stored = memories.fields[field];
    if (stored && !without.includes(field)) fields[field] = fieldFileValue(stored);
  }
  return { ...(memories.knowledge && !without.includes(KNOWLEDGE) ? { [KNOWLEDGE]: knowledgeFileValue(memories.knowledge) } : {}), fields };
}

/** One thing at a time: a reading never runs through a write, nor one change through another. */
function turns(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

/** The state, and who hears of a change of it: only one that differs is told. */
function told(start: MemoriesState, warn: (message: string) => void) {
  let current = start;
  const listeners = new Set<() => void>();
  return {
    state: () => current,
    settle: (next: MemoriesState): void => {
      if (sameState(current, next)) return;
      current = next;
      for (const listener of listeners) {
        try {
          listener();
        } catch (error) {
          warn(`Something that follows the memories failed after a change of them: ${words(error)}`);
        }
      }
    },
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close: () => listeners.clear(),
  };
}

export async function openMemoriesStore(options: MemoriesStoreOptions): Promise<MemoriesStore> {
  const file = path.join(options.folder, MEMORIES_FILE);
  const warn = options.warn ?? (() => undefined);
  const { state, settle, onChange, close } = told({ memories: NO_MEMORIES, problems: [], exists: false }, warn);
  const inTurn = turns();

  /** The file's text as last read. Undefined: there's no file. */
  let text: string | undefined;
  /** What the text as last read says, without the memories it has a mistake at. Of an earlier text while this one can't be read. */
  let reading: MemoriesReading = readMemoriesValue({});
  /** What's wrong in the file as last read, in the file's own words: `state().problems` adds what counts meanwhile. */
  let fileProblems: MemoriesProblem[] = [];
  /** Whether a reading ever went well, for what a mistake's message says counts meanwhile. */
  let readOnce = false;
  let unreadable = false;
  /** The file was there and couldn't be opened, so the next reading counts even of the same text. */
  let closedToMe = false;

  const read = async (): Promise<void> => {
    let next: string | undefined;
    try {
      next = withoutMark(await readFile(file, "utf8"));
    } catch (error) {
      if (!isMissing(error)) {
        [unreadable, closedToMe] = [true, true];
        fileProblems = [{ message: `memories.jsonc can't be opened: ${words(error)}` }];
        const meanwhile = `Until it can, sluis goes by ${readOnce ? "the memories it read before" : "the memories it comes with"}.`;
        settle({ memories: state().memories, problems: fileProblems.map((problem) => ({ ...problem, message: `${problem.message} ${meanwhile}` })), exists: true });
        return;
      }
    }
    if (next === text && readOnce && !closedToMe) return;
    [text, closedToMe] = [next, false];
    const parsed = readMemoriesText(next ?? "");
    [unreadable, fileProblems] = [!parsed.readable, parsed.problems];
    const before = state().memories;
    if (!parsed.readable) {
      const meanwhile = readOnce ? "Until that's fixed, sluis goes by the memories it read before." : "Until that's fixed, nothing in the file counts.";
      settle({ memories: before, problems: parsed.problems.map((problem) => ({ ...problem, message: `${problem.message} ${meanwhile}` })), exists: true });
      return;
    }
    [reading, readOnce] = [parsed.reading, true];
    const { broken } = parsed.reading;
    const problems = parsed.problems.map((problem) => {
      // A line that means nothing is passed over, and keeps nothing from being read.
      if (!problem.memory) return problem;
      const meanwhile = sameMemory(before, NO_MEMORIES, problem.memory) ? "Until that's fixed, nothing of this memory is read." : "Until that's fixed, sluis goes by what it read of this memory before.";
      return { ...problem, message: `${problem.message} ${meanwhile}` };
    });
    settle({ memories: memoriesFrom((name) => (broken.includes(name) ? before : parsed.reading.memories)), problems, exists: next !== undefined });
  };

  const write = async (next: string): Promise<void> => {
    // A file that's a link to another place stays one: what it points at is replaced.
    const target = await realpath(file).catch(() => file);
    const mode = await stat(target).then((stats) => stats.mode & 0o777, () => 0o600);
    const beside = `${target}.${process.pid}.writing`;
    try {
      await writeFile(beside, next, { mode });
      await rename(beside, target);
    } catch (error) {
      await rm(beside, { force: true });
      throw new MemoriesFileError(`memories.jsonc couldn't be written: ${words(error)} Nothing was saved.`);
    }
  };

  /** Writes what should be kept into the file, or refuses with what to do. For memories that differ from the ones in use. */
  const keep = async (next: StoredMemories): Promise<void> => {
    if (unreadable) {
      throw new MemoriesFileError(`${fileProblems[0]?.message ?? "memories.jsonc can't be read."} sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away.`);
    }
    const { broken } = reading;
    const touched = broken.find((name) => !sameMemory(next, state().memories, name));
    if (touched) {
      const problem = fileProblems.find((one) => one.memory === touched);
      const whose = touched === KNOWLEDGE ? KNOWLEDGE_LABEL : `${memoryLabel(touched)}'s memory`;
      const where = problem?.line === undefined ? "" : `, on line ${problem.line}`;
      throw new MemoriesFileError(`${whose} can't be changed while memories.jsonc has a mistake in it${where}: ${problem?.message ?? "it can't be read."} Nothing was saved: fix it in the file first.`);
    }
    // By the rules the file is read by: what it wouldn't read is never written, and what it reads another way is kept that way.
    const wanted = readMemoriesValue(fileValueOf(next, broken));
    const [wrong] = wanted.problems;
    if (wrong) throw new MemoriesFileError(`memories.jsonc can't keep that: ${wrong.message} Nothing was saved.`);
    const mine = MEMORY_NAMES.filter((name) => !broken.includes(name));
    // No file is made only to say that nothing is kept.
    if (!differ(wanted.memories, reading.memories, mine)) return;
    const written = changeMemoriesText(text ?? NEW_MEMORIES_FILE, reading.memories, wanted.memories, broken);
    const check = readMemoriesText(written);
    if (!check.readable || differ(check.reading.memories, wanted.memories, mine)) {
      throw new MemoriesFileError("sluis couldn't make that change in memories.jsonc the way the file is written now, so nothing was saved. Make the change in the file itself.");
    }
    await write(written);
    await read();
  };

  const update = async <T>(work: (stored: StoredMemories) => Promise<MemoriesUpdate<T>> | MemoriesUpdate<T>): Promise<T> => {
    await read();
    const { next, done } = await work(state().memories);
    if (next && differ(next, state().memories)) await keep(next);
    return done();
  };

  await mkdir(options.folder, { recursive: true });
  const schema = `${JSON.stringify(memoriesJsonSchema(), null, 2)}\n`;
  const schemaFile = path.join(options.folder, MEMORIES_SCHEMA_FILE);
  if ((await readFile(schemaFile, "utf8").catch(() => undefined)) !== schema) await writeFile(schemaFile, schema, { mode: 0o600 });
  await read();

  let watcher: FSWatcher | undefined;
  let settling: NodeJS.Timeout | undefined;
  const readSoon = (): void => {
    clearTimeout(settling);
    settling = setTimeout(() => void inTurn(read).catch((error: unknown) => warn(`memories.jsonc changed, and reading it failed: ${words(error)}`)), SETTLE_MS);
  };
  if (options.watch ?? true) {
    // The folder, not the file: an editor that saves through a new file and a rename leaves a watch on the old one behind.
    // Neither watch keeps the process going by itself.
    watcher = watch(options.folder, { persistent: false }, (_event, name) => {
      if (name === null || name === MEMORIES_FILE) readSoon();
    });
    watcher.on("error", (error) => warn(`sluis is no longer told when memories.jsonc changes (${words(error)}), so a change made in the file counts a few seconds later than it did. One made on the Memories page still counts at once.`));
    // And a slower look at the file itself: a watch misses what happens while it starts, some file
    // systems tell it nothing, and a file that's a link changes somewhere else.
    watchFile(file, { interval: LOOK_MS, persistent: false }, readSoon);
  }

  return {
    file,
    state,
    onChange,
    read: () => Promise.resolve(state().memories),
    update: (work) => inTurn(() => update(work)),
    create: () =>
      inTurn(async () => {
        await read();
        if (text !== undefined || unreadable) return;
        await write(NEW_MEMORIES_FILE);
        await read();
      }),
    clear: () =>
      inTurn(async () => {
        try {
          // A file that's a link to another place: the link goes, and what it points at is left as it is.
          await rm(file, { force: true });
        } catch (error) {
          throw new MemoriesFileError(`memories.jsonc couldn't be removed: ${words(error)} Every memory is as it was.`);
        }
        await read();
      }),
    reload: () => inTurn(read),
    close: () => {
      clearTimeout(settling);
      watcher?.close();
      unwatchFile(file, readSoon);
      close();
    },
  };
}

/**
 * The same without a file: memories kept in memory, for a test, the evals and the browser
 * tests' server. Nothing is ever wrong in it, `create` has nothing to make, and `clear`
 * empties it.
 */
export function memoriesInMemory(start?: StoredMemories): MemoriesStore {
  const { state, settle, onChange, close } = told({ memories: start ?? NO_MEMORIES, problems: [], exists: start !== undefined }, () => undefined);
  const inTurn = turns();
  return {
    file: `${MEMORIES_FILE} (in memory)`,
    state,
    onChange,
    read: () => Promise.resolve(state().memories),
    update: (work) =>
      inTurn(async () => {
        const { next, done } = await work(state().memories);
        if (next && differ(next, state().memories)) settle({ memories: next, problems: [], exists: true });
        return done();
      }),
    create: () => Promise.resolve(),
    clear: () => inTurn(() => Promise.resolve(settle({ memories: NO_MEMORIES, problems: [], exists: false }))),
    reload: () => Promise.resolve(),
    close,
  };
}
