/**
 * The names a query's text goes by (PLAN.md M22): projects, people and sprints as the sync has
 * them, the connections (PLAN.md M40), and who I am. The query line reads and writes with them, and so does a view the agent
 * opens with conditions.
 */
import { idConnectionsOf, type Meta, type QueryNames } from "@planner/core";
import { useMemo } from "react";
import { useMe } from "./me";
import { useMeta } from "./queries";

/**
 * The connections, each with what it's called, for `connection = …`: first the ones that have
 * projects, in the order those are read in, which a short id's connection goes by; then the
 * ones nothing was read through yet, which the filter offers too.
 */
export function connectionNames(meta: Pick<Meta, "projects" | "connections">): NonNullable<QueryNames["connections"]> {
  const read = idConnectionsOf(meta.projects);
  const others = meta.connections.filter((one) => !read.some((known) => known.name === one.name)).map(({ name, tool }) => ({ name, tool }));
  return [...read, ...others].map((one) => ({ ...one, title: meta.connections.find((known) => known.name === one.name)?.title }));
}

/** Undefined until the names are read. */
export function useQueryNames(): QueryNames | undefined {
  const { data: meta } = useMeta();
  const me = useMe().ids;
  return useMemo(
    () =>
      meta && {
        projects: [...new Set(meta.projects.map((project) => project.key))],
        people: meta.people.map((person) => ({ id: person.id, name: person.name })),
        sprints: meta.sprints.map((sprint) => ({ id: sprint.id, name: sprint.name })),
        me,
        tools: meta.tools,
        connections: connectionNames(meta),
      },
    [meta, me],
  );
}
