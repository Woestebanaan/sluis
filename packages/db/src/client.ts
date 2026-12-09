/**
 * The database as the rest of sluis sees it: PGlite, on the desktop app's data folder
 * (apps/desktop/src/database.ts) or in memory for tests (test-support.ts).
 */
import type { PgDatabase } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

/** A database with our schema, whichever PGlite it's on. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each driver has its own result type, and nothing here depends on it.
export type Db = PgDatabase<any, typeof schema>;

export interface Connection {
  db: Db;
  close(): Promise<void>;
  /**
   * Calls onMessage for each NOTIFY on the channel. onConnected runs once it's listening,
   * since anything sent before is lost.
   */
  listen(channel: string, onMessage: (payload: string) => void, onConnected?: () => void): Promise<void>;
}

/**
 * An error as text that's safe to log or store. A failed query's own message lists
 * its parameters, which here means titles, descriptions and emails, so this keeps
 * only what the database said about it.
 */
export function safeErrorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (!error.message.startsWith("Failed query")) return error.message;
  const cause = error.cause instanceof Error ? error.cause.message : "no details";
  const hint = /relation .* does not exist/.test(cause) ? " The database is missing its tables: sluis runs its migrations when it starts, so start it again." : "";
  return `The database refused a query: ${cause}.${hint}`;
}
