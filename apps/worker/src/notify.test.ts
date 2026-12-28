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
      id: "ado:azureDevOps/7",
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
    connection: "azureDevOps",
    projects: ["P"],
    next: [] as SyncedItem[],
    async *readItems(): AsyncGenerator<ItemPage> {
      yield { items: reader.next, skipped: [], ignored: 0, asOf: NOW.toISOString() };
    },
    readItem: async () => reader.next[0] ?? null,
    readCatalog: async () => ({ types: [], fields: [], boards: [], sprints: [], boardsComplete: true, errors: [] }),
    countByType: async () => ({}),
    discover: async () => ({ checks: [], found: {} }),
    whoAmI: async () => undefined,
  };
  return reader;
}

const comment = (id: string, author: string): ItemComment => ({ id: `ado:azureDevOps/7/${id}`, itemId: "ado:azureDevOps/7", author: { id: author, name: author === "me@example.com" ? "Me" : "Tom" }, body: `Comment ${id}`, createdAt: new Date(NOW.getTime() - 30_000).toISOString() });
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
    expect(spotted(await syncPoll(deps))).toEqual([{ kind: "assigned", itemId: "ado:azureDevOps/7", title: "Show the delivery date", by: "Priya Shah" }]);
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
    expect(spotted(await syncPoll(deps))).toEqual([{ kind: "comment", itemId: "ado:azureDevOps/7", title: "Show the delivery date", by: "Tom", commentId: "ado:azureDevOps/7/1", words: "Comment 1", count: 1 }]);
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
  const result = (error?: string, connection = "azureDevOps") => ({
    projects: [{ source: "azure-devops" as const, connection, project: "P", read: 0, changed: 0, removed: 0, forgotten: 0, ignored: 0, skipped: [], notifications: [], ...(error ? { error } : {}) }],
  });

  it("asks from the third failed read in a row, and starts again after one that works", () => {
    const trouble = new SyncTrouble();
    expect(trouble.after(result("503"))).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([{ key: "sync:azureDevOps/P", job: { kind: "sync", reason: "failing", tool: "azure-devops", connection: "azureDevOps", project: "P", polls: 3 } }]);
    expect(trouble.after(result("503"))).toHaveLength(1);
    expect(trouble.after(result())).toEqual([]);
    expect(trouble.after(result("503"))).toEqual([]);
  });

  it("counts each connection's project by itself: two of one tool can have a project of one key (M40)", () => {
    const trouble = new SyncTrouble();
    for (let read = 0; read < 2; read++) expect(trouble.after(result("503"))).toEqual([]);
    // The other organization's P fails for the first time, and the first one's for the third.
    expect(trouble.after(result("503", "other"))).toEqual([]);
    expect(trouble.after(result("503")).map((one) => one.key)).toEqual(["sync:azureDevOps/P"]);
    // One that works starts only its own count again.
    expect(trouble.after(result(undefined, "other"))).toEqual([]);
    expect(trouble.after(result("503")).map((one) => one.key)).toEqual(["sync:azureDevOps/P"]);
  });

  it("checks the tokens of the connections it reads, once a day, each connection's its own", () => {
    const tokens = [
      { tool: "azure-devops" as const, connection: "azureDevOps", title: "Azure DevOps", token: "read" as const, date: "2026-11-18" },
      { tool: "azure-devops" as const, connection: "other", title: "The other organization", token: "read" as const, date: "2026-11-17" },
      { tool: "jira" as const, connection: "jira", title: "Jira", token: "read" as const, date: "2026-11-14" },
    ];
    expect(dailyCheck({ tokens, connections: ["azureDevOps"], now })).toEqual([
      { key: "token:azureDevOps/read", job: { kind: "sync", reason: "token", tool: "azure-devops", connection: "azureDevOps", title: "Azure DevOps", token: "read", date: "2026-11-18", daysLeft: 5 } },
    ]);
    // Two of one tool are two warnings, each under its own key and by what it's called.
    expect(dailyCheck({ tokens, connections: ["azureDevOps", "other"], now }).map((one) => [one.key, one.job.kind === "sync" && one.job.reason === "token" ? one.job.title : ""])).toEqual([
      ["token:azureDevOps/read", "Azure DevOps"],
      ["token:other/read", "The other organization"],
    ]);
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
    const ado = { tool: "azure-devops", connection: "azureDevOps", title: "Azure DevOps" };
    expect(dailyCheck({ tokens, connections: ["azureDevOps"], now })).toEqual([
      { key: "token:azureDevOps/read", job: { kind: "sync", reason: "token", ...ado, token: "read", date: "2026-11-18", daysLeft: 5 } },
      { key: "token:azureDevOps/write", job: { kind: "sync", reason: "token", ...ado, token: "write", date: "2026-11-15", daysLeft: 2 } },
    ]);
    settings.set({ "connections.azureDevOps.readToken": undefined });
    expect(dailyCheck({ tokens: tokenDatesOf(settings.values(), await listSecrets(db)), connections: ["azureDevOps"], now }).map((one) => one.key)).toContain("token:azureDevOps/read");
    expect(tokenDatesOf(settings.values(), await listSecrets(db)).find((token) => token.token === "read")?.date).toBe("2026-11-14");
  });
});

// ---------------------------------------------------------------------------
// The notify job (PLAN.md M27, step 8)
// ---------------------------------------------------------------------------

describe("the notify job", () => {
  const assigned = { kind: "assigned", itemId: "ado:azureDevOps/7", title: "Show the delivery date", by: "Priya Shah" } as const;
  const comment = { kind: "comment", itemId: "ado:azureDevOps/7", title: "Show the delivery date", by: "Priya Shah", commentId: "c1", words: "Can we ship it Friday?", count: 1 } as const;
  /** The settings in use as the worker hands them in: every kind on and no comment's words, until a line says otherwise. */
  const settings = (lines: Parameters<typeof testSettings>[0] = {}) => testSettings(lines).values();

  function shower() {
    const shown: ShellNotification[] = [];
    return { shown, show: (notification: ShellNotification) => shown.push(notification) };
  }

  it("hands the words and where a click goes to the app, and says only the kind", () => {
    const app = shower();
    expect(showNotification({ settings: settings(), shower: app }, assigned)).toBe("Showed one (assigned).");
    expect(app.shown).toEqual([{ title: "Priya Shah assigned you #7", body: "Show the delivery date", open: { to: "item", id: "ado:azureDevOps/7" } }]);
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
});
