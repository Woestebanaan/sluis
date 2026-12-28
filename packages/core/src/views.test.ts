import { describe, expect, it } from "vitest";
import { buildBoard, unifiedConfigFor, type NativeBoard } from "./board";
import { itemChanges } from "./history";
import { externalIdInText } from "./query";
import { compileQuery, matchesQuery } from "./query";
import { sampleItems } from "./sample";
import type { WorkItem } from "./schemas";
import { expiringTokens, lastSyncAt, metaSchema, normalizeSprintState } from "./sync";
import { hydrateCandidates } from "./views";

const item = sampleItems[0]!;

describe("sprint states", () => {
  it("treats both tools' words as one set", () => {
    expect(["past", "closed", "CLOSED"].map(normalizeSprintState)).toEqual(["closed", "closed", "closed"]);
    expect(["current", "active", " Active "].map(normalizeSprintState)).toEqual(["active", "active", "active"]);
    expect(normalizeSprintState("future")).toBe("future");
  });

  it("doesn't guess at a word it doesn't know", () => {
    expect(normalizeSprintState("paused")).toBeUndefined();
    expect(normalizeSprintState(null)).toBeUndefined();
    expect(normalizeSprintState("")).toBeUndefined();
  });

  it("only lets the shared set through to the web app", () => {
    const sprint = { id: "ado:azureDevOps/x", source: "azure-devops", name: "S", start: null, end: null };
    const meta = { projects: [], boards: [], people: [], tokenExpiry: { jira: null, azureDevOps: null }, writable: { jira: false, azureDevOps: false }, duplicates: false, me: [] };
    expect(metaSchema.safeParse({ ...meta, sprints: [{ ...sprint, state: "active" }] }).success).toBe(true);
    expect(metaSchema.safeParse({ ...meta, sprints: [{ ...sprint, state: null }] }).success).toBe(true);
    expect(metaSchema.safeParse({ ...meta, sprints: [{ ...sprint, state: "current" }] }).success).toBe(false);
  });
});

describe("expiringTokens", () => {
  const now = new Date("2026-11-06T15:30:00.000Z");
  const jira = (tokenExpiry: string | null) => ({ name: "jira", title: "Jira", tool: "jira" as const, tokenExpiry });
  const ado = (tokenExpiry: string | null) => ({ name: "azureDevOps", title: "Azure DevOps", tool: "azure-devops" as const, tokenExpiry });

  it("warns from 14 days out, not 15", () => {
    expect(expiringTokens([jira("2026-11-20"), ado("2026-11-21")], now)).toEqual([{ connection: "jira", title: "Jira", tool: "jira", date: "2026-11-20", daysLeft: 14 }]);
  });

  it("includes tokens that have already expired, soonest first", () => {
    expect(expiringTokens([jira("2026-11-10"), ado("2026-11-01")], now)).toEqual([
      { connection: "azureDevOps", title: "Azure DevOps", tool: "azure-devops", date: "2026-11-01", daysLeft: -5 },
      { connection: "jira", title: "Jira", tool: "jira", date: "2026-11-10", daysLeft: 4 },
    ]);
  });

  it("warns for each connection of a tool, by what it's called", () => {
    const work = { name: "work", title: "Work", tool: "jira" as const, tokenExpiry: "2026-11-08" };
    expect(expiringTokens([jira("2026-11-10"), work], now).map((token) => [token.connection, token.title, token.daysLeft])).toEqual([
      ["work", "Work", 2],
      ["jira", "Jira", 4],
    ]);
  });

  it("counts by the calendar, so the hour doesn't change the answer", () => {
    expect(expiringTokens([jira("2026-11-07"), ado(null)], new Date("2026-11-06T23:59:00.000Z"))[0]?.daysLeft).toBe(1);
    expect(expiringTokens([jira("2026-11-07"), ado(null)], new Date("2026-11-06T00:01:00.000Z"))[0]?.daysLeft).toBe(1);
  });

  it("ignores tokens without a date, and dates it can't read", () => {
    expect(expiringTokens([jira(null), ado("soon")], now)).toEqual([]);
  });
});

describe("lastSyncAt", () => {
  const project = { source: "jira" as const, connection: "jira", key: "A", types: [], lastError: null };

  it("takes the latest of any project's poll or full sync", () => {
    expect(
      lastSyncAt({
        projects: [
          { ...project, lastPollAt: "2026-11-06T10:00:00.000Z", lastFullAt: "2026-11-06T03:17:00.000Z" },
          { ...project, key: "B", lastPollAt: null, lastFullAt: "2026-11-06T11:00:00.000Z" },
        ],
      }),
    ).toBe("2026-11-06T11:00:00.000Z");
  });

  it("is null before the first sync", () => {
    expect(lastSyncAt({ projects: [] })).toBeNull();
    expect(lastSyncAt({ projects: [{ ...project, lastPollAt: null, lastFullAt: null }] })).toBeNull();
  });
});

describe("unifiedConfigFor", () => {
  const jira: NativeBoard = {
    id: "jira:jira/1",
    system: "jira",
    name: "Jira board",
    columns: [
      { name: "To Do", category: "todo" },
      { name: "In Progress", category: "in_progress" },
      { name: "In Review", category: "in_progress" },
      { name: "Done", category: "done" },
    ],
  };
  const ado: NativeBoard = {
    id: "ado:azureDevOps/1",
    system: "azure-devops",
    name: "ADO board",
    columns: [
      { name: "New", category: "todo" },
      { name: "Active", category: "in_progress" },
      { name: "Closed", category: "done" },
    ],
  };
  const inReview = { ...item, id: "jira:jira/R", source: { ...item.source, system: "jira" as const } };
  const placement = { itemId: inReview.id, boardId: jira.id, column: "In Review" };

  it("keeps one board's own columns, including two with the same category", () => {
    const config = unifiedConfigFor([jira]);
    expect(config.columns.map((c) => c.title)).toEqual(["To Do", "In Progress", "In Review", "Done"]);
    const view = buildBoard([inReview], [placement], config, { groupBy: "none" });
    expect(view.lanes[0]?.cells["In Review"]?.map((card) => card.item.id)).toEqual(["jira:jira/R"]);
    expect(view.lanes[0]?.cells["In Progress"]).toEqual([]);
    expect(view.unmapped).toEqual([]);
  });

  it("uses the three status categories for one board too, when asked", () => {
    const config = unifiedConfigFor([jira], { statusColumns: true });
    expect(config.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    const view = buildBoard([inReview], [placement], config, { groupBy: "none" });
    expect(view.lanes[0]?.cells.in_progress?.map((card) => card.item.id)).toEqual(["jira:jira/R"]);
  });

  it("uses the three status categories for several boards", () => {
    const config = unifiedConfigFor([jira, ado]);
    expect(config.columns.map((c) => c.title)).toEqual(["To do", "In progress", "Done"]);
    const view = buildBoard([inReview], [placement], config, { groupBy: "none" });
    expect(view.lanes[0]?.cells.in_progress?.map((card) => card.placement.column)).toEqual(["In Review"]);
  });

  it("shows a column the board no longer has as unmapped instead of losing the card", () => {
    const view = buildBoard([inReview], [{ ...placement, column: "Gone" }], unifiedConfigFor([jira]), { groupBy: "none" });
    expect(view.unmapped.map((entry) => entry.item.id)).toEqual(["jira:jira/R"]);
  });

});

describe("itemChanges", () => {
  const before: WorkItem = {
    ...item,
    title: "Old",
    description: "Old text",
    priority: 2,
    assignee: { id: "a", name: "Ann" },
    labels: ["x"],
    estimate: { points: 3 },
    source: { ...item.source, state: "To Do" },
  };

  it("says nothing when nothing changed", () => {
    expect(itemChanges(before, before)).toEqual([]);
  });

  it("names a changed planning date in the tool's own word", () => {
    const { startDate: _startDate, ...undated } = before;
    const jira: WorkItem = { ...undated, endDate: "2026-03-27", source: { ...before.source, system: "jira" } };
    expect(itemChanges(jira, { ...jira, startDate: "2026-01-12", endDate: "2026-04-03" })).toEqual([
      { label: "Start date", to: "2026-01-12" },
      { label: "Due date", from: "2026-03-27", to: "2026-04-03" },
    ]);
    const ado: WorkItem = { ...jira, source: { ...jira.source, system: "azure-devops" } };
    const { endDate: _endDate, ...cleared } = ado;
    expect(itemChanges(ado, cleared)).toEqual([{ label: "Target date", from: "2026-03-27" }]);
  });

  it("names each changed field with both values, in plain words", () => {
    const after: WorkItem = {
      ...before,
      title: "New",
      priority: 1,
      labels: ["x", "y"],
      estimate: { points: 5 },
      source: { ...before.source, state: "Done" },
    };
    expect(itemChanges(before, after)).toEqual([
      { label: "Title", from: "Old", to: "New" },
      { label: "State", from: "To Do", to: "Done" },
      { label: "Priority", from: "High", to: "Critical" },
      { label: "Points", from: "3", to: "5" },
      { label: "Labels", from: "x", to: "x, y" },
    ]);
  });

  it("shows a value going away", () => {
    const { assignee: _assignee, ...unassigned } = before;
    expect(itemChanges(before, unassigned)).toEqual([{ label: "Assignee", from: "Ann" }]);
  });

  it("notes a changed description without repeating it", () => {
    expect(itemChanges(before, { ...before, description: "New text" })).toEqual([{ label: "Description" }]);
  });

  describe("the tool's own fields (PLAN.md M35)", () => {
    const labels = new Map([
      ["jira:jira/customfield_10050", { name: "Team", longText: false }],
      ["jira:jira/customfield_10052", { name: "Acceptance notes", longText: true }],
      ["jira:jira/components", { name: "Components", longText: false }],
    ]);
    const owned: WorkItem = { ...before, fields: { "jira:jira/customfield_10050": { id: "1", name: "Kassa" }, "jira:jira/customfield_10052": "Old notes", "jira:jira/components": [{ id: "7", name: "Checkout" }] } };

    it("names each by its name in the catalog, with both values in words", () => {
      const after: WorkItem = {
        ...owned,
        fields: { "jira:jira/customfield_10050": { id: "2", name: "Platform" }, "jira:jira/customfield_10052": "New notes", "jira:jira/components": [{ id: "7", name: "Checkout" }, { id: "8", name: "Catalog" }], "jira:jira/customfield_10070": true },
      };
      expect(itemChanges(owned, after, labels)).toEqual([
        { label: "Team", from: "Kassa", to: "Platform" },
        { label: "Acceptance notes" },
        { label: "Components", from: "Checkout", to: "Checkout, Catalog" },
        // Gone from the catalog: by its key, as the Memories page lists it (choice 5).
        { label: "jira:jira/customfield_10070", to: "Yes" },
      ]);
    });

    it("shows a value going away, and says nothing for a version stored before the fields were read", () => {
      expect(itemChanges(owned, { ...owned, fields: {} }, labels)).toEqual([
        { label: "Team", from: "Kassa" },
        { label: "Acceptance notes" },
        { label: "Components", from: "Checkout" },
      ]);
      expect(itemChanges(before, owned, labels)).toEqual([]);
    });
  });
});

describe("searching by id", () => {
  it("reads an id out of what was typed", () => {
    expect(externalIdInText("SHOP-14")).toBe("shop-14");
    expect(externalIdInText(" #1207 ")).toBe("1207");
    expect(externalIdInText("Acme/Shop#12")).toBe("acme/shop#12");
    expect(externalIdInText("acme/shop")).toBeUndefined();
    expect(externalIdInText("two words")).toBeUndefined();
    expect(externalIdInText("checkout")).toBeUndefined();
    expect(externalIdInText("#")).toBeUndefined();
  });

  it("matches a drafted item by its id as well as its words", () => {
    const shop = { ...item, title: "Something else", description: "", source: { ...item.source, externalId: "SHOP-14" } };
    expect(matchesQuery(shop, compileQuery({ text: "shop-14" }))).toBe(true);
    expect(matchesQuery(shop, compileQuery({ text: "something" }))).toBe(true);
    expect(matchesQuery(shop, compileQuery({ text: "shop-15" }))).toBe(false);
  });
});

describe("duplicate pairs by id", () => {
  const [a, b] = [sampleItems[0]!, sampleItems[1]!];
  const candidate = { id: "x", a, b, score: 0.8, reasons: ["why"], status: "suggested" as const };
  // The api sends a pair by its items' ids.
  const ref = { id: "x", aId: a.id, bId: b.id, score: 0.8, reasons: ["why"], status: "suggested" as const };

  it("goes there and back", () => {
    expect(hydrateCandidates([ref], [a, b])).toEqual([candidate]);
  });

  it("drops a pair when one of its items isn't in the list", () => {
    expect(hydrateCandidates([ref], [a])).toEqual([]);
  });
});
