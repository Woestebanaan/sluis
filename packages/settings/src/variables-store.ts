/**
 * variables.jsonc in the data folder (PLAN.md M38): my own variables, a name and a text each,
 * which a setting names as `${variable:name}` (core's variables.ts). The settings' store opens
 * this one and fills the variables in; nothing else reads the file. It's followed, and written,
 * as settings.jsonc is (store.ts): an editor's change counts once it's saved, a file with a
 * mistake in it changes nothing and is never written over, and every other line stays as I
 * wrote it.
 *
 * A line of it that's no variable (a name that reads like a token's, a value that isn't a text)
 * isn't used, and said. Like settings.jsonc it's only for the app's own window to change, so
 * nothing of the agent's and no job may import this package (.dependency-cruiser.cjs).
 */
import { unwatchFile, watch, watchFile, type FSWatcher } from "node:fs";
import { readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { NEW_VARIABLES_FILE, readVariables, sameValue, variableNameProblem, VARIABLES_FILE, VARIABLES_SCHEMA_FILE, variablesJsonSchema, variableValueProblem, type Variables, type VariablesProblem } from "@planner/core";
import { changeSettingsText, readSettingsText, type FileWords } from "./file";

const WORDS: FileWords = { file: VARIABLES_FILE, line: "variable", key: "name" };
/** How long after the file changed it's read, and how often it's looked at besides (as store.ts). */
const SETTLE_MS = 100;
const LOOK_MS = 2_000;

interface VariablesState {
  variables: Variables;
  /** What's wrong in the file, each with its line when it has one. */
  problems: VariablesProblem[];
}

/** A change the store refuses, with what to do. Nothing was written. */
export class VariablesFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VariablesFileError";
  }
}

export interface VariablesChange {
  set?: Variables;
  remove?: readonly string[];
}

export interface VariablesStore {
  readonly file: string;
  state(): VariablesState;
  /** What the variables would be after a change, checked; nothing is written. */
  after(change: VariablesChange): Promise<Variables>;
  change(change: VariablesChange): Promise<void>;
  /** Makes the file when there's none, so there's something to open in an editor. */
  create(): Promise<void>;
  /** Takes the file away: for a reset I start in the app's own window. */
  clear(): Promise<void>;
  reload(): Promise<void>;
  close(): void;
}

const withoutMark = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** `changed` is told after every change of the state. */
export async function openVariablesStore(options: { folder: string; watch: boolean; warn: (message: string) => void; changed: () => void }): Promise<VariablesStore> {
  const { folder, warn } = options;
  const file = path.join(folder, VARIABLES_FILE);
  let text: string | undefined;
  let current: VariablesState = { variables: {}, problems: [] };
  let readOnce = false;
  /** What keeps the file from being read, and so from being written. */
  let unreadable: string | undefined;

  const settle = (next: VariablesState): void => {
    if (sameValue(current, next)) return;
    current = next;
    options.changed();
  };

  const read = async (): Promise<void> => {
    let next: string | undefined;
    try {
      next = withoutMark(await readFile(file, "utf8"));
    } catch (error) {
      if (!isMissing(error)) {
        unreadable = `variables.jsonc can't be opened: ${words(error)}`;
        settle({ variables: current.variables, problems: [{ message: `${unreadable} Until it can, sluis goes by the variables it read before.` }] });
        // The next reading counts even of the same text.
        readOnce = false;
        return;
      }
    }
    if (next === text && readOnce) return;
    [text, readOnce] = [next, true];
    const parsed = readSettingsText(next ?? "", WORDS);
    if (!parsed.readable) {
      unreadable = parsed.problems[0]?.message ?? "variables.jsonc can't be read.";
      settle({ variables: current.variables, problems: parsed.problems.map(({ line, message }) => ({ ...(line === undefined ? {} : { line }), message: `${message} Until that's fixed, sluis goes by the variables it read before.` })) });
      return;
    }
    unreadable = undefined;
    const { variables, problems } = readVariables(parsed.values);
    settle({
      variables,
      problems: [
        ...parsed.problems.map(({ id, line, message }) => ({ ...(id === undefined ? {} : { name: id }), ...(line === undefined ? {} : { line }), message })),
        ...problems.map((problem) => {
          const line = problem.name === undefined ? undefined : parsed.lineOf(problem.name);
          return line === undefined ? problem : { ...problem, line };
        }),
      ],
    });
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
      throw new VariablesFileError(`variables.jsonc couldn't be written: ${words(error)} Nothing was saved.`);
    }
  };

  /** One thing at a time, as store.ts. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };

  const checked = ({ set = {}, remove = [] }: VariablesChange): Variables => {
    if (unreadable !== undefined) throw new VariablesFileError(`${unreadable} sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away.`);
    for (const [name, value] of Object.entries(set)) {
      const problem = variableNameProblem(name) ?? variableValueProblem(value);
      if (problem) throw new VariablesFileError(`${problem} Nothing was saved.`);
    }
    const next: Record<string, string> = { ...current.variables };
    for (const name of remove) delete next[name];
    for (const [name, value] of Object.entries(set)) next[name] = value.trim();
    return next;
  };

  const schema = `${JSON.stringify(variablesJsonSchema(), null, 2)}\n`;
  const schemaFile = path.join(folder, VARIABLES_SCHEMA_FILE);
  if ((await readFile(schemaFile, "utf8").catch(() => undefined)) !== schema) await writeFile(schemaFile, schema, { mode: 0o600 });
  await read();

  let watcher: FSWatcher | undefined;
  let settling: NodeJS.Timeout | undefined;
  const readSoon = (): void => {
    clearTimeout(settling);
    settling = setTimeout(() => void inTurn(read).catch((error: unknown) => warn(`variables.jsonc changed, and reading it failed: ${words(error)}`)), SETTLE_MS);
  };
  if (options.watch) {
    watcher = watch(folder, { persistent: false }, (_event, name) => {
      if (name === null || name === VARIABLES_FILE) readSoon();
    });
    watcher.on("error", (error) => warn(`sluis is no longer told when variables.jsonc changes (${words(error)}), so a change made in the file counts a few seconds later than it did.`));
    watchFile(file, { interval: LOOK_MS, persistent: false }, readSoon);
  }

  return {
    file,
    state: () => current,
    after: (change) =>
      inTurn(async () => {
        await read();
        return checked(change);
      }),
    change: (change) =>
      inTurn(async () => {
        await read();
        const next = checked(change);
        // No file is made only to say there's none of mine.
        if (text === undefined && Object.keys(next).length === 0) return;
        const set = Object.fromEntries(Object.keys(change.set ?? {}).map((name) => [name, next[name]]));
        const written = changeSettingsText(text ?? NEW_VARIABLES_FILE, { set, remove: change.remove ?? [] });
        if (written === text) return;
        await write(written);
        await read();
      }),
    create: () =>
      inTurn(async () => {
        await read();
        if (text !== undefined || unreadable !== undefined) return;
        await write(NEW_VARIABLES_FILE);
        await read();
      }),
    clear: () =>
      inTurn(async () => {
        // A file that's a link to another place: the link goes, and what it points at is left as it is.
        await rm(file, { force: true });
        await read();
      }),
    reload: () => inTurn(read),
    close: () => {
      clearTimeout(settling);
      watcher?.close();
      unwatchFile(file, readSoon);
    },
  };
}
