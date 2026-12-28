/**
 * The settings store (PLAN.md milestone 28): the one thing that reads, watches and writes
 * settings.jsonc in the data folder. Every setting that isn't a secret is in that file once it
 * differs from its default; tokens and keys are never in it (CLAUDE.md, hard rule 7): a
 * setting that needs one names it, `${secret:name}` (core's secrets.ts), and a token written
 * there is refused, in the file and in a change, without being repeated.
 *
 * - It reads the file when it opens and whenever the file changes, mine or an editor's (a watch
 *   on the folder, and a look at the file every two seconds for what a watch misses:
 *   followed-file.ts, which variables.jsonc's store uses too), and works
 *   out each setting's value from the layers (core's settings-layers.ts). Whoever built
 *   something from the settings hears which ones changed, and what has to follow.
 * - A file with a mistake in it changes nothing: what was read before stays in use, the page is
 *   told where the mistake is, and the store never writes over a file it can't read.
 * - `change` is the only way a line is written, and it's for the app's own window (the public
 *   port's settings route). It checks first and writes all or nothing, through a file beside it
 *   and a rename, so the file is never half written. Jobs read; nothing of the agent's may
 *   import this package (.dependency-cruiser.cjs).
 * - A restricted setting's line counts only as I said yes to it in the app's window: what
 *   `change` writes is said yes to as it's written, and a line an editor changed is held until
 *   `confirm` (core's settings-layers.ts). What I said yes to is kept by whoever opens the
 *   store (`confirmed`: the database, packages/db/src/settings.ts), not in the folder, so a
 *   file copied in from elsewhere brings no yes of its own.
 * - A line may name variables, `${variable:name}` (core's variables.ts, M38). This store opens
 *   variables.jsonc, mine (variables-store.ts), and looks at the machine for sluis's own
 *   (machine.ts), again every ten seconds, and the values follow when either changes. The file
 *   keeps a reference as it's written, and so does `state().written`. `changeVariables` writes
 *   one of mine, for the app's own window: the restricted lines that name it and were said yes
 *   to are said yes to as they read with it.
 * - It writes settings.schema.json beside the file, so any editor completes and checks it.
 * - A line under an id its setting had before (`was` in core's list) is read as that setting's.
 *   `rename`, on my click in the app's own window, gives every such line its id of today in
 *   place (M36), after keeping the file as it was beside it (`RENAMED_COPY_FILE`). What I said
 *   yes to under an earlier id is that setting's yes.
 * - A connection's line is written inside the file's one list of connections, and read under
 *   its id all the same (core's settings-file-shape.ts; M40, choice 3). One still written as
 *   a line of its own, as before the list, is read, and said (`moved`); `rename` writes it
 *   inside, and so does the first `change` of a connection's line, so the file is never half
 *   one way. Its id and its value stay, and with them my yes to it, or its wait for one.
 * - Which settings there are follows from the file: a connection is there by its lines, under
 *   a name of my own or its tool's, and has its tool's settings (core's connection-settings.ts;
 *   M40). The state has the connections and the list of settings that goes with what was read
 *   (`connections`, `list`). A tool has as many connections as the file names (M40, "Several
 *   connections of one tool"; a second one to the same site is refused where the window's
 *   changes come in, the api's settings-routes.ts, and said of a file written by hand).
 *   `change` refuses a connection
 *   changing tool, and a connection left without the line that says its tool; `confirm` of a
 *   connection's `tool` line that says another tool than I said yes to before drops my yes to
 *   its other lines, so a token I allowed for one tool's site never goes to another's.
 * - Settings' Reset of settings.jsonc puts the file aside, before the store opens
 *   (`putSettingsFileAside`, PLAN.md M37): it's kept as `RESET_SETTINGS_COPY_FILE`, and every
 *   setting is at its default until one is set.
 * - A file it makes, when there's none yet or none any more after a reset, is filled in: every
 *   setting is in it as a comment with its default and what it does (core's
 *   settings-new-file.ts). Setting one takes the "//" off its line and a reset puts it back
 *   (file.ts). A file that's there already is never filled in.
 */
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  errorText,
  chatVariables,
  connectionNameOf,
  connectionRefsIn,
  connectionSettingId,
  EARLIER_SETTING_IDS,
  RENAMED_COPY_FILE,
  RESET_SETTINGS_COPY_FILE,
  checkSetting,
  CONNECTIONS_KEY,
  effectsOf,
  FILLED_IN_MARK,
  GONE_SETTINGS,
  machineVariables,
  newSettingsFile,
  readSettings,
  resolveSettings,
  sameValue,
  settingFilePlaceWords,
  settingPlaceWords,
  SETTINGS_FILE_SHAPE,
  SETTINGS_TO_START,
  settingsFor,
  settingsSchemaOfToday,
  SOURCE_LABELS,
  staysWritten,
  variablesNamedIn,
  waitingLines,
  type ConnectionRef,
  type MachineFacts,
  type SettingEffect,
  type SettingId,
  type SettingLayer,
  type SettingList,
  type SettingsProblem,
  type SettingsRead,
  type SettingsValues,
  type VariableLayers,
  type Variables,
  type VariablesProblem,
  turns,
} from "@planner/core";
import { changeSettingsText, nestSettingLines, readSettingsText, renameSettingLines, type FilledIn } from "./file";
import { follow, isMissing, keepSchema, withoutMark, writeWhole } from "./followed-file";
import { readMachine, type ReadMachine } from "./machine";
import { openVariablesStore, VariablesFileError, type VariablesChange } from "./variables-store";

export const SETTINGS_FILE = "settings.jsonc";
/** The file's name before its name said that it takes comments: a file by that name is taken along once, when the folder is next opened (PLAN.md M28). */
export const EARLIER_SETTINGS_FILE = "settings.json";
export const SETTINGS_SCHEMA_FILE = "settings.schema.json";

/**
 * A new file: JSON with comments, filled in. Its first lines say what it is, the one line
 * that's written names its schema, so an editor knows the settings from the start, and every
 * setting is there as a comment with its default, waiting to be set. A comment is mine to write
 * anywhere in it; the store keeps every one where it is when it changes a line.
 */
export const NEW_SETTINGS_FILE = newSettingsFile(SETTINGS_TO_START, { place: settingPlaceWords, schemaFile: SETTINGS_SCHEMA_FILE });
/**
 * Settings' Reset of settings.jsonc (PLAN.md M37): the file goes aside, kept as
 * `RESET_SETTINGS_COPY_FILE` (one copy, of the last time), and every setting is at its default
 * until one is set, in the window or in a file sluis makes new. Call it while no store has the
 * folder. A file that's a link is put aside as the link, and what it points at isn't touched.
 * False when there was no file.
 */
export async function putSettingsFileAside(folder: string): Promise<boolean> {
  try {
    await rename(path.join(folder, SETTINGS_FILE), path.join(folder, RESET_SETTINGS_COPY_FILE));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Such a file, for the one that changes its lines: its mark, and a setting's line while it waits, which taking the line out puts back. */
const FILLED_IN: FilledIn = { mark: FILLED_IN_MARK, waiting: (id) => waitingLines(SETTINGS_TO_START, id) };

/** How often the machine is looked at for sluis's own variables: its address changes with the network it's on. */
const MACHINE_LOOK_MS = 10_000;

interface SettingsState {
  /** Every setting's value in use, with its variables filled in. */
  values: SettingsValues;
  /** The connections the file has, and one under its own name for each tool without one (core's connection-settings.ts). One whose `tool` line waits for my yes is here, and has no value in use. */
  connections: ConnectionRef[];
  /** Every setting there is with these connections: what a value is checked by, and what an id is known by. */
  list: SettingList;
  /** The settings whose line names variables, each as it's written: what a change of one starts from. Also one that isn't used because a variable in it has no value. */
  written: Partial<Record<SettingId, unknown>>;
  /** The variables a line may name now: mine, and sluis's own. */
  variables: VariableLayers;
  /** Where each one is from: its default, what sluis found, or the file. */
  from: Record<SettingId, SettingLayer>;
  /** What's wrong in the file, each with its line when it has one. */
  problems: SettingsProblem[];
  /** The restricted settings whose line in the file waits for my yes, each with what the line says. */
  held: Partial<Record<SettingId, unknown>>;
  /** What counts for each setting without the file: its default, or what sluis found. */
  withoutFile: SettingsValues;
  /** The line each setting is on in the file, counted from 1, for the ones that have a line there. None while the file can't be read. */
  lineNumbers: Record<string, number>;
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
  constructor(
    readonly problems: readonly string[],
    /** The same by setting, where the store knows which setting a sentence is about, for the page to put it there. */
    readonly fields: Readonly<Record<string, string>> = {},
  ) {
    super(problems.join(" "));
    this.name = "SettingsFileError";
  }
}

export interface SettingsStore {
  /** Where settings.jsonc is. */
  readonly file: string;
  state(): SettingsState;
  /** Tells the listener after every change of the state. Returns what stops that. */
  onChange(listener: (changed: SettingsChanged) => void): () => void;
  /** Writes lines of the file, all or none. Only for a change I make in the app's own window. */
  change(changes: SettingsChanges): Promise<SettingsState>;
  /**
   * Says yes to held lines of the file, so they count: by id, each with what the line said when
   * I looked. A line that says something else by now is refused, and nothing changes: a yes is
   * never to a value I didn't see. Only for the app's own window.
   */
  confirm(lines: Readonly<Record<string, unknown>>): Promise<SettingsState>;
  /**
   * Gives every line under an id its setting had before its id of today, in place, with its
   * value and its comment, after keeping a copy of the file as it was beside it. Only for the
   * app's own window. Nothing happens to a file without such lines.
   */
  rename(): Promise<SettingsState>;
  /** Makes the file when there's none, with the line that names its schema, so there's something to open in an editor. */
  create(): Promise<void>;
  /** My own variables, in variables.jsonc. */
  readonly variables: {
    readonly file: string;
    /** What's wrong in the file. */
    problems(): readonly VariablesProblem[];
    /**
     * Writes variables, or takes them out, all or none. Refused when a setting that names one
     * couldn't be used with its new value. Only for a change I make in the app's own window:
     * it's a yes to the restricted lines that name them, which were said yes to before.
     */
    change(change: VariablesChange): Promise<SettingsState>;
    create(): Promise<void>;
    /** Takes the file away: for a reset I start in the app's own window. */
    clear(): Promise<void>;
  };
  /** The values as a terminal on the cluster at this address gets them: with this machine's address as that one reaches it. */
  valuesFor(cluster: string): Promise<SettingsValues>;
  /** What the server at this address said of this model's context, in tokens: `sluis.chatContext`, while that's the chat model. */
  chatContext(said: ChatContextSaid): void;
  /** What sluis found in the tools, by id: the layer between the defaults and the file. */
  found(values: Readonly<Record<string, unknown>>): void;
  /** Reads the file again now, without waiting to be told it changed. */
  reload(): Promise<void>;
  close(): void;
}

interface ChatContextSaid {
  address: string;
  model: string;
  tokens: number;
}

/** The restricted settings' values I said yes to in the app's window, by id, kept outside the data folder's files. */
export interface ConfirmedSettings {
  read(): Promise<Readonly<Record<string, unknown>>>;
  write(values: Readonly<Record<string, unknown>>): Promise<void>;
}

export interface SettingsStoreOptions {
  /** The data folder. */
  folder: string;
  /** Whether to follow the file while it's open. Off for a tool that reads once. */
  watch?: boolean;
  found?: Readonly<Record<string, unknown>>;
  /**
   * Where the restricted settings' values I said yes to are kept. Without it every line of the
   * file counts: for a test, or a tool nobody has to say yes to.
   */
  confirmed?: ConfirmedSettings;
  /** What sluis's own variables are read from: this machine, unless a test gives its own. */
  machine?: ReadMachine;
  /** Told what the store can't tell anyone else: a listener that threw, a folder it can't watch. */
  warn?: (message: string) => void;
}

const isIn = (list: SettingList, id: string): id is SettingId => Object.hasOwn(list, id);
/** What I said yes to, by the ids of today: a yes kept under an earlier id is its setting's, unless there's one under its id of today. */
const yesOfToday = (kept: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> => {
  const yes: Record<string, unknown> = {};
  for (const [id, value] of Object.entries(kept)) if (!Object.hasOwn(EARLIER_SETTING_IDS, id)) yes[id] = value;
  // Of two earlier ids the later one counts, as in the file: a setting's `was` has it first.
  for (const [earlier, now] of Object.entries(EARLIER_SETTING_IDS)) if (Object.hasOwn(kept, earlier) && !Object.hasOwn(yes, now)) yes[now] = kept[earlier];
  return yes;
};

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
  /** The connections' lines the file has as lines of their own. */
  let apart: readonly string[] = [];
  let found: Readonly<Record<string, unknown>> = options.found ?? {};
  /** What I said yes to. Undefined: nobody keeps it, and every line counts. */
  let confirmed: Readonly<Record<string, unknown>> | undefined = options.confirmed ? yesOfToday(await options.confirmed.read()) : undefined;
  const machine = options.machine ?? readMachine;
  let facts: MachineFacts = await machine(undefined);
  let contextSaid: ChatContextSaid | undefined;

  /**
   * The settings from the file's lines with these variables. The chat model's own variables come
   * from the settings themselves, so they're read once without: a chat model named by its own
   * variable has none.
   */
  const resolveWith = (file: Readonly<Record<string, unknown>>, mine: Variables, about: MachineFacts): { resolved: SettingsRead; variables: VariableLayers } => {
    const resolve = (variables: VariableLayers) => readSettings({ file, found, gone: GONE_SETTINGS, variables, ...(confirmed ? { confirmed } : {}) });
    const ofMachine = machineVariables(about);
    const { "ai.chat.address": address, "ai.chat.model": model } = resolve({ mine, system: ofMachine }).values;
    // Only of the model it was said of: another one's context is another's.
    const context = contextSaid && contextSaid.address === address && contextSaid.model === model ? contextSaid.tokens : undefined;
    const variables = { mine, system: { ...ofMachine, ...chatVariables({ address, model, context }, about) } };
    return { resolved: resolve(variables), variables };
  };
  const first = resolveWith({}, {}, facts);
  let current: SettingsState = {
    values: first.resolved.values,
    connections: first.resolved.connections,
    list: first.resolved.list,
    written: {},
    variables: first.variables,
    from: first.resolved.from,
    problems: [],
    held: {},
    withoutFile: first.resolved.values,
    lineNumbers: {},
    revision: 0,
  };
  /** What counts for each setting of a list without the file: its default, or what sluis found, which it keeps by connection. */
  const without = (list: SettingList): SettingsValues => resolveSettings(list, { found }).values as SettingsValues;

  await mkdir(options.folder, { recursive: true });
  let opened = false;
  const mineStore = await openVariablesStore({ folder: options.folder, watch: options.watch ?? true, warn, changed: () => opened && settle() });

  /** Works the layers out again, and tells the listeners when anything differs from before. */
  const settle = (): void => {
    const { resolved, variables } = resolveWith(lines, mineStore.state().variables, facts);
    const problems = [
      ...fileProblems,
      ...resolved.problems.map((problem) => {
        const line = problem.id === undefined ? undefined : lineOf(problem.id);
        return line === undefined ? problem : { ...problem, line };
      }),
    ];
    const { list, connections } = resolved;
    // A connection that came or went takes its settings along: each counts as changed when its value in use did.
    const before: SettingList = { ...list, ...current.list };
    const ids = (Object.keys({ ...current.list, ...list }) as SettingId[]).filter((id) => !sameValue(current.values[id], resolved.values[id]));
    const withoutFile = without(list);
    const lineNumbers: Record<string, number> = {};
    for (const id of Object.keys(lines)) {
      const line = isIn(list, id) ? lineOf(id) : undefined;
      if (isIn(list, id) && line !== undefined) lineNumbers[id] = line;
    }
    // Also when no value in use changed: a line that waits for my yes and says something else now is news to the page.
    const told =
      ids.length > 0 ||
      !sameValue(current.problems, problems) ||
      !sameValue(current.from, resolved.from) ||
      !sameValue(current.held, resolved.held) ||
      !sameValue(current.written, resolved.written) ||
      // And one of the variables, which the page lists also when no setting names it.
      !sameValue(current.variables, variables) ||
      !sameValue(current.withoutFile, withoutFile) ||
      // A connection with nothing set yet has no value that differs, and is news all the same.
      !sameValue(current.connections, connections) ||
      // A line that moved is news to the page too: it says where each setting is in the file.
      !sameValue(current.lineNumbers, lineNumbers);
    current = { values: resolved.values, connections, list, written: resolved.written, variables, from: resolved.from, problems, held: resolved.held, withoutFile, lineNumbers, revision: current.revision + (ids.length > 0 ? 1 : 0) };
    lookFromCluster();
    if (!told) return;
    const changed: SettingsChanged = { ids, follows: effectsOf(before, ids) };
    for (const listener of listeners) {
      try {
        listener(changed);
      } catch (error) {
        warn(`Something that follows the settings failed after a change of them: ${errorText(error)}`);
      }
    }
  };

  /** The cluster this machine's address is looked at from: the first one switched on. */
  const cluster = (): string | undefined => current.values["terminals.clusters.contexts"][0]?.server;
  let seenFrom: string | undefined;
  const lookAtMachine = async (): Promise<void> => {
    const from = cluster();
    seenFrom = from;
    const next = await machine(from);
    if (closed || sameValue(next, facts)) return;
    facts = next;
    settle();
  };
  /** Another cluster may know this machine by another address. */
  const lookFromCluster = (): void => {
    if (opened && cluster() !== seenFrom) void lookAtMachine().catch((error: unknown) => warn(`Couldn't look at this machine's address: ${errorText(error)}`));
  };
  let closed = false;

  const read = async (): Promise<void> => {
    let next: string | undefined;
    try {
      next = withoutMark(await readFile(file, "utf8"));
    } catch (error) {
      if (!isMissing(error)) {
        [unreadable, closedToMe] = [true, true];
        fileProblems = [{ kind: "syntax", message: `settings.jsonc can't be opened: ${errorText(error)} Until it can, sluis goes by ${readOnce ? "the settings it read before" : "its defaults"}.` }];
        settle();
        return;
      }
    }
    if (next === text && readOnce && !closedToMe) return;
    [text, closedToMe] = [next, false];
    const parsed = readSettingsText(next ?? "", undefined, SETTINGS_FILE_SHAPE);
    unreadable = !parsed.readable;
    if (parsed.readable) {
      // A connection's line written as a line of its own is the earlier way (M40, choice 3): read, and said, so the page offers to move it.
      const moved = parsed.apart.map((id): SettingsProblem => {
        const line = parsed.lineOf(id);
        return { kind: "moved", id, ...(line === undefined ? {} : { line }), message: `${id} is written inside ${JSON.stringify(CONNECTIONS_KEY)} now: ${settingFilePlaceWords(id)}. It's still read; Rename them, at the top of Settings, moves it there.` };
      });
      [lines, lineOf, fileProblems, readOnce, apart] = [parsed.values, parsed.lineOf, [...parsed.problems, ...moved], true, parsed.apart];
    } else {
      const meanwhile = readOnce ? "Until that's fixed, sluis goes by the settings it read before." : "Until that's fixed, nothing in the file counts.";
      fileProblems = parsed.problems.map((problem) => ({ ...problem, message: `${problem.message} ${meanwhile}` }));
      // What was wrong with a line read before still holds for what's in use, but its line is of a text that's gone.
      lineOf = () => undefined;
    }
    settle();
  };

  const inTurn = turns();

  /** Keeps what I said yes to. One that can't be kept still counts while this sluis runs, and is asked again at the next start. */
  const keep = async (): Promise<void> => {
    if (!confirmed) return;
    await options.confirmed?.write(confirmed).catch((error: unknown) => warn(`Couldn't keep which settings you said yes to (${errorText(error)}), so sluis asks about them again when it starts next.`));
  };

  const write = (next: string): Promise<void> =>
    writeWhole(file, next).catch((error: unknown) => {
      throw new SettingsFileError([`settings.jsonc couldn't be written: ${errorText(error)} Nothing was saved.`]);
    });

  const change = async ({ set = {}, reset = [] }: SettingsChanges): Promise<SettingsState> => {
    await read();
    if (unreadable) {
      throw new SettingsFileError([`${fileProblems[0]?.message ?? "settings.jsonc can't be read."} sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away.`]);
    }
    const refused: string[] = [];
    // The connections there would be with this change: a connection is there by its lines, so the settings there are follow from them.
    const wanted: Record<string, unknown> = { ...lines };
    for (const id of reset) delete wanted[id];
    for (const [id, value] of Object.entries(set)) {
      if (value === undefined || value === null) delete wanted[id];
      else wanted[id] = value;
    }
    const after = connectionRefsIn(wanted);
    const now = connectionRefsIn(lines);
    const had = new Set(now.toolless.map((one) => one.name));
    for (const one of after.toolless) {
      // A connection's `tool` line can't go alone, or the rest would be no one's; the lines of a connection that goes all go. One the file
      // had so already is said among its problems, and stands in the way of nothing else.
      if (!had.has(one.name) || Object.keys(set).some((id) => connectionNameOf(id) === one.name)) refused.push(one.message);
    }
    for (const one of after.written) {
      const was = now.written.find((ref) => ref.name === one.name);
      // A connection's tool never changes: another tool's is another connection.
      if (was && was.tool !== one.tool) refused.push(`${one.name} is a connection of ${SOURCE_LABELS[was.tool]}, and stays one. Add another connection for ${SOURCE_LABELS[one.tool]}, under another name.`);
    }
    if (refused.length > 0) throw new SettingsFileError([...refused, "Nothing was saved."]);
    const list = settingsFor(after.refs);
    const lower = without(list);
    const toSet: Record<string, unknown> = {};
    const yesTo: Record<string, unknown> = {};
    const toRemove = new Set<string>();
    for (const id of reset) {
      // Also a line of a connection that goes with this change, which is no setting after it.
      if (isIn(list, id) || isIn(current.list, id)) toRemove.add(id);
      else refused.push(`There's no setting ${id}.`);
    }
    for (const [id, value] of Object.entries(set)) {
      const checked = checkSetting(list, id, value, current.variables);
      if ("problem" in checked) refused.push(checked.problem);
      // The file holds only what differs from what counts without it, and what names a variable, which may differ tomorrow.
      else if (checked.value === undefined || (!checked.names && !staysWritten(id) && isIn(list, id) && sameValue(checked.value, lower[id]))) toRemove.add(id);
      else [toSet[id], yesTo[id]] = [checked.written, checked.asks];
    }
    if (refused.length > 0) throw new SettingsFileError([...refused, "Nothing was saved."]);
    // A setting written under its name of today no longer needs the line under an earlier one.
    for (const id of [...Object.keys(toSet), ...toRemove]) {
      for (const old of (isIn(list, id) ? list[id]?.was : undefined) ?? []) toRemove.add(old);
    }
    // A connection stays until it's removed, which takes its `tool` line out too: one under its tool's own name whose last line goes
    // otherwise, a field emptied to type something else, keeps that line, which says it's there. A line of its mapping alone is none.
    for (const { name, tool } of now.written) {
      const [own, id] = [connectionSettingId(name, ""), connectionSettingId(name, "tool")];
      const [had, set] = [Object.keys(lines), Object.keys(toSet)].map((ids) => ids.filter((one) => one.startsWith(own)));
      if (had?.length && !set?.length && had.every((one) => toRemove.has(one)) && !toRemove.has(id)) [toSet[id], yesTo[id]] = [tool, tool];
    }
    // Nor does the file need the line of a setting there no longer is, which sluis wrote itself
    // and passes over now. One that's said as a problem stays, for me to see and take out.
    for (const [id, wrongWith] of Object.entries(GONE_SETTINGS)) {
      if (Object.hasOwn(lines, id) && wrongWith(lines[id]) === undefined) toRemove.add(id);
    }

    const next = changeSettingsText(text ?? NEW_SETTINGS_FILE, { set: toSet, remove: [...toRemove] }, FILLED_IN, SETTINGS_FILE_SHAPE);
    // What the window writes is said yes to as it's written, before the file is read again.
    const before = confirmed;
    if (confirmed) {
      const yes: Record<string, unknown> = { ...confirmed };
      for (const id of toRemove) delete yes[id];
      for (const [id, value] of Object.entries(yesTo)) if (list[id]?.restricted) yes[id] = value;
      confirmed = yes;
    }
    // No file is made only to say that nothing differs from the defaults.
    if (text === undefined ? Object.keys(toSet).length === 0 : next === text) {
      // The same line as the file has: writing it from the window is a yes to it all the same.
      if (confirmed && !sameValue(confirmed, before)) {
        await keep();
        settle();
      }
      return current;
    }
    try {
      await write(next);
    } catch (error) {
      confirmed = before;
      throw error;
    }
    if (confirmed && !sameValue(confirmed, before)) await keep();
    await read();
    return current;
  };

  const confirm = async (seen: Readonly<Record<string, unknown>>): Promise<SettingsState> => {
    await read();
    const ids = Object.keys(seen);
    const unknown = ids.filter((id) => !isIn(current.list, id));
    if (unknown.length > 0) throw new SettingsFileError([...unknown.map((id) => `There's no setting ${id}.`), "Nothing changed."]);
    if (!confirmed) return current;
    // A yes is to what I saw. The file was read again just now: a line that says something else waits for another look.
    const moved: Record<string, string> = {};
    for (const id of ids) {
      if (isIn(current.list, id) && Object.hasOwn(current.held, id) && !sameValue(current.held[id], seen[id])) {
        moved[id] = `${id} was changed in settings.jsonc again since you looked, so your yes was to something else. Look at what it says now.`;
      }
    }
    if (Object.keys(moved).length > 0) throw new SettingsFileError([...Object.values(moved), "Nothing changed."], moved);
    const yes: Record<string, unknown> = { ...confirmed };
    const saysTool = (id: string): boolean => id === connectionSettingId(connectionNameOf(id) ?? "", "tool");
    // A connection's tool first: it takes my earlier yes to the connection's other lines away, and never one of this same yes.
    for (const id of [...ids.filter(saysTool), ...ids.filter((id) => !saysTool(id))]) {
      // Only a line that's held now; one that isn't (any more) is left as it is.
      if (!isIn(current.list, id) || !Object.hasOwn(current.held, id)) continue;
      // A yes to a connection being of another tool than it was is to that alone: what I said yes to for it as the other tool's is asked again.
      if (saysTool(id) && Object.hasOwn(yes, id)) {
        for (const kept of Object.keys(yes)) if (connectionNameOf(kept) === connectionNameOf(id)) delete yes[kept];
      }
      yes[id] = current.held[id];
    }
    if (sameValue(yes, confirmed)) return current;
    confirmed = yes;
    await keep();
    settle();
    return current;
  };

  const changeVariables = async (change: VariablesChange): Promise<SettingsState> => {
    await read();
    const after = await mineStore.after(change);
    const { resolved } = resolveWith(lines, after, facts);
    // A value some setting couldn't be used with is refused, rather than leaving that one at its default.
    const invalid = (problem: SettingsProblem): boolean => problem.kind === "invalid" && !current.problems.some((one) => one.kind === "invalid" && one.id === problem.id);
    const broken = Object.keys(change.set ?? {}).length > 0 ? resolved.problems.filter(invalid) : [];
    if (broken.length > 0) throw new VariablesFileError(`With that value a setting that names it couldn't be used. ${broken.map((problem) => problem.message.replace(/ Until that's fixed, .*$/, "")).join(" ")} Nothing was saved.`);
    const before = confirmed;
    if (confirmed) {
      // My change of a variable in the window is my yes to what the lines that name it say now. One that waited for a yes waits, and so does one that couldn't be read until now: I never said yes to it.
      const { asks } = resolveWith(lines, mineStore.state().variables, facts).resolved;
      const names = new Set([...Object.keys(change.set ?? {}), ...(change.remove ?? [])]);
      const yes: Record<string, unknown> = { ...confirmed };
      for (const [id, asked] of Object.entries(resolved.asks)) {
        if (Object.hasOwn(current.held, id) || !Object.hasOwn(asks, id) || !variablesNamedIn(lines[id] ?? earlierLine(id)).some((name) => names.has(name))) continue;
        yes[id] = asked;
      }
      confirmed = yes;
    }
    try {
      await mineStore.change(change);
    } catch (error) {
      confirmed = before;
      settle();
      throw error;
    }
    if (confirmed && !sameValue(confirmed, before)) await keep();
    settle();
    return current;
  };
  /** A setting's line under an id it had before. */
  const earlierLine = (id: string): unknown => ((isIn(current.list, id) ? current.list[id]?.was : undefined) ?? []).map((old) => lines[old]).find((line) => line !== undefined);

  const renameLines = async (): Promise<SettingsState> => {
    await read();
    if (unreadable) {
      throw new SettingsFileError([`${fileProblems[0]?.message ?? "settings.jsonc can't be read."} sluis doesn't write in a file it can't read, so nothing was renamed: fix it in the file first.`]);
    }
    if (text === undefined || (apart.length === 0 && !Object.keys(lines).some((id) => Object.hasOwn(EARLIER_SETTING_IDS, id)))) return current;
    // Each line under its id of today, and then a connection's inside the list of connections.
    const next = nestSettingLines(renameSettingLines(text, EARLIER_SETTING_IDS), SETTINGS_FILE_SHAPE);
    // The file as it was first, beside it: without that copy nothing is renamed.
    const copy = path.join(options.folder, RENAMED_COPY_FILE);
    await writeFile(copy, text, { mode: 0o600 }).catch((error: unknown) => {
      throw new SettingsFileError([`A copy of settings.jsonc couldn't be kept beside it as ${RENAMED_COPY_FILE} (${errorText(error)}), so nothing was renamed.`]);
    });
    await write(next);
    await read();
    return current;
  };

  // A file from before the name said it takes comments keeps its lines under the new name.
  const earlier = path.join(options.folder, EARLIER_SETTINGS_FILE);
  const there = (one: string): Promise<boolean> => stat(one).then(() => true, () => false);
  // With both there, the new one counts and the old one is left as it is.
  if (!(await there(file)) && (await there(earlier))) await rename(earlier, file);
  await keepSchema(path.join(options.folder, SETTINGS_SCHEMA_FILE), settingsSchemaOfToday());
  await read();
  // As the cluster that's switched on sees this machine, from the first moment.
  await lookAtMachine();
  settle();
  opened = true;
  // The count is of changes while it's open: what the file held at the start is no change.
  current = { ...current, revision: 0 };

  const unfollow =
    (options.watch ?? true)
      ? follow(
          options.folder,
          SETTINGS_FILE,
          () => void inTurn(read).catch((error: unknown) => warn(`settings.jsonc changed, and reading it failed: ${errorText(error)}`)),
          (error) => warn(`sluis is no longer told when settings.jsonc changes (${errorText(error)}), so a change made in the file counts a few seconds later than it did. One made in Settings still counts at once.`),
        )
      : undefined;
  const looking =
    (options.watch ?? true) ? setInterval(() => void lookAtMachine().catch((error: unknown) => warn(`Couldn't look at this machine's address: ${errorText(error)}`)), MACHINE_LOOK_MS).unref() : undefined;

  return {
    file,
    state: () => current,
    onChange: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    change: (changes) => inTurn(() => change(changes)),
    confirm: (lines) => inTurn(() => confirm(lines)),
    rename: () => inTurn(renameLines),
    create: () =>
      inTurn(async () => {
        await read();
        if (text !== undefined || unreadable) return;
        await write(NEW_SETTINGS_FILE);
        await read();
      }),
    variables: {
      file: mineStore.file,
      problems: () => mineStore.state().problems,
      change: (change) => inTurn(() => changeVariables(change)),
      create: () => mineStore.create(),
      clear: () =>
        inTurn(async () => {
          // As a change in the window first, so a line that names one isn't taken for changed outside the app. A file that can't be read goes all the same.
          await changeVariables({ remove: Object.keys(mineStore.state().variables) }).catch(() => undefined);
          await mineStore.clear();
        }),
    },
    valuesFor: async (server) => resolveWith(lines, mineStore.state().variables, await machine(server)).resolved.values,
    chatContext: (said) => {
      if (sameValue(contextSaid, said)) return;
      contextSaid = said;
      settle();
    },
    found: (values) => {
      found = values;
      settle();
    },
    reload: () =>
      inTurn(async () => {
        await mineStore.reload();
        await read();
      }),
    close: () => {
      closed = true;
      clearInterval(looking);
      mineStore.close();
      unfollow?.();
      listeners.clear();
    },
  };
}
