/**
 * "Move under…": a searchable list of the parents an item may go under, grouped by kind, with a
 * choice for none under it. Change in the graph's details opens it for an item
 * (work-item-graph/graph-details.tsx), and the New item dialog's Parent field for the item it
 * drafts (new-item-dialog.tsx). PLAN.md section 15, Views, Graph.
 */
import { allowedParentKinds, describeAllowedParents, displayId, PARENT_RULES, type HierarchyOptions, type Kind, type WorkItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Unlink } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { ItemTypeIcon } from "@/components/tool-style";

/** Parents offered at most; typing narrows them down. */
const CANDIDATES = 50;

/**
 * The candidates come from the api (what the item's tool takes as its parent, PARENT_RULES in
 * packages/core/src/tree.ts: by levels one backlog level up in its own project, or any item of
 * the tool), not from the cards the graph has loaded, so a parent anywhere there can be picked.
 * `subject`: the item that gets the parent, or the new item as the rules see it.
 * `accept`: narrows the candidates down further, such as to the moves the graph allows.
 * `none`: the choice under the list for no parent, left out when there's nothing to remove.
 */
export function ParentList({
  subject,
  hierarchy,
  heading,
  current,
  accept,
  none,
  onSelect,
}: {
  subject: Pick<WorkItem, "kind" | "source">;
  hierarchy: HierarchyOptions;
  /** "Move #1224 under…" */
  heading: string;
  /** Where it is now: "Now under #140 Checkout redesign". */
  current: string;
  accept?: (candidates: readonly WorkItem[]) => readonly WorkItem[];
  none?: string | undefined;
  /** A parent, or null for none. */
  onSelect: (parent: WorkItem | null) => void;
}) {
  const { system, project } = subject.source;
  const kinds = allowedParentKinds(subject, hierarchy);
  // Where the tool takes a parent from: the item's own project, or any of the tool's.
  const within = PARENT_RULES[system].sameProject ? project : undefined;
  const [text, setText] = useState("");
  const typed = useDeferredValue(text.trim());
  const found = useQuery({
    queryKey: [...queryKeys.views, "parents", system, within, kinds, typed],
    queryFn: () =>
      api.resolveView({
        view: "list",
        query: { sources: [system], ...(within ? { projects: [within] } : {}), kinds, ...(typed ? { text: typed } : {}), limit: CANDIDATES },
      }),
    enabled: kinds.length > 0,
    placeholderData: keepPreviousData,
  });

  // Grouped by kind, in the order of the allowed kinds (Features before User Stories), named the tool's way.
  const groups = useMemo(() => {
    const candidates = found.data?.items ?? [];
    const byKind = new Map<Kind, WorkItem[]>(kinds.map((kind) => [kind, []]));
    for (const candidate of accept ? accept(candidates) : candidates) byKind.get(candidate.kind)?.push(candidate);
    return [...byKind.values()].filter((list) => list.length > 0);
  }, [found.data, kinds, accept]);

  return (
    <Command shouldFilter={false}>
      <div className="flex flex-col gap-0.5 border-b px-3 py-2 text-xs">
        <span className="font-medium text-foreground">{heading}</span>
        <span className="truncate text-muted-foreground">{current}</span>
      </div>
      <CommandInput placeholder="Find a parent by id or title" value={text} onValueChange={setText} />
      <CommandList>
        <CommandEmpty>{found.isPending ? "Looking for parents…" : found.isError ? "Couldn't load the parents. Try again." : "No parent matches."}</CommandEmpty>
        {groups.map((list) => (
          <CommandGroup key={list[0]!.kind} heading={[...new Set(list.map((candidate) => candidate.source.type))].join(", ")}>
            {list.map((candidate) => (
              <CommandItem key={candidate.id} value={`${candidate.id} ${displayId(candidate)} ${candidate.title}`} onSelect={() => onSelect(candidate)}>
                <ItemTypeIcon item={candidate} />
                <span className="shrink-0 text-muted-foreground tabular-nums">{displayId(candidate)}</span>
                <span className="min-w-0 truncate">{candidate.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
        {/* Once the candidates are in, so the first of them is the one Enter picks, not this. */}
        {none && !found.isPending && (
          <>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value={none} onSelect={() => onSelect(null)}>
                <Unlink />
                {none}
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground">{`${describeAllowedParents(subject, hierarchy)}${within ? ", in the same project" : ""}.`}</p>
    </Command>
  );
}
