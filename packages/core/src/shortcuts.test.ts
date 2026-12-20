import { describe, expect, it } from "vitest";
import { SETTINGS } from "./settings-list";
import { DEFAULT_SHORTCUTS, isPressed, readShortcut, samePress, SHORTCUT_PAGES, shortcutAria, shortcutCaps, shortcutOfPress, shortcutSchema, shortcutText, shortcutWords, type KeyPress, type Shortcut } from "./shortcuts";

const press = (key: string, code: string, held: Partial<KeyPress> = {}): KeyPress => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held });
const read = (text: string): Shortcut => {
  const { shortcut, problem } = readShortcut(text);
  if (!shortcut) throw new Error(problem ?? "No shortcut");
  return shortcut;
};

describe("a shortcut as it's written", () => {
  it("reads its keys in any order and case, and writes them one way", () => {
    expect(shortcutText(read("Shift + Cmd + G"))).toBe("mod+shift+g");
    expect(shortcutText(read("option+control+1"))).toBe("ctrl+alt+1");
    expect(shortcutText(read("mod++"))).toBe("mod++");
    expect(shortcutText(read("F5"))).toBe("f5");
  });

  it("takes an empty text as none", () => {
    expect(readShortcut("  ")).toEqual({});
    expect(shortcutSchema.parse("")).toBe("");
  });

  it("refuses what isn't one, what would go off while typing and what's taken, with why", () => {
    expect(readShortcut("mod+enter").problem).toMatch(/isn't a shortcut sluis can read/);
    expect(readShortcut("hyper+1").problem).toMatch(/isn't a shortcut sluis can read/);
    expect(readShortcut("mod+").problem).toMatch(/isn't a shortcut sluis can read/);
    expect(readShortcut("g").problem).toBe('"g" would go off while you type. Add mod, ctrl or alt, such as mod+g.');
    expect(readShortcut("shift+g").problem).toMatch(/would go off while you type/);
    expect(readShortcut("mod+k").problem).toBe("mod+k already opens the command menu. Pick other keys.");
    // Ctrl is mod on Windows and Linux, where the same file may be read.
    expect(readShortcut("ctrl+k").problem).toBe("ctrl+k already opens the command menu. Pick other keys.");
    expect(shortcutSchema.safeParse("mod+c").success).toBe(false);
  });
});

describe("the pages' own shortcuts", () => {
  it("are ones the check takes, each its page's alone, and the settings' defaults", () => {
    for (const page of SHORTCUT_PAGES) {
      expect(shortcutText(read(DEFAULT_SHORTCUTS[page]))).toBe(DEFAULT_SHORTCUTS[page]);
      expect(samePress(page, DEFAULT_SHORTCUTS)).toEqual([]);
      expect(SETTINGS[`shortcuts.${page}`].schema.parse(undefined)).toBe(DEFAULT_SHORTCUTS[page]);
    }
  });

  it("say which pages have the same keys", () => {
    const shortcuts = { ...DEFAULT_SHORTCUTS, list: "Cmd+2", memories: "" };
    expect(samePress("board", shortcuts)).toEqual(["list"]);
    expect(samePress("list", shortcuts)).toEqual(["board"]);
    expect(samePress("memories", shortcuts)).toEqual([]);
  });
});

describe("a key that's pressed", () => {
  it("is ⌘ on a Mac and Ctrl elsewhere for mod, and nothing with another key held", () => {
    const board = read("mod+2");
    expect(isPressed(board, press("2", "Digit2", { metaKey: true }), true)).toBe(true);
    expect(isPressed(board, press("2", "Digit2", { ctrlKey: true }), true)).toBe(false);
    expect(isPressed(board, press("2", "Digit2", { ctrlKey: true }), false)).toBe(true);
    expect(isPressed(board, press("2", "Digit2", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isPressed(board, press("2", "Digit2"), true)).toBe(false);
  });

  it("goes by the digit's place and the letter, whatever the keys held made of it", () => {
    // A French keyboard's 1, Shift's 1, and Alt's a on a Mac.
    expect(isPressed(read("mod+1"), press("&", "Digit1", { metaKey: true }), true)).toBe(true);
    expect(isPressed(read("mod+shift+1"), press("!", "Digit1", { metaKey: true, shiftKey: true }), true)).toBe(true);
    expect(isPressed(read("alt+a"), press("å", "KeyA", { altKey: true }), true)).toBe(true);
    // Dvorak's g is where a US keyboard has u: the letter it says counts.
    expect(isPressed(read("mod+g"), press("g", "KeyU", { metaKey: true }), true)).toBe(true);
  });

  it("is written down as it was pressed, and not while only modifiers are held", () => {
    expect(shortcutOfPress(press("Meta", "MetaLeft", { metaKey: true }), true)).toBeUndefined();
    expect(shortcutOfPress(press("Enter", "Enter", { metaKey: true }), true)).toBeUndefined();
    expect(shortcutOfPress(press("1", "Digit1", { metaKey: true }), false)).toBeUndefined();
    expect(shortcutText(shortcutOfPress(press("G", "KeyG", { metaKey: true, shiftKey: true }), true)!)).toBe("mod+shift+g");
    expect(shortcutText(shortcutOfPress(press("g", "KeyG", { ctrlKey: true }), false)!)).toBe("mod+g");
    expect(shortcutText(shortcutOfPress(press("g", "KeyG", { ctrlKey: true }), true)!)).toBe("ctrl+g");
  });

  it("shows as caps, in a tooltip and for a screen reader", () => {
    const shortcut = read("mod+shift+g");
    expect(shortcutCaps(shortcut, true)).toEqual(["⇧", "⌘", "G"]);
    expect(shortcutCaps(shortcut, false)).toEqual(["Ctrl", "Shift", "G"]);
    expect(shortcutWords(shortcut, true)).toBe("⇧⌘G");
    expect(shortcutWords(shortcut, false)).toBe("Ctrl+Shift+G");
    expect(shortcutAria(shortcut, true)).toBe("Meta+Shift+g");
    expect(shortcutAria(shortcut, false)).toBe("Control+Shift+g");
  });
});
