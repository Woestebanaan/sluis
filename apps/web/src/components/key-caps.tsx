/** A shortcut as keys to press, a cap each, as VS Code's empty window shows them: on the start page (start-page.tsx) and in Settings (shortcut-control.tsx). */
import { shortcutCaps, type Shortcut } from "@planner/core";
import { isMac } from "@/lib/keys";

export function KeyCaps({ shortcut }: { shortcut: Shortcut }) {
  return (
    <span className="flex shrink-0 gap-1">
      {shortcutCaps(shortcut, isMac()).map((cap) => (
        <kbd key={cap} className="flex h-6 min-w-6 items-center justify-center rounded border border-b-2 bg-muted px-1.5 font-sans text-xs text-muted-foreground">
          {cap}
        </kbd>
      ))}
    </span>
  );
}
