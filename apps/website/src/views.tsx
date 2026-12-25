/**
 * The four views of the product page (PLAN.md section 15, "The product page"): one recording at a
 * time, chosen from the row over it, in the app's own order and with its own names.
 */
import { ChartNoAxesGantt, List, Network, SquareKanban, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Clip, type ClipName } from "./clip.tsx";

const VIEWS: { name: ClipName; label: string; icon: LucideIcon; says: string; shows: string }[] = [
  {
    name: "graph",
    label: "Graph",
    icon: Network,
    says: "Epics open into features, stories and tasks. The dotted lines are what blocks or relates to what, also between one tool and another.",
    shows: "The graph of Jira's items slides over to Azure DevOps's, with links between them, and a story opens beside it.",
  },
  {
    name: "board",
    label: "Board",
    icon: SquareKanban,
    says: "The boards of your projects as one, with your columns. Drag a card, and the item changes in the tool it came from.",
    shows: "A Jira bug is dragged from To do to In progress, and a message says it changed in Jira.",
  },
  {
    name: "list",
    label: "List",
    icon: List,
    says: "Every item in one table. Group it, sort it, choose its columns, or write a query when a filter won't do.",
    shows: "The list is grouped by assignee, with items of Jira and Azure DevOps under each person.",
  },
  {
    name: "plan",
    label: "Planning",
    icon: ChartNoAxesGantt,
    says: "Dates and sprints on one chart. Move a bar past the work that waits for it, and the arrow between them turns red.",
    shows: "A story is dragged three weeks later on the planning chart, past the story it blocks, and applied from the message.",
  },
];

export function Views() {
  const [chosen, setChosen] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const view = VIEWS[chosen]!;
  const choose = (index: number) => {
    const next = (index + VIEWS.length) % VIEWS.length;
    setChosen(next);
    tabs.current[next]?.focus();
  };

  return (
    <div>
      <div className="grid gap-x-12 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center">
        <div role="tablist" aria-label="Views" className="grid grid-cols-4 rounded-full bg-field p-1 sm:justify-self-start">
          {VIEWS.map(({ name, label, icon: Icon }, index) => (
            <button
              key={name}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`view-${name}`}
              aria-selected={index === chosen}
              aria-controls="view"
              tabIndex={index === chosen ? 0 : -1}
              onClick={() => setChosen(index)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") choose(chosen + 1);
                if (event.key === "ArrowLeft") choose(chosen - 1);
              }}
              className="flex h-11 items-center justify-center gap-2 rounded-full px-2 text-[15px] font-medium text-soft hover:text-ink aria-selected:bg-red aria-selected:text-cream sm:px-5"
            >
              <Icon className="hidden size-4 sm:block" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <p className="min-h-[4.5em] max-w-[62ch] text-soft sm:min-h-[3em]">{view.says}</p>
      </div>
      <div role="tabpanel" id="view" aria-labelledby={`view-${view.name}`} className="mt-6">
        <Clip key={view.name} name={view.name} shows={view.shows} />
      </div>
    </div>
  );
}
