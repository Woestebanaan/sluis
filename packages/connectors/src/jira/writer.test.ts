import type { SyncedItem } from "@planner/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { JiraMapping } from "../config";
import { createTestServer, type TestServer } from "../test-server";
import { PartialWriteError, WriteRefusedError, type WriteContext } from "../writing";
import { createJiraWriter } from "./writer";

const BASE = "https://api.atlassian.com/ex/jira/cloud-id";
const SITE = "https://example.atlassian.net";

const mapping: JiraMapping = {
  storyPointsField: "customfield_10016",
  sprintField: "customfield_10020",
  rankField: "customfield_10019",
  startDateField: "customfield_10015",
  kinds: {},
  priorities: {},
};

const people: WriteContext = {
  person: (id) =>
    ({
      "sanne@example.com": { name: "Sanne", account: "acc-sanne" },
      "ado-only@example.com": { name: "Only in Azure DevOps" },
    })[id],
};

interface IssueShape {
  key?: string;
  type?: string;
  summary?: string;
  status?: { id: string; name: string; category?: string };
  updated?: string;
  links?: unknown[];
}

function issue({ key = "SHOP-14", type = "Story", summary = "Show the delivery date", status = { id: "1", name: "To Do" }, updated = "2026-11-07T10:00:00.000+0000", links = [] }: IssueShape = {}) {
  return {
    id: "10014",
    key,
    fields: {
      summary,
      status: { id: status.id, name: status.name, statusCategory: { key: status.category ?? (status.name === "Done" ? "done" : status.name === "To Do" ? "new" : "indeterminate") } },
      issuetype: { name: type, hierarchyLevel: 0 },
      project: { key: "SHOP" },
      created: "2026-11-01T10:00:00.000+0000",
      updated,
      issuelinks: links,
      labels: [],
    },
  };
}

let server: TestServer;
let stored: ReturnType<typeof issue>;

function writer() {
  return createJiraWriter({ connection: "jira", baseUrl: BASE, email: "me@example.com", token: "write-token", projects: ["SHOP"], mapping, fetch: server.fetch, sleep: async () => {} });
}

async function current(): Promise<SyncedItem> {
  const item = await writer().readItem("SHOP-14");
  if (!item) throw new Error("no item");
  server.requests.length = 0;
  return item;
}

const transitions = {
  transitions: [
    { id: "21", name: "Start", to: { id: "3", name: "In Progress" }, isAvailable: true },
    { id: "31", name: "Review", to: { id: "4", name: "In Review" }, isAvailable: true },
    { id: "41", name: "Hidden", to: { id: "5", name: "Done" }, isAvailable: false },
  ],
};

beforeEach(() => {
  server = createTestServer(BASE);
  stored = issue();
  server.on("GET", "/rest/api/3/serverInfo", { status: 200, body: { baseUrl: SITE } });
  server.on("GET", /^\/rest\/api\/3\/issue\/SHOP-14\?fields=/, () => ({ status: 200, body: stored }));
  server.on("GET", "/rest/api/3/issue/SHOP-14/transitions", { status: 200, body: transitions });
});

describe("the Jira writer", () => {
  it("sends every field in one edit, in Jira's own shapes", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", () => {
      stored = issue({ summary: "New title", updated: "2026-11-07T11:00:00.000+0000" });
      return { status: 204 };
    });
    const outcome = await writer().update(
      await current(),
      {
        title: "New title",
        description: "Ship **it**",
        assigneeId: "sanne@example.com",
        priority: 2,
        labels: ["checkout"],
        points: 3,
        sprintId: "jira:jira/37",
        parentId: "jira:jira/SHOP-1",
      },
      people,
    );

    expect(server.writes()).toEqual([
      expect.objectContaining({
        method: "PUT",
        path: "/rest/api/3/issue/SHOP-14",
        body: {
          fields: {
            summary: "New title",
            description: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Ship " }, { type: "text", text: "it", marks: [{ type: "strong" }] }] }] },
            assignee: { accountId: "acc-sanne" },
            priority: { name: "High" },
            labels: ["checkout"],
            customfield_10016: 3,
            customfield_10020: 37,
            parent: { key: "SHOP-1" },
          },
        },
      }),
    ]);
    expect(server.writes()[0]?.headers.authorization).toBe(`Basic ${Buffer.from("me@example.com:write-token").toString("base64")}`);
    expect(outcome.item?.workItem.title).toBe("New title");
    expect(outcome.item?.workItem.source.revision).toBe("2026-11-07T11:00:00.000Z");
  });

  it("clears fields with null", async () => {
    // Points to clear: one without any sends nothing for them (below).
    stored = { ...issue(), fields: { ...issue().fields, customfield_10016: 3 } } as typeof stored;
    server.on("PUT", "/rest/api/3/issue/SHOP-14", { status: 204 });
    await writer().update(await current(), { assigneeId: null, sprintId: null, points: null, parentId: null, description: "" }, people);
    expect(server.writes()[0]?.body).toEqual({ fields: { description: null, assignee: null, customfield_10016: null, customfield_10020: null, parent: null } });
  });

  it("writes planning dates as plain days: the due date, and the start to the field the mapping names", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", { status: 204 });
    await writer().update(await current(), { startDate: "2026-11-09", endDate: "2026-11-20" }, people);
    expect(server.writes()[0]?.body).toEqual({ fields: { duedate: "2026-11-20", customfield_10015: "2026-11-09" } });
    await writer().update(await current(), { startDate: null, endDate: null }, people);
    expect(server.writes().at(-1)?.body).toEqual({ fields: { duedate: null, customfield_10015: null } });
  });

  it("says what the mapping needs for a start date when it doesn't name the field, and writes nothing", async () => {
    const { startDateField: _startDateField, ...without } = mapping;
    const bare = createJiraWriter({ connection: "jira", baseUrl: BASE, email: "me@example.com", token: "write-token", projects: ["SHOP"], mapping: without, fetch: server.fetch, sleep: async () => {} });
    const item = await current();
    await expect(bare.update(item, { startDate: "2026-11-09" }, people)).rejects.toThrow("Fill in Jira's start date field on Settings, under Mapping.");
    expect(server.writes()).toEqual([]);
  });

  it("refuses to assign someone it has no Jira account for, before sending anything", async () => {
    await expect(writer().update(await current(), { title: "x", assigneeId: "ado-only@example.com" }, people)).rejects.toThrow(
      /Only in Azure DevOps can't be assigned in Jira/,
    );
    expect(server.writes()).toEqual([]);
  });

  it("changes status through the workflow's transition", async () => {
    server.on("POST", "/rest/api/3/issue/SHOP-14/transitions", { status: 204 });
    const outcome = await writer().update(await current(), { state: "In Progress" }, people);
    expect(server.writes()).toEqual([expect.objectContaining({ method: "POST", body: { transition: { id: "21" } } })]);
    expect(outcome.response).toEqual({ edited: [], transition: { id: "21", to: "In Progress" } });
  });

  it("says which statuses the workflow allows when there's no way to the one asked for, and writes nothing", async () => {
    const attempt = writer().update(await current(), { title: "Not saved either", state: "Done" }, people);
    await expect(attempt).rejects.toBeInstanceOf(WriteRefusedError);
    await expect(attempt).rejects.toThrow("Jira's workflow has no transition from To Do to Done. From To Do it can go to: In Progress, In Review.");
    expect(server.writes()).toEqual([]);
  });

  it("says the fields were saved when only the status change fails", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", { status: 204 });
    server.on("POST", "/rest/api/3/issue/SHOP-14/transitions", { status: 400, body: { errorMessages: ["A resolution is required."] } });
    const attempt = writer().update(await current(), { title: "Saved", state: "In Review" }, people);
    await expect(attempt).rejects.toBeInstanceOf(PartialWriteError);
    await expect(attempt).rejects.toThrow(/other fields were saved, but Jira refused the status change.*A resolution is required/);
  });

  it("changes the type in an edit of its own, then the other fields and the status on the issue with its new type", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", (request) => {
      const fields = (request.body as { fields: Record<string, unknown> }).fields;
      stored = fields.issuetype ? issue({ type: "Bug", updated: "2026-11-07T11:00:00.000+0000" }) : issue({ type: "Bug", summary: "Retyped", updated: "2026-11-07T11:01:00.000+0000" });
      return { status: 204 };
    });
    server.on("POST", "/rest/api/3/issue/SHOP-14/transitions", { status: 204 });
    const outcome = await writer().update(await current(), { type: "Bug", title: "Retyped", state: "In Progress" }, people);
    expect(server.writes().map(({ method, body }) => ({ method, body }))).toEqual([
      { method: "PUT", body: { fields: { issuetype: { name: "Bug" } } } },
      { method: "PUT", body: { fields: { summary: "Retyped" } } },
      { method: "POST", body: { transition: { id: "21" } } },
    ]);
    expect(outcome.response).toEqual({ type: { from: "Story", to: "Bug" }, edited: ["summary"], transition: { id: "21", to: "In Progress" } });
    expect(outcome.item?.workItem.source.type).toBe("Bug");
  });

  it("sends nothing more when only the type changes, and the status it has stays", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", () => {
      stored = issue({ type: "Bug" });
      return { status: 204 };
    });
    const outcome = await writer().update(await current(), { type: "Bug", state: "To Do" }, people);
    expect(server.writes()).toHaveLength(1);
    expect(outcome.response).toEqual({ type: { from: "Story", to: "Bug" } });
  });

  it("says what Jira allows when it refuses the type, and that nothing changed", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", { status: 400, body: { errors: { issuetype: "The issue type selected is invalid." } } });
    const attempt = writer().update(await current(), { type: "Subtask", title: "Not saved" }, people);
    await expect(attempt).rejects.toThrow(/^Jira didn't change SHOP-14 from Story to Subtask: .*The issue type selected is invalid\..* Otherwise change it in Jira with Move\.$/s);
    expect(server.writes()).toHaveLength(1);
  });

  it("says the type changed when the rest of the draft fails after it", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", (request) => {
      if (!(request.body as { fields: Record<string, unknown> }).fields.issuetype) return { status: 400, body: { errorMessages: ["Field 'summary' cannot be set."] } };
      stored = issue({ type: "Bug" });
      return { status: 204 };
    });
    const attempt = writer().update(await current(), { type: "Bug", title: "Not this" }, people);
    await expect(attempt).rejects.toBeInstanceOf(PartialWriteError);
    await expect(attempt).rejects.toThrow(/^SHOP-14 is a Bug now, but the rest of the draft wasn't saved: .*cannot be set/);
  });

  it("moves a card by running the transition to its column's first status", async () => {
    server.on("POST", "/rest/api/3/issue/SHOP-14/transitions", { status: 204 });
    const board = {
      id: "jira:jira/42",
      source: "jira" as const,
      name: "SHOP board",
      config: {
        tool: "jira" as const,
        type: "scrum",
        projects: ["SHOP"],
        columns: [
          { name: "To Do", category: "todo" as const, statusIds: ["1"] },
          { name: "Doing", category: "in_progress" as const, statusIds: ["9", "4", "3"] },
        ],
      },
    };
    await writer().move(await current(), { board, column: "Doing" });
    expect(server.writes()).toEqual([expect.objectContaining({ body: { transition: { id: "31" } } })]);

    server.requests.length = 0;
    expect((await writer().move(await current(), { board, column: "To Do" })).response).toEqual({ unchanged: true });
    expect(server.writes()).toEqual([]);
  });

  it("ranks against a neighbor, on the rank field from the mapping", async () => {
    server.on("PUT", "/rest/agile/1.0/issue/rank", { status: 204 });
    await writer().rank(await current(), { beforeId: "jira:jira/SHOP-23", afterId: "jira:jira/SHOP-9" });
    expect(server.writes()[0]?.body).toEqual({ issues: ["SHOP-14"], rankBeforeIssue: "SHOP-23", rankCustomFieldId: 10019 });
  });

  it("reads a partial rank result as a failure", async () => {
    server.on("PUT", "/rest/agile/1.0/issue/rank", {
      status: 207,
      body: { entries: [{ issueKey: "SHOP-14", status: 503, errors: ["JIRA Agile cannot execute the rank operation at this time."] }] },
    });
    await expect(writer().rank(await current(), { afterId: "jira:jira/SHOP-9" })).rejects.toThrow("Jira couldn't reorder SHOP-14: JIRA Agile cannot execute the rank operation at this time.");
  });

  it("creates an issue, leaves out empty fields, then sets its status", async () => {
    server.on("POST", "/rest/api/3/issue", { status: 201, body: { id: "10099", key: "SHOP-99", self: "x" } });
    server.on("GET", /^\/rest\/api\/3\/issue\/SHOP-99\?fields=/, () => ({ status: 200, body: issue({ key: "SHOP-99", summary: "New", status: stored.key === "SHOP-99" ? { id: "3", name: "In Progress" } : { id: "1", name: "To Do" } }) }));
    server.on("GET", "/rest/api/3/issue/SHOP-99/transitions", { status: 200, body: transitions });
    server.on("POST", "/rest/api/3/issue/SHOP-99/transitions", () => {
      stored = issue({ key: "SHOP-99" });
      return { status: 204 };
    });

    const outcome = await writer().create({ system: "jira", project: "SHOP", type: "Story" }, { title: "New", assigneeId: null, parentId: "jira:jira/SHOP-1", state: "In Progress" }, people);

    expect(server.writes().map((r) => [r.method, r.path, r.body])).toEqual([
      ["POST", "/rest/api/3/issue", { fields: { project: { key: "SHOP" }, issuetype: { name: "Story" }, summary: "New", parent: { key: "SHOP-1" } } }],
      ["POST", "/rest/api/3/issue/SHOP-99/transitions", { transition: { id: "21" } }],
    ]);
    expect(outcome.item.workItem.id).toBe("jira:jira/SHOP-99");
    expect(outcome.item.workItem.source.state).toBe("In Progress");
  });

  it("deletes without taking subtasks along", async () => {
    server.on("DELETE", "/rest/api/3/issue/SHOP-14", { status: 204 });
    expect(await writer().delete(await current())).toEqual({ item: null, response: { deleted: "SHOP-14" } });
    expect(server.writes()).toEqual([expect.objectContaining({ method: "DELETE", path: "/rest/api/3/issue/SHOP-14" })]);
  });

  it("links with the from issue as the inward one, as real Jira reads it, and reads back the new link's id", async () => {
    // What a real site did on 2026-11-08: the inward issue is the one that "blocks" the outward one.
    server.on("POST", "/rest/api/3/issueLink", ({ body }) => {
      const { inwardIssue, outwardIssue } = body as { inwardIssue: { key: string }; outwardIssue: { key: string } };
      const onShop14 = inwardIssue.key === "SHOP-14" ? { outwardIssue } : { inwardIssue };
      stored = issue({ links: [{ id: "10500", type: { name: "Blocks" }, ...onShop14 }] });
      return { status: 201 };
    });
    const outcome = await writer().addLink(await current(), { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks" } });
    expect(server.writes()[0]?.body).toEqual({ type: { name: "Blocks" }, inwardIssue: { key: "SHOP-14" }, outwardIssue: { key: "SHOP-23" } });
    expect(outcome.relation).toEqual({ from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10500" } });
  });

  it("takes a link back out when Jira stored it the other way round, and says so", async () => {
    server.on("POST", "/rest/api/3/issueLink", () => {
      stored = issue({ links: [{ id: "10501", type: { name: "Blocks" }, inwardIssue: { key: "SHOP-23" } }] });
      return { status: 201 };
    });
    server.on("DELETE", "/rest/api/3/issueLink/10501", { status: 204 });
    await expect(
      writer().addLink(await current(), { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "blocks", source: { system: "jira", rawType: "Blocks" } }),
    ).rejects.toThrow(/other way round.*jira-links\.md/);
    expect(server.writes().map((r) => r.method)).toEqual(["POST", "DELETE"]);
  });

  it("removes a link by its id, and a link to Azure DevOps as a remote link", async () => {
    server.on("DELETE", "/rest/api/3/issueLink/10232", { status: 204 });
    server.on("DELETE", "/rest/api/3/issue/SHOP-14/remotelink/7", { status: 204 });
    const sent: string[] = [];
    await writer().removeLink(await current(), { from: "jira:jira/SHOP-15", to: "jira:jira/SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } });
    sent.push(...server.writes().map((r) => `${r.method} ${r.path}`));
    await writer().removeLink(await current(), { from: "jira:jira/SHOP-14", to: "https://dev.azure.com/x/_workitems/edit/1", type: "link", source: { system: "jira", rawType: "Remote link", linkId: "7" } });
    sent.push(...server.writes().map((r) => `${r.method} ${r.path}`));
    expect(sent).toEqual(["DELETE /rest/api/3/issueLink/10232", "DELETE /rest/api/3/issue/SHOP-14/remotelink/7"]);
  });

  it("refuses a link type Jira doesn't have", async () => {
    await expect(writer().addLink(await current(), { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "tests", source: { system: "jira", rawType: "tests" } })).rejects.toThrow(
      'Jira has no "tests" link type',
    );
  });

  it("doesn't send a change twice when the first try fails on the way, because it may have happened", async () => {
    let tries = 0;
    server.on("POST", "/rest/api/3/issue", () => {
      tries++;
      return new TypeError("fetch failed");
    });
    await expect(writer().create({ system: "jira", project: "SHOP", type: "Story" }, { title: "Once" }, people)).rejects.toThrow(/may or may not have been made/);
    expect(tries).toBe(1);

    server.on("POST", "/rest/api/3/issue", () => {
      tries++;
      return { status: 500 };
    });
    await expect(writer().create({ system: "jira", project: "SHOP", type: "Story" }, { title: "Once" }, people)).rejects.toThrow("Jira answered 500");
    expect(tries).toBe(2);
  });

  it("tries again after a rate limit, which means Jira did nothing", async () => {
    let tries = 0;
    server.on("DELETE", "/rest/api/3/issue/SHOP-14", () => (++tries === 1 ? { status: 429, headers: { "retry-after": "1" } } : { status: 204 }));
    await writer().delete(await current());
    expect(tries).toBe(2);
  });

  it("names the write token when Jira rejects it", async () => {
    server.on("DELETE", "/rest/api/3/issue/SHOP-14", { status: 401, body: { message: "Unauthorized; scope does not match" } });
    await expect(writer().delete(await current())).rejects.toThrow("the write token is missing a scope");
  });
});

describe("a Jira issue's discussion", () => {
  const doc = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
  const author = { accountId: "acc-1", displayName: "Sanne de Vries", emailAddress: "sanne@example.com" };
  const comment = (id: string, text: string, created: string) => ({ id, author, body: doc(text), created, updated: created });

  it("comes along with the issue, as Markdown, oldest first", async () => {
    stored = { ...issue(), fields: { ...issue().fields, comment: { comments: [comment("10001", "Show the window?", "2026-11-04T10:02:00.000+0000")], startAt: 0, maxResults: 1, total: 1 } } } as typeof stored;
    const item = await writer().readItem("SHOP-14");
    expect(item?.comments).toEqual([{ id: "jira:jira/SHOP-14/10001", itemId: "jira:jira/SHOP-14", author: { id: "sanne@example.com", name: "Sanne de Vries" }, body: "Show the window?", createdAt: "2026-11-04T10:02:00.000Z" }]);
    expect(server.requests.some((request) => request.path.includes("/comment?"))).toBe(false);
  });

  it("is read in full when the issue's field holds only part of it", async () => {
    stored = { ...issue(), fields: { ...issue().fields, comment: { comments: [comment("1", "One", "2026-11-01T10:00:00.000+0000")], startAt: 0, maxResults: 1, total: 3 } } } as typeof stored;
    server.on("GET", /^\/rest\/api\/3\/issue\/SHOP-14\/comment\?/, (request) =>
      request.path.includes("startAt=0")
        ? { status: 200, body: { comments: [comment("1", "One", "2026-11-01T10:00:00.000+0000"), comment("2", "Two", "2026-11-02T10:00:00.000+0000")], startAt: 0, maxResults: 2, total: 3 } }
        : { status: 200, body: { comments: [comment("3", "Three", "2026-11-03T10:00:00.000+0000")], startAt: 2, maxResults: 2, total: 3 } },
    );
    const item = await writer().readItem("SHOP-14");
    expect(item?.comments?.map((one) => one.body)).toEqual(["One", "Two", "Three"]);
  });

  it("gets a comment, posted as ADF made from Markdown, and reads it back", async () => {
    stored = { ...issue(), fields: { ...issue().fields, comment: { comments: [], startAt: 0, maxResults: 0, total: 0 } } } as typeof stored;
    server.on("POST", "/rest/api/3/issue/SHOP-14/comment", (request) => {
      const posted = comment("10002", "Shipped", "2026-11-13T12:00:00.000+0000");
      stored = { ...issue({ updated: "2026-11-13T12:00:00.000+0000" }), fields: { ...issue({ updated: "2026-11-13T12:00:00.000+0000" }).fields, comment: { comments: [{ ...posted, body: (request.body as { body: unknown }).body }], startAt: 0, maxResults: 1, total: 1 } } } as typeof stored;
      return { status: 201, body: { id: "10002" } };
    });
    const outcome = await writer().addComment(await current(), "Shipped in **2.4**.");
    expect(server.writes()[0]).toMatchObject({
      method: "POST",
      path: "/rest/api/3/issue/SHOP-14/comment",
      body: { body: { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Shipped in " }, { type: "text", text: "2.4", marks: [{ type: "strong" }] }, { type: "text", text: "." }] }] } },
    });
    expect(outcome.comment).toMatchObject({ id: "jira:jira/SHOP-14/10002", body: "Shipped in **2.4**." });
    expect(outcome.response).toEqual({ comment: "10002" });
  });
});

describe("story points an issue doesn't have", () => {
  it("clearing them sends nothing for them", async () => {
    server.on("PUT", "/rest/api/3/issue/SHOP-14", { status: 204 });
    await writer().update(await current(), { title: "New title", points: null }, people);
    const put = server.writes().find((request) => request.method === "PUT");
    expect(put?.body).toEqual({ fields: { summary: "New title" } });
  });
});

describe("a Jira issue's attachments", () => {
  const author = { accountId: "acc-1", displayName: "Sanne de Vries", emailAddress: "sanne@example.com" };
  const file = (id: string, filename: string, created: string) => ({
    self: `${BASE}/rest/api/3/attachments/${id}`,
    id,
    filename,
    author,
    created,
    size: 2_457_600,
    mimeType: "application/pdf",
    content: `https://example.atlassian.net/rest/api/3/attachment/content/${id}`,
  });
  const withFiles = (files: unknown[], updated?: string) => {
    const base = issue(updated ? { updated } : {});
    return { ...base, fields: { ...base.fields, attachment: files } } as typeof stored;
  };

  it("are asked for with the issue, and come along oldest first, opening in Jira", async () => {
    stored = withFiles([file("10011", "later.png", "2026-11-05T10:00:00.000+0000"), file("10010", "carrier-api.pdf", "2026-11-04T09:58:00.000+0000")]);
    const item = await writer().readItem("SHOP-14");
    const read = server.requests.find((request) => request.path.startsWith("/rest/api/3/issue/SHOP-14?"));
    expect(decodeURIComponent(read?.path ?? "")).toMatch(/fields=[^&]*\battachment\b/);
    expect(item?.attachments?.map((one) => one.name)).toEqual(["carrier-api.pdf", "later.png"]);
    expect(item?.attachments?.[0]).toEqual({
      id: "jira:jira/SHOP-14/10010",
      itemId: "jira:jira/SHOP-14",
      name: "carrier-api.pdf",
      size: 2_457_600,
      mimeType: "application/pdf",
      url: "https://example.atlassian.net/rest/api/3/attachment/content/10010",
      author: { id: "sanne@example.com", name: "Sanne de Vries" },
      createdAt: "2026-11-04T09:58:00.000Z",
    });
  });

  it("are left as stored when the read didn't have the field", async () => {
    expect((await writer().readItem("SHOP-14"))?.attachments).toBeUndefined();
  });

  it("get a file, sent as a multipart form with Jira's no-check header, and read it back", async () => {
    stored = withFiles([]);
    server.on("POST", "/rest/api/3/issue/SHOP-14/attachments", () => {
      const sent = file("10012", "flow.png", "2026-11-13T12:00:00.000+0000");
      stored = withFiles([sent], "2026-11-13T12:00:00.000+0000");
      return { status: 200, body: [sent] };
    });
    const outcome = await writer().addAttachment(await current(), { name: "flow.png", contentType: "image/png", content: new Uint8Array([1, 2, 3]) });
    const [post] = server.writes();
    expect(post).toMatchObject({ method: "POST", path: "/rest/api/3/issue/SHOP-14/attachments" });
    expect(post?.headers["x-atlassian-token"]).toBe("no-check");
    // The form sets its own content type, with its boundary.
    expect(post?.headers["content-type"]).toBeUndefined();
    const form = post?.body as FormData;
    const sent = form.get("file") as File;
    expect(sent.name).toBe("flow.png");
    expect(sent.type).toBe("image/png");
    expect([...new Uint8Array(await sent.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(outcome.attachment).toMatchObject({ id: "jira:jira/SHOP-14/10012", name: "flow.png" });
    expect(outcome.response).toEqual({ attachment: "10012" });
  });
});
