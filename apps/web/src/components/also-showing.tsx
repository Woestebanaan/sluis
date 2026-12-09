/**
 * The filter bar's "Also showing" (PLAN.md M21): the view's exceptions, the items that show
 * whatever the filters say and the items whose children do. Each can be taken away, or all at
 * once. The graph and the Planning view add them: for an item the filters hide when it's opened,
 * and for a card's children that don't match when they're opened.
 */
import { WHERE_MAX_VALUES, type Query, type ViewItem } from "@planner/core";
import { useQuery } from "@tanstack/react-query";
import { Eye, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ItemTypeIcon } from "@/components/tool-style";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api } from "@/lib/api";
import { exceptionRef, exceptionsOf, withoutException, withoutExceptions, type Exception } from "@/lib/exceptions";
import { queryKeys } from "@/lib/queries";

/**
 * The items the exceptions name, for their titles, whatever their status. A hundred ids a
 * request: a condition names at most that many, and a page of the list holds as many rows.
 */
function useNamedItems(ids: readonly string[], enabled: boolean): ReadonlyMap<string, ViewItem> {
  const key = useMemo(() => [...ids].sort(), [ids]);
  const { data } = useQuery({
    queryKey: [...queryKeys.views, "also-showing", key],
    queryFn: async () => {
      const parts = Array.from({ length: Math.ceil(key.length / WHERE_MAX_VALUES) }, (_, index) => key.slice(index * WHERE_MAX_VALUES, (index + 1) * WHERE_MAX_VALUES));
      const lists = await Promise.all(parts.map((part) => api.list({ query: { status: ["todo", "in_progress", "done", "removed"], where: { field: "id", in: part } } })));
      return lists.flatMap((list) => list.pages.flatMap((page) => page.rows));
    },
    enabled: enabled && key.length > 0,
    staleTime: 60_000,
  });
  return useMemo(() => new Map((data ?? []).map((item) => [item.id, item])), [data]);
}

export function AlsoShowing({ query, onChange }: { query: Query; onChange: (query: Query) => void }) {
  const [open, setOpen] = useState(false);
  const exceptions = useMemo(() => exceptionsOf(query), [query]);
  // A graph group ("Bugs without a parent") isn't an item.
  const itemIds = useMemo(() => [...new Set(exceptions.map((exception) => exception.id).filter((id) => !id.startsWith("group:") && !id.startsWith("new:")))], [exceptions]);
  const items = useNamedItems(itemIds, open);
  if (exceptions.length === 0) return null;

  const remove = (exception: Exception) => {
    const next = withoutException(query, exception);
    onChange(next);
    if (exceptionsOf(next).length === 0) setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="secondary" size="sm" title="Items that show whatever the filters say">
          <Eye />
          Also showing
          <Badge variant="outline" className="bg-background px-1.5 tabular-nums">
            {exceptions.length}
          </Badge>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 p-0" aria-label="Also showing">
        <p className="border-b px-3 py-2 text-xs text-muted-foreground">These show whatever the filters say. They stay when a filter changes.</p>
        <ul className="max-h-72 overflow-y-auto py-1">
          {exceptions.map((exception) => {
            const item = items.get(exception.id);
            const name = exceptionRef(exception.id);
            const label = exception.kind === "children" ? `Children of ${name}` : name;
            return (
              <li key={`${exception.kind}:${exception.id}`} className="flex items-center gap-2 py-0.5 pr-1 pl-3 text-sm">
                {item ? <ItemTypeIcon item={item} /> : <span className="size-4 shrink-0" />}
                <span className="shrink-0 tabular-nums">{label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground" title={item?.title}>
                  {item?.title ?? ""}
                </span>
                <Button variant="ghost" size="icon" className="size-7 shrink-0" title={`Stop showing ${label}`} onClick={() => remove(exception)}>
                  <X />
                  <span className="sr-only">Stop showing {label}</span>
                </Button>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-end border-t p-1.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(withoutExceptions(query));
              setOpen(false);
            }}
          >
            Remove all
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
