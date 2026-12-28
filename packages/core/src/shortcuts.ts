/**
 * Keyboard shortcuts (PLAN.md section 15, "The start page and the pages' shortcuts"): which pages
 * and which actions have one, how one is written in settings.jsonc (`mod+1`, and `mod+k or /` for
 * either), what's refused, how it's said on a Mac and elsewhere, and whether a key that was
 * pressed is it. Each is a setting (settings-list.ts, `shortcuts.*`); the app listens for them in
 * one place (apps/web/src/lib/shortcuts.ts).
 *
 * `mod` is ⌘ on a Mac and Ctrl on Windows and Linux, so one settings.jsonc is right on each.
 */
import { z } from "zod";

/** The pages with a shortcut, in the menu's order. The start page has none: the open page's own keys lead to it. */
export const SHORTCUT_PAGES = ["graph", "board", "list", "planning", "activity", "terminals", "memories", "settings"] as const;
export type ShortcutPage = (typeof SHORTCUT_PAGES)[number];

/** What else has a shortcut: what the app does, on whichever page. */
export const SHORTCUT_ACTIONS = ["search", "find", "filter", "details", "back", "forward", "send"] as const;

/** Every shortcut, a setting each: `shortcuts.<id>`. With the same keys on two, the first here counts. */
export const SHORTCUTS = [...SHORTCUT_PAGES, ...SHORTCUT_ACTIONS] as const;
export type ShortcutId = (typeof SHORTCUTS)[number];

/** What each is called in the settings, and what its keys do, after "The keyboard shortcut that". */
export const SHORTCUT_WORDS: Record<ShortcutId, { label: string; does: string }> = {
  graph: { label: "Graph", does: "opens the graph" },
  board: { label: "Board", does: "opens the board" },
  list: { label: "List", does: "opens the list" },
  planning: { label: "Planning", does: "opens Planning" },
  activity: { label: "Activity", does: "opens Activity" },
  terminals: { label: "Terminals", does: "opens Terminals" },
  memories: { label: "Memories", does: "opens Memories" },
  settings: { label: "Settings", does: "opens Settings" },
  search: { label: "Search or run a command", does: "opens the command menu" },
  find: { label: "Find on the board or the list", does: "searches from the board or the list, where the window's own find sees only what's on screen" },
  filter: { label: "Filter", does: "opens the Filter menu of the view that's open" },
  details: { label: "Collapse or expand the details", does: "collapses and expands the selected item's details" },
  back: { label: "Go back", does: "goes back to the page before" },
  forward: { label: "Go forward", does: "goes forward again after going back" },
  send: { label: "Save or send", does: "saves or sends what you're writing: a description, a comment, a new item or a bug report" },
};

/**
 * The pages by number, in the menu's order, and Settings on the comma, as Mac apps have it. Back
 * and forward have a Mac's keys and Windows' and Linux's, as VS Code has them.
 */
export const DEFAULT_SHORTCUTS: Record<ShortcutId, string> = {
  graph: "mod+1",
  board: "mod+2",
  list: "mod+3",
  planning: "mod+4",
  activity: "mod+5",
  terminals: "mod+6",
  memories: "mod+7",
  settings: "mod+,",
  search: "mod+k or /",
  find: "mod+f",
  filter: "f",
  details: "mod+b",
  back: "mod+[ or alt+left",
  forward: "mod+] or alt+right",
  send: "mod+enter",
};

/** The ones a key alone can be: they're for outside a text field, where a key alone says nothing. */
const TAKES_KEY_ALONE: ReadonlySet<ShortcutId> = new Set<ShortcutId>(["search", "filter"]);

/** In the order they're written and shown. */
const MODIFIERS = ["mod", "ctrl", "alt", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

/** Other names for a modifier that mean the same. */
const MODIFIER_NAMES: Readonly<Record<string, Modifier>> = { mod: "mod", cmd: "mod", command: "mod", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt", shift: "shift" };

export interface Shortcut {
  modifiers: readonly Modifier[];
  /** One character, in lower case, `f1` to `f12`, or one of `NAMED_KEYS`. */
  key: string;
}

const FUNCTION_KEY = /^f([1-9]|1[0-2])$/;

/** The other keys that go by a name: how a key press says each, and the cap it shows as. */
const NAMED_KEYS: Readonly<Record<string, { pressed: string; cap: string }>> = {
  enter: { pressed: "Enter", cap: "Enter" },
  left: { pressed: "ArrowLeft", cap: "←" },
  right: { pressed: "ArrowRight", cap: "→" },
  up: { pressed: "ArrowUp", cap: "↑" },
  down: { pressed: "ArrowDown", cap: "↓" },
};
const isKey = (key: string): boolean => [...key].length === 1 || FUNCTION_KEY.test(key) || Object.hasOwn(NAMED_KEYS, key);

/** Shortcuts the window or a text field has, which aren't settings, each with what it does. */
const TAKEN: Readonly<Record<string, string>> = {
  "mod+a": "selects all text",
  "mod+c": "copies",
  "mod+v": "pastes",
  "mod+x": "cuts",
  "mod+z": "undoes",
  "mod+shift+z": "does again what was undone",
  "mod+q": "quits the app",
  "mod+w": "closes the window",
  "mod+h": "hides the window on a Mac",
  "mod+m": "minimizes the window on a Mac",
};

const HOW = "Write it as its keys with + between, such as mod+1 or mod+shift+g. mod is ⌘ on a Mac and Ctrl elsewhere.";

/** A shortcut as it's written, always the same way: `Shift + Cmd + G` is `mod+shift+g`. */
export const shortcutText = ({ modifiers, key }: Shortcut): string => [...MODIFIERS.filter((one) => modifiers.includes(one)), key].join("+");

/** What one shortcut's text says, or what's wrong with it. `alone`: whether it can be a key without mod, ctrl or alt. */
function readOne(text: string, alone: boolean): { shortcut: Shortcut; problem?: undefined } | { shortcut?: undefined; problem: string } {
  const written = text.trim().toLowerCase();
  // The plus sign is a key too: `mod++`.
  const plus = written.endsWith("++");
  const parts = (plus ? written.slice(0, -2) : written).split("+").map((part) => part.trim());
  const key = plus ? "+" : parts.pop()!;
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    const modifier = Object.hasOwn(MODIFIER_NAMES, part) ? MODIFIER_NAMES[part] : undefined;
    if (!modifier) return { problem: `"${text}" isn't a shortcut sluis can read. ${HOW}` };
    modifiers.add(modifier);
  }
  if (!isKey(key)) return { problem: `"${text}" isn't a shortcut sluis can read. ${HOW}` };
  const bare = !modifiers.has("mod") && !modifiers.has("ctrl") && !modifiers.has("alt");
  // Enter and the arrows alone move through the page and press its buttons, so they're never one.
  if (bare && !FUNCTION_KEY.test(key) && (!alone || Object.hasOwn(NAMED_KEYS, key))) {
    return { problem: `"${text}" would go off while you type. Add mod, ctrl or alt, such as mod+${key}.` };
  }
  const shortcut: Shortcut = { modifiers: MODIFIERS.filter((one) => modifiers.has(one)), key };
  const taken = TAKEN[shortcutText(shortcut)] ?? TAKEN[shortcutText({ ...shortcut, modifiers: shortcut.modifiers.map((one) => (one === "ctrl" ? "mod" : one)) })];
  if (taken) return { problem: `${shortcutText(shortcut)} already ${taken}. Pick other keys.` };
  return { shortcut };
}

/** What a setting's text says: its shortcuts, any of which will do, none for an empty text, or what's wrong with one. */
export function readShortcuts(id: ShortcutId, text: string): { shortcuts: readonly Shortcut[]; problem?: string } {
  if (text.trim() === "") return { shortcuts: [] };
  const shortcuts: Shortcut[] = [];
  for (const part of text.split(/\s+or\s+/i)) {
    const { shortcut, problem } = readOne(part, TAKES_KEY_ALONE.has(id));
    if (!shortcut) return { shortcuts: [], problem };
    shortcuts.push(shortcut);
  }
  return { shortcuts };
}

/** A shortcut's setting: its keys, or an empty text for none. */
export const shortcutSchema = (id: ShortcutId) =>
  z.string().check((context) => {
    const { problem } = readShortcuts(id, context.value);
    if (problem) context.issues.push({ code: "custom", message: problem, input: context.value });
  });

/** What a key press says, as the browser's KeyboardEvent has it. */
export interface KeyPress {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * The key itself, whatever the modifiers made of it: Shift+1 is `!` and, on a Mac, Alt+A is `å`,
 * and on a French keyboard the 1 is `&`. Digits go by their place, and letters by what they say
 * unless what they say isn't a letter.
 */
function keyOf({ key, code }: KeyPress): string {
  const digit = /^Digit(\d)$/.exec(code);
  if (digit) return digit[1]!;
  const named = Object.keys(NAMED_KEYS).find((name) => NAMED_KEYS[name]!.pressed === key);
  if (named) return named;
  const said = key.toLowerCase();
  const letter = /^Key([A-Z])$/.exec(code);
  return letter && !/^[a-z]$/.test(said) ? letter[1]!.toLowerCase() : said;
}

/**
 * Whether these keys are the shortcut, all of them and no other. A sign is itself however the
 * keyboard makes it: `/` is Shift+7 on a German one, and the shortcut needn't say that Shift.
 */
export function isPressed({ modifiers, key }: Shortcut, press: KeyPress, mac: boolean): boolean {
  const has = (one: Modifier) => modifiers.includes(one);
  const meta = mac && has("mod");
  const ctrl = has("ctrl") || (!mac && has("mod"));
  if (press.metaKey !== meta || press.ctrlKey !== ctrl || press.altKey !== has("alt")) return false;
  const sign = [...key].length === 1 && !/[a-z0-9]/.test(key);
  return (press.shiftKey === has("shift") && keyOf(press) === key) || (sign && press.shiftKey && press.key === key);
}

const ONLY_MODIFIERS = new Set(["meta", "control", "alt", "altgraph", "shift", "capslock", "dead", "process", "unidentified"]);

/** The shortcut these keys are, to write down: nothing while only modifiers are held, or with a key that can't be one. */
export function shortcutOfPress(press: KeyPress, mac: boolean): Shortcut | undefined {
  const key = keyOf(press);
  if (ONLY_MODIFIERS.has(key) || !isKey(key) || key === " ") return undefined;
  // Windows' own key isn't one sluis can count on: the system takes it.
  if (!mac && press.metaKey) return undefined;
  const held: Record<Modifier, boolean> = { mod: mac ? press.metaKey : press.ctrlKey, ctrl: mac && press.ctrlKey, alt: press.altKey, shift: press.shiftKey };
  return { modifiers: MODIFIERS.filter((one) => held[one]), key };
}

const CAPS: Record<"mac" | "other", Record<Modifier, string>> = {
  mac: { mod: "⌘", ctrl: "⌃", alt: "⌥", shift: "⇧" },
  other: { mod: "Ctrl", ctrl: "Ctrl", alt: "Alt", shift: "Shift" },
};
/** The order a Mac shows them in: ⌃⌥⇧⌘, the last beside the key. */
const MAC_ORDER: readonly Modifier[] = ["ctrl", "alt", "shift", "mod"];

/** The keys to show, one a cap: ⌘ and 1 on a Mac, Ctrl and 1 elsewhere. */
export function shortcutCaps({ modifiers, key }: Shortcut, mac: boolean): string[] {
  const order = mac ? MAC_ORDER : MODIFIERS;
  const names = order.filter((one) => modifiers.includes(one)).map((one) => CAPS[mac ? "mac" : "other"][one]);
  return [...new Set(names), NAMED_KEYS[key]?.cap ?? key.toUpperCase()];
}

/** The same in one text, for a tooltip: "⌘1", or "Ctrl+1". Several are "⌘[ or ⌥←", and none is empty. */
export const shortcutWords = (shortcuts: readonly Shortcut[], mac: boolean): string => shortcuts.map((one) => shortcutCaps(one, mac).join(mac ? "" : "+")).join(" or ");

/** The same as `aria-keyshortcuts` writes it: "Meta+1", or "Control+1", with a space between several. Nothing for none. */
export const shortcutAria = (shortcuts: readonly Shortcut[], mac: boolean): string | undefined =>
  shortcuts
    .map(({ modifiers, key }) =>
      [...new Set(modifiers.map((one) => ({ mod: mac ? "Meta" : "Control", ctrl: "Control", alt: "Alt", shift: "Shift" })[one])), NAMED_KEYS[key]?.pressed ?? (key.length === 1 ? key : key.toUpperCase())].join("+"),
    )
    .join(" ") || undefined;

/** The others that have a shortcut of this one's. The first in the settings' order counts. */
export function samePress(id: ShortcutId, written: Readonly<Record<ShortcutId, string>>): ShortcutId[] {
  const keysOf = (one: ShortcutId) => readShortcuts(one, written[one]).shortcuts.map(shortcutText);
  const mine = new Set(keysOf(id));
  return SHORTCUTS.filter((one) => one !== id && keysOf(one).some((keys) => mine.has(keys)));
}
