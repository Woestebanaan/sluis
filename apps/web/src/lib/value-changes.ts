/**
 * What differs between two values of a setting, place by place (2026-12-19): for a change of
 * settings.jsonc that waits for my yes, which showed both values whole before. A kind of terminal
 * is a page of JSON, and one address more in it was nowhere to be seen. It's what I say yes to,
 * so nothing that differs may be missing here: where two values differ in a way this can't
 * place, both are given whole.
 *
 * Pure: the words are the page's (settings-page.tsx).
 */
import { sameValue } from "@planner/core";

/** One place that differs: the way to it, and what it lost and got, a text for each. */
export interface ValueChange {
  at: string[];
  removed: string[];
  added: string[];
  /** The same entries, in another order. */
  reordered?: true;
}

type Entry = Record<string, unknown>;

const isEntry = (value: unknown): value is Entry => value !== null && typeof value === "object" && !Array.isArray(value);
const isPlain = (value: unknown): boolean => value === null || typeof value !== "object";

/** What an entry of a list is known by, such as a kind's name or a config file's path. */
const KEYS = ["name", "path", "as", "id"] as const;

/** The key that tells every entry of both lists apart. Nothing when there's none: then they're compared whole. */
function keyOf(before: readonly unknown[], after: readonly unknown[]): string | undefined {
  if (![...before, ...after].every(isEntry)) return undefined;
  return KEYS.find((key) =>
    [before, after].every((list) => {
      const names = list.map((entry) => (entry as Entry)[key]);
      return names.every((name) => typeof name === "string") && new Set(names).size === names.length;
    }),
  );
}

/** A value as one line. */
function words(value: unknown): string {
  if (value === null) return "none";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (typeof value === "string") return value === "" ? "empty" : value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value) ? value.length === 0 : Object.keys(value as object).length === 0) return "none";
  return JSON.stringify(value);
}

/** A list's entries that `other` has too, and the ones it has more, each as often as it's more. */
function apart(list: readonly string[], other: readonly string[]): { both: string[]; more: string[] } {
  const left = new Map<string, number>();
  for (const one of other) left.set(one, (left.get(one) ?? 0) + 1);
  const [both, more]: [string[], string[]] = [[], []];
  for (const one of list) {
    const count = left.get(one) ?? 0;
    if (count > 0) left.set(one, count - 1);
    (count > 0 ? both : more).push(one);
  }
  return { both, more };
}

/** What the entries of two lists say by their texts: what's gone, what's new, and whether the rest stands in another order. */
function listChanges(before: readonly string[], after: readonly string[], at: string[]): ValueChange[] {
  const [was, is] = [apart(before, after), apart(after, before)];
  return [
    ...(was.more.length + is.more.length > 0 ? [{ at, removed: was.more, added: is.more }] : []),
    ...(sameValue(was.both, is.both) ? [] : [{ at, removed: [], added: [], reordered: true as const }]),
  ];
}

/** The most steps a comparison of two texts takes: above it, every line between the same start and end counts as changed. */
const MOST_STEPS = 4_000_000;

/** The lines a text lost and got, in their order. */
function textLines(before: string, after: string): { removed: string[]; added: string[] } {
  let [one, other] = [before.split("\n"), after.split("\n")];
  let start = 0;
  while (start < one.length && start < other.length && one[start] === other[start]) start++;
  let end = 0;
  while (end < one.length - start && end < other.length - start && one[one.length - 1 - end] === other[other.length - 1 - end]) end++;
  [one, other] = [one.slice(start, one.length - end), other.slice(start, other.length - end)];
  if (one.length * other.length > MOST_STEPS) return { removed: one, added: other };
  // The longest run of lines both have, from the back, and what isn't in it.
  const longest = Array.from({ length: one.length + 1 }, () => new Uint32Array(other.length + 1));
  for (let i = one.length - 1; i >= 0; i--) for (let j = other.length - 1; j >= 0; j--) longest[i]![j] = one[i] === other[j] ? longest[i + 1]![j + 1]! + 1 : Math.max(longest[i + 1]![j]!, longest[i]![j + 1]!);
  const [removed, added]: [string[], string[]] = [[], []];
  let [i, j] = [0, 0];
  while (i < one.length || j < other.length) {
    if (i < one.length && j < other.length && one[i] === other[j]) [i, j] = [i + 1, j + 1];
    else if (j >= other.length || (i < one.length && longest[i + 1]![j]! >= longest[i]![j + 1]!)) removed.push(one[i++]!);
    else added.push(other[j++]!);
  }
  return { removed, added };
}

/** Every place where `after` differs from `before`, in the order they're written. None when they're the same. */
export function valueChanges(before: unknown, after: unknown, at: string[] = []): ValueChange[] {
  if (sameValue(before, after)) return [];
  const whole: ValueChange = { at, removed: before === undefined ? [] : [words(before)], added: after === undefined ? [] : [words(after)] };

  if (typeof before === "string" && typeof after === "string" && (before.includes("\n") || after.includes("\n"))) return [{ at, ...textLines(before, after) }];

  if (isEntry(after) && (isEntry(before) || before === undefined)) {
    const was = before ?? {};
    const inside = [...new Set([...Object.keys(was), ...Object.keys(after)])].flatMap((key) => valueChanges(was[key], after[key], [...at, key]));
    return inside.length > 0 ? inside : [whole];
  }

  if (Array.isArray(after) && (Array.isArray(before) || before === undefined)) {
    const [one, other]: [unknown[], unknown[]] = [(before as unknown[] | undefined) ?? [], after];
    const key = keyOf(one, other);
    if (key && one.length + other.length > 0) {
      const name = (entry: unknown) => (entry as Entry)[key] as string;
      const found = (list: unknown[], wanted: string) => list.find((entry) => name(entry) === wanted);
      // Without the key itself, which the way to it says. One that's gone is gone whole.
      const rest = (entry: unknown) => (entry === undefined ? undefined : Object.fromEntries(Object.entries(entry as Entry).filter(([field]) => field !== key)));
      const inside = other.flatMap((entry) => valueChanges(rest(found(one, name(entry))), rest(entry), [...at, name(entry)]));
      const all = [...listChanges(one.map(name), other.map(name), at), ...inside];
      return all.length > 0 ? all : [whole];
    }
    if ([...one, ...other].every(isPlain)) {
      const all = listChanges(one.map(words), other.map(words), at);
      return all.length > 0 ? all : [whole];
    }
  }

  return [whole];
}
