import type { ItemPage, SyncedItem } from "@planner/core";
import { beforeAll, describe, expect, it } from "vitest";
import { createReplayFetch, loadFixtureFile } from "../fixtures";
import type { FetchLike } from "../http";
import type { OwnFields } from "../own-fields";
import type { ToolReader } from "../reader";
import { mappingSection } from "../config";
import { FIXTURE_MAPPING } from "../readers";
import { htmlToMarkdown } from "./html";
import { mapWorkItem, rankString } from "./map";
import { adoBoardId, columnCategory, createAdoReader } from "./reader";

const BASE = "https://dev.azure.com/example";
const mapping = { ...FIXTURE_MAPPING, azureDevOps: mappingSection(FIXTURE_MAPPING, "azureDevOps") };
const fixture = loadFixtureFile("azure-devops.json");

function setup(
  overrides: { fetch?: FetchLike; queryLimit?: number; resolvedStatus?: "in_progress" | "done"; boards?: typeof mapping.azureDevOps.boards; doneDays?: number; ownFields?: OwnFields } = {},
) {
  const sent: { url: string; method: string; authorization: string; body: { query?: string; ids?: number[]; $expand?: string; errorPolicy?: string } }[] = [];
  const replay = createReplayFetch(fixture.exchanges, BASE);
  const fetch: FetchLike = (url, init) => {
    sent.push({
      url,
      method: init.method ?? "GET",
      authorization: (init.headers as Record<string, string>).authorization ?? "",
      body: typeof init.body === "string" ? (JSON.parse(init.body) as (typeof sent)[number]["body"]) : {},
    });
    return (overrides.fetch ?? replay)(url, init);
  };
  const reader = createAdoReader({ connection: "azureDevOps",
    org: "example",
    pat: "not-a-token",
    projects: ["Phoenix"],
    mapping: {
      ...mapping.azureDevOps,
      ...(overrides.resolvedStatus ? { resolvedStatus: overrides.resolvedStatus } : {}),
      ...(overrides.boards ? { boards: overrides.boards } : {}),
    },
    fetch,
    sleep: async () => {},
    ...(overrides.ownFields ? { ownFields: overrides.ownFields } : {}),
    ...(overrides.queryLimit ? { queryLimit: overrides.queryLimit } : {}),
    ...(overrides.doneDays === undefined ? {} : { doneDays: overrides.doneDays }),
  });
  return { reader, sent, replay };
}

async function collect(reader: ToolReader, since: Date | null): Promise<ItemPage[]> {
  const pages: ItemPage[] = [];
  for await (const page of reader.readItems("Phoenix", since)) pages.push(page);
  return pages;
}

describe("reading all work items", () => {
  let pages: ItemPage[];
  let byId: Map<string, SyncedItem>;
  let sent: ReturnType<typeof setup>["sent"];

  beforeAll(async () => {
    const context = setup();
    sent = context.sent;
    pages = await collect(context.reader, null);
    byId = new Map(pages.flatMap((page) => page.items).map((item) => [item.workItem.source.externalId, item]));
  });

  const item = (id: string) => {
    const found = byId.get(id);
    if (!found) throw new Error(`${id} wasn't read`);
    return found;
  };

  it("authenticates with an empty username and the PAT, as Microsoft documents", () => {
    expect(sent[0]?.authorization).toBe(`Basic ${Buffer.from(":not-a-token").toString("base64")}`);
  });

  it("asks WIQL for time precision, without which it compares dates by day", () => {
    const query = sent.find((request) => request.url.includes("/wiql"));
    expect(query?.url).toContain("timePrecision=true");
    expect(query?.body.query).toContain("[System.TeamProject] = @project");
  });

  it("asks for relations and tolerates items deleted since the query", () => {
    const batch = sent.find((request) => request.url.includes("workitemsbatch"));
    expect(batch?.body).toMatchObject({ $expand: "relations", errorPolicy: "omit" });
  });

  it("maps what it can, and doesn't fail on the null a deleted item leaves", () => {
    expect([...byId.keys()].sort()).toEqual(["101", "1207", "1208", "1300", "1301", "1402"]);
    expect(pages[0]?.skipped).toEqual([]);
  });

  it("counts types we don't sync separately from errors", () => {
    expect(pages[0]?.ignored).toBe(1);
    expect(byId.has("1400")).toBe(false);
  });

  it("reports when the query ran", () => {
    expect(pages[0]?.asOf).toBe("2026-11-06T08:00:00.000Z");
  });

  it("maps the common fields", () => {
    const { workItem } = item("1207");
    expect(workItem).toMatchObject({
      id: "ado:azureDevOps/1207",
      kind: "story",
      title: "Show expected delivery date in the cart",
      status: "in_progress",
      parentId: "ado:azureDevOps/101",
      priority: 1,
      labels: ["checkout", "q4"],
      estimate: { points: 5, remainingHours: 3.5 },
      // Midnight in Amsterdam, stored in UTC: the day after the one the text starts with, winter and summer.
      startDate: "2026-11-01",
      // The Target Date, though the item has a Due Date too.
      endDate: "2026-07-15",
      sprint: { id: "ado:azureDevOps/Phoenix\\Sprint 12", name: "Sprint 12" },
      createdAt: "2026-09-02T07:00:00.000Z",
      updatedAt: "2026-11-02T09:00:00.000Z",
      source: {
        system: "azure-devops",
        project: "Phoenix",
        externalId: "1207",
        url: "https://dev.azure.com/example/Phoenix/_workitems/edit/1207",
        type: "User Story",
        state: "Active",
        revision: "7",
      },
    });
  });

  it("converts the description from HTML to Markdown", () => {
    const { description } = item("1207").workItem;
    expect(description).toContain("## Goal");
    expect(description).toContain("Customers want to **know** when it arrives, says @Priya Shah.");
    expect(description).toMatch(/- +In the cart/);
    expect(description).toContain("| Carrier | Days |\n| --- | --- |\n| PostNL | 2 |");
  });

  it("reads a bug's text from Repro Steps", () => {
    expect(item("1208").workItem.description).toBe("Order on a *Sunday*.");
  });

  it("leaves a description saved as Markdown alone", () => {
    expect(item("1402").workItem.description).toBe("## Already **Markdown**\n\n<not a tag>");
  });

  it("treats an empty description as no description", () => {
    expect(item("1300").workItem).not.toHaveProperty("description");
  });

  it("maps kinds from the type's category", () => {
    expect(item("101").workItem.kind).toBe("feature");
    expect(item("1207").workItem.kind).toBe("story");
    expect(item("1208").workItem.kind).toBe("bug");
    expect(item("1300").workItem.kind).toBe("task");
  });

  it("maps states through their category", () => {
    expect(item("101").workItem.status).toBe("in_progress");
    expect(item("1208").workItem.status).toBe("in_progress");
    expect(item("1300").workItem.status).toBe("done");
    expect(item("1301").workItem.status).toBe("removed");
    expect(item("1402").workItem.status).toBe("todo");
  });

  it("uses the lowercased email as the person's id", () => {
    const { workItem, people } = item("1207");
    expect(workItem.assignee).toEqual({ id: "sanne@example.com", name: "Sanne de Vries", email: "sanne@example.com" });
    expect(people).toEqual([{ id: "sanne@example.com", name: "Sanne de Vries", adoUniqueName: "SANNE@example.com" }]);
  });

  it("says who made the last change, by the same id, without adding them to the people", () => {
    expect(item("1207").changedBy).toEqual({ id: "priya@example.com", name: "Priya Shah" });
    expect(item("1208").changedBy).toBeUndefined();
  });

  it("doesn't treat a uniqueName that isn't an email as one", () => {
    const { workItem } = item("1208");
    expect(workItem.assignee).toEqual({ id: "ado-user:EXAMPLE\\guest", name: "Guest User" });
  });

  it("isn't in a sprint on the project's root iteration", () => {
    expect(item("101").workItem).not.toHaveProperty("sprint");
    expect(item("101").sprints).toEqual([]);
  });

  it("keeps the rank's order when compared as text", () => {
    expect(item("1207").workItem.rank).toBe(rankString(1999700.5));
    expect(item("1208").workItem.rank).toBe(rankString(12));
    expect(rankString(12) < rankString(1999700.5)).toBe(true);
    expect(rankString(9) < rankString(10)).toBe(true);
    expect(rankString(1.5) < rankString(2)).toBe(true);
  });

  describe("links", () => {
    const find = (id: string, rawType: string) => item(id).relations.find((relation) => relation.source.rawType === rawType);

    it("takes the parent from the hierarchy link, not as a relation", () => {
      expect(item("1207").workItem.parentId).toBe("ado:azureDevOps/101");
      expect(item("1207").relations.some((r) => r.source.rawType.startsWith("System.LinkTypes.Hierarchy"))).toBe(false);
    });

    it("ignores links to children", () => {
      expect(item("101").relations).toEqual([]);
      expect(item("101").workItem).not.toHaveProperty("parentId");
    });

    it("reads Successor as this item blocking the target", () => {
      expect(find("1207", "System.LinkTypes.Dependency-Forward")).toMatchObject({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1208", type: "blocks" });
    });

    it("reads Predecessor as the target blocking this item, so both ends agree", () => {
      expect(find("1208", "System.LinkTypes.Dependency-Reverse")).toMatchObject({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1208", type: "blocks" });
    });

    it("reads Duplicate Of as this item duplicating the target, so both ends agree", () => {
      expect(find("1207", "System.LinkTypes.Duplicate-Reverse")).toMatchObject({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1301", type: "duplicates" });
      expect(find("1301", "System.LinkTypes.Duplicate-Forward")).toMatchObject({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1301", type: "duplicates" });
    });

    it("reads Tested By as the target testing this item", () => {
      expect(find("1208", "Microsoft.VSTS.Common.TestedBy-Forward")).toMatchObject({ from: "ado:azureDevOps/1400", to: "ado:azureDevOps/1208", type: "tests" });
    });

    it("stores Related with sorted ends and its comment", () => {
      expect(find("1207", "System.LinkTypes.Related")).toEqual({
        from: "ado:azureDevOps/1207",
        to: "ado:azureDevOps/1300",
        type: "relates",
        comment: "same area",
        source: { system: "azure-devops", rawType: "System.LinkTypes.Related" },
      });
      expect(find("1300", "System.LinkTypes.Related")).toMatchObject({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1300" });
    });

    it("stores hyperlinks and artifact links as links to a URL", () => {
      expect(find("1207", "Hyperlink")).toEqual({
        from: "ado:azureDevOps/1207",
        to: "https://example.atlassian.net/browse/SHOP-14",
        type: "link",
        comment: "Same work in Jira",
        source: { system: "azure-devops", rawType: "Hyperlink" },
      });
      expect(find("1207", "ArtifactLink")).toMatchObject({ to: "vstfs:///Git/Commit/abc", type: "link" });
    });

    it("skips attachments and links to other organizations, whose ids would collide with ours", () => {
      expect(find("1207", "AttachedFile")).toBeUndefined();
      expect(find("1207", "System.LinkTypes.Remote.Related")).toBeUndefined();
    });

    it("maps other work item links to relates, keeping the raw name", () => {
      expect(find("1207", "Microsoft.VSTS.Common.Affects-Forward")).toMatchObject({ type: "relates", from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1402" });
    });
  });
});

describe("projects on different processes", () => {
  const rawItem = (field: string) => ({
    id: 1,
    rev: 1,
    fields: {
      "System.TeamProject": "Phoenix",
      "System.WorkItemType": "Task",
      "System.Title": "x",
      "System.State": "New",
      "System.CreatedDate": "2026-09-04T07:00:00.000Z",
      "System.ChangedDate": "2026-11-04T09:00:00.000Z",
      [field]: 8,
    },
  });

  it.each(["Microsoft.VSTS.Scheduling.Effort", "Microsoft.VSTS.Scheduling.StoryPoints"])("reads points from %s when the mapping lists both", (field) => {
    const item = mapWorkItem(rawItem(field), { connection: "azureDevOps",
      org: "example",
      mapping: { ...mapping.azureDevOps, storyPointsField: ["Microsoft.VSTS.Scheduling.Effort", "Microsoft.VSTS.Scheduling.StoryPoints"] },
      meta: { kinds: new Map([["Task", "task"]]), states: new Map([["Task", new Map([["New", "todo"]])]]) },
    })?.workItem;
    expect(item?.estimate).toEqual({ points: 8 });
  });
});

describe("a bug with both a description and repro steps", () => {
  it("shows the repro steps, which is what the bug's form shows", () => {
    const item = mapWorkItem(
      {
        id: 1,
        rev: 1,
        fields: {
          "System.TeamProject": "Phoenix",
          "System.WorkItemType": "Bug",
          "System.Title": "x",
          "System.State": "New",
          "System.CreatedDate": "2026-09-04T07:00:00.000Z",
          "System.ChangedDate": "2026-11-04T09:00:00.000Z",
          "System.Description": "<p>Hidden on the form</p>",
          "Microsoft.VSTS.TCM.ReproSteps": "<p>What people see</p>",
        },
      },
      { connection: "azureDevOps", org: "example", mapping: mapping.azureDevOps, meta: { kinds: new Map([["Bug", "bug"]]), states: new Map([["Bug", new Map([["New", "todo"]])]]) } },
    )?.workItem;
    expect(item?.description).toBe("What people see");
  });
});

describe("Resolved", () => {
  it("counts as in progress by default, and the mapping can make it done", async () => {
    const asDone = setup({ resolvedStatus: "done" });
    const pages = await collect(asDone.reader, null);
    const bug = pages.flatMap((page) => page.items).find((item) => item.workItem.id === "ado:azureDevOps/1208");
    expect(bug?.workItem.status).toBe("done");
  });
});

describe("leaving out work items finished long ago (SYNC_DONE_DAYS)", () => {
  it("names the project's finished states, and when an item got its state, in reads and counts", async () => {
    const replay = createReplayFetch(fixture.exchanges, `https://dev.azure.com/example`);
    // Answers every WIQL query with no ids: this is about what's asked.
    const noIds: FetchLike = (url, init) => (url.includes("/wiql") ? Promise.resolve(new Response(JSON.stringify({ workItems: [] }))) : replay(url, init));
    const { reader, sent } = setup({ doneDays: 30, fetch: noIds });
    expect(reader.doneDays).toBe(30);
    await collect(reader, null);
    await reader.countByType("Phoenix");
    const queries = sent.filter((request) => request.url.includes("/wiql")).map((request) => String(request.body.query));
    expect(queries.length).toBeGreaterThan(1);
    for (const query of queries) {
      expect(query).toMatch(/ AND \(\[System\.State\] NOT IN \('[^)]*'\) OR \[Microsoft\.VSTS\.Common\.StateChangeDate\] >= @Today - 30\)/);
      expect(query).toContain("'Closed'");
      expect(query).not.toContain("'Active'");
    }
  });

  it("reads every work item without it", async () => {
    expect(setup().reader.doneDays).toBeUndefined();
  });
});

describe("reading changes", () => {
  it("filters on the changed date, to the exact time", async () => {
    const { reader, sent } = setup();
    await collect(reader, new Date("2026-11-06T08:10:00.000Z"));
    const query = sent.find((request) => request.url.includes("/wiql"));
    expect(query?.body.query).toContain("[System.ChangedDate] > '2026-11-06T08:10:00.000Z'");
  });

  it("returns only what changed", async () => {
    const { reader } = setup();
    const pages = await collect(reader, new Date("2026-11-06T08:10:00.000Z"));
    expect(pages.flatMap((page) => page.items).map((item) => item.workItem.title)).toEqual(["Call the carrier API (renamed)"]);
    expect(pages[0]?.asOf).toBe("2026-11-06T08:30:00.000Z");
  });
});

describe("large projects", () => {
  /** Answers WIQL from a list of ids, respecting $top and the id filter, and batches with bare items. */
  function bigProject(allIds: number[]) {
    const queries: string[] = [];
    const batches: number[][] = [];
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/wiql")) {
        const { query } = JSON.parse(init.body as string) as { query: string };
        queries.push(query);
        const after = Number(query.match(/\[System\.Id\] > (\d+)/)?.[1] ?? 0);
        const top = Number(new URL(url).searchParams.get("$top"));
        const ids = allIds.filter((id) => id > after).slice(0, top);
        return new Response(JSON.stringify({ asOf: "2026-11-06T08:00:00.000Z", workItems: ids.map((id) => ({ id })) }));
      }
      if (url.includes("workitemsbatch")) {
        const { ids } = JSON.parse(init.body as string) as { ids: number[] };
        batches.push(ids);
        return new Response(
          JSON.stringify({
            value: ids.map((id) => ({
              id,
              rev: 1,
              fields: {
                "System.TeamProject": "Phoenix",
                "System.WorkItemType": "Task",
                "System.Title": `Item ${id}`,
                "System.State": "New",
                "System.CreatedDate": "2026-09-04T07:00:00.000Z",
                "System.ChangedDate": "2026-11-04T09:00:00.000Z",
              },
            })),
          }),
        );
      }
      return replay(url, init);
    };
    return { fetch, queries, batches };
  }

  it("requests at most 200 ids per batch", async () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    const { fetch, batches } = bigProject(ids);
    const { reader } = setup({ fetch });
    const pages = await collect(reader, null);
    expect(batches.map((batch) => batch.length)).toEqual([200, 200, 50]);
    expect(pages.flatMap((page) => page.items)).toHaveLength(450);
  });

  it("walks past WIQL's result limit by id, reading each item once", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => i + 1);
    const { fetch, queries } = bigProject(ids);
    const { reader } = setup({ fetch, queryLimit: 10 });
    const pages = await collect(reader, null);
    const seen = pages.flatMap((page) => page.items).map((item) => Number(item.workItem.source.externalId));
    expect(seen).toEqual(ids);
    expect(queries.map((query) => query.match(/\[System\.Id\] > (\d+)/)?.[1])).toEqual(["0", "10", "20"]);
  });

  it("stops when a full page turns out to be the last", async () => {
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const { fetch, queries } = bigProject(ids);
    const { reader } = setup({ fetch, queryLimit: 10 });
    await collect(reader, null);
    expect(queries).toHaveLength(3);
  });

  it("keeps the first query's time, because anything changed after it is still ahead of the cursor", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    let call = 0;
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/wiql")) {
        call++;
        return new Response(
          JSON.stringify({
            asOf: call === 1 ? "2026-11-06T08:00:00.000Z" : "2026-11-06T09:00:00.000Z",
            workItems: call === 1 ? [{ id: 1300 }] : [],
          }),
        );
      }
      return replay(url, init);
    };
    const { reader } = setup({ fetch, queryLimit: 1 });
    const pages = await collect(reader, new Date("2026-11-06T07:00:00.000Z"));
    expect(pages.map((page) => page.asOf)).toEqual(["2026-11-06T08:00:00.000Z"]);
  });
});

describe("an item it can't read", () => {
  it("skips it without leaking its content, and keeps the rest", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/wiql")) return new Response(JSON.stringify({ workItems: [{ id: 1 }, { id: 2 }] }));
      if (url.includes("workitemsbatch")) {
        return new Response(
          JSON.stringify({
            value: [
              { id: 1, rev: 1, fields: { "System.Title": "private customer text" } },
              {
                id: 2,
                rev: 1,
                fields: {
                  "System.TeamProject": "Phoenix",
                  "System.WorkItemType": "Task",
                  "System.Title": "Fine",
                  "System.State": "New",
                  "System.CreatedDate": "2026-09-04T07:00:00.000Z",
                  "System.ChangedDate": "2026-11-04T09:00:00.000Z",
                },
              },
            ],
          }),
        );
      }
      return replay(url, init);
    };
    const { reader } = setup({ fetch });
    const [page] = await collect(reader, null);
    expect(page?.items.map((item) => item.workItem.id)).toEqual(["ado:azureDevOps/2"]);
    expect(page?.skipped).toEqual([{ externalId: "1", itemId: "ado:azureDevOps/1", reason: expect.stringContaining("System.TeamProject") }]);
    expect(page?.skipped[0]?.reason).not.toContain("private customer text");
  });

  it("reloads the process once for a state it doesn't know, then reads the item", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    let stateCalls = 0;
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/wiql")) return new Response(JSON.stringify({ workItems: [{ id: 1 }] }));
      if (url.includes("workitemsbatch")) {
        return new Response(
          JSON.stringify({
            value: [
              {
                id: 1,
                rev: 1,
                fields: {
                  "System.TeamProject": "Phoenix",
                  "System.WorkItemType": "Task",
                  "System.Title": "x",
                  "System.State": "Brand new state",
                  "System.CreatedDate": "2026-09-04T07:00:00.000Z",
                  "System.ChangedDate": "2026-11-04T09:00:00.000Z",
                },
              },
            ],
          }),
        );
      }
      if (url.includes("/workitemtypes/Task/states")) {
        stateCalls++;
        const value = stateCalls === 1 ? [{ name: "New", category: "Proposed" }] : [{ name: "Brand new state", category: "InProgress" }];
        return new Response(JSON.stringify({ value }));
      }
      return replay(url, init);
    };
    const { reader } = setup({ fetch });
    const [page] = await collect(reader, null);
    expect(page?.skipped).toEqual([]);
    expect(page?.items[0]?.workItem.status).toBe("in_progress");
    expect(stateCalls).toBe(2);
  });

  // A state removed from the process stays on the items that had it, as on a production organization's Epics
  // (docs/notes/ado-read-api.md, "A production organization").
  it("reads an item whose state its type no longer lists as in progress, keeping the state's name", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    let stateCalls = 0;
    const task = (id: number) => ({
      id,
      rev: 1,
      fields: {
        "System.TeamProject": "Phoenix",
        "System.WorkItemType": "Task",
        "System.Title": `Task ${id}`,
        "System.State": "Removed long ago",
        "System.CreatedDate": "2026-09-04T07:00:00.000Z",
        "System.ChangedDate": "2026-11-04T09:00:00.000Z",
      },
    });
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/wiql")) return new Response(JSON.stringify({ workItems: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
      if (url.includes("workitemsbatch")) return new Response(JSON.stringify({ value: [task(1), task(2), task(3)] }));
      if (url.includes("/workitemtypes/Task/states")) stateCalls++;
      return replay(url, init);
    };
    const { reader } = setup({ fetch });
    const [page] = await collect(reader, null);
    expect(page?.skipped).toEqual([]);
    expect(page?.items.map((item) => [item.workItem.id, item.workItem.status, item.workItem.source.state])).toEqual([
      ["ado:azureDevOps/1", "in_progress", "Removed long ago"],
      ["ado:azureDevOps/2", "in_progress", "Removed long ago"],
      ["ado:azureDevOps/3", "in_progress", "Removed long ago"],
    ]);
    // Loaded once, then reloaded once for the missing state, not once per item.
    expect(stateCalls).toBe(2);
  });
});

describe("reading one item", () => {
  it("returns the item", async () => {
    const { reader } = setup();
    expect((await reader.readItem("1300"))?.workItem.id).toBe("ado:azureDevOps/1300");
  });

  it("gives null when it no longer exists", async () => {
    const { reader } = setup();
    await expect(reader.readItem("9999")).resolves.toBeNull();
  });

  it("gives null when it moved to a project we don't read", async () => {
    const { reader } = setup();
    await expect(reader.readItem("7777")).resolves.toBeNull();
  });

  it("gives null for something that isn't an id, without calling the tool", async () => {
    const { reader, sent } = setup();
    await expect(reader.readItem("not-a-number")).resolves.toBeNull();
    expect(sent).toEqual([]);
  });
});

describe("the catalog", () => {
  it("reads only the types we sync, with their states", async () => {
    const { reader } = setup();
    const { types, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(types.map((type) => [type.name, type.kind]).sort()).toEqual([
      ["Bug", "bug"],
      ["Epic", "epic"],
      ["Feature", "feature"],
      ["Task", "task"],
      ["User Story", "story"],
    ]);
    expect(types.find((type) => type.name === "User Story")?.states).toContainEqual({ name: "Removed", category: "removed" });
  });

  it("reads the board's columns and per-board field names, and not its swimlanes", async () => {
    const { reader } = setup();
    const { boards } = await reader.readCatalog();
    expect(boards).toHaveLength(1);
    expect(boards[0]).toMatchObject({ id: "ado:azureDevOps/phoenix-phoenix-team-stories", name: "Phoenix Team: Stories", source: "azure-devops" });
    expect(boards[0]?.config).toEqual({
      tool: "azure-devops",
      project: "Phoenix",
      team: "Phoenix Team",
      backlog: "Stories",
      columns: [
        { name: "New", category: "todo", stateMappings: { "User Story": "New", Bug: "New" }, isSplit: false },
        { name: "Dev", category: "in_progress", stateMappings: { "User Story": "Active", Bug: "Active" }, isSplit: true },
        { name: "Done", category: "done", stateMappings: { "User Story": "Closed", Bug: "Closed" }, isSplit: false },
      ],
      fields: { column: "WEF_ABC_Kanban.Column", done: "WEF_ABC_Kanban.Column.Done" },
      // The enabled tag colors among its card rules; card fills aren't tags.
      tagColors: [{ tag: "checkout", background: "#FBFD52", text: "#000000" }],
      url: "https://dev.azure.com/example/Phoenix/_boards/board/t/Phoenix%20Team/Stories",
    });
  });

  it("identifies iterations by path, which is what a work item has too", async () => {
    const { reader } = setup();
    const { sprints } = await reader.readCatalog();
    expect(sprints).toEqual([
      { id: "ado:azureDevOps/Phoenix\\Sprint 12", source: "azure-devops", name: "Sprint 12", start: "2026-10-19T00:00:00.000Z", end: "2026-11-13T00:00:00.000Z", state: "active" },
      { id: "ado:azureDevOps/Phoenix\\Sprint 13", source: "azure-devops", name: "Sprint 13", state: "future" },
    ]);
  });

  it("reports a board it can't read, and still returns everything else", async () => {
    const { reader } = setup({ boards: [...mapping.azureDevOps.boards, { project: "Phoenix", team: "Ghost", backlog: "Stories" }] });
    const { boards, types, errors } = await reader.readCatalog();
    expect(boards).toHaveLength(1);
    expect(types.length).toBeGreaterThan(0);
    expect(errors).toEqual([expect.stringContaining("Phoenix/Ghost")]);
  });
});

describe("a project's own fields (PLAN.md M35)", () => {
  const fieldsOf = async (reader: ToolReader, type: string) => {
    const { fields } = await reader.readCatalog();
    return (fields[0]?.fields ?? []).filter((field) => field.type === type);
  };

  it("reads each type's fields, without sluis's twelve, what it reads for itself, or Azure DevOps' bookkeeping", async () => {
    const { reader } = setup();
    const { fields, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(fields.map(({ source, project }) => [source, project])).toEqual([["azure-devops", "Phoenix"]]);
    const story = (await fieldsOf(reader, "User Story")).map((field) => field.id);
    expect(story).toEqual(["System.Reason", "System.AreaPath", "System.CreatedBy", "Custom.Team", "Microsoft.VSTS.Common.AcceptanceCriteria", "Microsoft.VSTS.Common.Risk", "Custom.CustomerImpact", "Custom.Reviewer", "Custom.Blocked"]);
    // The mapping's start and end, and what Task and Bug keep for sluis's own.
    const epic = (await fieldsOf(reader, "Epic")).map((field) => field.id);
    expect(epic).not.toContain("Microsoft.VSTS.Scheduling.StartDate");
    expect(epic).not.toContain("Microsoft.VSTS.Scheduling.TargetDate");
    expect((await fieldsOf(reader, "Task")).map((field) => field.id)).not.toContain("Microsoft.VSTS.Scheduling.RemainingWork");
    expect((await fieldsOf(reader, "Bug")).map((field) => field.id)).not.toContain("Microsoft.VSTS.TCM.ReproSteps");
  });

  it("types each by the organization's list, with the values each type allows", async () => {
    const { reader } = setup();
    const story = await fieldsOf(reader, "User Story");
    const field = (id: string) => story.find((one) => one.id === id);
    expect(field("Custom.Team")).toEqual({
      source: "azure-devops",
      project: "Phoenix",
      type: "User Story",
      id: "Custom.Team",
      name: "Team",
      fieldType: "oneOf",
      toolType: "picklistString",
      options: [
        { id: "Kassa", name: "Kassa" },
        { id: "Catalogus", name: "Catalogus" },
        { id: "Platform", name: "Platform" },
      ],
      writable: true,
      required: false,
    });
    // A string field with a list is a choice of it.
    expect(field("System.Reason")).toMatchObject({ fieldType: "oneOf", toolType: "string" });
    expect(field("Microsoft.VSTS.Common.AcceptanceCriteria")).toMatchObject({ fieldType: "longText", options: null });
    expect(field("Custom.Blocked")).toMatchObject({ fieldType: "yesNo" });
    // A person: its allowed values are people, not options.
    expect(field("Custom.Reviewer")).toMatchObject({ fieldType: "person", options: null, writable: true });
    expect(field("System.CreatedBy")).toMatchObject({ fieldType: "person", writable: false });
    // An area path has no form here: shown, not drafted.
    expect(field("System.AreaPath")).toMatchObject({ fieldType: "other", writable: false });

    const feature = await fieldsOf(reader, "Feature");
    // A suggested picklist takes other values too: text, with what it suggests.
    expect(feature.find((one) => one.id === "Custom.ReleaseTrain")).toMatchObject({ fieldType: "text", options: [{ name: "2026.12" }, { name: "2027.01" }] });
    expect(feature.find((one) => one.id === "Microsoft.VSTS.Common.ValueArea")).toMatchObject({ fieldType: "oneOf", required: true });
    expect((await fieldsOf(reader, "Task")).find((one) => one.id === "Microsoft.VSTS.Scheduling.OriginalEstimate")).toMatchObject({ fieldType: "number" });
  });

  it("asks for the organization's fields once, and each type's with their allowed values", async () => {
    const { reader, sent } = setup();
    await reader.readCatalog();
    expect(sent.filter((request) => request.url.includes("/_apis/wit/fields?"))).toHaveLength(1);
    const types = sent.filter((request) => request.url.includes("/fields?$expand=allowedValues")).map((request) => decodeURIComponent(request.url.split("/workitemtypes/")[1]?.split("/")[0] ?? ""));
    expect(types.sort()).toEqual(["Bug", "Epic", "Feature", "Task", "User Story"]);
  });

  it("keeps the fields as they were when the organization's list can't be read, and says why", async () => {
    const { reader, replay } = setup({
      fetch: async (url, init) => (url.includes("/_apis/wit/fields?") ? new Response(JSON.stringify({ message: "Access denied" }), { status: 401 }) : replay(url, init)),
    });
    const { fields, types, errors } = await reader.readCatalog();
    expect(fields).toEqual([]);
    expect(types.length).toBe(5);
    expect(errors).toEqual([expect.stringContaining("Couldn't read the organization's fields in Azure DevOps")]);
  });
});

describe("a project's own fields' values (PLAN.md M35)", () => {
  it("maps each by its kind: a picklist's choice, yes or no, HTML as Markdown, an area path as it is", async () => {
    const { fields } = await setup().reader.readCatalog();
    const lookups: string[] = [];
    const ownFields: OwnFields = async (project) => {
      lookups.push(project);
      return fields.find((read) => read.project === project)?.fields ?? [];
    };
    const { reader } = setup({ ownFields });
    const items: SyncedItem[] = [];
    for await (const page of reader.readItems("Phoenix", null)) items.push(...page.items);
    expect(items.find((item) => item.workItem.id === "ado:azureDevOps/1207")?.workItem.fields).toEqual({
      "ado:azureDevOps/Custom.Team": { id: "Kassa", name: "Kassa" },
      "ado:azureDevOps/Custom.CustomerImpact": { id: "High", name: "High" },
      "ado:azureDevOps/Custom.Blocked": false,
      "ado:azureDevOps/Microsoft.VSTS.Common.AcceptanceCriteria": "The cart shows the **day** it arrives.",
      "ado:azureDevOps/System.AreaPath": "Phoenix\\Checkout",
    });
    // Looked up once for the whole read, not once a work item.
    expect(lookups).toEqual(["Phoenix"]);
  });
});

describe("a type in two categories", () => {
  const categories = (order: string[]) => ({
    value: order.map((referenceName) => ({ referenceName, workItemTypes: [{ name: "Issue" }] })),
  });

  it.each([
    ["Bug first", ["Microsoft.BugCategory", "Microsoft.RequirementCategory"]],
    ["Bug last", ["Microsoft.RequirementCategory", "Microsoft.BugCategory"]],
  ])("reads the Basic process's Issue as a story, with %s", async (_, order) => {
    const fetch: FetchLike = async (url) => {
      if (url.includes("/workitemtypecategories")) return new Response(JSON.stringify(categories(order)));
      if (url.includes("/workitemtypes/Issue/states")) return new Response(JSON.stringify({ value: [{ name: "To Do", category: "Proposed" }] }));
      return new Response(JSON.stringify({ value: [] }));
    };
    const { reader } = setup({ fetch, boards: [] });
    const { types } = await reader.readCatalog();
    expect(types).toEqual([expect.objectContaining({ name: "Issue", kind: "story" })]);
  });

  it("leaves out a type from the mapping that the project doesn't have, which Azure DevOps answers with no states", async () => {
    // The fixture mapping's kinds name Bug. Basic has no such type, and this is what the real API sent for it.
    const fetch: FetchLike = async (url) => {
      if (url.includes("/workitemtypecategories")) return new Response(JSON.stringify(categories(["Microsoft.RequirementCategory"])));
      if (url.includes("/workitemtypes/Issue/states")) return new Response(JSON.stringify({ value: [{ name: "To Do", category: "Proposed" }] }));
      if (url.includes("/workitemtypes/Bug/states")) return new Response(JSON.stringify({ count: 0, value: [] }));
      return new Response(JSON.stringify({ workItems: [], value: [] }));
    };
    const { reader } = setup({ fetch, boards: [] });
    const { types, errors } = await reader.readCatalog();
    expect(errors).toEqual([]);
    expect(types.map((type) => type.name)).toEqual(["Issue"]);
    await expect(reader.countByType("Phoenix")).resolves.toEqual({});
  });
});

describe("counting", () => {
  it("counts work items per type, leaving out empty ones", async () => {
    const { reader } = setup();
    await expect(reader.countByType("Phoenix")).resolves.toEqual({ "User Story": 3, Feature: 1, Bug: 1, Task: 1 });
  });
});

describe("discover", () => {
  it("checks access, and says how many fields of its own a project has and where its stories keep their points", async () => {
    const { reader } = setup();
    const { checks } = await reader.discover();
    expect(checks.filter((check) => !check.ok)).toEqual([]);
    expect(checks).toContainEqual(expect.objectContaining({ label: "Read the fields of User Story", ok: true, detail: expect.stringMatching(/^\d+ fields, with its story points in Microsoft\.VSTS\.Scheduling\.StoryPoints$/) }));
    expect(checks).toContainEqual(expect.objectContaining({ label: "Read the fields of Phoenix", ok: true, detail: expect.stringMatching(/^\d+ fields of its own on 5 work item types$/) }));
  });

  it("leaves the fields out when only the mapping's values are wanted", async () => {
    const { reader, sent } = setup();
    const { checks } = await reader.discover({ mappingOnly: true });
    expect(checks.map((check) => check.label)).not.toContain("Read the fields of Phoenix");
    expect(sent.some((request) => request.url.includes("$expand=allowedValues") || request.url.includes("/_apis/wit/fields?"))).toBe(false);
  });

  it("hands over what the mapping needs, for the settings page and a first mapping", async () => {
    const { reader } = setup();
    const { found } = await reader.discover();
    expect(found.azureDevOps?.storyPoints).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
    expect(found.azureDevOps?.boards).toContainEqual({ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" });
    expect(found.jira).toBeUndefined();
  });

  it("only warns about a team whose boards can't be listed when the mapping uses none of them", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const broken = (team: string) => new Response(JSON.stringify({ message: `TF400497: The backlog iteration path that you specified is no longer valid. (${team})` }), { status: 500 });
    const fetch: FetchLike = async (url, init) => {
      if (url.includes("/_apis/projects/Phoenix/teams")) {
        const teams = (await (await replay(url, init)).json()) as { value: { name: string }[] };
        return new Response(JSON.stringify({ value: [...teams.value, { name: "Readonly" }] }));
      }
      if (url.includes("/Readonly/_apis/work/boards")) return broken("Readonly");
      return replay(url, init);
    };
    const { reader } = setup({ fetch });
    const unused = (await reader.discover()).checks.find((check) => check.label === "List boards of Readonly");
    expect(unused).toMatchObject({ ok: false, needed: false, detail: expect.stringContaining("so the sync isn't affected") });

    const { reader: usingIt } = setup({ fetch, boards: [{ project: "Phoenix", team: "Readonly", backlog: "Stories" }] });
    const used = (await usingIt.discover()).checks.find((check) => check.label === "List boards of Readonly");
    expect(used).toMatchObject({ ok: false, detail: expect.stringContaining("TF400497") });
    expect(used).not.toHaveProperty("needed");
  });

  it("explains a rejected PAT, which Azure DevOps answers with a sign-in page", async () => {
    const fetch: FetchLike = async () => new Response("<html>Sign in</html>", { status: 203 });
    const { reader } = setup({ fetch });
    const { checks } = await reader.discover();
    expect(checks[0]).toMatchObject({ ok: false, detail: expect.stringContaining("the read token") });
  });
});

describe("adoBoardId", () => {
  it("is readable and stable", () => {
    expect(adoBoardId("azureDevOps", { project: "Phoenix", team: "Phoenix Team", backlog: "Stories" })).toBe("ado:azureDevOps/phoenix-phoenix-team-stories");
  });
});

describe("htmlToMarkdown", () => {
  it("gives undefined for nothing", () => {
    expect(htmlToMarkdown(null)).toBeUndefined();
    expect(htmlToMarkdown("")).toBeUndefined();
    expect(htmlToMarkdown("   ")).toBeUndefined();
    expect(htmlToMarkdown("<div></div>")).toBeUndefined();
  });

  it("converts the usual markup", () => {
    expect(htmlToMarkdown("<h1>Title</h1><p>Some <b>bold</b> and <i>em</i>, a <a href=\"https://example.com\">link</a>.</p>")).toBe(
      "# Title\n\nSome **bold** and *em*, a [link](https://example.com).",
    );
  });

  it("uses fenced code blocks", () => {
    expect(htmlToMarkdown("<pre><code>const a = 1;</code></pre>")).toBe("```\nconst a = 1;\n```");
  });

  it("keeps a table with a real header row", () => {
    expect(htmlToMarkdown("<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2|3</td></tr></tbody></table>")).toBe(
      "| A | B |\n| --- | --- |\n| 1 | 2\\|3 |",
    );
  });
});

describe("a board column's category", () => {
  const meta = {
    states: new Map([
      ["User Story", new Map([["New", "todo" as const], ["Active", "in_progress" as const], ["Resolved", "in_progress" as const], ["Closed", "done" as const]])],
      ["Bug", new Map([["New", "todo" as const], ["Active", "in_progress" as const], ["Closed", "done" as const]])],
    ]),
  };

  it("comes from the states it holds, not only its place on the board", () => {
    // A middle column that holds New items is to do, though Azure DevOps calls it in progress.
    expect(columnCategory({ columnType: "inProgress", stateMappings: { "User Story": "New", Bug: "New" } }, meta)).toBe("todo");
    expect(columnCategory({ columnType: "inProgress", stateMappings: { "User Story": "Active", Bug: "Active" } }, meta)).toBe("in_progress");
    expect(columnCategory({ columnType: "outgoing", stateMappings: { "User Story": "Closed" } }, meta)).toBe("done");
  });

  it("goes by the column's type on a tie, or when it knows none of the states", () => {
    expect(columnCategory({ columnType: "inProgress", stateMappings: { "User Story": "New", Bug: "Active" } }, meta)).toBe("in_progress");
    expect(columnCategory({ columnType: "incoming", stateMappings: { Feature: "Proposed" } }, meta)).toBe("todo");
    expect(columnCategory({ columnType: "inProgress" }, meta)).toBe("in_progress");
  });
});
