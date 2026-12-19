/**
 * compareItems in SQL, shared by the graph and the board: the tools in their order, Jira first
 * (tool-order.ts), the tool's rank, items without one last, priority, title, and the id to break
 * ties. Written exactly as the indexes have it (work_items_tree_idx, work_items_card_idx,
 * work_items_loose_card_idx), so they serve it; tool-order.test.ts holds them to that.
 */
import { SOURCE_ORDER, type Source } from "@planner/core";
import { sql } from "drizzle-orm";
import { workItems as w } from "./schema";
import { toolOrder } from "./tool-order";

export const ORDER = [
  toolOrder(w.source),
  sql`(${w.rankKey} COLLATE "C")`,
  sql`coalesce(${w.priority}, 5)`,
  sql`(${w.title} COLLATE "C")`,
  sql`(${w.id} COLLATE "C")`,
];
export const ORDER_TUPLE = sql.join(ORDER, sql`, `);

/** Where a card sits in the order. `tool` is its tool's place among the tools (SOURCE_ORDER). */
export type Key = [tool: number, rank: string, priority: number, title: string, id: string];

export const keyOf = (row: { source: Source; rankKey: string | null; priority: number | null; title: string; id: string }): Key => [
  SOURCE_ORDER[row.source],
  row.rankKey ?? "~",
  row.priority ?? 5,
  row.title,
  row.id,
];

/** Cards after `key` in the order, or from it on. */
export const fromKey = (key: Key, inclusive = false) =>
  sql`(${ORDER_TUPLE}) ${sql.raw(inclusive ? ">=" : ">")} (${key[0]}, ${key[1]}, ${key[2]}, ${key[3]}, ${key[4]})`;

export const beforeKey = (key: Key) => sql`(${ORDER_TUPLE}) < (${key[0]}, ${key[1]}, ${key[2]}, ${key[3]}, ${key[4]})`;

export const isKey = (value: unknown): value is Key =>
  Array.isArray(value) &&
  value.length === 5 &&
  typeof value[0] === "number" &&
  typeof value[1] === "string" &&
  typeof value[2] === "number" &&
  typeof value[3] === "string" &&
  typeof value[4] === "string";
