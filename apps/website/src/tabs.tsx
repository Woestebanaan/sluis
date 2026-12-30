/**
 * A row of tabs (PLAN.md section 15, "The product page"): the four views, and the systems of Get
 * sluis. The arrow keys go from one to the next. What a tab shows is an element of its own, with
 * `id` as its id and `role="tabpanel"`.
 */
import type { LucideIcon } from "lucide-react";
import { useRef } from "react";

const COLOURS = {
  page: { row: "bg-field", tab: "text-soft hover:text-ink aria-selected:bg-red aria-selected:text-cream" },
  red: { row: "bg-night/25", tab: "text-cream hover:bg-night/25 aria-selected:bg-cream aria-selected:text-deep" },
} as const;

interface TabsProps {
  /** The id of what the chosen tab shows; each tab's own is `<id>-<index>`. */
  id: string;
  label: string;
  tabs: readonly { label: string; icon?: LucideIcon }[];
  chosen: number;
  onChoose: (index: number) => void;
  /** What it stands on. */
  on: keyof typeof COLOURS;
}

export function Tabs({ id, label, tabs, chosen, onChoose, on }: TabsProps) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    onChoose(next);
    buttons.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={`grid auto-cols-fr grid-flow-col rounded-full p-1 sm:justify-self-start ${COLOURS[on].row}`}>
      {tabs.map(({ label: name, icon: Icon }, index) => (
        <button
          key={name}
          ref={(element) => {
            buttons.current[index] = element;
          }}
          type="button"
          role="tab"
          id={`${id}-${index}`}
          aria-selected={index === chosen}
          aria-controls={id}
          tabIndex={index === chosen ? 0 : -1}
          onClick={() => onChoose(index)}
          onKeyDown={(event) => {
            if (event.key === "ArrowRight") move(chosen + 1);
            if (event.key === "ArrowLeft") move(chosen - 1);
          }}
          className={`flex h-11 items-center justify-center gap-2 rounded-full px-2 text-[15px] font-medium sm:px-5 ${COLOURS[on].tab}`}
        >
          {Icon && <Icon className="hidden size-4 sm:block" aria-hidden />}
          {name}
        </button>
      ))}
    </div>
  );
}
