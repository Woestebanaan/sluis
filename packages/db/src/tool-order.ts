/**
 * The order the tools' items come in, in SQL: core's SOURCE_ORDER, Jira's first. Ranks from two
 * tools can't be compared, so a tool's items stay together wherever cards are in order: the
 * graph's levels, a board's cells, the list sorted by rank (card-order.ts, PLAN.md M34).
 *
 * The indexes that serve those orders hold this very expression (schema.ts), so a tool added to
 * SOURCE_ORDER changes them: `pnpm db:generate` then writes the migration that builds them again.
 */
import { SOURCE_ORDER, sourceSchema } from "@planner/core";
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

const CASES = sourceSchema.options.map((source) => `WHEN '${source}' THEN ${SOURCE_ORDER[source]}`).join(" ");

/** A tool's place in the order, from the column that names it. The names are written out, not sent as values: an index is only used for the expression it was built on. */
export const toolOrder = (source: SQLWrapper): SQL => sql`(CASE ${source} ${sql.raw(CASES)} END)`;
