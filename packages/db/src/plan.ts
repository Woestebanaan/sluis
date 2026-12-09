/**
 * The Planning view's critical path (PLAN.md M20), read over every planned item the view's
 * filters match, not the rows the browser has loaded: the blocking links between them, both
 * tools' and the ones this app keeps, and each linked item's place in time. The rule itself is
 * criticalPath in packages/core.
 *
 * Shape to keep: the links drive the query. There are far fewer blocking links than items, so
 * each link's two ends are checked against the filters by primary key.
 */
import { criticalPath, criticalPathRequestSchema, criticalPathSchema, draftedItemIds, overlayDrafts, planSpan, PLAN_LINKED_LIMIT, type CriticalPathRequest, type CriticalPathResult, type PlannedItem } from "@planner/core";
import { inArray, sql } from "drizzle-orm";
import type { Db } from "./client";
import { viewOf } from "./graph";
import { rowToItem } from "./mapping";
import { loadOpenDrafts, overlayContext, selectItems } from "./query";
import { rowsOf } from "./raw";
import { workItems as w } from "./schema";

/** Ids in one statement: under Postgres's limit on parameters. */
const CHUNK = 5_000;

/** POST /api/plan/critical-path. Throws a ZodError for a bad request. */
export async function readCriticalPath(db: Db, request: CriticalPathRequest): Promise<CriticalPathResult> {
  const { query, end, days } = criticalPathRequestSchema.parse(request);
  // The filters and the links are the tools' own. With drafts shown, the dates open drafts set count too (below).
  const { limit: _limit, includeDrafts, ...filters } = query;
  const view = await viewOf(db, { ...filters, planned: true }, false);
  // The same filters for each end of a link: view.match names work_items, so each subquery calls its row that.
  const matches = (column: string) => sql`EXISTS (SELECT 1 FROM ${w} WHERE ${w.id} = l.${sql.identifier(column)} AND ${view.match})`;
  const rows = await rowsOf<{ from_id: string; to_id: string }>(
    db,
    sql`SELECT l.from_id, l.to_id
        FROM (SELECT from_id, to_id FROM relations WHERE type = 'blocks'
              UNION
              SELECT from_id, to_id FROM local_links WHERE type = 'blocks') AS l
        WHERE ${matches("from_id")} AND ${matches("to_id")}
        ORDER BY l.from_id, l.to_id
        LIMIT ${PLAN_LINKED_LIMIT + 1}`,
  );

  // Links in order until the items they join would pass the limit.
  const ids = new Set<string>();
  const links: { from: string; to: string }[] = [];
  let limited = false;
  for (const row of rows) {
    const added = (ids.has(row.from_id) ? 0 : 1) + (ids.has(row.to_id) || row.to_id === row.from_id ? 0 : 1);
    if (ids.size + added > PLAN_LINKED_LIMIT || links.length >= PLAN_LINKED_LIMIT) {
      limited = true;
      break;
    }
    ids.add(row.from_id);
    ids.add(row.to_id);
    links.push({ from: row.from_id, to: row.to_id });
  }

  // With drafts shown, a drafted date is the date: so a bar dragged on the chart shows what it would do to the path.
  const open = includeDrafts ? await loadOpenDrafts(db) : [];
  const drafted = draftedItemIds(open);

  const titles = new Map<string, string>();
  const planned: PlannedItem[] = [];
  const all = [...ids];
  for (let start = 0; start < all.length; start += CHUNK) {
    const batch = await selectItems(db, { omitDescription: true }).where(inArray(w.id, all.slice(start, start + CHUNK)));
    const stored = batch.map(rowToItem);
    const touched = stored.filter((item) => drafted.has(item.id));
    const overlaid = touched.length > 0 ? new Map(overlayDrafts({ items: touched, relations: [] }, open, await overlayContext(db, { items: touched, drafts: open })).items.map((item) => [item.id, item])) : undefined;
    for (const before of stored) {
      const item = overlaid?.get(before.id) ?? before;
      const span = planSpan(item);
      const first = span?.start ?? span?.end;
      const last = span?.end ?? span?.start;
      if (first === undefined || last === undefined) continue;
      titles.set(item.id, item.title);
      planned.push({ id: item.id, start: first, end: last });
    }
  }

  const result = criticalPath(planned, links, { end, days });
  const byId = new Map(planned.map((item) => [item.id, item]));
  return criticalPathSchema.parse({
    end: result.end,
    endTitle: result.end === null ? null : (titles.get(result.end) ?? null),
    days,
    path: result.path.map((step) => ({ ...step, title: titles.get(step.id) ?? step.id, start: byId.get(step.id)!.start, end: byId.get(step.id)!.end })),
    links: result.links,
    rooms: result.rooms,
    circles: result.circles,
    linked: planned.length,
    limited,
  });
}
