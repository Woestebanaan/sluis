/**
 * Exceptions to a view's filters (PLAN.md M21): the query's `also`. An item named there shows
 * whatever the filters say, and so do the children of an item or graph group named there. They
 * live in the view's address with the filters, but aren't filters: they stay when a filter
 * changes, and clearing the filters (Escape in the query line, or closing it) takes them away.
 */
import { ALSO_MAX, cleanQuery, isGroupId, itemRef, parseGroupId, treeGroup, type Query } from "@planner/core";

export type Exception = { kind: "item"; id: string } | { kind: "children"; id: string };

export const exceptionsOf = (query: Query): Exception[] => [
  ...(query.also?.ids ?? []).map((id) => ({ kind: "item" as const, id })),
  ...(query.also?.childrenOf ?? []).map((id) => ({ kind: "children" as const, id })),
];

const listOf = (query: Query, exception: Exception) => (exception.kind === "item" ? query.also?.ids : query.also?.childrenOf) ?? [];
const withList = (query: Query, exception: Exception, list: string[]): Query =>
  cleanQuery({ ...query, also: { ...query.also, [exception.kind === "item" ? "ids" : "childrenOf"]: list } });

export const hasException = (query: Query, exception: Exception): boolean => listOf(query, exception).includes(exception.id);

/** The query with one more exception: the same query when it has it already, null when it has its hundred of that kind. */
export function withException(query: Query, exception: Exception): Query | null {
  const list = listOf(query, exception);
  if (list.includes(exception.id)) return query;
  return list.length >= ALSO_MAX ? null : withList(query, exception, [...list, exception.id]);
}

export const withoutException = (query: Query, exception: Exception): Query =>
  withList(
    query,
    exception,
    listOf(query, exception).filter((id) => id !== exception.id),
  );

export function withoutExceptions(query: Query): Query {
  const { also: _also, ...rest } = query;
  return rest;
}

/** What to say when a view has its hundred. */
export const EXCEPTIONS_FULL = `This view already shows ${ALSO_MAX} exceptions of this kind. Remove some under “Also showing” in the filter bar.`;

/** An exception's item or group as it reads on screen: "SHOP-14", "#1207", "Bugs without a parent". */
export function exceptionRef(id: string): string {
  if (!isGroupId(id)) return itemRef(id);
  const group = parseGroupId(id);
  return group ? treeGroup(group.system, group.kind, []).title : id;
}
