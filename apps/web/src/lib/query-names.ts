/**
 * The names a query's text goes by (PLAN.md M22): projects, people and sprints as the sync has
 * them, and who I am. The query line reads and writes with them, and so does a view the agent
 * opens with conditions.
 */
import type { QueryNames } from "@planner/core";
import { useMemo } from "react";
import { useMe } from "./me";
import { useMeta } from "./queries";

/** Undefined until the names are read. */
export function useQueryNames(): QueryNames | undefined {
  const { data: meta } = useMeta();
  const me = useMe().ids;
  // `me` is a new list on every render: its ids say whether it changed.
  const mine = me.join(" ");
  return useMemo(
    () =>
      meta && {
        projects: [...new Set(meta.projects.map((project) => project.key))],
        people: meta.people.map((person) => ({ id: person.id, name: person.name })),
        sprints: meta.sprints.map((sprint) => ({ id: sprint.id, name: sprint.name })),
        me: mine ? mine.split(" ") : [],
      },
    [meta, mine],
  );
}
