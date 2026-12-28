/**
 * Migration 0048 on a database as it was before it (PLAN.md M40, "Several connections of one
 * tool"): a person's accounts, a column for each tool until then, are rows by connection, under
 * the connection named after their tool.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_FOLDER } from "./migrations-folder";

const MIGRATION = "0048_person_accounts";

const statementsOf = (tag: string): string[] =>
  readFileSync(`${MIGRATIONS_FOLDER}/${tag}.sql`, "utf8")
    .split("--> statement-breakpoint")
    .filter((statement) => statement.trim() !== "");

let client: PGlite;
const rows = async <T>(query: string): Promise<T[]> => (await client.query<T>(query)).rows;

beforeAll(async () => {
  client = new PGlite({ extensions: { vector, pg_trgm } });
  const journal = JSON.parse(readFileSync(`${MIGRATIONS_FOLDER}/meta/_journal.json`, "utf8")) as { entries: { tag: string }[] };
  const tags = journal.entries.map((entry) => entry.tag);
  for (const tag of tags.slice(0, tags.indexOf(MIGRATION))) for (const statement of statementsOf(tag)) await client.exec(statement);

  // People as a sync wrote them until now: what each tool knows them by, in a column of its own.
  await client.exec(`
    INSERT INTO people (id, name, jira_account_id, ado_unique_name, github_login) VALUES
      ('sanne@example.com', 'Sanne', 'acc-1', 'sanne@example.com', 'sanne-v'),
      ('daan@example.com', 'Daan', NULL, 'daan@example.com', NULL),
      ('nobody@example.com', 'Nobody', NULL, NULL, NULL);
  `);
  for (const statement of statementsOf(MIGRATION)) await client.exec(statement);
});

afterAll(() => client.close());

describe("migration 0048: a person's accounts by connection", () => {
  it("moves each account to the connection named after its tool, which read it until now", async () => {
    expect(await rows(`SELECT person_id, connection, source, account FROM person_accounts ORDER BY person_id, connection`)).toEqual([
      { person_id: "daan@example.com", connection: "azureDevOps", source: "azure-devops", account: "daan@example.com" },
      { person_id: "sanne@example.com", connection: "azureDevOps", source: "azure-devops", account: "sanne@example.com" },
      { person_id: "sanne@example.com", connection: "github", source: "github", account: "sanne-v" },
      { person_id: "sanne@example.com", connection: "jira", source: "jira", account: "acc-1" },
    ]);
  });

  it("keeps every person, without the columns", async () => {
    expect(await rows(`SELECT * FROM people ORDER BY id`)).toEqual([
      { id: "daan@example.com", name: "Daan" },
      { id: "nobody@example.com", name: "Nobody" },
      { id: "sanne@example.com", name: "Sanne" },
    ]);
  });

  it("takes a second account of a person in another connection, and forgets a person's with them", async () => {
    await client.exec(`INSERT INTO person_accounts (person_id, connection, source, account) VALUES ('sanne@example.com', 'work', 'jira', 'acc-at-work')`);
    await expect(client.exec(`INSERT INTO person_accounts (person_id, connection, source, account) VALUES ('sanne@example.com', 'work', 'jira', 'another')`)).rejects.toThrow();
    await client.exec(`DELETE FROM people WHERE id = 'sanne@example.com'`);
    expect(await rows(`SELECT person_id FROM person_accounts`)).toEqual([{ person_id: "daan@example.com" }]);
  });
});
