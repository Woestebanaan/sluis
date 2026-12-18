/**
 * Filters for any view, on one line. They're the query in the URL, so a filtered view can be
 * linked to. "Filter" opens the fields and their choices, and Drafts and Possible duplicates at
 * their end: Show, Only or Hide (components/filter-fields.tsx); a field that's filtering is a chip
 * that says what's picked, and so are the words from the command menu and those two rows at Only
 * or Hide. Beside them, "Also showing":
 * the view's exceptions (PLAN.md M21, components/also-showing.tsx). "Query", beside Filter, opens
 * the same filters as one field of text to read and type in the chips' place (PLAN.md M22,
 * components/query-line.tsx); what the fields can't show of it is a chip among theirs. There's no
 * button that clears them all: Escape in that field does, and so does closing it.
 *
 * The line ends with a place for the view's own tools (components/view-tools.tsx): the view under
 * the bar draws them there. They share the line while everything fits on it, and take a line of
 * their own when it doesn't. The query line takes the room they leave, so they stay beside it
 * unless the window is too narrow for both.
 */
import type { Query } from "@planner/core";
import { TextCursorInput, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlsoShowing } from "@/components/also-showing";
import { FieldChip, FilterMenu, useFilterFields, type FieldId } from "@/components/filter-fields";
import { QueryLine, WhereChip } from "@/components/query-line";
import { isTyping } from "@/lib/keys";
import { useDrafts, useMeta } from "@/lib/queries";
import { remember, remembered } from "@/lib/remembered";
import { cn } from "@/lib/utils";
import { cleanQuery, draftsModeOf, draftsPatch, duplicatesModeOf, duplicatesPatch } from "@/lib/view-spec";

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

  // What the query line's text holds: every filter and exception, Only drafts among them (drafted = yes), but the agent's
  // neighborhood, the limit and Hide drafts.
  const filtered = Object.keys(cleanQuery({ ...query, around: undefined, limit: undefined, includeDrafts: undefined })).length > 0;
  // There's no button for it: Escape in the query line clears, and so does closing the line.
  const clear = () => {
    if (filtered) onChange(cleanQuery({ around: query.around, limit: query.limit, includeDrafts: query.includeDrafts }));
  };
  const waiting = useDrafts().data?.drafts.filter((draft) => draft.state === "open").length ?? 0;
  const drafts = draftsModeOf(query);
  const duplicates = duplicatesModeOf(query);
  // Possible duplicates is a row while duplicate detection is on, or while the view filters by it, so it can be taken off.
  const detecting = useMeta().data?.duplicates === true;

  return (
    <div className="@container flex flex-wrap items-start gap-x-4 gap-y-2">
      {/* As wide as what's in it asks for, so the view's tools share the line only while everything fits on it. The query
          line takes what the tools leave, down to its least, so they stay on the line beside it. */}
      <div className={cn("flex max-w-full items-center gap-2", line.open ? "flex-1 flex-nowrap" : "flex-auto flex-wrap")} role="group" aria-label="Filters">
        <FilterMenu fields={fields} drafts={{ mode: drafts, waiting }} duplicates={detecting || duplicates !== "show" ? { mode: duplicates } : undefined} onPick={set} open={menu} onOpenChange={setMenu} />
        {line.open ? (
          <QueryLine
            query={query}
            onChange={onChange}
            focus={line.asked}
            onClear={clear}
            onClose={() => {
              showLine(false);
              clear();
            }}
          />
        ) : (
          <>
            <Button variant="outline" size="sm" aria-pressed={false} title="The filters as one line of text, to read and to type: with or, not and brackets" onClick={() => showLine(true)}>
              <TextCursorInput />
              Query
            </Button>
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
            {drafts === "only" && (
              // In the query line's text as drafted = yes, so it's a chip only while the line is closed.
              <Button variant="secondary" size="sm" className="gap-1.5 pr-1.5" aria-label="Only drafts are shown: show everything again" title="Only what open drafts touch shows in this view. Click to show everything again." onClick={() => set(draftsPatch("show"))}>
                <span className="font-normal text-muted-foreground">Drafts</span>
                only
                <X className="text-muted-foreground" />
              </Button>
            )}
            {duplicates !== "show" && (
              // In the query line's text as duplicates = yes or = no, so it's a chip only while the line is closed.
              <Button
                variant="secondary"
                size="sm"
                className="gap-1.5 pr-1.5"
                aria-label={duplicates === "only" ? "Only items with possible duplicates are shown: show everything again" : "Items with possible duplicates are hidden: show them again"}
                title={duplicates === "only" ? "Only items a duplicate scan found possible duplicates for show in this view. Click to show everything again." : "Items with possible duplicates don't show in this view. Click to show them again."}
                onClick={() => set(duplicatesPatch("show"))}
              >
                <span className="font-normal text-muted-foreground">Possible duplicates</span>
                {duplicates === "only" ? "only" : "hidden"}
                <X className="text-muted-foreground" />
              </Button>
            )}
          </>
        )}
        {drafts === "hide" && (
          // Not in the query line's text, so it shows beside the line too.
          <Button variant="secondary" size="sm" className="gap-1.5 pr-1.5" aria-label="Drafts are hidden: show them again" title="Open drafts don't show in this view. Click to show them again." onClick={() => set(draftsPatch("show"))}>
            <span className="font-normal text-muted-foreground">Drafts</span>
            hidden
            <X className="text-muted-foreground" />
          </Button>
        )}
        <AlsoShowing query={query} onChange={onChange} />
      </div>
      {/* The view's own tools (components/view-tools.tsx): at the end of the line, and on a line of their own at the same edge when they don't fit. */}
      <div ref={toolsRef} role="group" aria-label="View" className="ml-auto flex flex-wrap items-center justify-end gap-2 text-sm empty:hidden" />
    </div>
  );
}
