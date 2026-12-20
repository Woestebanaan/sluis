/**
 * Keyboard shortcuts for the app's pages (PLAN.md section 15, "The start page and the pages'
 * shortcuts"): which pages have one, how one is written in settings.jsonc (`mod+1`), what's
 * refused, how it's said on a Mac and elsewhere, and whether a key that was pressed is it. Each
 * is a setting (settings-list.ts, `shortcuts.*`); the command menu listens for them
 * (apps/web/src/components/command-menu.tsx).
 *
 * `mod` is ⌘ on a Mac and Ctrl on Windows and Linux, so one settings.jsonc is right on each.
 */
import { z } from "zod";

/** The pages with a shortcut, in the menu's order, the start page first. A setting each: `shortcuts.<page>`. */
export const SHORTCUT_PAGES = ["start", "graph", "board", "list", "planning", "activity", "terminals", "memories", "settings"] as const;
export type ShortcutPage = (typeof SHORTCUT_PAGES)[number];

/** What each page is called, in the settings. */
export const SHORTCUT_PAGE_LABELS: Record<ShortcutPage, string> = {
  start: "Start page",
  graph: "Graph",
  board: "Board",
  list: "List",
  planning: "Planning",
  activity: "Activity",
  terminals: "Terminals",
  memories: "Memories",
  settings: "Settings",
};

/** The pages by number, in the menu's order, and Settings on the comma, as Mac apps have it. */
export const DEFAULT_SHORTCUTS: Record<ShortcutPage, string> = {
  start: "mod+0",
  graph: "mod+1",
  board: "mod+2",
  list: "mod+3",
  planning: "mod+4",
  activity: "mod+5",
  terminals: "mod+6",
  memories: "mod+7",
  settings: "mod+,",
};

/** In the order they're written and shown. */
const MODIFIERS = ["mod", "ctrl", "alt", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

/** Other names for a modifier that mean the same. */
const MODIFIER_NAMES: Readonly<Record<string, Modifier>> = { mod: "mod", cmd: "mod", command: "mod", ctrl: "ctrl", control: "ctrl", alt: "alt", option: "alt", opt: "alt", shift: "shift" };

export interface Shortcut {
  modifiers: readonly Modifier[];
  /** One character, in lower case, or `f1` to `f12`. */
  key: string;
}

const FUNCTION_KEY = /^f([1-9]|1[0-2])$/;

/** Shortcuts something else in the app or its window has, each with what it does. */
const TAKEN: Readonly<Record<string, string>> = {
  "mod+k": "opens the command menu",
  "mod+b": "collapses and expands an item's details",
  "mod+f": "searches the board and the list",
  "mod+[": "goes back",
  "mod+]": "goes forward",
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

/** What a text says: the shortcut, nothing for an empty one (no shortcut), or what's wrong with it. */
export function readShortcut(text: string): { shortcut?: Shortcut; problem?: string } {
  const written = text.trim().toLowerCase();
  if (written === "") return {};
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
  const named = FUNCTION_KEY.test(key);
  if (!named && [...key].length !== 1) return { problem: `"${text}" isn't a shortcut sluis can read. ${HOW}` };
  if (!named && !modifiers.has("mod") && !modifiers.has("ctrl") && !modifiers.has("alt")) {
    return { problem: `"${text}" would go off while you type. Add mod, ctrl or alt, such as mod+${key}.` };
  }
  const shortcut: Shortcut = { modifiers: MODIFIERS.filter((one) => modifiers.has(one)), key };
  const taken = TAKEN[shortcutText(shortcut)] ?? TAKEN[shortcutText({ ...shortcut, modifiers: shortcut.modifiers.map((one) => (one === "ctrl" ? "mod" : one)) })];
  if (taken) return { problem: `${shortcutText(shortcut)} already ${taken}. Pick other keys.` };
  return { shortcut };
}

/** A shortcut's setting: its keys, or an empty text for none. */
export const shortcutSchema = z.string().check((context) => {
  const { problem } = readShortcut(context.value);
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
  const said = key.toLowerCase();
  const letter = /^Key([A-Z])$/.exec(code);
  return letter && !/^[a-z]$/.test(said) ? letter[1]!.toLowerCase() : said;
}

/** Whether these keys are the shortcut, all of them and no other. */
export function isPressed({ modifiers, key }: Shortcut, press: KeyPress, mac: boolean): boolean {
  const has = (one: Modifier) => modifiers.includes(one);
  const meta = mac && has("mod");
  const ctrl = has("ctrl") || (!mac && has("mod"));
  return press.metaKey === meta && press.ctrlKey === ctrl && press.altKey === has("alt") && press.shiftKey === has("shift") && keyOf(press) === key;
}

const ONLY_MODIFIERS = new Set(["meta", "control", "alt", "altgraph", "shift", "capslock", "dead", "process", "unidentified"]);

/** The shortcut these keys are, to write down: nothing while only modifiers are held, or with a key that can't be one. */
export function shortcutOfPress(press: KeyPress, mac: boolean): Shortcut | undefined {
  const key = keyOf(press);
  if (ONLY_MODIFIERS.has(key) || ([...key].length !== 1 && !FUNCTION_KEY.test(key)) || key === " ") return undefined;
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
  return [...new Set(names), key.toUpperCase()];
}

/** The same in one text, for a tooltip: "⌘1", or "Ctrl+1". */
export const shortcutWords = (shortcut: Shortcut, mac: boolean): string => shortcutCaps(shortcut, mac).join(mac ? "" : "+");

/** The same as `aria-keyshortcuts` writes it: "Meta+1", or "Control+1". */
export const shortcutAria = ({ modifiers, key }: Shortcut, mac: boolean): string =>
  [...new Set(modifiers.map((one) => ({ mod: mac ? "Meta" : "Control", ctrl: "Control", alt: "Alt", shift: "Shift" })[one])), key.length === 1 ? key : key.toUpperCase()].join("+");

/** The pages whose shortcut is the same as this page's. The first in the menu's order opens. */
export function samePress(page: ShortcutPage, shortcuts: Readonly<Record<ShortcutPage, string>>): ShortcutPage[] {
  const mine = readShortcut(shortcuts[page]).shortcut;
  if (!mine) return [];
  return SHORTCUT_PAGES.filter((one) => {
    const other = one === page ? undefined : readShortcut(shortcuts[one]).shortcut;
    return other !== undefined && shortcutText(other) === shortcutText(mine);
  });
}
