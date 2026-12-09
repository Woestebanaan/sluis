/**
 * What the command menu (command-menu.tsx) offers as I type:
 *
 * - the item with that id, when what's typed is one (SHOP-14, #1207);
 * - the commands whose names or keywords match;
 * - with words typed, filtering by them and asking the agent them (each menu shows these);
 * - items whose title, description or id match, from both tools.
 *
 * The items come from the api's search, which also matches descriptions, so only the
 * commands are filtered here.
 */
import type { ViewItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { api } from "./api";
import { parseItemRef } from "./editing";
import { useDebounced } from "./use-debounced";

/** How many items the search shows. More words narrow it down; the filtered list shows them all. */
export const RESULTS = 8;

/** One command, shown when nothing's typed or when what's typed is in its name or keywords. */
export interface MenuCommand {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  keywords: string[];
  run: () => void;
  /** Why it can't run now, shown beside it. */
  disabled?: string;
  /** Beside it, such as "Open now". */
  note?: string;
}

const matches = (command: MenuCommand, text: string) => {
  const needle = text.trim().toLowerCase();
  return !needle || [command.label, ...command.keywords].some((word) => word.toLowerCase().includes(needle));
};

/** Items whose title, description or id match, from the same search the views use. */
function useItemSearch(text: string) {
  const words = useDebounced(text.trim(), 150);
  const search = useQuery({
    queryKey: ["command-search", words],
    queryFn: () => api.resolveView({ view: "list", query: { text: words, limit: RESULTS, includeDrafts: true } }),
    enabled: words.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  return { ...search, words };
}

export interface CommandSearch {
  /** What's typed, trimmed. */
  words: string;
  /** The item id the words are, if they're one. */
  typedId: string | null;
  /** The commands that match, in the order given. */
  commands: MenuCommand[];
  /** Matching items, without the typed id's. Empty until two characters are typed. */
  items: ViewItem[];
  /** There are more matching items than RESULTS. */
  truncated: boolean;
  searching: boolean;
  /** Why the search failed, if it did. */
  problem: string | null;
}

export function useCommandSearch(text: string, commands: readonly MenuCommand[]): CommandSearch {
  const search = useItemSearch(text);
  const words = text.trim();
  const typedId = words ? parseItemRef(words) : null;
  const items = search.words.length >= 2 ? (search.data?.items ?? []).filter((item) => item.id !== typedId) : [];
  return {
    words,
    typedId,
    commands: commands.filter((command) => matches(command, text)),
    items,
    truncated: search.words.length >= 2 && search.data?.truncated === true,
    searching: words.length >= 2 && search.isFetching,
    problem: search.isError ? search.error.message : null,
  };
}
