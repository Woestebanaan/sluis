/** The sync asks each tool whose read token it is, and the settings keep the answer (docs/notes/who-am-i.md). */
import type { ToolReader } from "@planner/connectors";
import type { PersonSighting, Source } from "@planner/core";
import { people, readMe, readMyIds, saveChosenMe, type Connection } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectMe } from "./jobs";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});
afterEach(async () => {
  await connection.close();
});

/** A reader that only knows whose token it has. `answer` can change between syncs. */
function reader(system: Source, answer: { person?: PersonSighting; fails?: boolean }): ToolReader & { asked: number } {
  const fake = {
    system,
    projects: ["P"],
    asked: 0,
    async *readItems() {},
    readItem: async () => null,
    readCatalog: async () => ({ types: [], boards: [], sprints: [], boardsComplete: true, errors: [] }),
    countByType: async () => ({}),
    discover: async () => ({ checks: [], mappingHints: [], found: {} }),
    whoAmI: async () => {
      fake.asked += 1;
      if (answer.fails) throw new Error("the tool is away");
      return answer.person;
    },
  };
  return fake;
}

const sanne: PersonSighting = { id: "sanne@example.com", name: "Sanne de Vries", adoUniqueName: "sanne@example.com" };

describe("finding out who I am", () => {
  it("keeps the token's owner as me, and stores them as a person before any of their work is read", async () => {
    const ado = reader("azure-devops", { person: sanne });
    expect(await detectMe({ db: db(), readers: [ado] })).toBe(true);
    expect(await readMyIds(db())).toEqual(["sanne@example.com"]);
    expect(await db().select({ id: people.id, name: people.name }).from(people)).toEqual([{ id: "sanne@example.com", name: "Sanne de Vries" }]);
    // Asked again, the same answer changes nothing.
    expect(await detectMe({ db: db(), readers: [ado] })).toBe(false);
    expect(ado.asked).toBe(2);
  });

  it("remembers that a tool didn't say, so a poll doesn't keep asking, while the full sync does", async () => {
    const answer: { person?: PersonSighting } = {};
    const jira = reader("jira", answer);
    expect(await detectMe({ db: db(), readers: [jira] }, { onlyNeverAsked: true })).toBe(true);
    expect((await readMe(db())).jira).toEqual({ chosen: null, detected: null });
    expect(await detectMe({ db: db(), readers: [jira] }, { onlyNeverAsked: true })).toBe(false);
    expect(jira.asked).toBe(1);

    answer.person = { id: "sanne@example.com", name: "Sanne de Vries", jiraAccountId: "abc" };
    expect(await detectMe({ db: db(), readers: [jira] })).toBe(true);
    expect(await readMyIds(db())).toEqual(["sanne@example.com"]);
  });

  it("leaves whom I chose alone, and never fails a sync when a tool can't be asked", async () => {
    await saveChosenMe(db(), "azure-devops", "tom@example.com", new Date());
    await detectMe({ db: db(), readers: [reader("azure-devops", { person: sanne }), reader("jira", { fails: true })] });
    expect(await readMe(db())).toEqual({ jira: { chosen: null, detected: null }, azureDevOps: { chosen: "tom@example.com", detected: "sanne@example.com" } });
    expect(await readMyIds(db())).toEqual(["tom@example.com"]);
  });
});
