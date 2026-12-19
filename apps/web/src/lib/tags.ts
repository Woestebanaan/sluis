/**
 * Tags in the web app (PLAN.md M17): their colors, the tags in use to pick from, and filtering a
 * view by one. Azure DevOps calls them tags and Jira labels; the screen follows the tool
 * (LABELS_WORD in packages/core).
 */
import { labelsHeading, tagColorKey, tagFinds, tagMeaning, type Source, type TagColor, type TagInUse } from "@planner/core";
import { useNavigate } from "@tanstack/react-router";
import { createContext, useCallback, useMemo } from "react";
import { useCurrentQuery, useCurrentView } from "@/lib/current-view";
import { useFocusId } from "@/lib/details";
import { useMeta, useTags } from "@/lib/queries";
import { cleanQuery, rememberedTools } from "@/lib/view-spec";

/** A tag's color on the boards of its project, if it has one. Stable between renders while the tags don't change. */
export function useTagColors(): (source: Source, project: string, tag: string) => TagColor | undefined {
  const { data } = useTags();
  return useMemo(() => {
    const colors = new Map<string, TagColor>();
    for (const tag of data?.tags ?? []) if (tag.color) colors.set(tagColorKey(tag.source, tag.project, tag.name), tag.color);
    return (source: Source, project: string, tag: string) => colors.get(tagColorKey(source, project, tag));
  }, [data]);
}

/** "Tags", or "Labels" when only Jira is read. */
export function useLabelsHeading(): string {
  const { data } = useMeta();
  return labelsHeading([...new Set((data?.projects ?? []).map((project) => project.source))]);
}

/** One tag across tools and projects, for the filter, which goes by name: how many items have it, and a color it has somewhere. */
export interface TagOption {
  name: string;
  items: number;
  color?: TagColor;
}

/** The tags in use by name, most used first. */
export function tagOptions(tags: readonly TagInUse[]): TagOption[] {
  const byName = new Map<string, TagOption>();
  for (const tag of tags) {
    const seen = byName.get(tag.name);
    if (seen) {
      seen.items += tag.items;
      seen.color ??= tag.color;
    } else byName.set(tag.name, { name: tag.name, items: tag.items, ...(tag.color ? { color: tag.color } : {}) });
  }
  return [...byName.values()].sort((a, b) => b.items - a.items || a.name.localeCompare(b.name));
}

/**
 * Tags to suggest for an item of this tool and project, most used first: those in use there, then
 * elsewhere in the same tool. Without the ones the item has; with `text`, only those it finds the
 * way people mean them ("tech-debt" finds "tech debt").
 */
export function tagSuggestions(tags: readonly TagInUse[], target: { source: Source; project: string }, has: readonly string[], text: string): TagInUse[] {
  const wanted = text.trim();
  const seen = new Set(has);
  const rank = (tag: TagInUse) => (tag.project === target.project ? 0 : 1);
  return tags
    .filter((tag) => tag.source === target.source && (!wanted || tagFinds(tag.name, wanted)))
    .sort((a, b) => rank(a) - rank(b) || b.items - a.items || a.name.localeCompare(b.name))
    .filter((tag) => (seen.has(tag.name) ? false : (seen.add(tag.name), true)));
}

/** A tag in use that means the same as this one, written otherwise ("Tech-Debt" for "tech debt"), if any: worth a word before adding a second. */
export function lookalikeTag(tags: readonly TagInUse[], source: Source, tag: string): string | undefined {
  const meaning = tagMeaning(tag);
  return tags.find((other) => other.source === source && other.name !== tag && tagMeaning(other.name) === meaning)?.name;
}

/** Shows the view that's open, or the list from any other page, with only this tag's items, keeping the other filters and the selected item. */
export function useFilterByTag(): (tag: string) => void {
  const navigate = useNavigate();
  const view = useCurrentView();
  const query = useCurrentQuery();
  const focus = useFocusId();
  return useCallback(
    (tag: string) => {
      const filtered = withTagFilter(query, tag);
      void navigate({
        to: "/views/$type",
        params: { type: view ?? "list" },
        search: (previous: Record<string, unknown>) => ({ ...(view ? previous : rememberedTools("list")), query: filtered, ...(focus ? { focus } : {}) }),
      });
    },
    [navigate, view, query, focus],
  );
}

/** What a tag chip's click does in a view that filters by it, such as the list: set by the view, read by its cells. */
export const TagPickContext = createContext<((tag: string) => void) | undefined>(undefined);

/** The view's filters with only this tag's items. */
export function withTagFilter<Q extends Record<string, unknown>>(query: Q, tag: string): Q {
  return cleanQuery({ ...query, labels: [tag], labelsMatch: undefined, unlabeled: undefined }) as Q;
}
