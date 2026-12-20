/**
 * Settings › Keyboard shortcuts (PLAN.md section 15, "The start page and the pages' shortcuts"):
 * the keys that open each page, a setting each (`shortcuts.board`), changed by pressing others
 * (shortcut-control.tsx). Reset setting, in the row's gear, puts sluis's own back.
 */
import { SHORTCUT_PAGES } from "@planner/core";
import { Setting } from "@/components/setting";

export function ShortcutSettings() {
  return (
    <section aria-label="Keyboard shortcuts" className="flex flex-col divide-y rounded-lg border">
      {SHORTCUT_PAGES.map((page) => (
        <div key={page} className="px-4 py-2">
          <Setting id={`shortcuts.${page}`} />
        </div>
      ))}
    </section>
  );
}
