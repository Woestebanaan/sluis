/** Running SQL that the query builder can't express. */
import type { sql } from "drizzle-orm";
import type { Db } from "./client";

/** The rows of a query written by hand: PGlite answers with an object that holds them. */
export async function rowsOf<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as { rows: T[] };
  return result.rows;
}
