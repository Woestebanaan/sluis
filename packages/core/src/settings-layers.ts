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
 * Nothing here stops on a bad file. A value that doesn't pass its check is left out of use and
 * said, with what counts instead; a line that's no setting is said and left alone. A problem
 * names the line's id and never its value: something pasted in the wrong place may be a token.
 */
import { secretNameOf, type SecretUsage } from "./secrets";
import type { Setting, SettingEffect, SettingList, ValuesOf } from "./settings-list";

export type SettingLayer = "default" | "found" | "file";

export interface SettingsProblem {
  /**
   * "syntax": the file can't be read at all. "invalid": a value doesn't pass its check.
   * "unknown": no setting has this id. "secret": it looks like a token, or it's something else
   * than a secret's name where one belongs; the file never holds a token itself. "renamed": the
   * setting has another id now. "twice": the id is in the file twice. "held": a restricted
   * setting's line was changed outside the app, and waits for my yes.
   */
  kind: "syntax" | "invalid" | "unknown" | "secret" | "renamed" | "twice" | "held";
  /** The id as the file has it. None when it's about the file as a whole. */
  id?: string;
  /** The line in settings.jsonc, counted from 1, when the file's reader knows it. */
  line?: number;
  /** What's wrong and what to do, in whole sentences. */
  message: string;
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
}

export interface ResolvedSettings<List extends SettingList> {
  values: ValuesOf<List>;
  /** Which layer each value is from. */
  from: Record<keyof List & string, SettingLayer>;
  problems: SettingsProblem[];
  /** The restricted settings whose line in the file is held, each with what the line says, in the list's order. */
  held: Partial<Record<keyof List & string, unknown>>;
}

/** Lines of the file that are about the file, not settings. */
const FILE_KEYS = new Set(["$schema"]);

/**
 * An id that reads like a token, a key or a password. A setting with one takes only a secret's
 * name (`secret` in the list); any other such line in the file is refused.
 */
export const looksSecret = (id: string): boolean => /token|secret|passw|credential|api[-_.]?key|\.key$/i.test(id) || /[a-z]Key$/.test(id);

const sentence = (words: string): string => (/[.!?]$/.test(words) ? words : `${words}.`);

/** What a check has against a value, as sentences. Never the value itself. */
function complaints(issues: readonly { path: readonly PropertyKey[]; message: string }[]): string {
  const said = issues.map((issue) => sentence(issue.path.length > 0 ? `At ${issue.path.map(String).join(".")}: ${issue.message}` : issue.message));
  return [...new Set(said)].join(" ");
}

/** A value for a setting, checked and tidied as the file keeps it, or what's wrong with it. */
export function checkSetting(list: SettingList, id: string, value: unknown): { value: unknown } | { problem: string } {
  const setting = Object.hasOwn(list, id) ? list[id] : undefined;
  if (!setting) return { problem: `There's no setting ${id}.` };
  const parsed = setting.schema.safeParse(value);
  return parsed.success ? { value: parsed.data } : { problem: `${id}: ${complaints(parsed.error.issues)}` };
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
  const read = new Set<string>(FILE_KEYS);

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

    const parsed = setting.schema.safeParse(file[key]);
    if (!parsed.success) {
      const instead = values[id] === undefined ? "Until that's fixed, it counts as not set." : stillCounts[from[id]];
      problems.push({ kind: setting.secret ? "secret" : "invalid", id: key, message: `${key}: ${complaints(parsed.error.issues)} ${instead}` });
    } else if (parsed.data !== undefined && !sameValue(parsed.data, values[id])) {
      const yes = setting.restricted && layers.confirmed ? (Object.hasOwn(layers.confirmed, id) ? setting.schema.safeParse(layers.confirmed[id]) : { success: false as const }) : undefined;
      if (yes === undefined || (yes.success && sameValue(yes.data, parsed.data))) {
        [values[id], from[id]] = [parsed.data, "file"];
        continue;
      }
      // Not what I said yes to: what I did say yes to still counts, or else what counts without the file.
      held[id] = parsed.data;
      const before = yes.success && yes.data !== undefined;
      if (before) [values[id], from[id]] = [yes.data, "file"];
      problems.push({
        kind: "held",
        id: key,
        message: `${key} was changed outside sluis, and it decides where a token is sent, what a change of yours writes, or what the agent may save without asking. It isn't used until you say so in Settings; until then ${before ? "what it was before counts" : values[id] === undefined ? "it counts as not set" : from[id] === "found" ? "what sluis found in the tool counts" : "the default counts"}.`,
      });
    } else if (parsed.data !== undefined) {
      from[id] = "file";
    }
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

  return { values: values as ValuesOf<List>, from: from as Record<keyof List & string, SettingLayer>, problems, held: held as Partial<Record<keyof List & string, unknown>> };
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
