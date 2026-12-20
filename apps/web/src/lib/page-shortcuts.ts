/**
 * The pages' shortcuts as the settings have them (core's shortcuts.ts; Settings, Keyboard
 * shortcuts): what the menu's tooltips, the command menu and the start page show, and what the
 * command menu listens for. A page without one isn't in it.
 */
import { readShortcut, SHORTCUT_PAGES, type Shortcut, type ShortcutPage } from "@planner/core";
import { useMemo } from "react";
import { useSettings } from "@/lib/queries";
import { valuesOf } from "@/lib/setting-rows";
import type { ViewType } from "@/lib/view-spec";

const PAGE_OF_VIEW: Record<ViewType, ShortcutPage> = { graph: "graph", board: "board", list: "list", plan: "planning" };
export const pageOfView = (view: ViewType): ShortcutPage => PAGE_OF_VIEW[view];

export function usePageShortcuts(): Partial<Record<ShortcutPage, Shortcut>> {
  const { data } = useSettings();
  return useMemo(() => {
    const values = valuesOf(data);
    return Object.fromEntries(SHORTCUT_PAGES.flatMap((page) => {
      const { shortcut } = readShortcut(values[`shortcuts.${page}`]);
      return shortcut ? [[page, shortcut]] : [];
    }));
  }, [data]);
}
