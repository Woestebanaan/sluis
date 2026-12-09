/**
 * The filter bar's tag filter (PLAN.md M17): the tags in use, most used first with how many items
 * have them, to find by typing; "No tags" for items without any; and with two or more picked,
 * whether an item needs any of them or all. It sets the query's labels, labelsMatch and unlabeled,
 * which every view filters by.
 */
import { tagFinds, type Query } from "@planner/core";
import { Check, ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useTags } from "@/lib/queries";
import { tagOptions, useLabelsHeading } from "@/lib/tags";
import { cn } from "@/lib/utils";

/** The most tags listed at once; typing finds the rest. */
const SHOWN = 200;

export function TagFilter({ query, onChange }: { query: Query; onChange: (patch: Pick<Query, "labels" | "labelsMatch" | "unlabeled">) => void }) {
  const heading = useLabelsHeading();
  const { data } = useTags();
  const [text, setText] = useState("");
  const selected = useMemo(() => query.labels ?? [], [query.labels]);
  const options = useMemo(() => tagOptions(data?.tags ?? []), [data]);
  const wanted = text.trim();
  // Picked tags first, also ones no item has any more (from an old link), then the rest by use.
  const listed = useMemo(() => {
    const picked = selected.map((name) => options.find((option) => option.name === name) ?? { name, items: 0 });
    const rest = options.filter((option) => !selected.includes(option.name));
    return [...picked, ...rest].filter((option) => !wanted || tagFinds(option.name, wanted)).slice(0, SHOWN);
  }, [options, selected, wanted]);
  const count = selected.length + (query.unlabeled ? 1 : 0);
  const all = query.labelsMatch === "all";

  const toggle = (name: string) => {
    const labels = selected.includes(name) ? selected.filter((other) => other !== name) : [...selected, name];
    onChange({ labels, ...(labels.length < 2 ? { labelsMatch: undefined } : {}) });
  };

  return (
    <Popover onOpenChange={(open) => !open && setText("")}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={options.length === 0 && count === 0}>
          {heading}
          {count > 0 && (
            <Badge variant="secondary" className="px-1.5 tabular-nums">
              {count}
            </Badge>
          )}
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <Command shouldFilter={false} label={`Filter by ${heading.toLowerCase()}`}>
          <CommandInput placeholder={`Find a ${heading === "Labels" ? "label" : "tag"}`} value={text} onValueChange={setText} />
          <CommandList className="max-h-72">
            {!wanted && (
              <>
                <CommandGroup>
                  <CommandItem value="(no tags)" data-checked={query.unlabeled ? "" : undefined} onSelect={() => onChange({ unlabeled: query.unlabeled ? undefined : true })}>
                    <Check className={cn(!query.unlabeled && "invisible")} />
                    No {heading.toLowerCase()}
                  </CommandItem>
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            <CommandGroup>
              {listed.map((option) => {
                const on = selected.includes(option.name);
                return (
                  <CommandItem key={option.name} value={option.name} data-checked={on ? "" : undefined} onSelect={() => toggle(option.name)}>
                    <Check className={cn(!on && "invisible")} />
                    <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-border" style={option.color ? { backgroundColor: option.color.background, borderColor: "transparent" } : undefined} />
                    <span className="min-w-0 truncate">{option.name}</span>
                    <span className="ml-auto text-xs text-muted-foreground tabular-nums">{option.items}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandEmpty>No {heading.toLowerCase()} like that.</CommandEmpty>
          </CommandList>
          {selected.length >= 2 && (
            <div className="flex items-center justify-between gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
              Items with
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={all ? "all" : "any"}
                onValueChange={(value) => value && onChange({ labelsMatch: value === "all" ? "all" : undefined })}
                aria-label="Items with any or all of these"
              >
                <ToggleGroupItem value="any" className="h-7 px-2 text-xs">
                  any of them
                </ToggleGroupItem>
                <ToggleGroupItem value="all" className="h-7 px-2 text-xs">
                  all of them
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
