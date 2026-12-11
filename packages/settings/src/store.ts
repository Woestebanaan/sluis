/**
 * The settings store (PLAN.md milestone 28): the one thing that reads, watches and writes
 * settings.json in the data folder. Every setting that isn't a secret is in that file once it
 * differs from its default; tokens and keys are never in it (CLAUDE.md, hard rule 7): a
 * setting that needs one names it, `${secret:name}` (core's secrets.ts), and a token written
 * there is refused, in the file and in a change, without being repeated.
 *
 * - It reads the file when it opens and whenever the file changes, mine or an editor's (a watch
 *   on the folder, and a look at the file every two seconds for what a watch misses), and works
 *   out each setting's value from the layers (core's settings-layers.ts). Whoever built
 *   something from the settings hears which ones changed, and what has to follow.
 * - A file with a mistake in it changes nothing: what was read before stays in use, the page is
 *   told where the mistake is, and the store never writes over a file it can't read.
 * - `change` is the only way a line is written, and it's for the app's own window (the public
 *   port's settings route). It checks first and writes all or nothing, through a file beside it
 *   and a rename, so the file is never half written. Jobs read; nothing of the agent's may
 *   import this package (.dependency-cruiser.cjs).
 * - It writes settings.schema.json beside the file, so any editor completes and checks it.
 */
import { unwatchFile, watch, watchFile, type FSWatcher } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  changedSettings,
  checkSetting,
  effectsOf,
  resolveSettings,
  sameValue,
  SETTINGS,
  settingsJsonSchema,
  type SettingEffect,
  type SettingId,
  type SettingLayer,
  type SettingsProblem,
  type SettingsValues,
} from "@planner/core";
import { changeSettingsText, readSettingsText } from "./file";

export const SETTINGS_FILE = "settings.json";
export const SETTINGS_SCHEMA_FILE = "settings.schema.json";

/** A new file's first lines: where its schema is, so an editor knows the settings from the start. */
const NEW_FILE = `{\n  "$schema": "./${SETTINGS_SCHEMA_FILE}"\n}\n`;

/** How long after the file changed it's read: an editor's save is often several writes. */
const SETTLE_MS = 100;
/** How often the file is looked at besides, for a change the watch didn't tell of. */
const LOOK_MS = 2_000;

interface SettingsState {
  /** Every setting's value in use. */
  values: SettingsValues;
  /** Where each one is from: its default, what sluis found, or the file. */
  from: Record<SettingId, SettingLayer>;
  /** What's wrong in the file, each with its line when it has one. */
  problems: SettingsProblem[];
  /** Counts up each time a value in use changed, so what was built from the settings knows it's old. */
  revision: number;
}

export interface SettingsChanged {
  /** The settings whose value in use changed. None when only the file's problems did. */
  ids: SettingId[];
  /** What has to follow, each thing once. */
  follows: SettingEffect[];
}

interface SettingsChanges {
  /** Values by id, as the page sends them. Each is checked; one that equals what counts without the file takes its line out. */
  set?: Readonly<Record<string, unknown>>;
  /** Ids to take out of the file: back to what sluis found, or the default. */
  reset?: readonly string[];
}

/** A change the store refuses, with what's wrong per setting and what to do. Nothing was written. */
export class SettingsFileError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join(" "));
    this.name = "SettingsFileError";
  }
}

export interface SettingsStore {
  /** Where settings.json is. */
  readonly file: string;
  state(): SettingsState;
  /** Tells the listener after every change of the state. Returns what stops that. */
  onChange(listener: (changed: SettingsChanged) => void): () => void;
  /** Writes lines of the file, all or none. Only for a change I make in the app's own window. */
  change(changes: SettingsChanges): Promise<SettingsState>;
  /** What sluis found in the tools, by id: the layer between the defaults and the file. */
  found(values: Readonly<Record<string, unknown>>): void;
  /** Reads the file again now, without waiting to be told it changed. */
  reload(): Promise<void>;
  close(): void;
}

export interface SettingsStoreOptions {
  /** The data folder. */
  folder: string;
  /** Whether to follow the file while it's open. Off for a tool that reads once. */
  watch?: boolean;
  found?: Readonly<Record<string, unknown>>;
  /** Told what the store can't tell anyone else: a listener that threw, a folder it can't watch. */
  warn?: (message: string) => void;
}

const isSettingId = (id: string): id is SettingId => Object.hasOwn(SETTINGS, id);
/** Without the byte order mark some editors put at a file's start, which isn't JSON. */
const withoutMark = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function openSettingsStore(options: SettingsStoreOptions): Promise<SettingsStore> {
  const file = path.join(options.folder, SETTINGS_FILE);
  const warn = options.warn ?? (() => undefined);
  const listeners = new Set<(changed: SettingsChanged) => void>();

  /** The file's text as last read. Undefined: there's no file. */
  let text: string | undefined;
  /** The lines of the last reading that had no mistake in it: what counts while the file has one. */
  let lines: Readonly<Record<string, unknown>> = {};
  /** Whether a reading ever went well, for what a mistake's message says counts meanwhile. */
  let readOnce = false;
  let unreadable = false;
  /** The file was there and couldn't be opened, so the next reading counts even of the same text. */
  let closedToMe = false;
  let fileProblems: SettingsProblem[] = [];
  let lineOf: (id: string) => number | undefined = () => undefined;
  let found: Readonly<Record<string, unknown>> = options.found ?? {};
  let current: SettingsState = { ...resolveSettings(SETTINGS, { found }), revision: 0 };

  /** Works the layers out again, and tells the listeners when anything differs from before. */
  const settle = (): void => {
    const resolved = resolveSettings(SETTINGS, { file: lines, found });
    const problems = [
      ...fileProblems,
      ...resolved.problems.map((problem) => {
        const line = problem.id === undefined ? undefined : lineOf(problem.id);
        return line === undefined ? problem : { ...problem, line };
      }),
    ];
    const ids = changedSettings(SETTINGS, current.values, resolved.values);
    const told = ids.length > 0 || !sameValue(current.problems, problems);
    current = { values: resolved.values, from: resolved.from, problems, revision: current.revision + (ids.length > 0 ? 1 : 0) };
    if (!told) return;
    const changed: SettingsChanged = { ids, follows: effectsOf(SETTINGS, ids) };
    for (const listener of listeners) {
      try {
        listener(changed);
      } catch (error) {
        warn(`Something that follows the settings failed after a change of them: ${words(error)}`);
      }
    }
  };

  const read = async (): Promise<void> => {
    let next: string | undefined;
    try {
      next = withoutMark(await readFile(file, "utf8"));
    } catch (error) {
      if (!isMissing(error)) {
        [unreadable, closedToMe] = [true, true];
        fileProblems = [{ kind: "syntax", message: `settings.json can't be opened: ${words(error)} Until it can, sluis goes by ${readOnce ? "the settings it read before" : "its defaults"}.` }];
        settle();
        return;
      }
    }
    if (next === text && readOnce && !closedToMe) return;
    [text, closedToMe] = [next, false];
    const parsed = readSettingsText(next ?? "");
    unreadable = !parsed.readable;
    if (parsed.readable) {
      [lines, lineOf, fileProblems, readOnce] = [parsed.values, parsed.lineOf, parsed.problems, true];
    } else {
      const meanwhile = readOnce ? "Until that's fixed, sluis goes by the settings it read before." : "Until that's fixed, nothing in the file counts.";
      fileProblems = parsed.problems.map((problem) => ({ ...problem, message: `${problem.message} ${meanwhile}` }));
    }
    settle();
  };

  /** One thing at a time: a reading never runs through a write, nor one write through another. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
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
      throw new SettingsFileError([`settings.json couldn't be written: ${words(error)} Nothing was saved.`]);
    }
  };

  const change = async ({ set = {}, reset = [] }: SettingsChanges): Promise<SettingsState> => {
    await read();
    if (unreadable) {
      throw new SettingsFileError([`${fileProblems[0]?.message ?? "settings.json can't be read."} sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away.`]);
    }
    const refused: string[] = [];
    const lower = resolveSettings(SETTINGS, { found }).values;
    const toSet: Record<string, unknown> = {};
    const toRemove = new Set<string>();
    for (const id of reset) {
      if (isSettingId(id)) toRemove.add(id);
      else refused.push(`There's no setting ${id}.`);
    }
    for (const [id, value] of Object.entries(set)) {
      const checked = checkSetting(SETTINGS, id, value);
      if ("problem" in checked) refused.push(checked.problem);
      // The file holds only what differs from what counts without it.
      else if (checked.value === undefined || (isSettingId(id) && sameValue(checked.value, lower[id]))) toRemove.add(id);
      else toSet[id] = checked.value;
    }
    if (refused.length > 0) throw new SettingsFileError([...refused, "Nothing was saved."]);
    // A setting written under its name of today no longer needs the line under an earlier one.
    for (const id of [...Object.keys(toSet), ...toRemove]) {
      for (const old of (isSettingId(id) ? SETTINGS[id].was : undefined) ?? []) toRemove.add(old);
    }

    const next = changeSettingsText(text ?? NEW_FILE, { set: toSet, remove: [...toRemove] });
    // No file is made only to say that nothing differs from the defaults.
    if (text === undefined ? Object.keys(toSet).length === 0 : next === text) return current;
    await write(next);
    await read();
    return current;
  };

  await mkdir(options.folder, { recursive: true });
  const schema = `${JSON.stringify(settingsJsonSchema(SETTINGS), null, 2)}\n`;
  const schemaFile = path.join(options.folder, SETTINGS_SCHEMA_FILE);
  if ((await readFile(schemaFile, "utf8").catch(() => undefined)) !== schema) await writeFile(schemaFile, schema, { mode: 0o600 });
  await read();
  // The count is of changes while it's open: what the file held at the start is no change.
  current = { ...current, revision: 0 };

  let watcher: FSWatcher | undefined;
  let settling: NodeJS.Timeout | undefined;
  const readSoon = (): void => {
    clearTimeout(settling);
    settling = setTimeout(() => void inTurn(read).catch((error: unknown) => warn(`settings.json changed, and reading it failed: ${words(error)}`)), SETTLE_MS);
  };
  if (options.watch ?? true) {
    // The folder, not the file: an editor that saves through a new file and a rename leaves a watch on the old one behind.
    // Neither watch keeps the process going by itself.
    watcher = watch(options.folder, { persistent: false }, (_event, name) => {
      if (name === null || name === SETTINGS_FILE) readSoon();
    });
    watcher.on("error", (error) => warn(`sluis is no longer told when settings.json changes (${words(error)}), so a change made in the file counts a few seconds later than it did. One made in Settings still counts at once.`));
    // And a slower look at the file itself: a watch misses what happens while it starts, some file
    // systems tell it nothing, and a file that's a link changes somewhere else.
    watchFile(file, { interval: LOOK_MS, persistent: false }, readSoon);
  }

  return {
    file,
    state: () => current,
    onChange: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    change: (changes) => inTurn(() => change(changes)),
    found: (values) => {
      found = values;
      settle();
    },
    reload: () => inTurn(read),
    close: () => {
      clearTimeout(settling);
      watcher?.close();
      unwatchFile(file, readSoon);
      listeners.clear();
    },
  };
}
