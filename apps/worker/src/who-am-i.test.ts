/**
 * The sync asks each tool whose read token it is, and keeps the answer as what was found there
 * (docs/notes/who-am-i.md): the layer under settings.jsonc, so it's me until I choose someone
 * (PLAN.md milestone 28).
 */
import type { ToolReader } from "@planner/connectors";
import { myIdsOf, SOURCE_SLOT, type PersonSighting, type Source } from "@planner/core";
import { people, readFound, type Connection } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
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
    connection: SOURCE_SLOT[system],
    projects: ["P"],
    asked: 0,
    async *readItems() {},
    readItem: async () => null,
    readCatalog: async () => ({ types: [], fields: [], boards: [], sprints: [], boardsComplete: true, errors: [] }),
    countByType: async () => ({}),
    discover: async () => ({ checks: [], found: {} }),
    whoAmI: async () => {
      fake.asked += 1;
      if (answer.fails) throw new Error("the tool is away");
      return answer.person;
    },
  };
  return fake;
}

const sanne: PersonSighting = { id: "sanne@example.com", name: "Sanne de Vries", adoUniqueName: "sanne@example.com" };

/** Who I am as the rest of sluis reads it: the settings in use, once they were told what was found. */
async function me(settings: ReturnType<typeof testSettings>): Promise<string[]> {
  await settings.refound();
  return myIdsOf(settings.values());
}

describe("finding out who I am", () => {
  it("keeps the token's owner as me, and stores them as a person before any of their work is read", async () => {
    const settings = testSettings({}, db());
    const ado = reader("azure-devops", { person: sanne });
    expect(await detectMe({ db: db(), readers: [ado] })).toBe(true);
    expect((await readFound(db())).me).toEqual({ azureDevOps: "sanne@example.com" });
    // Kept in the database; the settings in use follow once they're told.
    expect(myIdsOf(settings.values())).toEqual([]);
    expect(await me(settings)).toEqual(["sanne@example.com"]);
    expect(await db().select({ id: people.id, name: people.name }).from(people)).toEqual([{ id: "sanne@example.com", name: "Sanne de Vries" }]);
    // Asked again, the same answer changes nothing.
    expect(await detectMe({ db: db(), readers: [ado] })).toBe(false);
    expect(ado.asked).toBe(2);
  });

  it("remembers that a tool didn't say, so a poll doesn't keep asking, while the full sync does", async () => {
    const settings = testSettings({}, db());
    const answer: { person?: PersonSighting } = {};
    const jira = reader("jira", answer);
    expect(await detectMe({ db: db(), readers: [jira] }, { onlyNeverAsked: true })).toBe(true);
    // Asked, and it didn't say: null, where a tool never asked has nothing at all.
    expect((await readFound(db())).me).toEqual({ jira: null });
    expect(await me(settings)).toEqual([]);
    expect(await detectMe({ db: db(), readers: [jira] }, { onlyNeverAsked: true })).toBe(false);
    expect(jira.asked).toBe(1);

    answer.person = { id: "sanne@example.com", name: "Sanne de Vries", jiraAccountId: "abc" };
    expect(await detectMe({ db: db(), readers: [jira] })).toBe(true);
    expect(await me(settings)).toEqual(["sanne@example.com"]);
  });

  it("leaves whom I chose alone, and never fails a sync when a tool can't be asked", async () => {
    // Whom I chose is a line of settings.jsonc; what the sync finds is the layer under it.
    const settings = testSettings({ "connections.azureDevOps.me": "tom@example.com" }, db());
    await detectMe({ db: db(), readers: [reader("azure-devops", { person: sanne }), reader("jira", { fails: true })] });
    expect((await readFound(db())).me).toEqual({ jira: null, azureDevOps: "sanne@example.com" });
    expect(await me(settings)).toEqual(["tom@example.com"]);
    // Once I let go, I'm whom the token belongs to again.
    settings.set({ "connections.azureDevOps.me": undefined });
    expect(myIdsOf(settings.values())).toEqual(["sanne@example.com"]);
  });

  it("is me in each tool by itself, and one person once when both tools name the same", async () => {
    const settings = testSettings({}, db());
    const tom: PersonSighting = { id: "tom@example.com", name: "Tom Jansen", jiraAccountId: "def" };
    await detectMe({ db: db(), readers: [reader("jira", { person: tom }), reader("azure-devops", { person: sanne })] });
    expect(await me(settings)).toEqual(["tom@example.com", "sanne@example.com"]);
    await detectMe({ db: db(), readers: [reader("jira", { person: { ...sanne, jiraAccountId: "abc" } })] });
    expect(await me(settings)).toEqual(["sanne@example.com"]);
  });
});
