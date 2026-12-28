import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "./test-support";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/** All rows of a catalog query, whichever driver is in use. */
async function rows<T>(db: TestDb["db"], query: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(query)) as unknown as T[] | { rows: T[] };
  return Array.isArray(result) ? result : result.rows;
}

describe("migrations on an empty database", () => {
  let test: TestDb;
  beforeAll(async () => {
    test = await createTestDb();
  });
  afterAll(() => test.close());

  it("creates every table from the plan", async () => {
    const found = await rows<{ tablename: string }>(test.db, sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
    expect(found.map((t) => t.tablename)).toEqual([
      "app_secrets",
      "app_settings",
      "applied_changes",
      "attachment_files",
      "boards",
      "chat_threads",
      "cluster_networks",
      "draft_batches",
      "drafts",
      "duplicate_candidates",
      "embeddings",
      "item_scans",
      "job_runs",
      "local_links",
      "mcp_calls",
      "memory_changes",
      "people",
      "person_accounts",
      "placements",
      "relations",
      "settings_proposals",
      "skill_changes",
      "skill_loads",
      "sprints",
      "sync_state",
      "tags",
      "terminal_proposals",
      "terminals",
      "tool_fields",
      "work_item_attachments",
      "work_item_comments",
      "work_item_types",
      "work_item_versions",
      "work_items",
    ]);
  });

  it("enables pgvector", async () => {
    const found = await rows<{ extname: string }>(test.db, sql`SELECT extname FROM pg_extension WHERE extname = 'vector'`);
    expect(found).toHaveLength(1);
  });

  it("creates the full-text and title indexes, and no vector index: a scan compares every vector", async () => {
    const found = await rows<{ indexname: string; indexdef: string }>(test.db, sql`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`);
    const def = (name: string) => found.find((i) => i.indexname === name)?.indexdef;
    expect(def("work_items_search_idx")).toMatch(/USING gin \(search\)/);
    expect(def("work_items_title_trgm_idx")).toMatch(/USING gin \(title gin_trgm_ops\)/);
    expect(def("embeddings_vector_idx")).toBeUndefined();
    expect(def("drafts_state_idx")).toMatch(/\(state\)/);
  });

  it("generates the search column from title and description", async () => {
    const found = await rows<{ is_generated: string; data_type: string }>(
      test.db,
      sql`SELECT is_generated, data_type FROM information_schema.columns WHERE table_name = 'work_items' AND column_name = 'search'`,
    );
    expect(found[0]).toEqual({ is_generated: "ALWAYS", data_type: "tsvector" });
  });

  it("does nothing when run again", async () => {
    await expect(test.migrate()).resolves.not.toThrow();
  });
});
