/**
 * Filters for any view, on one line. They're the query in the URL, so a filtered view can be
 * linked to. "Filter" opens the fields and their choices (components/filter-fields.tsx); a field
 * that's filtering is a chip that says what's picked. Beside them, "Also showing": the view's
 * exceptions (PLAN.md M21, components/also-showing.tsx). "Query" shows the same filters as one
 * line of text to read and type in the chips' place (PLAN.md M22, components/query-line.tsx);
 * what the fields can't show of it is a chip among theirs.
 *
 * The line ends with a place for the view's own tools (components/view-tools.tsx): the view under
 * the bar draws them there. They share the line while everything fits on it, and take a line of
 * their own when it doesn't.
 */
import type { Query } from "@planner/core";
import { TextCursorInput, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AlsoShowing } from "@/components/also-showing";
import { FieldChip, FilterMenu, useFilterFields, type FieldId } from "@/components/filter-fields";
import { QueryLine, WhereChip } from "@/components/query-line";
import { isTyping } from "@/lib/keys";
import { useDrafts } from "@/lib/queries";
import { remember, remembered } from "@/lib/remembered";
import { cn } from "@/lib/utils";
import { cleanQuery, showsDrafts } from "@/lib/view-spec";

/** Whether the query line shows, remembered in this browser. It doesn't unless I turned it on. */
const LINE_KEY = "planner.queryLine";

export function FilterBar({ query, onChange, toolsRef }: { query: Query; onChange: (query: Query) => void; /** Takes the place for the view's own tools, at the end of the line. */ toolsRef?: (place: HTMLElement | null) => void }) {
  // `asked`: counts the times the line was opened, so it takes the keyboard each time.
  const [line, setLine] = useState(() => ({ open: remembered(LINE_KEY, (text) => (text === "true" ? true : text === "false" ? false : undefined), false), asked: 0 }));
  const showLine = (open: boolean) => {
    setLine((was) => ({ open, asked: open ? was.asked + 1 : was.asked }));
    remember(LINE_KEY, String(open));
  };

  const set = (patch: Partial<Query>) => onChange(cleanQuery({ ...query, ...patch }));
  const fields = useFilterFields(query);
  const [menu, setMenu] = useState(false);
  // The chip whose choices are open. It stays while they are, also with the last one unticked.
  const [chip, setChip] = useState<FieldId | null>(null);

  // F opens the Filter menu, as / opens the command menu.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "f" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || isTyping(event.target)) return;
      event.preventDefault();
      setMenu(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const filtered = Object.keys(cleanQuery({ ...query, text: undefined, around: undefined, limit: undefined, includeDrafts: undefined })).length > 0;
  const waiting = useDrafts().data?.drafts.filter((draft) => draft.state === "open").length ?? 0;

  return (
    <div className="@container flex flex-wrap items-start gap-x-4 gap-y-2">
      {/* As wide as what's in it asks for, so the view's tools share the line only while everything fits on it. The query line asks for room to type in. */}
      <div className={cn("flex max-w-full flex-auto flex-wrap items-center gap-2", line.open && "min-w-[min(60rem,100%)]")} role="group" aria-label="Filters">
        <FilterMenu fields={fields} onPick={set} open={menu} onOpenChange={setMenu} />
        {line.open ? (
          <QueryLine query={query} onChange={onChange} focus={line.asked} />
        ) : (
          <>
            {fields
              .filter((field) => field.picked.length > 0 || field.id === chip)
              .map((field) => (
                <FieldChip key={field.id} field={field} onPick={set} open={chip === field.id} onOpenChange={(open) => setChip((was) => (open ? field.id : was === field.id ? null : was))} />
              ))}
            {query.text && (
              // Set from the command menu ("Filter the list by …"), so it shows here, where it can be taken off.
              <Button variant="secondary" size="sm" className="max-w-64 gap-1.5 pr-1.5" aria-label={`Remove the words filter “${query.text}”`} title="Remove this words filter" onClick={() => set({ text: undefined })}>
                <span className="font-normal text-muted-foreground">Words</span>
                <span className="truncate">“{query.text}”</span>
                <X className="text-muted-foreground" />
              </Button>
            )}
            <WhereChip query={query} onChange={onChange} onEdit={() => showLine(true)} />
          </>
        )}
        <AlsoShowing query={query} onChange={onChange} />
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            className="px-2 text-muted-foreground"
            aria-label="Clear filters"
            title="Clear filters"
            onClick={() => onChange(cleanQuery({ text: query.text, around: query.around, limit: query.limit, includeDrafts: query.includeDrafts }))}
          >
            <X />
            Clear
          </Button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <div className="flex h-8 items-center gap-2 px-2" title="Shows open drafts in this view: draft items, and the changes drafts would make, as ghosts.">
            {/* On unless turned off: only "off" goes in the URL. */}
            <Switch id="show-drafts" size="sm" checked={showsDrafts(query)} onCheckedChange={(on) => set({ includeDrafts: on ? undefined : false })} />
            <Label htmlFor="show-drafts" className="text-sm font-normal">
              Show drafts
              {waiting > 0 && <span className="text-muted-foreground tabular-nums">{waiting}</span>}
            </Label>
          </div>
          <Button
            variant={line.open ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={line.open}
            title="The filters as one line of text, to read and to type: with or, not and brackets"
            onClick={() => showLine(!line.open)}
          >
            <TextCursorInput />
            Query
          </Button>
        </div>
      </div>
      {/* The view's own tools (components/view-tools.tsx): at the end of the line, and on a line of their own at the same edge when they don't fit. */}
      <div ref={toolsRef} role="group" aria-label="View" className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm empty:hidden" />
    </div>
  );
}
