import { boardSchema, draftListSchema, type WorkItem } from "@planner/core";
import { JIRA_BOARD, sampleItems } from "@planner/core/sample";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import {
  editDraft,
  listDrafts,
  reconcileOpenDrafts,
  saveDrafts,
  type Clock,
} from "./draft-store";
import { readDrafts } from "./drafts";
import { drafts } from "./schema";
import { seedSampleData } from "./seed";
import { saveSyncState, saveTypes, upsertSyncedItems } from "./sync";
import { createTestDb } from "./test-support";
import { readBoard } from "./board";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

let tick = 0;
let ids = 0;
const clock: Clock = {
  now: () => new Date(Date.UTC(2026, 10, 8, 12, 0, tick++)),
  newId: (prefix) => `${prefix}_${String(++ids).padStart(6, "0")}`,
};

beforeEach(async () => {
  connection = await createTestDb();
  await seedSampleData(db());
});

afterEach(async () => {
  await connection.close();
});

const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;

async function draftTitle(title: string, author: "me" | "agent" = "me", batchId?: string) {
  const saved = await saveDrafts(db(), { author, drafts: [{ op: { kind: "update", itemId: shop14.id, fields: { title } }, reason: "Clearer." }], ...(batchId ? { batchId } : {}) }, clock);
  if (!saved.ok) throw new Error(saved.problems.map((p) => p.message).join("; "));
  return saved;
}

/** An item as a sync hands it on. */
const synced = (item: WorkItem) => ({ workItem: item, relations: [], raw: {}, people: [], sprints: [] });

describe("saveDrafts", () => {
  it("stores drafts as one batch, based on the item's revision", async () => {
    const saved = await saveDrafts(
      db(),
      {
        author: "me",
        summary: "Tidy SHOP-14",
        drafts: [
          { op: { kind: "update", itemId: shop14.id, fields: { title: "Delivery date in the cart" } }, reason: " Shorter. " },
          { op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Stored cards", parentId: "jira:jira/SHOP-1" } } },
        ],
      },
      clock,
    );
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.drafts.map((d) => d.batchId)).toEqual([saved.batchId, saved.batchId]);
    expect(saved.drafts[0]).toMatchObject({ author: "me", reason: "Shorter.", state: "open", baseRevision: shop14.source.revision });
    expect(saved.drafts[1]?.baseRevision).toBeUndefined();
    // The new item goes by its own draft's id.
    expect(saved.drafts[1]?.op).toMatchObject({ kind: "create", tempId: `new:${saved.drafts[1]!.id}` });
    expect((await listDrafts(db())).drafts.length).toBe(2);
  });

  it("lets GitHub issues go under each other whatever their labels, and refuses a loop that waiting drafts would make", async () => {
    const { parentId: _none, ...own } = shop14;
    const issue = (n: number, labels: string[]): WorkItem => ({
      ...own,
      id: `gh:acme/shop#${n}`,
      kind: "task",
      labels,
      source: { system: "github", project: "acme/1", externalId: `acme/shop#${n}`, url: `https://github.com/acme/shop/issues/${n}`, type: "Issue", state: "Todo", revision: "2026-12-19T10:00:00.000Z" },
    });
    await upsertSyncedItems(db(), [issue(1, ["bug"]), issue(2, ["enhancement"]), issue(3, [])].map(synced), clock.now(), "poll");
    const under = (n: number, parent: number | null) =>
      saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "update", itemId: `gh:acme/shop#${n}`, fields: { parentId: parent === null ? null : `gh:acme/shop#${parent}` } } }] }, clock);

    // 3 under 2, and 2 under 1: only drafts say so.
    expect(await under(3, 2)).toMatchObject({ ok: true });
    expect(await under(2, 1)).toMatchObject({ ok: true });
    expect(await under(1, 3)).toEqual({
      ok: false,
      problems: [{ index: 0, message: "acme/shop#3 is under this item already, or a draft that waits puts it there, so it can't be its parent." }],
    });
    // The newest draft of an item counts: with 2 out from under 1 again, 1 can go under 3.
    expect(await under(2, null)).toMatchObject({ ok: true });
    expect(await under(1, 3)).toMatchObject({ ok: true });
  });

  it("takes a draft for an item of any tool, a GitHub issue too (PLAN.md M34)", async () => {
    const source = { system: "github" as const, project: "acme/1", externalId: "acme/shop#12", url: "https://github.com/acme/shop/issues/12", type: "Issue", state: "Todo", revision: "2026-12-19T10:00:00.000Z" };
    const { parentId: _parent, sprint: _sprint, ...own } = shop14;
    const issue: WorkItem = { ...own, id: "gh:acme/shop#12", source };
    await upsertSyncedItems(db(), [synced(issue)], clock.now(), "poll");
    const saved = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "update", itemId: issue.id, fields: { title: "Delivery date, always" } } }] }, clock);
    expect(saved).toMatchObject({ ok: true, drafts: [{ state: "open", baseRevision: "2026-12-19T10:00:00.000Z" }] });
    // An id that names no item is still refused, in the words that say what an id looks like.
    const missing = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "update", itemId: "gh:acme/shop#404", fields: { title: "x" } } }] }, clock);
    expect(missing).toMatchObject({ ok: false, problems: [{ message: expect.stringMatching(/There's no item gh:acme\/shop#404/) }] });
  });

  it("stores nothing when a draft has a problem, and says which", async () => {
    const saved = await saveDrafts(
      db(),
      {
        author: "agent",
        drafts: [
          { op: { kind: "update", itemId: shop14.id, fields: { title: "Fine" } } },
          { op: { kind: "update", itemId: shop14.id, fields: { state: "Shipped" } } },
        ],
      },
      clock,
    );
    expect(saved).toEqual({ ok: false, problems: [{ index: 1, message: '"Shipped" isn\'t a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.' }] });
    expect((await listDrafts(db())).drafts.length).toBe(0);
  });

  it("takes two calls of one agent turn that arrive together, as when it drafts two new items in one step", async () => {
    const create = (title: string) => ({ op: { kind: "create" as const, target: { system: "jira" as const, project: "SHOP", type: "Story" }, fields: { title } } });
    const both = await Promise.all([
      saveDrafts(db(), { author: "agent", batchId: "bat_together", summary: "Draft the stories SHOP-1 still needs", drafts: [create("One")] }, clock),
      saveDrafts(db(), { author: "agent", batchId: "bat_together", summary: "Draft the stories SHOP-1 still needs", drafts: [create("Two")] }, clock),
    ]);
    expect(both.map((saved) => saved.ok && saved.batchId)).toEqual(["bat_together", "bat_together"]);
    const stored = (await listDrafts(db(), { batchId: "bat_together" })).drafts;
    expect(stored.map((draft) => draft.op.kind === "create" && draft.op.fields.title).sort()).toEqual(["One", "Two"]);
  });

  it("adds to an agent turn's batch, gives each new item its own id, and lets no draft name one", async () => {
    const create = { kind: "create" as const, tempId: "new:1", target: { system: "jira" as const, project: "SHOP", type: "Story" }, fields: { title: "x" } };
    const first = await saveDrafts(db(), { author: "agent", batchId: "bat_turn", drafts: [{ op: create }] }, clock);
    const again = await saveDrafts(db(), { author: "agent", batchId: "bat_turn", drafts: [{ op: create }] }, clock);
    if (!first.ok || !again.ok) throw new Error("Both creates should be stored");
    expect(again.batchId).toBe("bat_turn");
    const [one, two] = [first.drafts[0]!, again.drafts[0]!].map((d) => (d.op.kind === "create" ? d.op.tempId : ""));
    expect(one).not.toBe(two);
    expect(one).not.toBe("new:1");

    for (const op of [
      { kind: "update" as const, itemId: one!, fields: { title: "y" } },
      { kind: "update" as const, itemId: shop14.id, fields: { parentId: one! } },
      { kind: "add-link" as const, relation: { from: shop14.id, to: one!, type: "relates" as const, source: { system: "jira" as const, rawType: "Relates" } } },
    ]) {
      const refused = await saveDrafts(db(), { author: "agent", batchId: "bat_turn", drafts: [{ op }] }, clock);
      expect(refused).toEqual({ ok: false, problems: [{ index: 0, message: expect.stringContaining(`${one} is a draft item`) }] });
    }
    const mine = await saveDrafts(db(), { author: "me", batchId: "bat_turn", drafts: [{ op: { kind: "update", itemId: shop14.id, fields: { title: "z" } } }] }, clock);
    expect(mine.ok).toBe(false);
  });
});

describe("a new item's connection (M40)", () => {
  const create = (target: { project: string; connection?: string }) => ({ kind: "create" as const, tempId: "new:1", target: { system: "jira" as const, type: "Story", ...target }, fields: { title: "x" } });
  const targetOf = (saved: Awaited<ReturnType<typeof saveDrafts>>) => (saved.ok && saved.drafts[0]?.op.kind === "create" ? saved.drafts[0].op.target : saved);
  /** A second Jira site, with one project of its own and one whose key the first has too. */
  const withWork = async () => {
    for (const project of ["OPS", "SHOP"]) {
      await saveSyncState(db(), { source: "jira", connection: "work" }, project, { lastPollAt: new Date("2026-11-08T11:00:00Z") });
      await saveTypes(db(), "work", [{ source: "jira", project, name: "Story", kind: "story", states: [{ name: "To Do", category: "todo" }] }]);
    }
  };

  it("is written into its target where one connection of its tool has that project", async () => {
    await withWork();
    expect(targetOf(await saveDrafts(db(), { author: "agent", drafts: [{ op: create({ project: "OPS" }) }] }, clock))).toEqual({ system: "jira", project: "OPS", type: "Story", connection: "work" });
  });

  it("has to be said where two connections have a project of that key, and is kept as said", async () => {
    await withWork();
    const unsaid = await saveDrafts(db(), { author: "agent", drafts: [{ op: create({ project: "SHOP" }) }] }, clock);
    expect(unsaid).toEqual({ ok: false, problems: [{ index: 0, message: expect.stringMatching(/each have a Jira project "SHOP"\. Say which connection the new item goes to, in its target\.$/) }] });
    expect(targetOf(await saveDrafts(db(), { author: "agent", drafts: [{ op: create({ project: "SHOP", connection: "work" }) }] }, clock))).toMatchObject({ project: "SHOP", connection: "work" });
    expect(targetOf(await saveDrafts(db(), { author: "agent", drafts: [{ op: create({ project: "SHOP", connection: "jira" }) }] }, clock))).toMatchObject({ project: "SHOP", connection: "jira" });
  });

  it("takes an item named the short way as the one its connection holds", async () => {
    const saved = await saveDrafts(db(), { author: "agent", drafts: [{ op: { kind: "update", itemId: "jira:SHOP-14", fields: { title: "Clearer" } } }] }, clock);
    expect(saved.ok && saved.drafts[0]?.op).toMatchObject({ itemId: "jira:jira/SHOP-14" });
  });
});

describe("listDrafts", () => {
  it("lists drafts that wait, with their words and items", async () => {
    await draftTitle("Delivery date in the cart");
    const list = draftListSchema.parse(JSON.parse(JSON.stringify(await listDrafts(db()))));
    expect(list.drafts).toHaveLength(1);
    expect(list.drafts[0]).toMatchObject({
      system: "jira",
      item: { id: shop14.id, displayId: "SHOP-14" },
      summary: "SHOP-14 Show the delivery date on the cart page: change the title to Delivery date in the cart.",
    });
    expect(list.items.map((item) => item.id)).toEqual([shop14.id]);
  });
});

describe("editDraft", () => {
  it("changes an open draft's fields and reason, checking them like a new draft", async () => {
    const saved = await draftTitle("One");
    const id = saved.drafts[0]!.id;
    const edited = await editDraft(db(), id, { op: { kind: "update", itemId: shop14.id, fields: { title: "Better", state: "In Progress" } }, reason: "Started." });
    expect(edited).toMatchObject({ ok: true, value: { reason: "Started.", op: { fields: { title: "Better", state: "In Progress" } } } });

    expect(await editDraft(db(), id, { op: { kind: "update", itemId: shop14.id, fields: { state: "Shipped" } } })).toMatchObject({ ok: false, status: 400 });
    expect(await editDraft(db(), id, { op: { kind: "update", itemId: "jira:jira/SHOP-15", fields: { title: "x" } } })).toMatchObject({
      ok: false,
      error: "An edit can't move a draft to another item. Discard it and make a new one.",
    });
    expect(await editDraft(db(), id, { op: { kind: "delete", itemId: shop14.id } })).toMatchObject({ ok: false, status: 400 });
  });

  it("lets a draft item change its type, project and tool, and keeps its id", async () => {
    const saved = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Stored cards" } } }] }, clock);
    if (!saved.ok) throw new Error("The create should be stored");
    const draft = saved.drafts[0]!;
    const tempId = draft.op.kind === "create" ? draft.op.tempId : "";
    const create = (target: { system: "jira" | "azure-devops"; project: string; type: string }) => ({ kind: "create" as const, tempId: "new:other", target, fields: { title: "Stored cards" } });

    expect(await editDraft(db(), draft.id, { op: create({ system: "jira", project: "SHOP", type: "Bug" }) })).toMatchObject({ ok: true, value: { op: { tempId, target: { type: "Bug" } } } });
    expect(await editDraft(db(), draft.id, { op: create({ system: "azure-devops", project: "Phoenix", type: "User Story" }) })).toMatchObject({
      ok: true,
      value: { op: { tempId, target: { system: "azure-devops", project: "Phoenix", type: "User Story" } } },
    });
    // Still checked like a new draft.
    expect(await editDraft(db(), draft.id, { op: create({ system: "azure-devops", project: "Phoenix", type: "Story" }) })).toMatchObject({ ok: false, status: 400 });
  });

  it("opens a failed draft again on the item's current revision", async () => {
    const saved = await draftTitle("One");
    const id = saved.drafts[0]!.id;
    await db().update(drafts).set({ state: "failed", error: "Jira said no.", baseRevision: "old" }).where(eq(drafts.id, id));
    const edited = await editDraft(db(), id, { reason: "Try again." });
    expect(edited).toMatchObject({ ok: true, value: { state: "open", baseRevision: shop14.source.revision } });
    expect(edited.ok && edited.value.error).toBeUndefined();
  });

  it("refuses applied and discarded drafts", async () => {
    const saved = await draftTitle("One");
    const id = saved.drafts[0]!.id;
    await db().update(drafts).set({ state: "applied" }).where(eq(drafts.id, id));
    expect(await editDraft(db(), id, { reason: "x" })).toMatchObject({ ok: false, status: 409 });
    expect(await editDraft(db(), "dft_nope", { reason: "x" })).toMatchObject({ ok: false, status: 404 });
  });
});

describe("reconcileOpenDrafts", () => {
  it("marks a draft applied when the sync finds the tool already matches it", async () => {
    const saved = await draftTitle("Delivery date in the cart");
    await upsertSyncedItems(db(), [synced({ ...shop14, title: "Delivery date in the cart", updatedAt: "2026-11-08T13:00:00.000Z", source: { ...shop14.source, revision: "2026-11-08T13:00:00.000Z" } })], clock.now(), "poll");
    expect(await reconcileOpenDrafts(db())).toEqual([{ draftId: saved.drafts[0]!.id, state: "applied", note: expect.stringMatching(/^Done in Jira by hand/) }]);
    expect((await readDrafts(db(), [saved.drafts[0]!.id]))[0]?.state).toBe("applied");
    expect(await reconcileOpenDrafts(db())).toEqual([]);
  });

  it("marks a draft out of date when someone changed the same field", async () => {
    const saved = await draftTitle("Mine");
    await upsertSyncedItems(db(), [synced({ ...shop14, title: "Theirs", updatedAt: "2026-11-08T13:00:00.000Z", source: { ...shop14.source, revision: "2026-11-08T13:00:00.000Z" } })], clock.now(), "poll");
    const [update] = await reconcileOpenDrafts(db());
    expect(update).toEqual({ draftId: saved.drafts[0]!.id, state: "out_of_date", note: "Someone changed the title in Jira since this was drafted." });
  });
});

describe("the board with drafts on", () => {
  it("returns drafted items with their marks, and ghosts where drafts put cards", async () => {
    const saved = await saveDrafts(
      db(),
      {
        author: "me",
        drafts: [
          { op: { kind: "move", itemId: shop14.id, boardId: JIRA_BOARD, column: "Done" } },
          { op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Stored cards" } } },
        ],
      },
      clock,
    );
    if (!saved.ok) throw new Error("The drafts should be stored");
    const newId = `new:${saved.drafts[1]!.id}`;
    const board = boardSchema.parse(JSON.parse(JSON.stringify(await readBoard(db(), { query: { includeDrafts: true } }))));
    const cards = board.cells.flatMap((cell) => cell.cards);
    const ghosts = board.cells.flatMap((cell) => cell.ghosts);
    expect(cards.find((card) => card.item.id === shop14.id)?.item.draft).toMatchObject({ changed: ["column"], isNew: false });
    expect(ghosts.find((ghost) => ghost.item.id === newId)?.item.draft).toMatchObject({ isNew: true });
    expect(ghosts.map(({ item, placement }) => ({ itemId: item.id, column: placement.column }))).toEqual([
      { itemId: newId, column: "To Do" },
      { itemId: shop14.id, column: "Done" },
    ]);

    const plain = await readBoard(db(), { query: {} });
    expect(plain.cells.flatMap((cell) => cell.ghosts)).toEqual([]);
    expect(plain.cells.flatMap((cell) => cell.cards).some((card) => card.item.id.startsWith("new:") || card.item.draft)).toBe(false);
  });
});
