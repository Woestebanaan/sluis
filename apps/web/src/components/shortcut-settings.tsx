/**
 * Settings › Keyboard shortcuts (PLAN.md section 15, "The start page and the pages' shortcuts"): the
 * keys that open each page, and under them what else has keys (the command menu, back and forward), a
 * setting each (`shortcuts.board`), changed by pressing others (shortcut-control.tsx). Reset
 * setting, in the row's gear, puts sluis's own back. The Memories page's isn't there while AI is off.
 */
import { isAiOnlySetting, SHORTCUT_ACTIONS, SHORTCUT_PAGES, type ShortcutId } from "@planner/core";
import { Setting } from "@/components/setting";
import { useAiOn } from "@/lib/queries";

export function ShortcutSettings() {
  return (
    <div className="flex flex-col gap-6">
      <Shortcuts title="Pages" ids={SHORTCUT_PAGES} />
      <Shortcuts title="On any page" ids={SHORTCUT_ACTIONS} />
    </div>
  );
}

function Shortcuts({ title, ids }: { title: string; ids: readonly ShortcutId[] }) {
  const ai = useAiOn();
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="flex flex-col divide-y rounded-lg border">
        {/* The Memories page's isn't there while AI is off, as the page isn't (CLAUDE.md, hard rule 10). */}
        {ids
          .filter((id) => ai || !isAiOnlySetting(`shortcuts.${id}`))
          .map((id) => (
            <div key={id} className="px-4 py-2">
              <Setting id={`shortcuts.${id}`} />
            </div>
          ))}
      </div>
    </section>
  );
}
