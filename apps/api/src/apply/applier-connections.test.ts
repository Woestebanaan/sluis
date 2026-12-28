/**
 * Which connection's writer a change goes to (PLAN.md M40, "Several connections of one tool"):
 * the one the item's id says, the one that read it where the id says none, and for a new item
 * the one its target names or its project is read by. The writers here are stand-ins that note
 * what they're asked and send nothing.
 */
import { WriteRefusedError, type ToolWriter } from "@planner/connectors";
import { pairKey, type ApplyResult, type DraftOp, type Source, type WorkItem } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { localLinks, relations, saveSyncState, saveTypes, seedSampleData, upsertPeople, upsertSyncedItems, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApplier } from "./applier";

let db: Db;
let close: () => Promise<void>;
let asked: string[];
const NOW = new Date("2026-12-26T12:00:00.000Z");

/** A writer that notes each thing it's asked and refuses it, so nothing more follows. */
function noting(system: Source, connection: string): ToolWriter {
  const refuse = (what: string) => {
    asked.push(`${connection}: ${what}`);
    return Promise.reject(new WriteRefusedError(`${connection} was asked.`));
  };
  return {
    system,
    connection,
    readItem: (externalId) => {
      asked.push(`${connection}: read ${externalId}`);
      return Promise.resolve(null);
    },
    update: () => refuse("update"),
    move: () => refuse("move"),
    rank: () => refuse("rank"),
    create: (target) => refuse(`create in ${target.project}`),
    delete: () => refuse("delete"),
    addLink: () => refuse("add a link"),
    removeLink: () => refuse("remove a link"),
    addComment: () => refuse("comment"),
    addAttachment: () => refuse("attach"),
  };
}

const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;
/** An item as a sync of a connection stores it. */
const stored = (id: string, source: Partial<WorkItem["source"]>, connection: string) => {
  const { parentId: _parent, assignee: _assignee, sprint: _sprint, ...alone } = shop14;
  return upsertSyncedItems(db, [{ workItem: { ...alone, id, source: { ...shop14.source, ...source } }, relations: [], raw: {}, people: [], sprints: [] }], NOW, "poll", connection);
};

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  asked = [];
  await seedSampleData(db);
  // A second Jira site, "work": a project of its own, and one whose key the first has too.
  await saveSyncState(db, { source: "jira", connection: "jira" }, "SHOP", { lastPollAt: NOW });
  for (const project of ["OPS", "SHOP"]) {
    await saveSyncState(db, { source: "jira", connection: "work" }, project, { lastPollAt: NOW });
    await saveTypes(db, "work", [{ source: "jira", project, name: "Story", kind: "story", states: [{ name: "To Do", category: "todo" }] }]);
  }
  await stored("jira:work/OPS-3", { project: "OPS", externalId: "OPS-3" }, "work");
  await stored("jira:work/SHOP-14", { externalId: "SHOP-14" }, "work");
});

afterEach(async () => {
  await close();
});

const applierWith = (...writers: ToolWriter[]) => createApplier({ db, writers: Object.fromEntries(writers.map((writer) => [writer.connection, writer])), now: () => NOW, log: () => {} });
const messageOf = (result: ApplyResult) => (result.status === "failed" ? result.error : result.status);
const title = (itemId: string): DraftOp => ({ kind: "update", itemId, fields: { title: "Clearer" } });
const create = (target: { project: string; connection?: string }): DraftOp => ({ kind: "create", tempId: "new:1", target: { system: "jira", type: "Story", ...target }, fields: { title: "New" } });

describe("a change to an item of a tool with two connections", () => {
  it("goes to the writer of the connection its id says, though both have an item of that key", async () => {
    const applier = applierWith(noting("jira", "jira"), noting("jira", "work"));
    await applier.edit({ op: title("jira:work/SHOP-14") });
    expect(asked).toEqual(["work: read SHOP-14"]);
    asked = [];
    await applier.edit({ op: title("jira:jira/SHOP-14") });
    expect(asked).toEqual(["jira: read SHOP-14"]);
  });

  it("is refused, in words, when that connection has no writer: another connection's write token changes nothing of it", async () => {
    const applier = applierWith(noting("jira", "jira"));
    const result = await applier.edit({ op: title("jira:work/OPS-3") });
    expect(messageOf(result)).toBe("This app can't change the Jira items of the connection work: it has no write token for that one. Add one in Settings, under Connections. Nothing was changed.");
    expect(asked).toEqual([]);
  });

  it("makes a new item through the connection its target names, or the one that reads its project", async () => {
    const applier = applierWith(noting("jira", "jira"), noting("jira", "work"));
    // OPS is the second site's alone: said nowhere, and found.
    await applier.edit({ op: create({ project: "OPS" }) });
    // SHOP is a project of both: the target says which.
    await applier.edit({ op: create({ project: "SHOP", connection: "work" }) });
    await applier.edit({ op: create({ project: "SHOP", connection: "jira" }) });
    expect(asked).toEqual(["work: create in OPS", "work: create in SHOP", "jira: create in SHOP"]);
  });
});

describe("a change to a GitHub issue, whose id says no connection", () => {
  const issue = { system: "github" as const, project: "acme/1", externalId: "acme/shop#12", type: "Issue", state: "Todo" };

  it("goes to the writer of the connection that read it", async () => {
    await stored("gh:acme/shop#12", issue, "mine");
    const applier = applierWith(noting("github", "github"), noting("github", "mine"));
    await applier.edit({ op: title("gh:acme/shop#12") });
    expect(asked).toEqual(["mine: read acme/shop#12"]);
  });

  it("goes to the tool's first writer when the one that read it has none", async () => {
    await stored("gh:acme/shop#12", issue, "mine");
    const applier = applierWith(noting("github", "theirs"), noting("github", "github"));
    await applier.edit({ op: title("gh:acme/shop#12") });
    expect(asked).toEqual(["github: read acme/shop#12"]);
  });
});

describe("the person a change names, in the connection it goes to", () => {
  /** A writer that notes whom it's told to make a new item's assignee, as its own site knows them. */
  const namingPeople = (connection: string): ToolWriter => ({
    ...noting("jira", connection),
    create: (_target, fields, context) => {
      asked.push(`${connection}: assign ${JSON.stringify(typeof fields.assigneeId === "string" ? context.person(fields.assigneeId) : undefined)}`);
      return Promise.reject(new WriteRefusedError(`${connection} was asked.`));
    },
  });
  const assigned = (connection: string): DraftOp => ({ kind: "create", tempId: "new:1", target: { system: "jira", connection, project: "SHOP", type: "Story" }, fields: { title: "New", assigneeId: "lotte@example.com" } });

  it("is the account that connection knows them by, else the one another connection of its tool does", async () => {
    await upsertPeople(db, [{ id: "lotte@example.com", name: "Lotte", account: "acc-here" }], { source: "jira", connection: "jira" });
    const applier = applierWith(namingPeople("jira"), namingPeople("work"));
    await applier.edit({ op: assigned("work") });
    // Seen by the second site too, it's that site's own.
    await upsertPeople(db, [{ id: "lotte@example.com", name: "Lotte", account: "acc-at-work" }], { source: "jira", connection: "work" });
    await applier.edit({ op: assigned("work") });
    await applier.edit({ op: assigned("jira") });
    expect(asked).toEqual(['work: assign {"name":"Lotte","account":"acc-here"}', 'work: assign {"name":"Lotte","account":"acc-at-work"}', 'jira: assign {"name":"Lotte","account":"acc-here"}']);
  });
});

describe("a pair in two connections of one tool that I call the same work", () => {
  it("is linked in this app, as a pair between two tools is: neither site can hold a link to the other's item", async () => {
    const applier = applierWith(noting("jira", "jira"), noting("jira", "work"));
    const { results, drafted } = await applier.decide(pairKey("jira:jira/SHOP-14", "jira:work/SHOP-14"), "same");
    expect(results.map((result) => result.status)).toEqual(["applied", "applied"]);
    // No link of the tool's own is drafted, and no writer is asked anything.
    expect(drafted).toBeUndefined();
    expect(asked).toEqual([]);
    // The link is this app's own, and none is the tool's.
    expect((await db.select().from(localLinks)).map((row) => [row.fromId, row.type, row.toId])).toContainEqual(["jira:jira/SHOP-14", "duplicates", "jira:work/SHOP-14"]);
    expect((await db.select().from(relations)).filter((row) => row.toId === "jira:work/SHOP-14" || row.fromId === "jira:work/SHOP-14")).toEqual([]);
  });
});

