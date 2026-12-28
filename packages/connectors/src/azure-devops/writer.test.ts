import type { BoardSnapshot, SyncedItem } from "@planner/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdoMapping } from "../config";
import { createTestServer, type TestServer } from "../test-server";
import { WriteConflictError, WriteRefusedError, type WriteContext } from "../writing";
import { createAdoWriter } from "./writer";

const BASE = "https://dev.azure.com/example";
const ITEM_URL = (id: number) => `${BASE}/_apis/wit/workItems/${id}`;

const mapping: AdoMapping = {
  storyPointsField: ["Microsoft.VSTS.Scheduling.Effort", "Microsoft.VSTS.Scheduling.StoryPoints"],
  kinds: {},
  resolvedStatus: "in_progress",
  startDateField: "Microsoft.VSTS.Scheduling.StartDate",
  endDateFields: ["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"],
  timeZone: "Europe/Amsterdam",
  boards: [],
};

const people: WriteContext = {
  person: (id) => ({ "priya@example.com": { name: "Priya", account: "priya@example.com" }, "jira-only": { name: "Jira only" } })[id],
};

function workItem(overrides: { id?: number; rev?: number; type?: string; state?: string; fields?: Record<string, unknown>; relations?: unknown[] } = {}) {
  const { id = 1207, rev = 5, type = "Bug", state = "Active" } = overrides;
  return {
    id,
    rev,
    fields: {
      "System.TeamProject": "Phoenix",
      "System.WorkItemType": type,
      "System.Title": "Retry failed card payments",
      "System.State": state,
      "System.CreatedDate": "2026-11-01T10:00:00Z",
      "System.ChangedDate": "2026-11-07T10:00:00Z",
      "Microsoft.VSTS.Scheduling.StoryPoints": 3,
      "Microsoft.VSTS.TCM.ReproSteps": "<p>Steps</p>",
      ...overrides.fields,
    },
    relations: overrides.relations ?? [
      { rel: "System.LinkTypes.Hierarchy-Reverse", url: ITEM_URL(101), attributes: {} },
      { rel: "System.LinkTypes.Dependency-Forward", url: ITEM_URL(1211), attributes: {} },
      { rel: "Hyperlink", url: "https://example.atlassian.net/browse/SHOP-14", attributes: { comment: "Same work" } },
    ],
  };
}

const board: BoardSnapshot = {
  id: "ado:azureDevOps/phoenix-team-stories",
  source: "azure-devops",
  name: "Phoenix Team: Stories",
  config: {
    tool: "azure-devops",
    project: "Phoenix",
    team: "Phoenix Team",
    backlog: "Stories",
    columns: [
      { name: "New", category: "todo", stateMappings: { Bug: "New" }, isSplit: false },
      { name: "Dev", category: "in_progress", stateMappings: { Bug: "Active" }, isSplit: true },
      { name: "Closed", category: "done", stateMappings: { Bug: "Closed" }, isSplit: false },
    ],
    fields: { column: "WEF_1_Kanban.Column", done: "WEF_1_Kanban.Column.Done" },
  },
};

let server: TestServer;
let stored: ReturnType<typeof workItem>;

function writer() {
  return createAdoWriter({ connection: "azureDevOps", org: "example", pat: "write-pat", projects: ["Phoenix"], mapping, fetch: server.fetch, sleep: async () => {} });
}

async function current(): Promise<SyncedItem> {
  const item = await writer().readItem("1207");
  if (!item) throw new Error("no item");
  server.requests.length = 0;
  return item;
}

beforeEach(() => {
  server = createTestServer(BASE);
  stored = workItem();
  server.on("POST", "/_apis/wit/workitemsbatch", (request) => {
    const ids = (request.body as { ids: number[] }).ids;
    return { status: 200, body: { value: ids.map((id) => (id === stored.id ? stored : null)) } };
  });
  server.on("GET", "/Phoenix/_apis/wit/workitemtypecategories", {
    status: 200,
    body: {
      value: [
        { referenceName: "Microsoft.RequirementCategory", workItemTypes: [{ name: "User Story" }] },
        { referenceName: "Microsoft.BugCategory", workItemTypes: [{ name: "Bug" }] },
      ],
    },
  });
  server.on("GET", /^\/Phoenix\/_apis\/wit\/workitemtypes\/[^/]+\/states/, {
    status: 200,
    body: { value: [{ name: "New", category: "Proposed" }, { name: "Active", category: "InProgress" }, { name: "Closed", category: "Completed" }] },
  });
  server.on("GET", /^\/Phoenix\/_apis\/wit\/workitemtypes\/[^/]+\/fields/, (request) => ({
    status: 200,
    body: {
      value: request.path.includes("/Bug/")
        ? [{ referenceName: "Microsoft.VSTS.TCM.ReproSteps" }, { referenceName: "Microsoft.VSTS.Scheduling.StoryPoints" }]
        : [{ referenceName: "System.Description" }, { referenceName: "Microsoft.VSTS.Scheduling.StoryPoints" }],
    },
  }));
});

const patchBody = () => server.writes().find((r) => r.method === "PATCH")?.body as { op: string; path: string; value?: unknown }[];

describe("the Azure DevOps writer", () => {
  it("sends one patch that starts with a test of the revision", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", () => {
      stored = workItem({ rev: 6, fields: { "System.Title": "New title" } });
      return { status: 200, body: { id: 1207, rev: 6 } };
    });
    const outcome = await writer().update(
      await current(),
      {
        title: "New title",
        description: "Ship **it**",
        assigneeId: "priya@example.com",
        priority: 1,
        sprintId: "ado:azureDevOps/Phoenix\\Sprint 12",
        labels: ["payments", "risk"],
        points: 5,
      },
      people,
    );
    expect(server.writes()[0]?.headers["content-type"]).toBe("application/json-patch+json");
    expect(server.writes()[0]?.headers.authorization).toBe(`Basic ${Buffer.from(":write-pat").toString("base64")}`);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "add", path: "/fields/System.Title", value: "New title" },
      // A bug's text lives in Repro Steps, which is what the reader reads.
      { op: "add", path: "/fields/Microsoft.VSTS.TCM.ReproSteps", value: "<p>Ship <strong>it</strong></p>" },
      { op: "add", path: "/fields/System.AssignedTo", value: "priya@example.com" },
      { op: "add", path: "/fields/Microsoft.VSTS.Common.Priority", value: 1 },
      { op: "add", path: "/fields/System.IterationPath", value: "Phoenix\\Sprint 12" },
      // No tags yet: `add` sets them.
      { op: "add", path: "/fields/System.Tags", value: "payments; risk" },
      // The first field from the mapping that this item has.
      { op: "add", path: "/fields/Microsoft.VSTS.Scheduling.StoryPoints", value: 5 },
    ]);
    expect(outcome.item?.workItem.title).toBe("New title");
    expect(outcome.item?.workItem.source.revision).toBe("6");
  });

  it("replaces an item's tags, since add would only append to them", async () => {
    stored = workItem({ fields: { "System.Tags": "payments; risk" } });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { labels: ["payments"] }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "replace", path: "/fields/System.Tags", value: "payments" },
    ]);
  });

  it("sends nothing for tags when an untagged item stays untagged", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { title: "Same tags", labels: [] }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "add", path: "/fields/System.Title", value: "Same tags" },
    ]);
  });

  it("clears fields, moves the item out of its sprint and changes its parent", async () => {
    stored = workItem({ fields: { "System.Tags": "payments; risk" } });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { assigneeId: null, sprintId: null, points: null, labels: [], parentId: "ado:azureDevOps/140" }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "add", path: "/fields/System.AssignedTo", value: "" },
      { op: "add", path: "/fields/System.IterationPath", value: "Phoenix" },
      // `add` would keep them: Azure DevOps appends tags on add (docs/notes/tags.md).
      { op: "remove", path: "/fields/System.Tags" },
      { op: "remove", path: "/fields/Microsoft.VSTS.Scheduling.StoryPoints" },
      { op: "remove", path: "/relations/0" },
      { op: "add", path: "/relations/-", value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: ITEM_URL(140) } },
    ]);
  });

  it("writes a planning date as its midnight in Amsterdam, to the field the item reads it from", async () => {
    // A user story with a Due Date and no Target Date: the end is read from the Due Date, so it's written there.
    stored = workItem({ type: "User Story", fields: { "Microsoft.VSTS.Scheduling.DueDate": "2026-11-30T23:00:00Z" } });
    server.on("GET", /^\/Phoenix\/_apis\/wit\/workitemtypes\/[^/]+\/fields/, {
      status: 200,
      body: { value: ["System.Description", "Microsoft.VSTS.Scheduling.StartDate", "Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate"].map((referenceName) => ({ referenceName })) },
    });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { startDate: "2026-11-19", endDate: "2026-07-01" }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      // Winter: an hour before midnight UTC the day before. Summer: two hours.
      { op: "add", path: "/fields/Microsoft.VSTS.Scheduling.StartDate", value: "2026-11-18T23:00:00.000Z" },
      { op: "add", path: "/fields/Microsoft.VSTS.Scheduling.DueDate", value: "2026-06-30T22:00:00.000Z" },
    ]);
  });

  it("writes an end date to the first end field the type has when the item has none, and clears every one it holds", async () => {
    stored = workItem({ type: "User Story" });
    server.on("GET", /^\/Phoenix\/_apis\/wit\/workitemtypes\/[^/]+\/fields/, {
      status: 200,
      body: { value: ["System.Description", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"].map((referenceName) => ({ referenceName })) },
    });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { endDate: "2026-11-19" }, people);
    expect(patchBody()[1]).toEqual({ op: "add", path: "/fields/Microsoft.VSTS.Scheduling.DueDate", value: "2026-11-18T23:00:00.000Z" });

    // Cleared: the Target Date and the Due Date behind it, or the next read would show the Due Date.
    stored = workItem({ type: "User Story", fields: { "Microsoft.VSTS.Scheduling.TargetDate": "2026-11-18T23:00:00Z", "Microsoft.VSTS.Scheduling.DueDate": "2026-11-30T23:00:00Z" } });
    await writer().update(await current(), { startDate: null, endDate: null }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "remove", path: "/fields/Microsoft.VSTS.Scheduling.TargetDate" },
      { op: "remove", path: "/fields/Microsoft.VSTS.Scheduling.DueDate" },
    ]);
  });

  it("refuses a date on a type that has no field for it, before sending anything", async () => {
    // The test's Bug has Repro Steps and Story Points only.
    await expect(writer().update(await current(), { endDate: "2026-11-19" }, people)).rejects.toThrow("Bug in Phoenix has no field for an end date");
    expect(server.writes()).toEqual([]);
  });

  it("writes Markdown to a field someone switched to Markdown", async () => {
    stored = workItem({ type: "User Story", fields: { "Microsoft.VSTS.TCM.ReproSteps": undefined, "System.Description": "Old" } });
    (stored as { multilineFieldsFormat?: Record<string, string> }).multilineFieldsFormat = { "System.Description": "markdown" };
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: {} });
    await writer().update(await current(), { description: "# New" }, people);
    expect(patchBody().slice(1)).toEqual([
      { op: "add", path: "/fields/System.Description", value: "# New" },
      { op: "add", path: "/multilineFieldsFormat/System.Description", value: "Markdown" },
    ]);
  });

  it("changes the type and its state in one patch, and carries a bug's Repro Steps into the new type's Description", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", () => {
      stored = workItem({ rev: 6, type: "User Story", state: "New" });
      return { status: 200, body: { id: 1207, rev: 6 } };
    });
    const outcome = await writer().update(await current(), { type: "User Story", state: "New", points: 8 }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      // As Microsoft's "Change work item type" example: the type, then a state of it.
      { op: "add", path: "/fields/System.WorkItemType", value: "User Story" },
      { op: "add", path: "/fields/System.State", value: "New" },
      { op: "add", path: "/fields/Microsoft.VSTS.Scheduling.StoryPoints", value: 8 },
      // A User Story shows Description, not the Repro Steps a bug keeps its text in.
      { op: "add", path: "/fields/System.Description", value: "<p>Steps</p>" },
    ]);
    expect(outcome.response).toMatchObject({ rev: 6, type: { from: "Bug", to: "User Story" } });
    expect(outcome.item?.workItem.source.type).toBe("User Story");
  });

  it("sends the state the item has with a new type that has it, and a drafted description to the new type's field", async () => {
    stored = workItem({ type: "User Story", fields: { "Microsoft.VSTS.TCM.ReproSteps": undefined, "System.Description": "<p>Story</p>" } });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: { id: 1207, rev: 6 } });
    await writer().update(await current(), { type: "Bug", description: "Steps to see it" }, people);
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "add", path: "/fields/System.WorkItemType", value: "Bug" },
      { op: "add", path: "/fields/Microsoft.VSTS.TCM.ReproSteps", value: "<p>Steps to see it</p>" },
      { op: "add", path: "/fields/System.State", value: "Active" },
    ]);
  });

  it("refuses to assign someone it has no Azure DevOps account for, before sending anything", async () => {
    await expect(writer().update(await current(), { assigneeId: "jira-only" }, people)).rejects.toBeInstanceOf(WriteRefusedError);
    expect(server.writes()).toEqual([]);
  });

  it("calls a failed revision test a conflict", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", {
      status: 412,
      // Azure DevOps' answer, seen 2026-11-08 with validateOnly=true on the sluis project.
      body: {
        $id: "1",
        innerException: null,
        message: "VS403351: Test Operation for path /rev failed, value 3 was not equal to test value 2.",
        typeName: "Microsoft.VisualStudio.Services.WebApi.Patch.TestPatchOperationFailedException, Microsoft.VisualStudio.Services.WebApi",
        typeKey: "TestPatchOperationFailedException",
        errorCode: 0,
        eventId: 3000,
      },
    });
    await expect(writer().update(await current(), { title: "Late" }, people)).rejects.toBeInstanceOf(WriteConflictError);
  });

  it("moves a card by its board's column field and the state that column stands for", async () => {
    stored = workItem({ state: "New" });
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: {} });
    await writer().move(await current(), { board, column: "Dev" });
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "add", path: "/fields/WEF_1_Kanban.Column", value: "Dev" },
      { op: "add", path: "/fields/System.State", value: "Active" },
      // A split column's card starts in its Doing half.
      { op: "add", path: "/fields/WEF_1_Kanban.Column.Done", value: false },
    ]);
  });

  it("reorders through the team's backlog order, between two neighbors", async () => {
    server.on("PATCH", "/Phoenix/Phoenix%20Team/_apis/work/workitemsorder", { status: 200, body: { count: 1, value: [{ id: 1207, order: 1999850 }] } });
    await writer().rank(await current(), { beforeId: "ado:azureDevOps/1211", afterId: "ado:azureDevOps/1215", board });
    const request = server.writes()[0];
    expect(request?.headers["content-type"]).toBe("application/json");
    expect(request?.body).toEqual({ ids: [1207], previousId: 1215, nextId: 1211 });
  });

  it("needs a board to reorder, because Azure DevOps orders per team", async () => {
    await expect(writer().rank(await current(), { afterId: "ado:azureDevOps/1215" })).rejects.toThrow(/per team/);
  });

  it("creates a work item of a type, with its parent, then sets its state", async () => {
    server.on("POST", "/Phoenix/_apis/wit/workitems/$User%20Story", { status: 200, body: { id: 1300, rev: 1 } });
    server.on("PATCH", "/_apis/wit/workitems/1300", () => {
      stored = workItem({ id: 1300, rev: 2, type: "User Story", state: "Active", relations: [] });
      return { status: 200, body: {} };
    });
    stored = workItem({ id: 1300, rev: 1, type: "User Story", state: "New", relations: [] });
    const outcome = await writer().create({ system: "azure-devops", project: "Phoenix", type: "User Story" }, { title: "New one", description: "Why", parentId: "ado:azureDevOps/140", state: "Active", assigneeId: null }, people);
    expect(server.writes().map((r) => [r.method, r.path.split("?")[0], r.body])).toEqual([
      [
        "POST",
        "/Phoenix/_apis/wit/workitems/$User%20Story",
        [
          { op: "add", path: "/fields/System.Title", value: "New one" },
          { op: "add", path: "/fields/System.Description", value: "<p>Why</p>" },
          { op: "add", path: "/relations/-", value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: ITEM_URL(140) } },
        ],
      ],
      ["PATCH", "/_apis/wit/workitems/1300", [{ op: "test", path: "/rev", value: 1 }, { op: "add", path: "/fields/System.State", value: "Active" }]],
    ]);
    expect(outcome.item.workItem.id).toBe("ado:azureDevOps/1300");
  });

  it("deletes to the Recycle Bin, never for good", async () => {
    server.on("DELETE", "/Phoenix/_apis/wit/workitems/1207", { status: 204 });
    await writer().delete(await current());
    expect(server.writes()[0]?.path).toBe("/Phoenix/_apis/wit/workitems/1207?api-version=7.1");
    expect(server.writes()[0]?.path).not.toContain("destroy");
  });

  it("adds links from the from end with the link type the reader maps back", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: {} });
    await writer().addLink(await current(), { from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1230", type: "duplicates", comment: "Same", source: { system: "azure-devops", rawType: "" } });
    expect(patchBody()[1]).toEqual({
      op: "add",
      path: "/relations/-",
      value: { rel: "System.LinkTypes.Duplicate-Reverse", url: ITEM_URL(1230), attributes: { comment: "Same" } },
    });
  });

  it("removes a link by its place in the item's relations", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: {} });
    await writer().removeLink(await current(), { from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1211", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } });
    expect(patchBody()).toEqual([
      { op: "test", path: "/rev", value: 5 },
      { op: "remove", path: "/relations/1" },
    ]);

    server.requests.length = 0;
    await writer().removeLink(await current(), { from: "ado:azureDevOps/1207", to: "https://example.atlassian.net/browse/SHOP-14", type: "link", source: { system: "azure-devops", rawType: "Hyperlink" } });
    expect(patchBody()[1]).toEqual({ op: "remove", path: "/relations/2" });
  });

  it("does nothing for a link that's already gone", async () => {
    const outcome = await writer().removeLink(await current(), { from: "ado:azureDevOps/1207", to: "ado:azureDevOps/9999", type: "relates", source: { system: "azure-devops", rawType: "System.LinkTypes.Related" } });
    expect(outcome.response).toEqual({ alreadyGone: true });
    expect(server.writes()).toEqual([]);
  });

  it("names the write token when Azure DevOps rejects it", async () => {
    server.on("DELETE", "/Phoenix/_apis/wit/workitems/1207", { status: 401 });
    await expect(writer().delete(await current())).rejects.toThrow("Azure DevOps rejected the write token");
  });
});

describe("an Azure DevOps work item's discussion", () => {
  const identity = (name: string, uniqueName: string) => ({ displayName: name, uniqueName, id: `id-${uniqueName}` });
  let comments: Record<string, unknown>[];

  beforeEach(() => {
    comments = [
      // The reference's examples name the id commentId; its definition, id.
      { commentId: 45, text: "<p>Declines with code <b>51</b> aren't retried.</p>", createdBy: identity("Priya Nair", "priya@example.com"), createdDate: "2026-11-02T09:14:00Z", modifiedDate: "2026-11-02T09:14:00Z" },
      { id: 46, text: "Gone", isDeleted: true, createdBy: identity("Lucas", "lucas@example.com"), createdDate: "2026-11-02T10:00:00Z" },
      { id: 47, format: "markdown", text: "One retry, **then** the error.", createdBy: identity("Lucas Jansen", "lucas@example.com"), createdDate: "2026-11-03T15:40:00Z", modifiedDate: "2026-11-04T08:00:00Z" },
    ];
    stored = workItem({ fields: { "System.CommentCount": 2 } });
    // Two pages, the second asked for with the first's continuation token.
    server.on("GET", /^\/Phoenix\/_apis\/wit\/workItems\/1207\/comments\?/, (request) =>
      request.path.includes("continuationToken=page2")
        ? { status: 200, body: { totalCount: comments.length, count: comments.length - 2, comments: comments.slice(2) } }
        : { status: 200, body: { totalCount: comments.length, count: 2, comments: comments.slice(0, 2), continuationToken: "page2" } },
    );
  });

  it("is read with the item, every page, oldest first, as Markdown, without deleted comments", async () => {
    const item = await writer().readItem("1207");
    expect(item?.comments).toEqual([
      { id: "ado:azureDevOps/1207/45", itemId: "ado:azureDevOps/1207", author: { id: "priya@example.com", name: "Priya Nair" }, body: "Declines with code **51** aren't retried.", createdAt: "2026-11-02T09:14:00.000Z" },
      {
        id: "ado:azureDevOps/1207/47",
        itemId: "ado:azureDevOps/1207",
        author: { id: "lucas@example.com", name: "Lucas Jansen" },
        body: "One retry, **then** the error.",
        createdAt: "2026-11-03T15:40:00.000Z",
        updatedAt: "2026-11-04T08:00:00.000Z",
      },
    ]);
    const reads = server.requests.filter((request) => request.path.includes("/comments"));
    expect(reads.map((request) => request.path)).toEqual([
      "/Phoenix/_apis/wit/workItems/1207/comments?$top=200&order=asc&api-version=7.1-preview.4",
      "/Phoenix/_apis/wit/workItems/1207/comments?$top=200&order=asc&continuationToken=page2&api-version=7.1-preview.4",
    ]);
  });

  it("isn't asked for when the item has none, and is left alone when the item doesn't say", async () => {
    stored = workItem({ fields: { "System.CommentCount": 0 } });
    expect((await writer().readItem("1207"))?.comments).toEqual([]);
    stored = workItem();
    expect((await writer().readItem("1207"))?.comments).toBeUndefined();
    expect(server.requests.some((request) => request.path.includes("/comments"))).toBe(false);
  });

  it("gets a comment, posted as HTML made from Markdown, and reads it back", async () => {
    server.on("POST", /^\/Phoenix\/_apis\/wit\/workItems\/1207\/comments\?/, (request) => {
      comments.push({ id: 48, text: (request.body as { text: string }).text, createdBy: identity("Sanne", "me@example.com"), createdDate: "2026-11-13T12:00:00Z" });
      stored = workItem({ rev: 6, fields: { "System.CommentCount": 3 } });
      return { status: 200, body: { workItemId: 1207, commentId: 48, version: 1 } };
    });
    const outcome = await writer().addComment(await current(), "Shipped in **2.4**.");
    const [post] = server.writes();
    expect(post).toMatchObject({ method: "POST", path: "/Phoenix/_apis/wit/workItems/1207/comments?format=html&api-version=7.1-preview.4", body: { text: "<p>Shipped in <strong>2.4</strong>.</p>" } });
    expect(post?.headers["content-type"]).toBe("application/json");
    expect(outcome.comment).toMatchObject({ id: "ado:azureDevOps/1207/48", body: "Shipped in **2.4**." });
    expect(outcome.item?.comments).toHaveLength(3);
    expect(outcome.response).toEqual({ comment: 48 });
  });
});

describe("story points on a type without them", () => {
  it("clearing them changes nothing, instead of refusing", async () => {
    // A type with neither of the mapping's points fields, and an item without points.
    stored = workItem({ type: "User Story", fields: { "Microsoft.VSTS.Scheduling.StoryPoints": undefined } });
    server.on("GET", /^\/Phoenix\/_apis\/wit\/workitemtypes\/User%20Story\/fields/, { status: 200, body: { value: [{ referenceName: "System.Description" }] } });
    server.on("PATCH", "/_apis/wit/workitems/1207", () => ({ status: 200, body: { id: 1207, rev: 6 } }));
    const outcome = await writer().update(await current(), { points: null }, people);
    expect(server.writes()).toHaveLength(0);
    expect(outcome.response).toEqual({ unchanged: true });
    // Setting them still says why it can't.
    await expect(writer().update(await current(), { points: 3 }, people)).rejects.toThrow(/has none of the mapping's story points fields \(.*\)\. Add the one it has on Settings, under Mapping\./);
  });
});

describe("an Azure DevOps work item's attachments", () => {
  const guid = "a5cedde4-2dd5-4fcf-befe-fd0977dd3433";
  const fileUrl = `${BASE}/6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c/_apis/wit/attachments/${guid}`;
  const attached = (name: string, extra: Record<string, unknown> = {}) => ({
    rel: "AttachedFile",
    url: fileUrl,
    attributes: { authorizedDate: "2026-11-02T09:10:00Z", id: 4211, resourceCreatedDate: "2026-11-02T09:09:00Z", resourceSize: 18_432, name, ...extra },
  });

  it("are read from the item's AttachedFile relations, with a link that keeps the file's name, and aren't links", async () => {
    stored = workItem({ relations: [{ rel: "System.LinkTypes.Related", url: ITEM_URL(1211), attributes: {} }, attached("declined payment.png")] });
    const item = await writer().readItem("1207");
    expect(item?.attachments).toEqual([
      {
        id: `ado:azureDevOps/1207/${guid}`,
        itemId: "ado:azureDevOps/1207",
        name: "declined payment.png",
        size: 18_432,
        url: `${fileUrl}?fileName=declined%20payment.png`,
        createdAt: "2026-11-02T09:09:00.000Z",
      },
    ]);
    expect(item?.relations.map((relation) => relation.type)).toEqual(["relates"]);
  });

  it("are none when the item has no files", async () => {
    stored = workItem({ relations: [] });
    expect((await writer().readItem("1207"))?.attachments).toEqual([]);
  });

  it("get a file: its bytes uploaded, then linked to the item without a revision test, and read back", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    server.on("POST", /^\/Phoenix\/_apis\/wit\/attachments\?/, { status: 201, body: { id: guid, url: `${fileUrl}?fileName=flow.png` } });
    server.on("PATCH", /^\/_apis\/wit\/workitems\/1207\?/, () => {
      stored = workItem({ rev: 6, relations: [attached("flow.png")] });
      return { status: 200, body: { id: 1207, rev: 6 } };
    });
    const outcome = await writer().addAttachment(await current(), { name: "flow.png", contentType: "image/png", content: bytes });
    const [upload, link] = server.writes();
    expect(upload).toMatchObject({ method: "POST", path: "/Phoenix/_apis/wit/attachments?fileName=flow.png&api-version=7.1", body: bytes });
    expect(upload?.headers["content-type"]).toBe("application/octet-stream");
    expect(link).toMatchObject({ method: "PATCH", body: [{ op: "add", path: "/relations/-", value: { rel: "AttachedFile", url: `${fileUrl}?fileName=flow.png` } }] });
    expect(outcome.attachment).toMatchObject({ id: `ado:azureDevOps/1207/${guid}`, name: "flow.png", size: 18_432 });
    expect(outcome.item?.workItem.source.revision).toBe("6");
    expect(outcome.response).toEqual({ attachment: guid, rev: 6 });
  });

  it("store an image for a description in the project, linked to nothing", async () => {
    const bytes = new Uint8Array([137, 80, 78, 71]);
    server.on("POST", /^\/Phoenix\/_apis\/wit\/attachments\?/, { status: 201, body: { id: guid, url: `${fileUrl}?fileName=image.png` } });
    const outcome = await writer().uploadImage!("Phoenix", { name: "image.png", contentType: "image/png", content: bytes });
    expect(outcome).toEqual({ url: `${fileUrl}?fileName=image.png`, response: { attachment: guid } });
    expect(server.writes()).toMatchObject([{ method: "POST", path: "/Phoenix/_apis/wit/attachments?fileName=image.png&api-version=7.1", body: bytes }]);
  });

  it("show the organization's own images inline in a description, and other pictures as links", async () => {
    server.on("PATCH", "/_apis/wit/workitems/1207", { status: 200, body: {} });
    const description = `Before: ![image.png](${fileUrl}?fileName=image.png)\n\nElsewhere: ![chart](https://example.com/c.png)`;
    await writer().update(await current(), { description }, people);
    const html = (server.writes()[0]?.body as { path: string; value: string }[]).find((op) => op.path.endsWith("ReproSteps") || op.path.endsWith("Description"))?.value;
    expect(html).toContain(`<img src="${fileUrl}?fileName=image.png" alt="image.png">`);
    expect(html).toContain('<a href="https://example.com/c.png">chart</a>');
  });

  it("aren't linked when Azure DevOps refuses the file, and say why", async () => {
    server.on("POST", /^\/Phoenix\/_apis\/wit\/attachments\?/, { status: 400, body: { message: "VS402491: The attachment exceeds the maximum size." } });
    await expect(writer().addAttachment(await current(), { name: "big.zip", contentType: "application/zip", content: new Uint8Array(1) })).rejects.toThrow(/VS402491/);
    expect(server.writes().map((request) => request.method)).toEqual(["POST"]);
  });
});
