/**
 * Settings › Keyboard shortcuts (PLAN.md section 15, "The start page and the pages' shortcuts"):
 * the keys that open each page, a setting each (`shortcuts.board`), changed by pressing others
 * (shortcut-control.tsx). Reset setting, in the row's gear, puts sluis's own back. The
 * Memories page's isn't there while AI is off.
 */
import { isAiOnlySetting, SHORTCUT_PAGES } from "@planner/core";
import { Setting } from "@/components/setting";
import { useAiOn } from "@/lib/queries";

export function ShortcutSettings() {
  const ai = useAiOn();
  return (
    <section aria-label="Keyboard shortcuts" className="flex flex-col divide-y rounded-lg border">
      {/* The Memories page's isn't there while AI is off, as the page isn't (CLAUDE.md, hard rule 10). */}
      {SHORTCUT_PAGES.filter((page) => ai || !isAiOnlySetting(`shortcuts.${page}`)).map((page) => (
        <div key={page} className="px-4 py-2">
          <Setting id={`shortcuts.${page}`} />
        </div>
      ))}
    </section>
  );
}
