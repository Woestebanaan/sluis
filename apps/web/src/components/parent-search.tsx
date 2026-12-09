/**
 * An item picked by searching: a parent or a child in an item's details, or the item a link goes
 * to (item-links.tsx). A combobox, the way shadcn builds one from a Popover and a Command: the
 * trigger opens a search field with the items that can go there, from the api. They're in the
 * tool and project given, of the kinds given, or anywhere in either tool without them; typing
 * finds an item by its key ("SHOP-1", "#101") or the words in its title or description. Before
 * typing, the most recently changed come first. PickedItem is what a field's button shows.
 */
import { displayId, SOURCE_LABELS, type Kind, type Source, type WorkItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { Check, ChevronsUpDown, Unlink } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { ItemTypeIcon } from "@/components/tool-style";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/queries";

/** Candidates shown at most; typing narrows them down. */
const SHOWN = 20;
/** Wait this long after a keystroke before asking, so typing a key doesn't send a request per letter. */
const TYPING_PAUSE_MS = 250;

/** Inside a field's combobox button: the chosen item, or what to choose. */
export function PickedItem({ item, placeholder }: { item: WorkItem | null | undefined; placeholder: string }) {
  return (
    <>
      {item ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <ItemTypeIcon item={item} />
          <span className="shrink-0 text-muted-foreground tabular-nums">{displayId(item)}</span>
          <span className="min-w-0 truncate">{item.title}</span>
        </span>
      ) : (
        <span className="truncate text-muted-foreground">{placeholder}</span>
      )}
      <ChevronsUpDown className="opacity-50" />
    </>
  );
}

/** The classes of a field's combobox button around PickedItem, on an outline Button. */
export const PICKER_BUTTON = "w-full justify-between gap-2 px-3 font-normal";

function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function ItemSearch({
  trigger,
  label,
  system,
  project,
  kinds,
  chosenId,
  exclude,
  empty,
  none,
  tag,
  onPick,
}: {
  /** The button that opens it. */
  trigger: ReactNode;
  /** The search field's name, such as "Search for a parent". */
  label: string;
  /** Where to search; left out, both tools. */
  system?: Source | undefined;
  project?: string | undefined;
  /** The kinds that can go there; left out, all of them. */
  kinds?: readonly Kind[] | undefined;
  /** Ticked in the list. */
  chosenId?: string | undefined;
  /** Items that can't be picked, such as the item itself. */
  exclude?: ReadonlySet<string>;
  /** When nothing is found. */
  empty: string;
  /** A choice under the list for none at all, such as "No parent". */
  none?: { label: string; onPick: () => void } | undefined;
  /** A word after a candidate's title, such as the tool it's in. */
  tag?: ((item: WorkItem) => string | undefined) | undefined;
  onPick: (item: WorkItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const typed = useSettled(text.trim(), TYPING_PAUSE_MS);
  const found = useQuery({
    queryKey: [...queryKeys.views, "item-search", system, project, kinds, typed],
    queryFn: () =>
      api.resolveView({
        view: "list",
        query: {
          ...(system ? { sources: [system] } : {}),
          ...(project ? { projects: [project] } : {}),
          ...(kinds ? { kinds: [...kinds] } : {}),
          ...(typed ? { text: typed } : {}),
          limit: SHOWN,
          includeDrafts: false,
        },
      }),
    enabled: open && (kinds === undefined || kinds.length > 0),
    placeholderData: keepPreviousData,
  });
  const candidates = (found.data?.items ?? []).filter((item) => item.status !== "removed" && !exclude?.has(item.id));
  const waiting = found.isFetching && (found.isPending || typed !== text.trim());
  const close = () => {
    setOpen(false);
    setText("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setText("");
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder={`ID or words, in ${project ?? (system ? SOURCE_LABELS[system] : "either tool")}`} value={text} onValueChange={setText} aria-label={label} />
          <CommandList>
            <CommandEmpty>{waiting ? "Searching…" : found.isError ? "The search didn't work. Try again." : empty}</CommandEmpty>
            {candidates.length > 0 && (
              <CommandGroup heading={typed ? `Matching “${typed}”` : "Recently changed"}>
                {candidates.map((candidate) => (
                  <CommandItem
                    key={candidate.id}
                    value={candidate.id}
                    onSelect={() => {
                      onPick(candidate);
                      close();
                    }}
                  >
                    <ItemTypeIcon item={candidate} />
                    <span className="shrink-0 text-muted-foreground tabular-nums">{displayId(candidate)}</span>
                    <span className="min-w-0 flex-1 truncate">{candidate.title}</span>
                    {tag?.(candidate) && <span className="shrink-0 text-xs text-muted-foreground">{tag(candidate)}</span>}
                    <Check className={cn("size-4", chosenId === candidate.id ? "opacity-100" : "opacity-0")} />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {none && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value={none.label}
                    onSelect={() => {
                      none.onPick();
                      close();
                    }}
                  >
                    <Unlink />
                    {none.label}
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
