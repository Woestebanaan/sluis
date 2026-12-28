/**
 * What the command menu (command-menu.tsx) offers as I type:
 *
 * - the item with that id, when what's typed is one (SHOP-14, #1207);
 * - the commands whose names or keywords have every word typed. With nothing typed, only where
 *   to go and what to make (`FRESH_GROUPS`): every other command is a few letters away;
 * - with words typed, filtering by them and asking the agent them (each menu shows these);
 * - items whose title, description or id match, from every tool.
 *
 * The items come from the api's search, which also matches descriptions, so only the
 * commands are filtered here.
 */
import { idConnectionsOf, type ShortcutId, type ViewItem } from "@planner/core";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import { api } from "./api";
import { parseItemRef } from "./editing";
import { useMeta } from "./queries";
import { useDebounced } from "./use-debounced";

/** How many items the search shows. More words narrow it down; the filtered list shows them all. */
export const RESULTS = 8;

/** One command, shown when what's typed is in its name or keywords, and with nothing typed if its group is one of `FRESH_GROUPS`. */
export interface MenuCommand {
  id: string;
  label: string;
  group: string;
  icon: LucideIcon;
  keywords: string[];
  run: () => void;
  /** Why it can't run now, shown beside it. */
  disabled?: string;
  /** The shortcut that does the same (Settings, Keyboard shortcuts), shown beside it. */
  shortcut?: ShortcutId;
  /** Beside it, such as "Open now". */
  note?: string;
}

/**
 * The groups a menu opened with nothing typed shows: where to go, and what to make. The rest
 * (a sync, the updates, a bug report, Settings' sections) shows once it's typed for, so the
 * menu opens short and still starts every command.
 */
const FRESH_GROUPS: readonly string[] = ["Go to", "Create"];

/**
 * The commands for what's typed, in the order given: the ones whose name or keywords have every
 * word, each word anywhere, so "settings secrets" and "secrets" both find Settings: Secrets.
 */
export function matchingCommands(commands: readonly MenuCommand[], text: string): MenuCommand[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return commands.filter((command) => FRESH_GROUPS.includes(command.group));
  return commands.filter((command) => {
    const where = [command.label, ...command.keywords].join("\n").toLowerCase();
    return words.every((word) => where.includes(word));
  });
}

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
  const { data: meta } = useMeta();
  const typedId = words ? parseItemRef(words, idConnectionsOf(meta?.projects ?? [])) : null;
  const items = search.words.length >= 2 ? (search.data?.items ?? []).filter((item) => item.id !== typedId) : [];
  return {
    words,
    typedId,
    commands: matchingCommands(commands, text),
    items,
    truncated: search.words.length >= 2 && search.data?.truncated === true,
    searching: words.length >= 2 && search.isFetching,
    problem: search.isError ? search.error.message : null,
  };
}
