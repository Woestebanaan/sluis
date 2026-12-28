import { describe, expect, it } from "vitest";
import { OWN_SETTINGS } from "./settings-list";
import { DEFAULT_SHORTCUTS, isPressed, readShortcuts, samePress, SHORTCUTS, shortcutAria, shortcutCaps, shortcutOfPress, shortcutSchema, shortcutText, shortcutWords, type KeyPress, type Shortcut } from "./shortcuts";

const press = (key: string, code: string, held: Partial<KeyPress> = {}): KeyPress => ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...held });
const read = (text: string): Shortcut => {
  const { shortcuts, problem } = readShortcuts("search", text);
  if (shortcuts.length !== 1) throw new Error(problem ?? "Not one shortcut");
  return shortcuts[0]!;
};
const problemOf = (text: string) => readShortcuts("board", text).problem;

describe("a shortcut as it's written", () => {
  it("reads its keys in any order and case, and writes them one way", () => {
    expect(shortcutText(read("Shift + Cmd + G"))).toBe("mod+shift+g");
    expect(shortcutText(read("option+control+1"))).toBe("ctrl+alt+1");
    expect(shortcutText(read("mod++"))).toBe("mod++");
    expect(shortcutText(read("F5"))).toBe("f5");
  });

  it("takes an empty text as none, and several with or between them", () => {
    expect(readShortcuts("board", "  ")).toEqual({ shortcuts: [] });
    expect(shortcutSchema("board").parse("")).toBe("");
    expect(readShortcuts("back", "Cmd+[ or Option+Left").shortcuts.map(shortcutText)).toEqual(["mod+[", "alt+left"]);
    expect(readShortcuts("back", "mod+[ or hyper+1")).toMatchObject({ shortcuts: [], problem: expect.stringMatching(/^"hyper\+1" isn't a shortcut/) as string });
  });

  it("refuses what isn't one, what would go off while typing and what's taken, with why", () => {
    for (const text of ["mod+tab", "hyper+1", "mod+", "mod+k or"]) expect(problemOf(text), text).toMatch(/isn't a shortcut sluis can read/);
    expect(problemOf("g")).toBe('"g" would go off while you type. Add mod, ctrl or alt, such as mod+g.');
    expect(problemOf("shift+g")).toMatch(/would go off while you type/);
    expect(problemOf("mod+c")).toBe("mod+c already copies. Pick other keys.");
    // Ctrl is mod on Windows and Linux, where the same file may be read.
    expect(problemOf("ctrl+c")).toBe("ctrl+c already copies. Pick other keys.");
    expect(shortcutSchema("board").safeParse("mod+c").success).toBe(false);
  });

  it("takes a key alone for the search and the Filter menu, but not one that moves through the page", () => {
    expect(readShortcuts("filter", "g").shortcuts).toHaveLength(1);
    expect(readShortcuts("send", "s").problem).toMatch(/would go off while you type/);
    for (const text of ["enter", "shift+down"]) expect(readShortcuts("search", text).problem, text).toMatch(/would go off while you type/);
  });
});

describe("the shortcuts' own keys", () => {
  it("are ones the check takes, each its own alone, and the settings' defaults", () => {
    for (const id of SHORTCUTS) {
      expect(readShortcuts(id, DEFAULT_SHORTCUTS[id]).shortcuts.map(shortcutText).join(" or ")).toBe(DEFAULT_SHORTCUTS[id]);
      expect(samePress(id, DEFAULT_SHORTCUTS)).toEqual([]);
      expect(OWN_SETTINGS[`shortcuts.${id}`].schema.parse(undefined)).toBe(DEFAULT_SHORTCUTS[id]);
    }
  });

  it("say which others have the same keys", () => {
    const written = { ...DEFAULT_SHORTCUTS, list: "Cmd+2", memories: "", planning: "mod+k" };
    expect(samePress("board", written)).toEqual(["list"]);
    expect(samePress("list", written)).toEqual(["board"]);
    expect(samePress("memories", written)).toEqual([]);
    expect(samePress("search", written)).toEqual(["planning"]);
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

  it("is a sign however the keyboard makes it", () => {
    // A German keyboard's /, on the 7, and a US one's.
    expect(isPressed(read("/"), press("/", "Digit7", { shiftKey: true }), true)).toBe(true);
    expect(isPressed(read("/"), press("/", "Slash"), true)).toBe(true);
    expect(isPressed(read("/"), press("?", "Slash", { shiftKey: true }), true)).toBe(false);
    expect(isPressed(read("shift+/"), press("/", "Slash"), true)).toBe(false);
    expect(isPressed(read("f"), press("F", "KeyF", { shiftKey: true }), true)).toBe(false);
  });

  it("is Enter or an arrow by its name", () => {
    expect(isPressed(read("mod+enter"), press("Enter", "NumpadEnter", { metaKey: true }), true)).toBe(true);
    expect(isPressed(read("alt+left"), press("ArrowLeft", "ArrowLeft", { altKey: true }), false)).toBe(true);
    expect(isPressed(read("alt+left"), press("ArrowRight", "ArrowRight", { altKey: true }), false)).toBe(false);
  });

  it("is written down as it was pressed, and not while only modifiers are held", () => {
    expect(shortcutOfPress(press("Meta", "MetaLeft", { metaKey: true }), true)).toBeUndefined();
    expect(shortcutOfPress(press("Tab", "Tab", { metaKey: true }), true)).toBeUndefined();
    expect(shortcutText(shortcutOfPress(press("Enter", "Enter", { metaKey: true }), true)!)).toBe("mod+enter");
    expect(shortcutOfPress(press("1", "Digit1", { metaKey: true }), false)).toBeUndefined();
    expect(shortcutText(shortcutOfPress(press("G", "KeyG", { metaKey: true, shiftKey: true }), true)!)).toBe("mod+shift+g");
    expect(shortcutText(shortcutOfPress(press("g", "KeyG", { ctrlKey: true }), false)!)).toBe("mod+g");
    expect(shortcutText(shortcutOfPress(press("g", "KeyG", { ctrlKey: true }), true)!)).toBe("ctrl+g");
  });

  it("shows as caps, in a tooltip and for a screen reader", () => {
    const shortcut = read("mod+shift+g");
    expect(shortcutCaps(shortcut, true)).toEqual(["⇧", "⌘", "G"]);
    expect(shortcutCaps(shortcut, false)).toEqual(["Ctrl", "Shift", "G"]);
    expect(shortcutWords([shortcut], true)).toBe("⇧⌘G");
    expect(shortcutWords([shortcut], false)).toBe("Ctrl+Shift+G");
    expect(shortcutAria([shortcut], true)).toBe("Meta+Shift+g");
    expect(shortcutAria([shortcut], false)).toBe("Control+Shift+g");
    const back = readShortcuts("back", DEFAULT_SHORTCUTS.back).shortcuts;
    expect(shortcutWords(back, true)).toBe("⌘[ or ⌥←");
    expect(shortcutWords(back, false)).toBe("Ctrl+[ or Alt+←");
    expect(shortcutAria(back, false)).toBe("Control+[ Alt+ArrowLeft");
    expect(shortcutWords([], true)).toBe("");
    expect(shortcutAria([], true)).toBeUndefined();
  });
});
