import { SOURCE_ORDER, sourceSchema } from "@planner/core";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ORDER_TUPLE } from "./card-order";
import type { Db } from "./client";
import { rowsOf } from "./raw";
import { workItems as w } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";
import { toolOrder } from "./tool-order";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

describe("the tools' order in SQL (PLAN.md M34)", () => {
  it("is core's SOURCE_ORDER, for every tool", async () => {
    const tools = sql.join(
      sourceSchema.options.map((tool) => sql`(${tool})`),
      sql`, `,
    );
    const rows = await rowsOf<{ tool: keyof typeof SOURCE_ORDER; place: number }>(db, sql`SELECT tool, ${toolOrder(sql`tool`)} AS place FROM (VALUES ${tools}) AS t(tool)`);
    expect(rows).toHaveLength(sourceSchema.options.length);
    for (const row of rows) expect(Number(row.place)).toBe(SOURCE_ORDER[row.tool]);
  });

  it("is what the indexes were built on: a level, a board's cell and the cards on no board come in order without a sort", async () => {
    await seedSampleData(db);
    // With nothing but an index in order allowed, a plan that still sorts means no index holds this order.
    for (const off of ["enable_seqscan", "enable_sort", "enable_bitmapscan"]) await db.execute(sql.raw(`SET ${off} = off`));
    const planOf = async (where: ReturnType<typeof sql>) =>
      (await rowsOf<{ "QUERY PLAN": string }>(db, sql`EXPLAIN SELECT ${w.id} FROM ${w} WHERE ${where} ORDER BY ${ORDER_TUPLE} LIMIT 50`)).map((row) => row["QUERY PLAN"]).join("\n");

    const level = await planOf(sql`${w.treeParent} = 'jira:jira/SHOP-1' AND ${w.status} <> 'removed'`);
    expect(level).toContain("work_items_tree_idx");
    expect(level).not.toContain("Sort");

    const cell = await planOf(sql`${w.boardId} = 'jira:jira/42' AND ${w.boardColumn} = 'To Do' AND ${w.status} <> 'removed'`);
    expect(cell).toContain("work_items_card_idx");
    expect(cell).not.toContain("Sort");

    const loose = await planOf(sql`${w.status} = 'todo' AND ${w.boardId} IS NULL`);
    expect(loose).toContain("work_items_loose_card_idx");
    expect(loose).not.toContain("Sort");
  });
});
