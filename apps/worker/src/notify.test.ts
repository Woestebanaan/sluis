/**
 * Notifications in the worker (PLAN.md milestone 16): spotting them in a sync, the sync kind, the
 * daily check of the tokens, and the notify job, which hands them to the desktop app (M27, step 8).
 */
import { randomBytes } from "node:crypto";
import { tokenDatesOf, type ItemComment, type ItemPage, type ShellNotification, type SyncedItem } from "@planner/core";
import { listSecrets, saveNamedSecret, type Db } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import type { ToolReader } from "@planner/connectors";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { syncPoll } from "./jobs";
import { dailyCheck, showNotification, SyncTrouble } from "./notify";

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
    readCatalog: async () => ({ types: [], fields: [], boards: [], sprints: [], boardsComplete: true, errors: [] }),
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

  it("goes by the day the secret has that each token's setting names, as the worker hands them in", async () => {
    // Keys for this test only: they seal words that open nothing.
    const keys = { settings: randomBytes(32), write: randomBytes(32) };
    const settings = testSettings({ "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"], "connections.azureDevOps.readToken": "${secret:work.ado}" });
    await saveNamedSecret(db, keys, { name: "work.ado", use: "read", value: "not-a-token", expiresAt: "2026-11-18" }, NOW);
    // The name the setting had to start with runs out sooner, and isn't the token that's read with.
    await saveNamedSecret(db, keys, { name: "azure-devops.read", use: "read", value: "not-a-token", expiresAt: "2026-11-14" }, NOW);
    // A write token's day counts too; one without a day is nothing to warn about.
    await saveNamedSecret(db, keys, { name: "azure-devops.write", use: "write", value: "not-a-write-token", expiresAt: "2026-11-15" }, NOW);
    const tokens = tokenDatesOf(settings.values(), await listSecrets(db));
    expect(dailyCheck({ tokens, tools: ["azure-devops"], now })).toEqual([
      { key: "token:azure-devops/read", job: { kind: "sync", reason: "token", tool: "azure-devops", token: "read", date: "2026-11-18", daysLeft: 5 } },
      { key: "token:azure-devops/write", job: { kind: "sync", reason: "token", tool: "azure-devops", token: "write", date: "2026-11-15", daysLeft: 2 } },
    ]);
    settings.set({ "connections.azureDevOps.readToken": undefined });
    expect(dailyCheck({ tokens: tokenDatesOf(settings.values(), await listSecrets(db)), tools: ["azure-devops"], now }).map((one) => one.key)).toContain("token:azure-devops/read");
    expect(tokenDatesOf(settings.values(), await listSecrets(db)).find((token) => token.token === "read")?.date).toBe("2026-11-14");
  });
});

// ---------------------------------------------------------------------------
// The notify job (PLAN.md M27, step 8)
// ---------------------------------------------------------------------------

describe("the notify job", () => {
  const assigned = { kind: "assigned", itemId: "ado:7", title: "Show the delivery date", by: "Priya Shah" } as const;
  const comment = { kind: "comment", itemId: "ado:7", title: "Show the delivery date", by: "Priya Shah", commentId: "c1", words: "Can we ship it Friday?", count: 1 } as const;
  /** The settings in use as the worker hands them in: every kind on and no comment's words, until a line says otherwise. */
  const settings = (lines: Parameters<typeof testSettings>[0] = {}) => testSettings(lines).values();

  function shower() {
    const shown: ShellNotification[] = [];
    return { shown, show: (notification: ShellNotification) => shown.push(notification) };
  }

  it("hands the words and where a click goes to the app, and says only the kind", () => {
    const app = shower();
    expect(showNotification({ settings: settings(), shower: app }, assigned)).toBe("Showed one (assigned).");
    expect(app.shown).toEqual([{ title: "Priya Shah assigned you #7", body: "Show the delivery date", open: { to: "item", id: "ado:7" } }]);
  });

  it("shows a comment's first words only when the settings say so", () => {
    const app = shower();
    showNotification({ settings: settings(), shower: app }, comment);
    showNotification({ settings: settings({ "notifications.commentPreview": true }), shower: app }, comment);
    expect(app.shown.map((shown) => shown.body)).toEqual(["Show the delivery date", "Show the delivery date\n“Can we ship it Friday?”"]);
  });

  it("leaves out a kind that's off, and still shows a test", () => {
    const off = settings({ "notifications.assigned": false, "notifications.sync": false });
    const app = shower();
    expect(showNotification({ settings: off, shower: app }, assigned)).toBe("Found one (assigned), a kind that's off in Settings, Notifications.");
    expect(showNotification({ settings: off, shower: app }, { kind: "sync", reason: "failing", tool: "jira", project: "SHOP", polls: 3 })).toMatch(/^Found one \(sync \(failing\)\), a kind that's off/);
    // A kind that's still on shows, and so does the test, whatever is off.
    expect(showNotification({ settings: off, shower: app }, comment)).toBe("Showed one (comment).");
    expect(showNotification({ settings: off, shower: app }, { kind: "test" })).toBe("Showed one (test).");
    expect(app.shown).toHaveLength(2);
    expect(app.shown[1]?.open).toEqual({ to: "app" });
  });

  it("follows the settings from one notification to the next: a kind turned off in between isn't shown", () => {
    const mine = testSettings();
    const app = shower();
    expect(showNotification({ settings: mine.values(), shower: app }, assigned)).toBe("Showed one (assigned).");
    mine.set({ "notifications.assigned": false });
    expect(showNotification({ settings: mine.values(), shower: app }, assigned)).toMatch(/a kind that's off/);
    expect(app.shown).toHaveLength(1);
  });

  it("says so when nothing shows notifications here", () => {
    expect(showNotification({ settings: settings() }, assigned)).toBe("Found one (assigned). Only the desktop app shows notifications, and this isn't it.");
  });
});
