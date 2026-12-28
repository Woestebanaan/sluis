/**
 * The tags in use (PLAN.md M17): each project's tags with how many items have them, and the color
 * most boards give each (tagColorsOf in packages/core). The worker rebuilds the table whole;
 * GET /api/tags and the agent's list_tags read it.
 */
import { tagColorsOf, type TagInUse } from "@planner/core";
import { asc, count, desc, sql } from "drizzle-orm";
import type { Db } from "./client";
import { readAllBoards } from "./apply-reads";
import { tags } from "./schema";

/** The most tags a read returns. A project with more has bigger problems than this list. */
const TAGS_LIMIT = 5_000;

/**
 * Counts every tag on the items that aren't removed, by connection and project, and gives each its
 * color. One statement for the counts, in a transaction with the delete, so a reader never sees
 * the table empty.
 */
export async function rebuildTags(db: Db): Promise<{ tags: number }> {
  const colors = tagColorsOf(await readAllBoards(db));
  const colorRows = [...colors].map(([key, color]) => ({ key, background: color.background, text: color.text ?? null }));
  return db.transaction(async (tx) => {
    await tx.delete(tags);
    // colors.key is tagColorKey's: tool, project and the tag in lower case, on lines of their own.
    await tx.execute(sql`
      INSERT INTO tags (source, connection, project, name, items, open_items, background, text)
      SELECT counted.source, counted.connection, counted.project, counted.name, counted.items, counted.open_items, colors.background, colors.text
      FROM (
        SELECT source, connection, project, label AS name, count(*)::int AS items,
               (count(*) FILTER (WHERE status IN ('todo', 'in_progress')))::int AS open_items
        FROM work_items, unnest(labels) AS label
        WHERE status <> 'removed'
        GROUP BY source, connection, project, label
      ) AS counted
      LEFT JOIN jsonb_to_recordset((${JSON.stringify(colorRows)}::text)::jsonb) AS colors(key text, background text, text text)
        ON colors.key = counted.source || E'\\n' || counted.project || E'\\n' || lower(counted.name)`);
    const [row] = await tx.select({ total: count() }).from(tags);
    return { tags: row?.total ?? 0 };
  });
}

/** The tags in use, most used first. */
export async function readTags(db: Db): Promise<TagInUse[]> {
  const rows = await db.select().from(tags).orderBy(desc(tags.items), asc(tags.name), asc(tags.source), asc(tags.project)).limit(TAGS_LIMIT);
  return rows.map((row) => ({
    name: row.name,
    source: row.source,
    project: row.project,
    items: row.items,
    openItems: row.openItems,
    ...(row.background ? { color: { background: row.background, ...(row.text ? { text: row.text } : {}) } } : {}),
  }));
}
