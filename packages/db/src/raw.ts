/** Running SQL that the query builder can't express. */
import type { sql } from "drizzle-orm";
import type { Db } from "./client";

/** postgres.js returns an array and PGlite an object with rows. */
export async function rowsOf<T>(db: Db, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as T[] | { rows: T[] };
  return Array.isArray(result) ? result : result.rows;
}
