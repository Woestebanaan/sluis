/**
 * Migration 0047 on a database as it was before it (PLAN.md M40, "In the database"): what the
 * sync wrote is emptied whole, and the ids in what's kept say their connection.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER } from "./migrations-folder";

const MIGRATION = "0047_connection_in_ids";

const statementsOf = (tag: string): string[] =>
  readFileSync(`${MIGRATIONS_FOLDER}/${tag}.sql`, "utf8")
    .split("--> statement-breakpoint")
    .filter((statement) => statement.trim() !== "");

let client: PGlite;
const rows = async <T>(query: string): Promise<T[]> => (await client.query<T>(query)).rows;
const count = async (table: string): Promise<number> => (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM "${table}"`))[0]!.n;

const ITEM = (id: string, source: string, project: string) =>
  `('${id}', '${source}', '${project}', '${id.slice(id.indexOf(":") + 1)}', 'https://example.com', 'story', 'Story', 'Title', 'todo', 'To Do', now(), now(), '1')`;

beforeAll(async () => {
  client = new PGlite({ extensions: { vector, pg_trgm } });
  const journal = JSON.parse(readFileSync(`${MIGRATIONS_FOLDER}/meta/_journal.json`, "utf8")) as { entries: { tag: string }[] };
  const tags = journal.entries.map((entry) => entry.tag);
  for (const tag of tags.slice(0, tags.indexOf(MIGRATION))) for (const statement of statementsOf(tag)) await client.exec(statement);

  // What a sync wrote, with the ids of before.
  await client.exec(`
    INSERT INTO people (id, name, jira_account_id) VALUES ('sanne@example.com', 'Sanne', 'abc');
    INSERT INTO sprints (id, source, name) VALUES ('jira:37', 'jira', 'Sprint 37');
    INSERT INTO boards (id, source, name, config) VALUES ('jira:42', 'jira', 'Shop', '{"columns": []}');
    INSERT INTO work_item_types (source, project, name, kind, states) VALUES ('jira', 'SHOP', 'Story', 'story', '[]');
    INSERT INTO sync_state (source, project, cursor) VALUES ('jira', 'SHOP', '2026-12-01T00:00:00.000Z');
    INSERT INTO work_items (id, source, project, external_id, url, kind, type, title, status, state, created_at, updated_at, revision)
      VALUES ${ITEM("jira:SHOP-14", "jira", "SHOP")}, ${ITEM("ado:1207", "azure-devops", "Phoenix")}, ${ITEM("gh:acme/shop#12", "github", "acme/1")};
    INSERT INTO work_item_versions (item_id, revision, data, valid_from) VALUES ('jira:SHOP-14', '1', '{}', now());
    INSERT INTO relations (id, from_id, to_id, type, source_system, raw_type) VALUES ('jira:SHOP-14|blocks|jira:SHOP-15|jira', 'jira:SHOP-14', 'jira:SHOP-15', 'blocks', 'jira', 'Blocks');
    INSERT INTO placements (item_id, board_id, "column") VALUES ('jira:SHOP-14', 'jira:42', 'Doing');
    INSERT INTO tags (source, project, name, items, open_items) VALUES ('jira', 'SHOP', 'checkout', 1, 1);
  `);
  // What isn't the sync's.
  const op = (value: unknown) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
  await client.exec(`
    INSERT INTO local_links (id, from_id, to_id, type, source_system, raw_type) VALUES
      ('jira:SHOP-14|relates|ado:1207|app', 'jira:SHOP-14', 'ado:1207', 'relates', 'app', 'relates'),
      ('ado:1207|link|https://example.com/jira:SHOP-1|app', 'ado:1207', 'https://example.com/jira:SHOP-1', 'link', 'app', 'link'),
      ('gh:acme/shop#12|relates|jira:SHOP-14|app', 'gh:acme/shop#12', 'jira:SHOP-14', 'relates', 'app', 'relates');
    INSERT INTO duplicate_candidates (pair_id, a_id, b_id, score) VALUES ('ado:1207~jira:SHOP-14', 'ado:1207', 'jira:SHOP-14', 0.9), ('gh:acme/shop#12~jira:SHOP-14', 'gh:acme/shop#12', 'jira:SHOP-14', 0.8);
    INSERT INTO draft_batches (id, author) VALUES ('bat_1', 'me');
    INSERT INTO drafts (id, batch_id, author, reason, op) VALUES
      ('dft_update', 'bat_1', 'me', 'jira:SHOP-14 stays as it is in a reason', ${op({ kind: "update", itemId: "jira:SHOP-14", fields: { title: 'About "id": "jira:SHOP-1" and jira:SHOP-2', parentId: "jira:SHOP-10", sprintId: "jira:37" } })}),
      ('dft_move', 'bat_1', 'me', '', ${op({ kind: "move", itemId: "ado:1207", boardId: "ado:phoenix-stories", column: "Dev" })}),
      ('dft_rank', 'bat_1', 'me', '', ${op({ kind: "rank", itemId: "jira:SHOP-14", beforeId: "jira:SHOP-15", afterId: "jira:SHOP-13" })}),
      ('dft_create', 'bat_1', 'me', '', ${op({ kind: "create", tempId: "new:dft_create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "New", parentId: "new:dft_other" } })}),
      ('dft_link', 'bat_1', 'me', '', ${op({ kind: "local-link", relation: { from: "jira:SHOP-14", to: "ado:1207", type: "relates", source: { system: "app", rawType: "relates" } } })}),
      ('dft_web', 'bat_1', 'me', '', ${op({ kind: "add-link", relation: { from: "ado:1207", to: "https://example.com/a", type: "link", source: { system: "azure-devops", rawType: "Hyperlink" } } })}),
      ('dft_pair', 'bat_1', 'me', '', ${op({ kind: "duplicate-decision", pairId: "ado:1207~jira:SHOP-14", decision: "same" })}),
      ('dft_github', 'bat_1', 'me', '', ${op({ kind: "update", itemId: "gh:acme/shop#12", fields: { parentId: "gh:acme/shop#1" } })});
    INSERT INTO applied_changes (id, draft_id, system, item_id, op, before, after) VALUES
      ('chg_1', 'dft_update', 'jira', 'jira:SHOP-14', ${op({ kind: "update", itemId: "jira:SHOP-14", fields: { parentId: "jira:SHOP-10" } })},
        ${op({ id: "jira:SHOP-14", parentId: null, sprint: { id: "jira:37", name: "Sprint 37" }, assignee: { id: "jira-account:abc", name: "Sanne" }, fields: { "jira:customfield_10050": "jira:SHOP-3", "jira:customfield_10051": 5 }, comments: [{ id: "jira:SHOP-14/10001", body: "see jira:SHOP-9" }] })},
        ${op({ id: "jira:SHOP-14", parentId: "jira:SHOP-10" })}),
      ('chg_2', 'dft_pair', 'app', 'ado:1207~jira:SHOP-14', ${op({ kind: "duplicate-decision", pairId: "ado:1207~jira:SHOP-14", decision: "same" })}, NULL, NULL);
    INSERT INTO terminals (id, item, profile, secrets, context, server, namespace, folders, state, keep_seconds, started_at) VALUES
      ('trm_1', ${op({ id: "ado:1207", displayId: "#1207", title: "Checkout" })}, '{}', '[]', 'kind', 'https://127.0.0.1', 'sluis', '[]', 'ended', 60, now()),
      ('trm_2', NULL, '{}', '[]', 'kind', 'https://127.0.0.1', 'sluis', '[]', 'ended', 60, now());
    INSERT INTO terminal_proposals (id, task, kind, item_id, status, created_at) VALUES ('tpr_1', 'Fix it', 'shell', 'jira:SHOP-14', 'waiting', now()), ('tpr_2', 'Look', 'shell', NULL, 'waiting', now());
    INSERT INTO mcp_calls (id, at, server, tool, by, item_id, sent, ms) VALUES ('mcp_1', now(), 'docs', 'search', 'chat', 'ado:1207', '{}', 5), ('mcp_2', now(), 'docs', 'search', 'chat', NULL, '{}', 5);
  `);

  for (const statement of statementsOf(MIGRATION)) await client.exec(statement);
});
afterAll(() => client.close());

describe("migration 0047 (PLAN.md M40)", () => {
  it("empties what the sync wrote, whole, so it's read again under the new ids", async () => {
    for (const table of ["work_items", "work_item_versions", "relations", "placements", "sprints", "boards", "work_item_types", "tool_fields", "tags", "sync_state", "embeddings", "item_scans", "work_item_comments", "work_item_attachments"]) {
      expect(await count(table), table).toBe(0);
    }
    expect(await count("people")).toBe(1);
  });

  it("gives what's read a connection, and keys what was by tool and project by it", async () => {
    const columns = await rows<{ table_name: string }>(`SELECT table_name FROM information_schema.columns WHERE column_name = 'connection' AND is_nullable = 'NO' ORDER BY table_name`);
    expect(columns.map((row) => row.table_name)).toEqual(["boards", "sprints", "sync_state", "tags", "tool_fields", "work_item_types", "work_items"]);
    // The same project key in two connections of one tool, which the old key refused.
    await client.exec(`INSERT INTO sync_state (source, connection, project) VALUES ('jira', 'work', 'SHOP'), ('jira', 'home', 'SHOP')`);
    await expect(client.exec(`INSERT INTO sync_state (source, connection, project) VALUES ('jira', 'work', 'SHOP')`)).rejects.toThrow(/duplicate key/);
    await client.exec(`TRUNCATE sync_state`);
  });

  it("renames the ids in this app's own links, and leaves an address and a GitHub issue", async () => {
    expect(await rows(`SELECT id, from_id, to_id FROM local_links ORDER BY id`)).toEqual([
      { id: "ado:azureDevOps/1207|link|https://example.com/jira:SHOP-1|app", from_id: "ado:azureDevOps/1207", to_id: "https://example.com/jira:SHOP-1" },
      { id: "gh:acme/shop#12|relates|jira:jira/SHOP-14|app", from_id: "gh:acme/shop#12", to_id: "jira:jira/SHOP-14" },
      { id: "jira:jira/SHOP-14|relates|ado:azureDevOps/1207|app", from_id: "jira:jira/SHOP-14", to_id: "ado:azureDevOps/1207" },
    ]);
  });

  it("renames both items of a possible duplicate, in the order they had", async () => {
    expect(await rows(`SELECT pair_id, a_id, b_id FROM duplicate_candidates ORDER BY pair_id`)).toEqual([
      { pair_id: "ado:azureDevOps/1207~jira:jira/SHOP-14", a_id: "ado:azureDevOps/1207", b_id: "jira:jira/SHOP-14" },
      { pair_id: "gh:acme/shop#12~jira:jira/SHOP-14", a_id: "gh:acme/shop#12", b_id: "jira:jira/SHOP-14" },
    ]);
  });

  it("renames the ids a draft names, and nothing in its words", async () => {
    const drafts = Object.fromEntries((await rows<{ id: string; reason: string; op: unknown }>(`SELECT id, reason, op FROM drafts`)).map((row) => [row.id, row]));
    expect(drafts.dft_update).toEqual({
      id: "dft_update",
      reason: "jira:SHOP-14 stays as it is in a reason",
      op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: 'About "id": "jira:SHOP-1" and jira:SHOP-2', parentId: "jira:jira/SHOP-10", sprintId: "jira:jira/37" } },
    });
    expect(drafts.dft_move!.op).toEqual({ kind: "move", itemId: "ado:azureDevOps/1207", boardId: "ado:azureDevOps/phoenix-stories", column: "Dev" });
    expect(drafts.dft_rank!.op).toEqual({ kind: "rank", itemId: "jira:jira/SHOP-14", beforeId: "jira:jira/SHOP-15", afterId: "jira:jira/SHOP-13" });
    expect(drafts.dft_create!.op).toEqual({ kind: "create", tempId: "new:dft_create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "New", parentId: "new:dft_other" } });
    expect(drafts.dft_link!.op).toMatchObject({ relation: { from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1207" } });
    expect(drafts.dft_web!.op).toMatchObject({ relation: { from: "ado:azureDevOps/1207", to: "https://example.com/a" } });
    expect(drafts.dft_pair!.op).toMatchObject({ pairId: "ado:azureDevOps/1207~jira:jira/SHOP-14" });
    expect(drafts.dft_github!.op).toEqual({ kind: "update", itemId: "gh:acme/shop#12", fields: { parentId: "gh:acme/shop#1" } });
  });

  it("renames what an applied change was about, with the item as it was before and after", async () => {
    const changes = Object.fromEntries((await rows<{ id: string; item_id: string; op: unknown; before: unknown; after: unknown }>(`SELECT id, item_id, op, before, after FROM applied_changes`)).map((row) => [row.id, row]));
    expect(changes.chg_1).toEqual({
      id: "chg_1",
      item_id: "jira:jira/SHOP-14",
      op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: "jira:jira/SHOP-10" } },
      before: {
        id: "jira:jira/SHOP-14",
        parentId: null,
        sprint: { id: "jira:jira/37", name: "Sprint 37" },
        // A person's id is theirs in the tool, not a site's item.
        assignee: { id: "jira-account:abc", name: "Sanne" },
        fields: { "jira:jira/customfield_10050": "jira:jira/SHOP-3", "jira:jira/customfield_10051": 5 },
        comments: [{ id: "jira:jira/SHOP-14/10001", body: "see jira:SHOP-9" }],
      },
      after: { id: "jira:jira/SHOP-14", parentId: "jira:jira/SHOP-10" },
    });
    expect(changes.chg_2).toMatchObject({ item_id: "ado:azureDevOps/1207~jira:jira/SHOP-14", op: { pairId: "ado:azureDevOps/1207~jira:jira/SHOP-14" }, before: null, after: null });
  });

  it("renames the item a terminal, a proposed one and an MCP call were about", async () => {
    expect(await rows(`SELECT id, item FROM terminals ORDER BY id`)).toEqual([
      { id: "trm_1", item: { id: "ado:azureDevOps/1207", displayId: "#1207", title: "Checkout" } },
      { id: "trm_2", item: null },
    ]);
    expect(await rows(`SELECT id, item_id FROM terminal_proposals ORDER BY id`)).toEqual([{ id: "tpr_1", item_id: "jira:jira/SHOP-14" }, { id: "tpr_2", item_id: null }]);
    expect(await rows(`SELECT id, item_id FROM mcp_calls ORDER BY id`)).toEqual([{ id: "mcp_1", item_id: "ado:azureDevOps/1207" }, { id: "mcp_2", item_id: null }]);
  });

  it("leaves nothing of its own behind", async () => {
    expect(await rows(`SELECT proname FROM pg_proc WHERE proname LIKE 'sluis_0047%'`)).toEqual([]);
  });
});
