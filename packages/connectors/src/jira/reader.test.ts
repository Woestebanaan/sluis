import type { ItemPage, SyncedItem } from "@planner/core";
import { beforeAll, describe, expect, it } from "vitest";
import { createReplayFetch, loadFixtureFile } from "../fixtures";
import type { FetchLike } from "../http";
import type { OwnFields } from "../own-fields";
import type { ToolReader } from "../reader";
import { mappingSection } from "../config";
import { loadFixtureMapping } from "../readers";
import { jiraTimestamp, kindOf } from "./map";
import { createJiraReader } from "./reader";

const BASE = "https://example.atlassian.net";
const fixtureMapping = loadFixtureMapping();
const mapping = { ...fixtureMapping, jira: mappingSection(fixtureMapping, "jira") };
const fixture = loadFixtureFile("jira.json");
const NOW = new Date("2026-11-06T10:00:00.000Z");

function setup(overrides: { boards?: number[]; baseUrl?: string; fetch?: FetchLike; doneDays?: number; ownFields?: OwnFields } = {}) {
  const sent: { url: string; method: string; body: { jql?: string; fields?: string[]; maxResults?: number; nextPageToken?: string } }[] = [];
  const replay = createReplayFetch(fixture.exchanges, overrides.baseUrl ?? BASE);
  const fetch: FetchLike = (url, init) => {
    sent.push({
      url,
      method: init.method ?? "GET",
      body: typeof init.body === "string" ? (JSON.parse(init.body) as (typeof sent)[number]["body"]) : {},
    });
    return (overrides.fetch ?? replay)(url, init);
  };
  const reader = createJiraReader({
    baseUrl: overrides.baseUrl ?? BASE,
    email: "me@example.com",
    token: "not-a-token",
    projects: ["SHOP"],
    ...(overrides.doneDays === undefined ? {} : { doneDays: overrides.doneDays }),
    ...(overrides.ownFields ? { ownFields: overrides.ownFields } : {}),
    mapping: mapping.jira,
    boards: overrides.boards ?? [42],
    fetch,
    sleep: async () => {},
    now: () => NOW,
  });
  return { reader, sent };
}

async function collect(reader: ToolReader, since: Date | null): Promise<ItemPage[]> {
  const pages: ItemPage[] = [];
  for await (const page of reader.readItems("SHOP", since)) pages.push(page);
  return pages;
}

describe("reading all issues", () => {
  let pages: ItemPage[];
  let byKey: Map<string, SyncedItem>;
  let sent: ReturnType<typeof setup>["sent"];

  beforeAll(async () => {
    const context = setup();
    sent = context.sent;
    pages = await collect(context.reader, null);
    byKey = new Map(pages.flatMap((page) => page.items).map((item) => [item.workItem.source.externalId, item]));
  });

  const item = (key: string) => {
    const found = byKey.get(key);
    if (!found) throw new Error(`${key} wasn't read`);
    return found;
  };

  it("follows nextPageToken until there are no more pages", () => {
    expect(pages).toHaveLength(2);
    expect([...byKey.keys()]).toEqual(["SHOP-1", "SHOP-14", "SHOP-15", "SHOP-16", "SHOP-23"]);
    const searches = sent.filter((request) => request.url.endsWith("/search/jql"));
    expect(searches.map((request) => request.body.nextPageToken)).toEqual([undefined, "page-2"]);
  });

  it("orders by updated, so a change during paging comes later instead of being missed", () => {
    expect(sent.find((request) => request.url.endsWith("/search/jql"))?.body.jql).toBe('project = "SHOP" ORDER BY updated ASC');
  });

  it("asks for every field it maps, including the ones from the mapping", () => {
    const fields = sent.find((request) => request.url.endsWith("/search/jql"))?.body.fields;
    expect(fields).toEqual(
      expect.arrayContaining(["summary", "description", "status", "issuetype", "parent", "assignee", "priority", "labels", "created", "updated", "issuelinks", "project", "timeestimate", "customfield_10016", "customfield_10020", "customfield_10019", "duedate", "customfield_10015"]),
    );
  });

  it("maps the common fields", () => {
    const { workItem } = item("SHOP-14");
    expect(workItem).toMatchObject({
      id: "jira:SHOP-14",
      kind: "story",
      title: "Show expected delivery date in the cart",
      description: "Customers want to know when it arrives.",
      status: "todo",
      parentId: "jira:SHOP-1",
      priority: 3,
      estimate: { points: 5, remainingHours: 2 },
      startDate: "2026-11-09",
      endDate: "2026-11-20",
      labels: [],
      source: {
        system: "jira",
        project: "SHOP",
        externalId: "SHOP-14",
        url: "https://example.atlassian.net/browse/SHOP-14",
        type: "Story",
        state: "To Do",
      },
    });
    expect(workItem.rank).toBe("0|i00008:");
  });

  it("converts timestamps to UTC, and uses updated as the revision", () => {
    const { workItem } = item("SHOP-14");
    expect(workItem.createdAt).toBe("2026-09-02T07:00:00.000Z");
    expect(workItem.updatedAt).toBe("2026-11-02T09:00:00.000Z");
    expect(workItem.source.revision).toBe(workItem.updatedAt);
  });

  it("converts the description from ADF to Markdown", () => {
    expect(item("SHOP-1").workItem.description).toBe(
      "## Goal\n\nMake checkout **faster**, see [the brief](https://example.com/brief).\n\n- One page\n- Stored cards",
    );
  });

  it("maps kinds from the hierarchy level, with overrides by name", () => {
    expect(item("SHOP-1").workItem.kind).toBe("epic");
    expect(item("SHOP-14").workItem.kind).toBe("story");
    expect(item("SHOP-15").workItem.kind).toBe("bug");
    expect(item("SHOP-16").workItem.kind).toBe("task");
  });

  it("maps the status category, not the status name", () => {
    expect(item("SHOP-1").workItem).toMatchObject({ status: "in_progress", source: { state: "In Progress" } });
    expect(item("SHOP-15").workItem).toMatchObject({ status: "done", source: { state: "Done" } });
    expect(item("SHOP-16").workItem).toMatchObject({ status: "in_progress", source: { state: "In Review" } });
    expect(item("SHOP-23").workItem).toMatchObject({ status: "todo", source: { state: "Waiting" } });
  });

  it("uses the lowercased email as the person's id", () => {
    const { workItem, people } = item("SHOP-1");
    expect(workItem.assignee).toEqual({ id: "sanne@example.com", name: "Sanne de Vries", email: "sanne@example.com" });
    expect(people).toEqual([{ id: "sanne@example.com", name: "Sanne de Vries", jiraAccountId: "5b10a2844c20165700ede21g" }]);
  });

  it("falls back to the account id when Jira hides the email", () => {
    const { workItem, people } = item("SHOP-14");
    expect(workItem.assignee).toEqual({ id: "jira-account:70121:hidden-email", name: "Daan Bakker" });
    expect(people[0]?.jiraAccountId).toBe("70121:hidden-email");
  });

  it("handles missing optional fields", () => {
    const { workItem, people, relations, sprints } = item("SHOP-16");
    expect(workItem).not.toHaveProperty("description");
    expect(workItem).not.toHaveProperty("assignee");
    expect(workItem).not.toHaveProperty("priority");
    expect(workItem).not.toHaveProperty("estimate");
    expect(workItem).not.toHaveProperty("sprint");
    expect(workItem.labels).toEqual([]);
    expect([people, relations, sprints]).toEqual([[], [], []]);
  });

  it("drops an empty description and an unknown priority name", () => {
    const { workItem } = item("SHOP-23");
    expect(workItem).not.toHaveProperty("description");
    expect(workItem).not.toHaveProperty("priority");
  });

  it("picks the active sprint, and reports every sprint it sees", () => {
    const { workItem, sprints } = item("SHOP-14");
    expect(workItem.sprint).toEqual({ id: "jira:37", name: "Sprint 37" });
    expect(sprints.map((sprint) => sprint.id)).toEqual(["jira:36", "jira:37", "jira:38"]);
    expect(sprints[1]).toMatchObject({ state: "active", start: "2026-10-15T08:00:00.000Z" });
  });

  it("picks the latest closed sprint when no other is left", () => {
    expect(item("SHOP-15").workItem.sprint).toEqual({ id: "jira:36", name: "Sprint 36" });
  });

  describe("links", () => {
    it("reads an outward link as this issue doing the verb", () => {
      expect(item("SHOP-14").relations).toContainEqual({
        from: "jira:SHOP-14",
        to: "jira:SHOP-15",
        type: "blocks",
        source: { system: "jira", rawType: "Blocks", linkId: "20001" },
      });
    });

    it("reads an inward link as the other issue doing the verb", () => {
      expect(item("SHOP-15").relations).toEqual([
        {
          from: "jira:SHOP-14",
          to: "jira:SHOP-15",
          type: "blocks",
          source: { system: "jira", rawType: "Blocks", linkId: "20001" },
        },
      ]);
    });

    it("gives the same link the same ends from both sides", () => {
      const key = (r: SyncedItem["relations"][number]) => `${r.from}|${r.type}|${r.to}`;
      const fromLeft = item("SHOP-14").relations.map(key);
      const fromRight = item("SHOP-23").relations.map(key);
      expect(fromLeft).toContain("jira:SHOP-14|relates|jira:SHOP-23");
      expect(fromRight).toContain("jira:SHOP-14|relates|jira:SHOP-23");
    });

    it("keeps links to projects we don't read", () => {
      expect(item("SHOP-14").relations).toContainEqual(expect.objectContaining({ from: "jira:SHOP-14", to: "jira:OTHER-5", type: "clones" }));
    });

    it("maps types we don't model to relates, keeping the raw name", () => {
      expect(item("SHOP-14").relations).toContainEqual(
        expect.objectContaining({ type: "relates", source: { system: "jira", rawType: "Dependent", linkId: "20004" } }),
      );
    });
  });

  it("keeps the raw response for fields we don't map yet", () => {
    expect((item("SHOP-1").raw as { fields: { status: { id: string } } }).fields.status.id).toBe("3");
  });
});

describe("leaving out issues finished long ago (SYNC_DONE_DAYS)", () => {
  // Answers every search with no issues: this is about what's asked.
  const replay = createReplayFetch(fixture.exchanges, BASE);
  const noIssues: FetchLike = (url, init) => (url.endsWith("/search/jql") ? Promise.resolve(new Response(JSON.stringify({ issues: [], isLast: true }))) : replay(url, init));
  const window = '(statusCategory != Done OR statusCategoryChangedDate >= "-90d")';

  it("asks only for issues that aren't done, or got done in the window, in full reads, polls and counts", async () => {
    const { reader, sent } = setup({ doneDays: 90, fetch: noIssues });
    expect(reader.doneDays).toBe(90);
    await collect(reader, null);
    await collect(reader, new Date(NOW.getTime() - 5 * 60_000));
    await reader.countByType("SHOP");
    const jqls = sent.filter((request) => request.url.endsWith("/search/jql")).map((request) => request.body.jql);
    expect(jqls).toEqual([`project = "SHOP" AND ${window} ORDER BY updated ASC`, `project = "SHOP" AND ${window} AND updated >= "-5m" ORDER BY updated ASC`, `project = "SHOP" AND ${window}`]);
  });

  it("reads every issue without it", async () => {
    const { reader } = setup();
    expect(reader.doneDays).toBeUndefined();
  });
});

describe("reading changes", () => {
  it("asks for a relative time, so the token owner's time zone can't shift the window", async () => {
    const { reader, sent } = setup();
    await collect(reader, new Date(NOW.getTime() - 125 * 60_000));
    const { jql } = sent.find((request) => request.url.endsWith("/search/jql"))?.body ?? {};
    expect(jql).toBe('project = "SHOP" AND updated >= "-125m" ORDER BY updated ASC');
  });

  it("rounds a partial minute up, so the window never comes up short", async () => {
    const { reader, sent } = setup();
    await collect(reader, new Date(NOW.getTime() - 90_500));
    expect(sent.find((request) => request.url.endsWith("/search/jql"))?.body.jql).toContain('"-2m"');
  });

  it("never asks for less than a minute", async () => {
    const { reader, sent } = setup();
    await collect(reader, new Date(NOW.getTime() + 60_000));
    expect(sent.find((request) => request.url.endsWith("/search/jql"))?.body.jql).toContain('"-1m"');
  });

  it("returns only what changed", async () => {
    const { reader } = setup();
    const pages = await collect(reader, new Date(NOW.getTime() - 60_000));
    expect(pages.flatMap((page) => page.items).map((item) => item.workItem.title)).toEqual(["Add delivery date to the cart API (renamed)"]);
  });
});

describe("an issue it can't read", () => {
  it("skips that issue and keeps the rest of the page", async () => {
    const page = {
      issues: [
        { id: "1", key: "SHOP-1", fields: { summary: "private customer text" } },
        fixture.exchanges.find((e) => e.request.path.endsWith("/SHOP-16"))?.response.body,
      ],
    };
    const fetch: FetchLike = async (url) =>
      url.endsWith("/serverInfo") ? new Response(JSON.stringify({ baseUrl: BASE })) : new Response(JSON.stringify(page));
    const { reader } = setup({ fetch });
    const [first] = await collect(reader, null);
    expect(first?.items.map((item) => item.workItem.id)).toEqual(["jira:SHOP-16"]);
    expect(first?.skipped).toEqual([
      { externalId: "SHOP-1", itemId: "jira:SHOP-1", reason: expect.stringContaining("fields.status") },
    ]);
    expect(first?.skipped[0]?.reason).not.toContain("private customer text");
  });

  it("explains a sprint field that holds something else", async () => {
    const issue = {
      id: "1",
      key: "SHOP-2",
      fields: {
        summary: "x",
        status: { id: "1", name: "To Do", statusCategory: { key: "new" } },
        issuetype: { name: "Story" },
        project: { key: "SHOP" },
        created: "2026-09-04T09:00:00.000+0200",
        updated: "2026-11-04T10:00:00.000+0100",
        customfield_10020: "not sprints",
      },
    };
    const fetch: FetchLike = async (url) =>
      url.endsWith("/serverInfo") ? new Response(JSON.stringify({ baseUrl: BASE })) : new Response(JSON.stringify({ issues: [issue] }));
    const { reader } = setup({ fetch });
    const [first] = await collect(reader, null);
    expect(first?.skipped[0]?.reason).toContain("Pick Jira's sprint field on Settings, under Mapping.");
  });
});

describe("reading one issue", () => {
  it("returns the issue", async () => {
    const { reader } = setup();
    const item = await reader.readItem("SHOP-16");
    expect(item?.workItem.id).toBe("jira:SHOP-16");
  });

  it("gives null when it no longer exists", async () => {
    const { reader } = setup();
    await expect(reader.readItem("SHOP-99")).resolves.toBeNull();
  });

  it("gives null when it moved to a project we don't read", async () => {
    const { reader } = setup();
    await expect(reader.readItem("SHOP-77")).resolves.toBeNull();
  });
});

describe("issue links through the API gateway", () => {
  it("builds browse links from the site address, not the gateway", async () => {
    const gateway = "https://api.atlassian.com/ex/jira/a436116f-02ce-4520-8fbb-7301462a1674";
    const { reader, sent } = setup({ baseUrl: gateway });
    const item = await reader.readItem("SHOP-16");
    expect(sent[0]?.url.startsWith(gateway)).toBe(true);
    expect(item?.workItem.source.url).toBe("https://example.atlassian.net/browse/SHOP-16");
  });
});

describe("the catalog", () => {
  it("reads types with their kinds and workflow states", async () => {
    const { reader } = setup();
    const { types, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(types.map((type) => [type.name, type.kind])).toEqual([
      ["Epic", "epic"],
      ["Story", "story"],
      ["Bug", "bug"],
      ["Sub-task", "task"],
    ]);
    expect(types.find((type) => type.name === "Story")?.states).toContainEqual({ name: "In Review", category: "in_progress" });
  });

  it("reads board columns with status ids and a category", async () => {
    const { reader } = setup();
    const { boards } = await reader.readCatalog();
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ id: "jira:42", source: "jira", name: "SHOP board" });
    expect(boards[0]?.config).toEqual(expect.objectContaining({ tool: "jira", type: "scrum", projects: ["SHOP"] }));
    // A link to the board on the site Jira reports, with its project so Jira shows the board's sidebar.
    expect(boards[0]?.config.url).toBe(`${BASE}/secure/RapidBoard.jspa?rapidView=42&projectKey=SHOP`);
    expect(boards[0]?.config).not.toHaveProperty("lanes");
    expect(boards[0]?.config.columns).toEqual([
      { name: "To Do", category: "todo", statusIds: ["1"] },
      { name: "In Progress", category: "in_progress", statusIds: ["3"] },
      { name: "In Review", category: "in_progress", statusIds: ["4"] },
      { name: "Done", category: "done", statusIds: ["5"] },
      { name: "Parked", category: "in_progress", statusIds: [] },
    ]);
  });

  it("reads sprints from scrum boards", async () => {
    const { reader } = setup();
    const { sprints } = await reader.readCatalog();
    expect(sprints.map((sprint) => [sprint.id, sprint.state])).toEqual([
      ["jira:36", "closed"],
      ["jira:37", "active"],
      ["jira:38", "future"],
    ]);
  });

  it("doesn't ask a kanban board for sprints, which Jira answers with an error", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) =>
      url.endsWith("/rest/agile/1.0/board/42")
        ? new Response(JSON.stringify({ id: 42, name: "Kanban", type: "kanban", location: { projectKey: "SHOP" } }))
        : replay(url, init);
    const { reader, sent } = setup({ fetch });
    const { sprints, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(sprints).toEqual([]);
    expect(sent.some((request) => request.url.includes("/sprint"))).toBe(false);
  });

  it("reports a board it can't read, and still returns everything else", async () => {
    const { reader } = setup({ boards: [42, 404] });
    const { boards, types, errors } = await reader.readCatalog();
    expect(boards.map((board) => board.id)).toEqual(["jira:42"]);
    expect(types.length).toBeGreaterThan(0);
    expect(errors).toEqual([expect.stringContaining("Couldn't read Jira board 404")]);
  });
});

describe("a project's own fields (PLAN.md M35)", () => {
  const fieldsOf = async (reader: ToolReader, type: string) => {
    const { fields } = await reader.readCatalog();
    return (fields[0]?.fields ?? []).filter((field) => field.type === type);
  };

  it("reads each issue type's create screen, without sluis's twelve or what it keeps elsewhere", async () => {
    const { reader } = setup();
    const { fields, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(fields.map(({ source, project }) => [source, project])).toEqual([["jira", "SHOP"]]);
    expect(new Set(fields[0]?.fields.map((field) => field.type))).toEqual(new Set(["Epic", "Story", "Bug", "Sub-task"]));

    const story = (await fieldsOf(reader, "Story")).map((field) => field.id);
    expect(story).toEqual(["reporter", "customfield_10050", "components", "fixVersions", "customfield_10051", "customfield_10052", "customfield_10057", "customfield_10058"]);
    // The summary, the description, the estimate, the sprint, the start: the mapping's. Links and files: kept elsewhere.
    for (const ours of ["summary", "description", "customfield_10016", "customfield_10020", "customfield_10015", "issuelinks", "attachment", "issuetype", "project"]) expect(story).not.toContain(ours);
  });

  it("knows each field's kind, what it offers and whether sluis may draft a value for it", async () => {
    const { reader } = setup();
    const story = await fieldsOf(reader, "Story");
    const field = (id: string) => story.find((one) => one.id === id);
    expect(field("customfield_10050")).toEqual({
      source: "jira",
      project: "SHOP",
      type: "Story",
      id: "customfield_10050",
      name: "Team",
      fieldType: "oneOf",
      toolType: "option select",
      options: [
        { id: "10300", name: "Kassa" },
        { id: "10301", name: "Catalogus" },
        { id: "10302", name: "Platform" },
      ],
      writable: true,
      required: false,
    });
    expect(field("customfield_10051")).toMatchObject({ fieldType: "oneOf", options: [{ name: "Low" }, { name: "Medium" }, { name: "High" }] });
    expect(field("customfield_10052")).toMatchObject({ fieldType: "longText", options: null });
    expect(field("customfield_10057")).toMatchObject({ fieldType: "people", writable: true });
    expect(field("customfield_10058")).toMatchObject({ fieldType: "text" });
    expect(field("components")).toMatchObject({ fieldType: "severalOf", options: [{ id: "10100", name: "Checkout" }, { id: "10101", name: "Catalog" }, { id: "10102", name: "Payments" }] });
    expect(field("reporter")).toMatchObject({ fieldType: "person", required: true });

    const bug = await fieldsOf(reader, "Bug");
    expect(bug.find((one) => one.id === "customfield_10054")).toMatchObject({ name: "Severity", required: true, fieldType: "oneOf" });
    expect(bug.find((one) => one.id === "environment")).toMatchObject({ fieldType: "longText" });
    // A cascading select has no form here, so it's shown and not drafted.
    expect((await fieldsOf(reader, "Epic")).find((one) => one.id === "customfield_10059")).toMatchObject({ fieldType: "other", writable: false });
  });

  it("reads a create screen page by page", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const screen = fixture.exchanges.find((exchange) => exchange.request.path.includes("/issuetypes/10001?"))?.response.body as { fields: unknown[] };
    const fetch: FetchLike = async (url, init) => {
      if (!url.includes("/issuetypes/10001?")) return replay(url, init);
      const startAt = Number(new URL(url).searchParams.get("startAt"));
      return new Response(JSON.stringify({ fields: screen.fields.slice(startAt, startAt + 5), startAt, maxResults: 5, total: screen.fields.length }));
    };
    const { reader, sent } = setup({ fetch });
    expect((await fieldsOf(reader, "Story")).map((field) => field.id)).toContain("customfield_10058");
    expect(sent.filter((request) => request.url.includes("/issuetypes/10001?")).map((request) => new URL(request.url).searchParams.get("startAt"))).toEqual(["0", "5", "10", "15", "20"]);
  });

  it("keeps a project's fields as they were when reading them fails, and says why", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) =>
      url.includes("/createmeta/") ? new Response(JSON.stringify({ errorMessages: ["You don't have permission"] }), { status: 403 }) : replay(url, init);
    const { reader } = setup({ fetch });
    const { fields, types, errors } = await reader.readCatalog();
    expect(fields).toEqual([]);
    expect(types.length).toBe(4);
    expect(errors).toEqual([expect.stringContaining("Couldn't read the fields of Jira project SHOP")]);
  });
});

describe("a project's own fields' values (PLAN.md M35)", () => {
  /** The fixtures' own catalog, as the worker would hand it over from tool_fields. */
  const catalogOwnFields = async (): Promise<OwnFields> => {
    const { fields } = await setup().reader.readCatalog();
    return async (project) => fields.find((read) => read.project === project)?.fields ?? [];
  };

  it("asks for them with the issues and maps each by its kind", async () => {
    const { reader, sent } = setup({ ownFields: await catalogOwnFields() });
    const items = (await collect(reader, null)).flatMap((page) => page.items);
    expect(sent.find((request) => request.url.endsWith("/search/jql"))?.body.fields).toEqual(expect.arrayContaining(["summary", "customfield_10050", "components", "customfield_10057"]));

    const story = items.find((item) => item.workItem.id === "jira:SHOP-14")?.workItem;
    expect(story?.fields).toEqual({
      "jira:customfield_10050": { id: "10300", name: "Kassa" },
      "jira:customfield_10051": { id: "10312", name: "High" },
      "jira:customfield_10058": "https://example.com/designs/delivery-date",
      "jira:customfield_10057": [{ id: "priya@example.com", name: "Priya Shah" }],
      "jira:components": [{ id: "10100", name: "Checkout" }],
    });
    const bug = items.find((item) => item.workItem.id === "jira:SHOP-15")?.workItem;
    expect(bug?.fields).toEqual({ "jira:customfield_10054": { id: "10341", name: "Major" }, "jira:environment": "Safari 18 on a Mac" });
    // An issue whose type has fields, none with a value: an empty dictionary, not a missing one.
    expect(items.find((item) => item.workItem.id === "jira:SHOP-1")?.workItem.fields).toEqual({});
  });

  it("asks for them when it reads one issue, by its key's project", async () => {
    const { reader, sent } = setup({ ownFields: await catalogOwnFields() });
    await reader.readItem("SHOP-16");
    expect(decodeURIComponent(sent.find((request) => request.url.includes("/issue/SHOP-16"))?.url ?? "")).toContain("customfield_10050");
  });

  it("reads no values for a project whose fields weren't read yet, and leaves the item without them", async () => {
    const { reader, sent } = setup({ ownFields: async () => [] });
    const items = (await collect(reader, null)).flatMap((page) => page.items);
    expect(items.every((item) => item.workItem.fields === undefined)).toBe(true);
    expect(sent.find((request) => request.url.endsWith("/search/jql"))?.body.fields).not.toContain("customfield_10050");
  });
});

describe("the simple boards of team-managed projects", () => {
  const replay = createReplayFetch(fixture.exchanges, BASE);
  const asSimpleBoard =
    (sprintAnswer: () => Response): FetchLike =>
    async (url, init) => {
      if (url.endsWith("/rest/agile/1.0/board/42")) {
        return new Response(JSON.stringify({ id: 42, name: "Team board", type: "simple", location: { projectKey: "SHOP" } }));
      }
      return url.includes("/sprint") ? sprintAnswer() : replay(url, init);
    };

  it("reads sprints, which these boards can have", async () => {
    const answer = () => new Response(JSON.stringify({ isLast: true, values: [{ id: 2, name: "Sprint 0", state: "active" }] }));
    const { reader } = setup({ fetch: asSimpleBoard(answer) });
    const { sprints, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(sprints).toContainEqual({ id: "jira:2", source: "jira", name: "Sprint 0", state: "active" });
  });

  it("treats Jira's 400 as no sprints, for a board with sprints switched off", async () => {
    const answer = () => new Response(JSON.stringify({ errorMessages: ["The board does not support sprints"] }), { status: 400 });
    const { reader } = setup({ fetch: asSimpleBoard(answer) });
    const { sprints, boards, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(sprints).toEqual([]);
    expect(boards).toHaveLength(1);
  });

  it("still reports other failures", async () => {
    const answer = () => new Response(JSON.stringify({ message: "Unauthorized; scope does not match" }), { status: 401 });
    const { reader } = setup({ fetch: asSimpleBoard(answer) });
    const { boards, boardsComplete, errors } = await reader.readCatalog();
    expect(boards).toEqual([]);
    expect(boardsComplete).toBe(false);
    expect(errors[0]).toContain("missing a scope");
  });
});

describe("a project's name where the connection wants its key", () => {
  const replay = createReplayFetch(fixture.exchanges, BASE);
  const reader = (projects: string[], overrides: { fetch?: FetchLike } = {}) =>
    createJiraReader({
      baseUrl: BASE,
      email: "me@example.com",
      token: "not-a-token",
      projects,
      mapping: mapping.jira,
      boards: [],
      fetch: overrides.fetch ?? replay,
      sleep: async () => {},
      now: () => NOW,
    });

  it("stops the read instead of storing items under the wrong project, because JQL matches names too", async () => {
    const page = { issues: [fixture.exchanges.find((e) => e.request.path.endsWith("/SHOP-16"))?.response.body] };
    const fetch: FetchLike = async (url, init) => (url.endsWith("/search/jql") ? new Response(JSON.stringify(page)) : replay(url, init));
    const read = async () => {
      for await (const _ of reader(["Webshop"], { fetch }).readItems("Webshop", null)) void _;
    };
    await expect(read()).rejects.toThrow('The Jira connection names the project "Webshop", but Jira calls that project SHOP. Use the key, SHOP, in Settings, under Connections.');
  });

  it("makes sync:check name the key, without noise from the failing reads", async () => {
    const { checks } = await reader(["Webshop"]).discover();
    const about = checks.filter((check) => check.label.includes("Webshop"));
    expect(about).toEqual([{ label: "Project Webshop", ok: false, detail: expect.stringContaining("Use SHOP in Settings, under Connections.") }]);
  });

  it("recognizes a key in the wrong case", async () => {
    const { checks } = await reader(["shop"]).discover();
    expect(checks.find((check) => check.label === "Project shop")?.detail).toContain("Use SHOP in Settings, under Connections.");
  });

  it("lists what the token can see when nothing matches", async () => {
    const { checks } = await reader(["NOPE"]).discover();
    expect(checks.find((check) => check.label === "Project NOPE")?.detail).toBe('No project has this key. This token can see: SHOP ("Webshop").');
  });

  it("still works when the token can't list projects", async () => {
    const fetch: FetchLike = async (url, init) =>
      url.includes("/project/search") ? new Response(JSON.stringify({ message: "Unauthorized; scope does not match" }), { status: 401 }) : replay(url, init);
    const { checks } = await reader(["SHOP"], { fetch }).discover();
    expect(checks.filter((check) => !check.ok)).toEqual([]);
  });
});

describe("counting", () => {
  it("counts issues per type", async () => {
    const { reader, sent } = setup();
    await expect(reader.countByType("SHOP")).resolves.toEqual({ Epic: 1, Story: 2, Bug: 1, "Sub-task": 1 });
    expect(sent.at(-1)?.body.fields).toEqual(["issuetype"]);
  });
});

describe("discover", () => {
  it("checks access and suggests the values the mapping needs", async () => {
    const { reader } = setup();
    const { checks, mappingHints } = await reader.discover();
    expect(checks.filter((check) => !check.ok)).toEqual([]);
    const text = mappingHints.join("\n");
    expect(text).toContain('storyPointsField: customfield_10016   # "Story point estimate"');
    expect(text).toContain('# Also found: customfield_10028 ("Story Points")');
    expect(text).toContain("sprintField: customfield_10020");
    expect(text).toContain("rankField: customfield_10019");
    // The timeline's date picker, not Plans' "Target start".
    expect(text).toContain('startDateField: customfield_10015   # "Start date"');
    expect(text).not.toContain("customfield_10022");
    expect(text).toContain('# 43: "SHOP support" (kanban, SHOP)');
  });

  it("says how many fields of its own a project has", async () => {
    const { reader } = setup();
    const { checks } = await reader.discover();
    expect(checks).toContainEqual(expect.objectContaining({ label: "Read the fields of SHOP", ok: true, detail: "12 fields of its own on 4 issue types" }));
  });

  it("leaves the fields out when only the mapping's values are wanted, which the full sync looks for after reading them", async () => {
    const { reader, sent } = setup();
    const { checks } = await reader.discover({ mappingOnly: true });
    expect(checks.map((check) => check.label)).not.toContain("Read the fields of SHOP");
    expect(sent.some((request) => request.url.includes("/createmeta/"))).toBe(false);
  });

  it("hands what it found over as values too, for the settings page and a first mapping", async () => {
    const { reader } = setup();
    const { found } = await reader.discover();
    expect(found.jira).toMatchObject({
      storyPoints: [
        { id: "customfield_10016", name: "Story point estimate" },
        { id: "customfield_10028", name: "Story Points" },
      ],
      sprint: [{ id: "customfield_10020", name: expect.any(String) }],
      rank: [{ id: "customfield_10019", name: expect.any(String) }],
      startDate: [{ id: "customfield_10015", name: "Start date" }],
    });
    expect(found.jira?.boards).toContainEqual({ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" });
    expect(found.azureDevOps).toBeUndefined();
  });

  it("reports every failing check instead of stopping at the first", async () => {
    const fetch: FetchLike = async () => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    const { reader } = setup({ fetch });
    const { checks } = await reader.discover();
    expect(checks.length).toBeGreaterThan(3);
    expect(checks.every((check) => !check.ok)).toBe(true);
    expect(checks[0]?.detail).toContain("the read token");
  });

  it("flags a field id in the mapping that doesn't exist on this site", async () => {
    const reader = createJiraReader({
      baseUrl: BASE,
      email: "me@example.com",
      token: "not-a-token",
      projects: ["SHOP"],
      mapping: { ...mapping.jira, sprintField: "customfield_99999" },
      boards: [],
      fetch: createReplayFetch(fixture.exchanges, BASE),
    });
    const { checks } = await reader.discover();
    expect(checks).toContainEqual(expect.objectContaining({ label: "Jira's sprint field in the mapping", ok: false, ofMapping: true, detail: expect.stringContaining("Settings, under Mapping") }));
  });
});

describe("jiraTimestamp", () => {
  it("reads Jira's offset without a colon, and other forms", () => {
    expect(jiraTimestamp("2026-11-06T10:00:00.000+0100")).toBe("2026-11-06T09:00:00.000Z");
    expect(jiraTimestamp("2026-11-06T10:00:00.000-0530")).toBe("2026-11-06T15:30:00.000Z");
    expect(jiraTimestamp("2026-11-06T10:00:00.000Z")).toBe("2026-11-06T10:00:00.000Z");
    expect(jiraTimestamp("2026-11-06T10:00:00.000+01:00")).toBe("2026-11-06T09:00:00.000Z");
  });
  it("throws on something that isn't a date", () => {
    expect(() => jiraTimestamp("soon")).toThrow("isn't a date");
  });
});

describe("kindOf", () => {
  it("treats levels above epic as epics, and overrides win", () => {
    expect(kindOf({ name: "Initiative", hierarchyLevel: 2 }, mapping.jira)).toBe("epic");
    expect(kindOf({ name: "Bug", hierarchyLevel: 0 }, mapping.jira)).toBe("bug");
    expect(kindOf({ name: "Spike" }, mapping.jira)).toBe("story");
    expect(kindOf({ name: "Theme", hierarchyLevel: 2 }, { ...mapping.jira, kinds: { Theme: "feature" } })).toBe("feature");
  });
});
