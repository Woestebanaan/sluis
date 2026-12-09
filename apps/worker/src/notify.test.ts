/**
 * Notifications in the worker (PLAN.md milestone 16): spotting them in a sync, the sync kind, and
 * the daily check of the tokens. Nothing shows them until PLAN.md M27 step 8.
 */
import type { ItemComment, ItemPage, SyncedItem } from "@planner/core";
import type { Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import type { ToolReader } from "@planner/connectors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncPoll } from "./jobs";
import { dailyCheck, SyncTrouble } from "./notify";

const NOW = new Date("2026-11-13T10:00:00.000Z");
const now = () => NOW;
const ME = ["me@example.com"];

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(async () => {
  await close();
});

// ---------------------------------------------------------------------------
// Spotting
// ---------------------------------------------------------------------------

function story(overrides: { rev: number; assignee?: string; changedBy?: string; comments?: ItemComment[] }): SyncedItem {
  const updatedAt = new Date(NOW.getTime() - 60_000).toISOString();
  return {
    workItem: {
      id: "ado:7",
      kind: "story",
      title: "Show the delivery date",
      status: "in_progress",
      labels: [],
      ...(overrides.assignee ? { assignee: { id: overrides.assignee, name: overrides.assignee } } : {}),
      createdAt: "2026-09-01T00:00:00.000Z",
      updatedAt,
      source: { system: "azure-devops", project: "P", externalId: "7", url: "https://dev.azure.com/x/P/_workitems/edit/7", type: "User Story", state: "Active", revision: String(overrides.rev) },
    },
    relations: [],
    raw: { id: 7 },
    people: [],
    sprints: [],
    ...(overrides.changedBy ? { changedBy: { id: overrides.changedBy, name: overrides.changedBy === "priya@example.com" ? "Priya Shah" : "Me" } } : {}),
    ...(overrides.comments ? { comments: overrides.comments } : {}),
  };
}

/** A tool whose next read returns whatever the test put there. */
function tool(): ToolReader & { next: SyncedItem[] } {
  const reader = {
    system: "azure-devops" as const,
    projects: ["P"],
    next: [] as SyncedItem[],
    async *readItems(): AsyncGenerator<ItemPage> {
      yield { items: reader.next, skipped: [], ignored: 0, asOf: NOW.toISOString() };
    },
    readItem: async () => reader.next[0] ?? null,
    readCatalog: async () => ({ types: [], boards: [], sprints: [], boardsComplete: true, errors: [] }),
    countByType: async () => ({}),
    discover: async () => ({ checks: [], mappingHints: [], found: {} }),
    whoAmI: async () => undefined,
  };
  return reader;
}

const comment = (id: string, author: string): ItemComment => ({ id: `ado:7/${id}`, itemId: "ado:7", author: { id: author, name: author === "me@example.com" ? "Me" : "Tom" }, body: `Comment ${id}`, createdAt: new Date(NOW.getTime() - 30_000).toISOString() });
const spotted = (summary: Awaited<ReturnType<typeof syncPoll>>) => summary.projects.flatMap((project) => project.notifications);

describe("a sync spots", () => {
  it("nothing on a project's first read, then an item someone else assigns to me", async () => {
    const reader = tool();
    const deps = { db, readers: [reader], now, me: ME };
    reader.next = [story({ rev: 1, assignee: "me@example.com", changedBy: "priya@example.com" })];
    expect(spotted(await syncPoll(deps))).toEqual([]);

    reader.next = [story({ rev: 2, assignee: "sanne@example.com", changedBy: "priya@example.com" })];
    expect(spotted(await syncPoll(deps))).toEqual([]);
    reader.next = [story({ rev: 3, assignee: "me@example.com", changedBy: "priya@example.com" })];
    expect(spotted(await syncPoll(deps))).toEqual([{ kind: "assigned", itemId: "ado:7", title: "Show the delivery date", by: "Priya Shah" }]);
    // Read again by the next poll's overlap: nothing new.
    expect(spotted(await syncPoll(deps))).toEqual([]);
  });

  it("nothing for my own change, which includes every change sluis makes", async () => {
    const reader = tool();
    const deps = { db, readers: [reader], now, me: ME };
    reader.next = [story({ rev: 1, assignee: "sanne@example.com" })];
    await syncPoll(deps);
    reader.next = [story({ rev: 2, assignee: "me@example.com", changedBy: "me@example.com" })];
    expect(spotted(await syncPoll(deps))).toEqual([]);
  });

  it("someone else's comment on mine, but not mine", async () => {
    const reader = tool();
    const deps = { db, readers: [reader], now, me: ME };
    reader.next = [story({ rev: 1, assignee: "me@example.com", comments: [] })];
    await syncPoll(deps);
    reader.next = [story({ rev: 2, assignee: "me@example.com", changedBy: "tom@example.com", comments: [comment("1", "tom@example.com"), comment("2", "me@example.com")] })];
    expect(spotted(await syncPoll(deps))).toEqual([{ kind: "comment", itemId: "ado:7", title: "Show the delivery date", by: "Tom", commentId: "ado:7/1", words: "Comment 1", count: 1 }]);
  });

  it("nothing while the settings name nobody as me", async () => {
    const reader = tool();
    const deps = { db, readers: [reader], now };
    reader.next = [story({ rev: 1 })];
    await syncPoll(deps);
    reader.next = [story({ rev: 2, assignee: "me@example.com", changedBy: "priya@example.com" })];
    expect(spotted(await syncPoll(deps))).toEqual([]);
  });
});

describe("sync trouble", () => {
  const result = (error?: string) => ({ projects: [{ source: "azure-devops" as const, project: "P", read: 0, changed: 0, removed: 0, forgotten: 0, ignored: 0, skipped: [], notifications: [], ...(error ? { error } : {}) }] });

  it("asks from the third failed read in a row, and starts again after one that works", () => {
    const trouble = new SyncTrouble();
    expect(trouble.after(result("503"))).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([{ key: "sync:azure-devops/P", job: { kind: "sync", reason: "failing", tool: "azure-devops", project: "P", polls: 3 } }]);
    expect(trouble.after(result("503"))).toHaveLength(1);
    expect(trouble.after(result())).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([]);
  });

  it("checks the tokens of the tools it reads, once a day", () => {
    const tokens = [
      { tool: "azure-devops" as const, token: "read" as const, date: "2026-11-18" },
      { tool: "jira" as const, token: "read" as const, date: "2026-11-14" },
    ];
    expect(dailyCheck({ tokens, tools: ["azure-devops"], now })).toEqual([{ key: "token:azure-devops/read", job: { kind: "sync", reason: "token", tool: "azure-devops", token: "read", date: "2026-11-18", daysLeft: 5 } }]);
  });
});
