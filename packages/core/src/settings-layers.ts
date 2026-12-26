/**
 * Where a setting's value comes from (PLAN.md milestone 28). Three layers, the highest that has
 * a value counting: the default, from the list (settings-list.ts); what sluis found in a tool,
 * such as the field story points are in or whom a read token belongs to; and settings.jsonc, what
 * I chose.
 *
 * A restricted setting (settings-list.ts) decides where a token is sent, what an Apply writes, or
 * what the agent may save without asking, so its line in the file counts only as I said yes to it in the app's own window (`confirmed`):
 * one changed anywhere else is held, with what counted before still in use, until I say so there.
 *
 * A line may name variables (variables.ts, M38): they're filled in before the value is checked,
 * and the value as it's written is kept beside the one in use. A yes covers what my own variables
 * held, so one changed outside the app holds a restricted line as a change of the line itself
 * does: it could send a token elsewhere just as well. sluis's own follow the machine without one.
 *
 * Nothing here stops on a bad file. A value that doesn't pass its check is left out of use and
 * said, with what counts instead; a line that's no setting is said and left alone. A problem
 * names the line's id and never its value: something pasted in the wrong place may be a token.
 */
import { looksSecret, secretNameOf, type SecretUsage } from "./secrets";
import type { Setting, SettingEffect, SettingList, ValuesOf } from "./settings-list";
import { asWritten, brokenVariableReference, fillVariables, variablesMissing, variablesNamedIn, type Variables } from "./variables";

export type SettingLayer = "default" | "found" | "file";

export interface SettingsProblem {
  /**
   * "syntax": the file can't be read at all. "invalid": a value doesn't pass its check.
   * "unknown": no setting has this id. "secret": it looks like a token, or it's something else
   * than a secret's name where one belongs; the file never holds a token itself. "renamed": the
   * setting has another id now. "twice": the id is in the file twice. "held": a restricted
   * setting's line was changed outside the app, and waits for my yes. "variable": it names a
   * variable that has no value. "moved": a connection's line is written as a line of its own,
   * as it was before the list of connections (settings-file-shape.ts): still read.
   */
  kind: "syntax" | "invalid" | "unknown" | "secret" | "renamed" | "moved" | "twice" | "held" | "variable";
  /** The id as the file has it. None when it's about the file as a whole. */
  id?: string;
  /** The line in settings.jsonc, counted from 1, when the file's reader knows it. */
  line?: number;
  /** What's wrong and what to do, in whole sentences. */
  message: string;
}

/** The variables a line may name: mine, from variables.jsonc, and sluis's own. */
export interface VariableLayers {
  mine: Variables;
  system: Variables;
}

export interface SettingsLayers {
  /** settings.jsonc's lines, by id, as they were read. */
  file?: Readonly<Record<string, unknown>>;
  /** What sluis found in the tools, by id. */
  found?: Readonly<Record<string, unknown>>;
  /**
   * The restricted settings' values I said yes to in the app's window, by id. With it, a
   * restricted line that says anything else is held. Left out, every line of the file counts:
   * for a reading nobody has to say yes to, such as a test's.
   */
  confirmed?: Readonly<Record<string, unknown>>;
  /** Settings there once were, by id (settings-list.ts, GONE_SETTINGS): each says what's wrong with a line of that value, or nothing, and then the line is passed over. */
  gone?: Readonly<Record<string, (value: unknown) => string | undefined>>;
  /** Left out, no variable has a value. */
  variables?: VariableLayers | undefined;
}

export interface ResolvedSettings<List extends SettingList> {
  values: ValuesOf<List>;
  /** Which layer each value is from. */
  from: Record<keyof List & string, SettingLayer>;
  problems: SettingsProblem[];
  /**
   * The restricted settings whose line in the file is held, each with what the line says, in the
   * list's order: with my own variables filled in, and sluis's by their names.
   */
  held: Partial<Record<keyof List & string, unknown>>;
  /** The settings whose line names variables, each as it's written: what the page changes. Also one that isn't used because a variable in it has no value, never one that's held. */
  written: Partial<Record<keyof List & string, unknown>>;
  /** What a yes to each restricted line would be to: what it says, with my own variables filled in. Only for the lines that pass their check. */
  asks: Partial<Record<keyof List & string, unknown>>;
}

/** Lines of the file that are about the file, not settings. */
const FILE_KEYS = new Set(["$schema"]);

const sentence = (words: string): string => (/[.!?]$/.test(words) ? words : `${words}.`);

/** What a check has against a value, as sentences. Never the value itself. */
function complaints(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  const said = issues.map((issue) => sentence(issue.path.length > 0 ? `At ${issue.path.map(String).join(".")}: ${issue.message}` : issue.message));
  return [...new Set(said)].join(" ");
}

const NO_VARIABLES: VariableLayers = { mine: {}, system: {} };
const BROKEN_REFERENCE = "Name a variable as ${variable:name}, with a name as it's listed in Settings, under Variables.";

/** A setting's value from what its line says: in use, as it's written, and as a yes to it would be to. */
interface ReadLine {
  /** Filled in, checked and tidied. */
  used: unknown;
  /** The same with the references in it as they're written. */
  written: unknown;
  /** The same with only my own variables filled in. */
  asks: unknown;
  /** Whether it names a variable at all. */
  names: boolean;
  /** What's said of variables in it that have no value. */
  missing?: string;
}

/**
 * Fills a line's variables in and checks what comes of it. A setting that's one text isn't used
 * while a variable in it has no value (`unfilled`: the text as a yes to it would be to); in a list or an object such a reference stays, so the
 * other kinds of terminal, say, stay in use.
 */
function readLine(setting: Setting, line: unknown, { mine, system }: VariableLayers): ReadLine | { problem: string; unfilled?: unknown } {
  const raw = setting.ofToday ? setting.ofToday(line) : line;
  const names = variablesNamedIn(raw).length > 0;
  if (brokenVariableReference(raw)) return { problem: BROKEN_REFERENCE };
  const filled = names ? fillVariables(raw, { ...mine, ...system }) : raw;
  const missing = names ? variablesMissing(filled) : undefined;
  if (missing !== undefined && typeof raw === "string") return { problem: missing, unfilled: fillVariables(raw, mine) };
  const parsed = setting.schema.safeParse(filled);
  if (!parsed.success) return { problem: complaints(parsed.error.issues) };
  const used: unknown = parsed.data;
  return names ? { used, written: asWritten(raw, used), asks: asWritten(fillVariables(raw, mine), used), names, ...(missing ? { missing } : {}) } : { used, written: used, asks: used, names };
}

/**
 * A value for a setting, checked as its line in the file would be, or what's wrong with it:
 * `value` as it would be in use, `written` as the file keeps it, with its variables by name, and
 * `asks` as a yes to it would be to.
 */
export function checkSetting(list: SettingList, id: string, value: unknown, variables: VariableLayers = NO_VARIABLES): { value: unknown; written: unknown; asks: unknown; names: boolean } | { problem: string } {
  const setting = Object.hasOwn(list, id) ? list[id] : undefined;
  if (!setting) return { problem: `There's no setting ${id}.` };
  const read = readLine(setting, value, variables);
  return "problem" in read ? { problem: `${id}: ${read.problem}` } : { value: read.used, written: read.written, asks: read.asks, names: read.names };
}

/** Whether two values are the same as JSON: an object's lines in any order, a list's in theirs. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((one, index) => sameValue(one, b[index]));
  }
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  return keys.length === Object.keys(right).filter((key) => right[key] !== undefined).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}

const stillCounts: Record<SettingLayer, string> = {
  default: "Until that's fixed, the default counts.",
  found: "Until that's fixed, what sluis found in the tool counts.",
  file: "",
};

/**
 * Every setting's value, from the highest layer that has one, and what's wrong in the file. An
 * earlier id of a setting (`was`) is read when its own isn't there.
 */
export function resolveSettings<List extends SettingList>(list: List, layers: SettingsLayers): ResolvedSettings<List> {
  const file = layers.file ?? {};
  const found = layers.found ?? {};
  const values: Record<string, unknown> = {};
  const from: Record<string, SettingLayer> = {};
  const problems: SettingsProblem[] = [];
  const held: Record<string, unknown> = {};
  const written: Record<string, unknown> = {};
  const asks: Record<string, unknown> = {};
  const variables = layers.variables ?? NO_VARIABLES;
  const read = new Set<string>(FILE_KEYS);

  /** What I last said yes to for a restricted setting, as it's used now: my own variables as they were then, sluis's following the machine. */
  const saidYesTo = (id: string, setting: Setting): ReadLine | undefined => {
    if (!layers.confirmed || !Object.hasOwn(layers.confirmed, id)) return undefined;
    const yes = readLine(setting, layers.confirmed[id], { mine: {}, system: variables.system });
    return "problem" in yes || yes.used === undefined ? undefined : yes;
  };
  /** A line that isn't what I said yes to: what I did say yes to still counts, or else what counts without the file. */
  const hold = (id: string, key: string, asked: unknown, said: ReadLine | undefined): void => {
    held[id] = asked;
    if (said !== undefined) {
      [values[id], from[id]] = [said.used, "file"];
      if (said.names) written[id] = said.written;
    }
    problems.push({
      kind: "held",
      id: key,
      message: `${key} was changed outside sluis, and it decides where a token is sent, what a change of yours writes, what the agent may do without asking, or what a terminal runs and reaches. It isn't used until you say so in Settings; until then ${said !== undefined ? "what it was before counts" : values[id] === undefined ? "it counts as not set" : from[id] === "found" ? "what sluis found in the tool counts" : "the default counts"}.`,
    });
  };

  for (const [id, setting] of Object.entries<Setting>(list)) {
    const byDefault = setting.schema.safeParse(undefined);
    values[id] = byDefault.success ? byDefault.data : undefined;
    from[id] = "default";

    if (Object.hasOwn(found, id)) {
      // What sluis kept itself. One that no longer passes is from an earlier version, and is looked for again.
      const parsed = setting.schema.safeParse(found[id]);
      if (parsed.success && parsed.data !== undefined) [values[id], from[id]] = [parsed.data, "found"];
    }

    const earlier = (setting.was ?? []).filter((old) => Object.hasOwn(file, old));
    for (const old of earlier) read.add(old);
    const key = Object.hasOwn(file, id) ? id : earlier[0];
    for (const old of earlier) {
      problems.push({
        kind: "renamed",
        id: old,
        message:
          old === key
            ? `${old} is called ${id} now. It's still read; Rename them, at the top of Settings, gives it its new name.`
            : `${old} is called ${id} now, which is in the file too and counts. Take ${old} out, or Rename them at the top of Settings does.`,
      });
    }
    if (key === undefined) continue;
    read.add(key);

    const line = readLine(setting, file[key], variables);
    if ("problem" in line) {
      if (line.unfilled !== undefined) {
        // A variable in it has no value. A line I never said yes to waits for that first: giving the variable a value is no yes to a line I didn't see.
        if (setting.restricted) asks[id] = line.unfilled;
        if (setting.restricted && layers.confirmed && !sameValue(layers.confirmed[id], line.unfilled)) {
          hold(id, key, line.unfilled, saidYesTo(id, setting));
          continue;
        }
        written[id] = file[key];
      }
      const instead = values[id] === undefined ? "Until that's fixed, it counts as not set." : stillCounts[from[id]];
      problems.push({ kind: setting.secret ? "secret" : "invalid", id: key, message: `${key}: ${line.problem} ${instead}` });
      continue;
    }
    if (line.used === undefined) continue;
    if (line.missing !== undefined) problems.push({ kind: "variable", id: key, message: `${key}: ${line.missing} Until it has a value, what needs it doesn't start.` });
    if (setting.restricted) asks[id] = line.asks;
    // Without a variable in it, a line that says what counts anyway is no change to ask about.
    if (!line.names && sameValue(line.used, values[id])) {
      from[id] = "file";
      continue;
    }
    if (setting.restricted && layers.confirmed) {
      const said = saidYesTo(id, setting);
      if (said === undefined || !sameValue(said.written, line.asks)) {
        hold(id, key, line.asks, said);
        continue;
      }
    }
    [values[id], from[id]] = [line.used, "file"];
    if (line.names) written[id] = line.written;
  }

  for (const key of Object.keys(file)) {
    if (read.has(key)) continue;
    const gone = layers.gone && Object.hasOwn(layers.gone, key) ? layers.gone[key] : undefined;
    if (gone) {
      const message = gone(file[key]);
      if (message !== undefined) problems.push({ kind: "unknown", id: key, message });
      continue;
    }
    if (looksSecret(key)) {
      problems.push({
        kind: "secret",
        id: key,
        message: `${key} looks like a token or a key. Those are never read from settings.jsonc: take it out of the file, and save it in Settings, under Secrets, where it's kept encrypted. A setting that needs one names it there, as \${secret:name}.`,
      });
    } else {
      problems.push({ kind: "unknown", id: key, message: `${key} isn't a setting sluis knows, so it does nothing. Check its spelling, or take it out.` });
    }
  }

  type ById = Partial<Record<keyof List & string, unknown>>;
  return { values: values as ValuesOf<List>, from: from as Record<keyof List & string, SettingLayer>, problems, held: held as ById, written: written as ById, asks: asks as ById };
}

/** The settings whose value differs between two readings, in the list's order. */
export function changedSettings<List extends SettingList>(list: List, before: ValuesOf<List>, after: ValuesOf<List>): (keyof List & string)[] {
  return (Object.keys(list) as (keyof List & string)[]).filter((id) => !sameValue(before[id], after[id]));
}

/** What has to follow a change of these settings, each once. */
export function effectsOf(list: SettingList, ids: readonly string[]): SettingEffect[] {
  return [...new Set(ids.flatMap((id) => (Object.hasOwn(list, id) ? (list[id]?.follows ?? []) : [])))];
}

/** Which secret each setting that takes one names, and those named inside a value (an MCP server's), with the use it needs of it, in the list's order. */
export function secretsUsed<List extends SettingList>(list: List, values: ValuesOf<List>): SecretUsage[] {
  return Object.entries<Setting>(list).flatMap(([id, setting]) => {
    const value = (values as Record<string, unknown>)[id];
    const name = setting.secret ? secretNameOf(value) : undefined;
    const whole = setting.secret && name !== undefined ? [{ name, id, title: setting.title, use: setting.secret }] : [];
    const inside = (setting.secretsIn?.(value) ?? []).map((inner) => ({ name: inner, id, title: setting.title, use: "read" as const }));
    return [...whole, ...inside];
  });
}
