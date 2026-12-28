/**
 * The control of a shortcut in Settings › Keyboard shortcuts (shortcut-settings.tsx): its
 * keys, as a button. A click on it waits for other keys, which are saved as they're pressed.
 * Escape leaves them as they were, and Backspace takes them away, so the page has none. What
 * can't be one (keys a text field or the window has, a letter alone where it would go off while
 * typing) is refused with why, by the setting's own check (core's shortcuts.ts). A setting can
 * have several, with "or" between them; the keys pressed here take the place of all of them.
 */
import { readShortcuts, samePress, SHORTCUT_WORDS, shortcutOfPress, SHORTCUTS, shortcutText, type ShortcutId } from "@planner/core";
import { Fragment, useState, type KeyboardEvent } from "react";
import { KeyCaps } from "@/components/key-caps";
import type { SettingControlProps } from "@/components/setting-row";
import { Button } from "@/components/ui/button";
import { isMac } from "@/lib/keys";
import { useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";

export function ShortcutControl({ id, value, pending, controlId, labelId, describedBy, invalid, save, touched }: SettingControlProps) {
  const [waiting, setWaiting] = useState(false);
  const mine = id.slice("shortcuts.".length) as ShortcutId;
  const { shortcuts } = readShortcuts(mine, String(pending ? pending.value : value));
  const values = valuesOf(useSettings().data);
  const same = samePress(mine, Object.fromEntries(SHORTCUTS.map((one) => [one, values[`shortcuts.${one}`]])) as Record<ShortcutId, string>);

  const press = (event: KeyboardEvent) => {
    if (!waiting || event.key === "Tab") return;
    // While it waits every key is for this: the app's own shortcuts don't go off.
    event.preventDefault();
    event.stopPropagation();
    // Still held from pressing the button with it.
    if (event.repeat) return;
    if (event.key === "Escape") return setWaiting(false);
    if (event.key === "Backspace" || event.key === "Delete") {
      setWaiting(false);
      return save("");
    }
    const pressed = shortcutOfPress(event.nativeEvent, isMac());
    if (!pressed) return;
    setWaiting(false);
    save(shortcutText(pressed));
  };

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
      {waiting && <span className="text-xs text-muted-foreground">Escape to keep it as it was, Backspace for none.</span>}
      {!waiting && same.length > 0 && (
        <span className="text-xs text-amber-700 dark:text-amber-400">
          {same.map((one) => SHORTCUT_WORDS[one].label).join(" and ")} {same.length === 1 ? "has" : "have"} the same keys. The first in this list counts.
        </span>
      )}
      <Button
        id={controlId}
        type="button"
        variant="outline"
        size="sm"
        aria-labelledby={`${labelId} ${controlId}`}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        className="min-w-24 justify-center data-[waiting=true]:border-ring data-[waiting=true]:ring-[3px] data-[waiting=true]:ring-ring/50"
        data-waiting={waiting}
        onClick={(event) => {
          // WebKit, the window on a Mac and Linux, doesn't focus a clicked button, and the keys go to what has the focus.
          event.currentTarget.focus();
          touched();
          setWaiting(true);
        }}
        onKeyDown={press}
        onBlur={() => setWaiting(false)}
      >
        {waiting ? (
          "Press the keys…"
        ) : shortcuts.length > 0 ? (
          shortcuts.map((shortcut, at) => (
            <Fragment key={shortcutText(shortcut)}>
              {at > 0 && <span className="font-normal text-muted-foreground">or</span>}
              <KeyCaps shortcut={shortcut} />
            </Fragment>
          ))
        ) : (
          <span className="text-muted-foreground">None</span>
        )}
      </Button>
    </div>
  );
}
