/**
 * The app's keyboard shortcuts, as the settings have them (core's shortcuts.ts; Settings,
 * Keyboard shortcuts; PLAN.md section 15, "The start page and the pages' shortcuts"). Every one goes
 * through here: the top bar listens once for all of them (useShortcutListener), and what a
 * shortcut does is said where it's done, with useShortcut: the command menu has the pages', the
 * search's and the find's, the arrows beside it back and forward, the filter bar the Filter
 * menu's, and the details theirs. Save or send is pressed in what's being written, so that asks
 * for itself (useSendKeys).
 */
import { isPressed, readShortcuts, SHORTCUTS, shortcutWords, type Shortcut, type ShortcutId } from "@planner/core";
import { useEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { isMac, isTyping } from "@/lib/keys";
import { useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";

/** Every shortcut's keys: any of them will do, and none is an empty list. */
export function useShortcuts(): Readonly<Record<ShortcutId, readonly Shortcut[]>> {
  const { data } = useSettings();
  return useMemo(() => {
    const values = valuesOf(data);
    return Object.fromEntries(SHORTCUTS.map((id) => [id, readShortcuts(id, values[`shortcuts.${id}`]).shortcuts])) as Record<ShortcutId, readonly Shortcut[]>;
  }, [data]);
}

/** What a shortcut does. False: nothing now, so the keys are left to the browser. */
type Take = (id: ShortcutId, event: KeyboardEvent) => boolean;
const takers = new Map<ShortcutId, Take>();

/** Does this when the shortcut is pressed, while the component shows. Give several as a constant list. */
export function useShortcut(ids: ShortcutId | readonly ShortcutId[], take: Take): void {
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    const mine: Take = (id, event) => latest.current(id, event);
    const all = typeof ids === "string" ? [ids] : ids;
    for (const id of all) takers.set(id, mine);
    return () => {
      for (const id of all) if (takers.get(id) === mine) takers.delete(id);
    };
  }, [ids]);
}

/**
 * Listens for every shortcut; once, in the top bar. With the same keys on two, the first in the
 * settings' order that does something counts. In a text field only the ones with ⌘ or Ctrl go
 * off: a key alone is text there, and Alt's write characters and move the cursor.
 */
export function useShortcutListener(): void {
  const shortcuts = useShortcuts();
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const typing = isTyping(event.target);
      const pressed = ({ modifiers, key }: Shortcut) => (!typing || modifiers.includes("mod") || modifiers.includes("ctrl")) && isPressed({ modifiers, key }, event, isMac());
      for (const id of SHORTCUTS) {
        if (!latest.current[id].some(pressed) || !takers.get(id)?.(id, event)) continue;
        event.preventDefault();
        return;
      }
    };
    // On the document: after what has the focus, which may have used the key, and before the window, where shadcn's
    // sidebar takes Ctrl/⌘+B whatever the settings say (resizable-sidebar.tsx).
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}

/** Save or send, for the field or dialog that has it: whether a key press is it, and its keys in words, empty without any. */
export function useSendKeys(): { pressed: (event: ReactKeyboardEvent) => boolean; words: string } {
  const { send } = useShortcuts();
  return { pressed: (event) => send.some((one) => isPressed(one, event.nativeEvent, isMac())), words: shortcutWords(send, isMac()) };
}
