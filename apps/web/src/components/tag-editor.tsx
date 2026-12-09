/**
 * Editing an item's tags as chips (PLAN.md M17): in the details (where each change goes into the
 * item's draft at once). "Add" opens a search
 * over the tags in use, most used first, same tool and project first; Enter or a comma adds what's
 * typed, × removes a chip, and Backspace in an empty search removes the last. What the tool won't
 * take (labelProblem) can't be added, and a tag that means the same as one in use, written otherwise
 * ("Tech-Debt" for "tech debt"), says so.
 */
import { LABELS_WORD, labelProblem, labelWarning, type Source } from "@planner/core";
import { Plus, X } from "lucide-react";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { TagChip } from "@/components/tag-chips";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTags } from "@/lib/queries";
import { lookalikeTag, tagSuggestions, useTagColors } from "@/lib/tags";
import { cn } from "@/lib/utils";

/** The most suggestions shown at once; typing narrows a longer list. */
const SUGGESTIONS = 50;

export function TagEditor({
  source,
  project,
  value,
  onChange,
  onPick,
  className,
}: {
  source: Source;
  project: string;
  value: readonly string[];
  /** The whole list after each change. */
  onChange: (labels: string[]) => void;
  /** A chip's click filters by its tag, in the details. */
  onPick?: (tag: string) => void;
  className?: string;
}) {
  const word = LABELS_WORD[source];
  const colorOf = useTagColors();
  const inUse = useTags().data?.tags;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // What I chose shows at once, before the draft or the form has it, so quick changes build on each other.
  const [shown, setShown] = useState<readonly string[]>(value);
  const valueKey = value.join("\n");
  // Only when the list itself changes, not on every new array with the same tags.
  useEffect(() => setShown(value), [valueKey]);

  const change = (next: string[]) => {
    setShown(next);
    onChange(next);
  };
  const typed = text.trim();
  const problem = typed ? labelProblem(source, typed) : null;
  const warning = typed && !problem ? labelWarning(source, typed) : null;
  const suggestions = useMemo(() => tagSuggestions(inUse ?? [], { source, project }, shown, typed).slice(0, SUGGESTIONS), [inUse, source, project, shown, typed]);
  const known = shown.includes(typed) || suggestions.some((tag) => tag.name === typed);
  const twin = typed && !known ? lookalikeTag(inUse ?? [], source, typed) : undefined;

  const add = (tag: string) => {
    if (labelProblem(source, tag)) return;
    if (!shown.includes(tag)) change([...shown, tag]);
    setText("");
  };
  const remove = (tag: string) => change(shown.filter((other) => other !== tag));
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "," && typed) {
      event.preventDefault();
      add(typed);
    } else if (event.key === "Backspace" && text === "" && shown.length > 0) {
      event.preventDefault();
      remove(shown[shown.length - 1]!);
    } else if (event.key === "Escape") {
      // Closes the search only, not the details around it.
      event.stopPropagation();
    }
  };

  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-1", className)} role="group" aria-label={word.many === "tags" ? "Tags" : "Labels"}>
      {shown.map((tag) => (
        <span key={tag} className="inline-flex min-w-0 items-center">
          <TagChip tag={tag} color={colorOf(source, project, tag)} className="rounded-r-none pr-1" {...(onPick ? { onPick } : {})} />
          <button
            type="button"
            aria-label={`Remove the ${word.one} ${tag}`}
            title={`Remove ${tag}`}
            onClick={() => remove(tag)}
            className={cn(
              "inline-flex h-[18px] items-center justify-center rounded-r-full border border-l-0 border-border bg-muted px-0.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
            )}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setText("");
        }}
      >
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="xs" className="h-[18px] px-1.5 text-xs text-muted-foreground" aria-label={`Add a ${word.one}`}>
            <Plus className="size-3" />
            {shown.length === 0 ? `Add a ${word.one}` : "Add"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0" onEscapeKeyDown={(event) => event.stopPropagation()}>
          <Command shouldFilter={false} label={`Add a ${word.one}`}>
            <CommandInput placeholder={`Find or add a ${word.one}`} value={text} onValueChange={setText} onKeyDown={keys} />
            {problem && (
              <p role="alert" className="px-3 pt-2 text-xs text-destructive">
                {problem}
              </p>
            )}
            {warning && <p className="px-3 pt-2 text-xs text-muted-foreground">{warning}</p>}
            <CommandList>
              {typed && !known && !problem && (
                <CommandGroup>
                  <CommandItem value={`new ${typed}`} onSelect={() => add(typed)}>
                    <Plus />
                    <span className="min-w-0 truncate">
                      Add “{typed}”{twin ? ` (“${twin}” is in use)` : ""}
                    </span>
                  </CommandItem>
                </CommandGroup>
              )}
              {suggestions.length > 0 && (
                <CommandGroup heading={`In use in ${source === "jira" ? "Jira" : "Azure DevOps"}`}>
                  {suggestions.map((tag) => (
                    <CommandItem key={`${tag.project}\n${tag.name}`} value={`${tag.project} ${tag.name}`} onSelect={() => add(tag.name)}>
                      <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-border" style={tag.color ? { backgroundColor: tag.color.background, borderColor: "transparent" } : undefined} />
                      <span className="min-w-0 truncate">{tag.name}</span>
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums" title={`On ${tag.items} items in ${tag.project}`}>
                        {tag.items}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              <CommandEmpty>{typed ? "" : `No ${word.many} in use yet. Type one to add it.`}</CommandEmpty>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
