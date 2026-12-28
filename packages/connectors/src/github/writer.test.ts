/**
 * GitHub's writer against a pretend GitHub that keeps what it's sent (test-server.ts): which
 * calls a change makes and with what, what's refused before anything is sent, and what's said
 * when part of a change lands. The calls are GitHub's API description's (docs/notes/github-api.md);
 * no test here reaches GitHub.
 */
import { mappingSchema, type BoardSnapshot, type SyncedItem } from "@planner/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestServer, type TestServer } from "../test-server";
import { PartialWriteError, WriteRefusedError, type WriteContext } from "../writing";
import { createGithubWriter } from "./writer";

const BASE = "https://api.github.com";
const PROJECT = "acme/1";
const PROJECT_PATH = "/orgs/acme/projectsV2/1";
const STATUS_FIELD = 3;
const OPTIONS = [
  { id: "opt-todo", name: { raw: "Todo", html: "Todo" } },
  { id: "opt-doing", name: { raw: "In Progress", html: "In Progress" } },
  { id: "opt-done", name: { raw: "Done", html: "Done" } },
];

const people: WriteContext = {
  person: (id) =>
    ({
      "github-user:sam": { name: "Sam", account: "sam" },
      "github-user:robin": { name: "Robin", account: "robin" },
      "jira-only@example.com": { name: "Only in Jira" },
    })[id],
};

interface Issue {
  id: number;
  number: number;
  repository: string;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  type: string | null;
  status: string | null;
  parent: string | null;
  comments: { id: number; body: string }[];
  itemId: number;
  updated: number;
}

let server: TestServer;
let issues: Issue[];

const issueNamed = (ref: string) => {
  const found = issues.find((issue) => `${issue.repository}#${issue.number}` === ref);
  if (!found) throw new Error(`The pretend GitHub has no ${ref}.`);
  return found;
};
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 10, minutes)).toISOString();

/** A Project's item as GitHub answers it, with its Status asked for. */
function itemOf(issue: Issue) {
  const option = OPTIONS.find((candidate) => candidate.name.raw === issue.status);
  return {
    id: issue.itemId,
    content_type: "Issue",
    content: {
      id: issue.id,
      number: issue.number,
      title: issue.title,
      body: issue.body,
      state: "open",
      html_url: `https://github.com/${issue.repository}/issues/${issue.number}`,
      created_at: at(0),
      updated_at: at(issue.updated),
      comments: issue.comments.length,
      labels: issue.labels.map((name) => ({ name })),
      assignees: issue.assignees.map((login) => ({ login })),
      type: issue.type ? { name: issue.type } : null,
      ...(issue.parent ? { parent_issue_url: `${BASE}/repos/${issue.parent.replace("#", "/issues/")}` } : {}),
      repository: { full_name: issue.repository },
    },
    fields: [{ id: STATUS_FIELD, name: "Status", data_type: "single_select", value: option ?? null }],
    created_at: at(0),
    updated_at: at(issue.updated),
    archived_at: null,
  };
}

function writer() {
  return createGithubWriter({ connection: "github", token: "write-token", projects: [PROJECT], mapping: mappingSchema.parse({ github: {} }).github!, fetch: server.fetch, sleep: async () => {}, now: () => new Date(at(30)) });
}

/** The issue as the applier hands it to the writer: read with the write token, and nothing counted before the change. */
async function current(ref = "acme/shop#2"): Promise<SyncedItem> {
  const item = await writer().readItem(ref);
  if (!item) throw new Error(`${ref} wasn't read.`);
  server.requests.length = 0;
  return item;
}

const sent = () => server.writes().map((request) => [request.method, request.path, request.body]);

const board: BoardSnapshot = {
  id: "gh:acme/1",
  source: "github",
  name: "Shop",
  config: {
    tool: "github",
    project: PROJECT,
    field: { id: String(STATUS_FIELD), name: "Status" },
    columns: [
      { name: "Todo", category: "todo", optionId: "opt-todo" },
      { name: "In Progress", category: "in_progress", optionId: "opt-doing" },
      { name: "Done", category: "done", optionId: "opt-done" },
    ],
  },
};

beforeEach(() => {
  server = createTestServer(BASE);
  const issue = (number: number, more: Partial<Issue> = {}): Issue => ({
    id: 9000 + number,
    number,
    repository: "acme/shop",
    title: `Issue ${number}`,
    body: "As it was.",
    labels: [],
    assignees: [],
    type: null,
    status: "Todo",
    parent: null,
    comments: [],
    itemId: 5000 + number,
    updated: 0,
    ...more,
  });
  issues = [issue(1, { title: "Checkout" }), issue(2, { assignees: ["sam", "alex"], labels: ["bug"] }), issue(3, { parent: "acme/shop#1" }), issue(7, { repository: "other/tools", id: 9907, itemId: 5907 })];

  server.on("GET", "/users/acme", { status: 200, body: { login: "acme", type: "Organization" } });
  server.on("GET", `${PROJECT_PATH}/fields`, {
    status: 200,
    body: [
      { id: 1, name: "Title", data_type: "title" },
      { id: STATUS_FIELD, name: "Status", data_type: "single_select", options: OPTIONS },
    ],
  });
  // One issue of the Project, as the reader asks for it: by the Project's filter.
  server.on("GET", /^\/orgs\/acme\/projectsV2\/1\/items\?.*&q=/, (request) => {
    const asked = decodeURIComponent(request.path.split("&q=")[1] ?? "");
    const match = /^repo:(\S+) #(\d+)$/.exec(asked);
    return { status: 200, body: issues.filter((issue) => issue.repository === match?.[1] && issue.number === Number(match?.[2])).map(itemOf) };
  });
  server.on("GET", /^\/orgs\/acme\/projectsV2\/1\/items\/\d+\?fields%5B%5D=3$/, (request) => {
    const found = issues.find((issue) => request.path.startsWith(`${PROJECT_PATH}/items/${issue.itemId}?`));
    return found ? { status: 200, body: itemOf(found) } : { status: 404, body: { message: "Not Found" } };
  });
  server.on("GET", /^\/repos\/acme\/shop\/issues\/\d+\/comments/, (request) => {
    const number = Number(/issues\/(\d+)\//.exec(request.path)?.[1]);
    const found = issues.find((issue) => issue.repository === "acme/shop" && issue.number === number);
    return { status: 200, body: (found?.comments ?? []).map((comment) => ({ ...comment, user: { login: "sam" }, created_at: at(20), updated_at: at(20) })) };
  });

  server.on("PATCH", /^\/repos\/acme\/shop\/issues\/\d+$/, (request) => {
    const found = issueNamed(`acme/shop#${request.path.split("/").at(-1)}`);
    const body = request.body as { title?: string; body?: string; labels?: string[]; assignees?: string[]; type?: string | null };
    if (body.title !== undefined) found.title = body.title;
    if (body.body !== undefined) found.body = body.body;
    if (body.labels !== undefined) found.labels = body.labels;
    if (body.assignees !== undefined) found.assignees = body.assignees;
    if (body.type !== undefined) found.type = body.type;
    found.updated++;
    return { status: 200, body: {} };
  });
  server.on("PATCH", /^\/orgs\/acme\/projectsV2\/1\/items\/\d+$/, (request) => {
    const found = issues.find((issue) => request.path === `${PROJECT_PATH}/items/${issue.itemId}`);
    const [field] = (request.body as { fields: { id: number; value: string | null }[] }).fields;
    if (!found || field?.id !== STATUS_FIELD) return { status: 404, body: { message: "Not Found" } };
    found.status = OPTIONS.find((option) => option.id === field.value)?.name.raw ?? null;
    found.updated++;
    return { status: 200, body: {} };
  });
  server.on("POST", /^\/repos\/acme\/shop\/issues\/\d+\/sub_issues$/, (request) => {
    const parent = `acme/shop#${request.path.split("/").at(-2)}`;
    const child = issues.find((issue) => issue.id === (request.body as { sub_issue_id: number }).sub_issue_id);
    if (!child) return { status: 404, body: { message: "Not Found" } };
    child.parent = parent;
    child.updated++;
    return { status: 201, body: {} };
  });
  server.on("DELETE", /^\/repos\/acme\/shop\/issues\/\d+\/sub_issue$/, (request) => {
    const child = issues.find((issue) => issue.id === (request.body as { sub_issue_id: number }).sub_issue_id);
    if (!child) return { status: 404, body: { message: "Not Found" } };
    child.parent = null;
    child.updated++;
    return { status: 200, body: {} };
  });
  server.on("POST", /^\/repos\/acme\/shop\/issues\/\d+\/comments$/, (request) => {
    const found = issueNamed(`acme/shop#${request.path.split("/").at(-2)}`);
    const comment = { id: 700 + found.comments.length, body: (request.body as { body: string }).body };
    found.comments.push(comment);
    found.updated++;
    return { status: 201, body: { ...comment, user: { login: "sam" }, created_at: at(20), updated_at: at(20) } };
  });
  server.on("POST", "/repos/acme/shop/issues", (request) => {
    const body = request.body as { title: string; body?: string; labels?: string[]; assignees?: string[]; type?: string; parent_issue_id?: number };
    const parent = issues.find((candidate) => candidate.id === body.parent_issue_id);
    const made = issue(40, { title: body.title, body: body.body ?? "", labels: body.labels ?? [], assignees: body.assignees ?? [], type: body.type ?? null, status: null, itemId: 0, parent: parent ? `${parent.repository}#${parent.number}` : null });
    issues.push(made);
    return { status: 201, body: { id: made.id, number: made.number } };
  });
  server.on("POST", `${PROJECT_PATH}/items`, (request) => {
    const made = issues.find((candidate) => candidate.id === (request.body as { id: number }).id);
    if (!made) return { status: 404, body: { message: "Not Found" } };
    made.itemId = 5040;
    made.status = "Todo";
    return { status: 201, body: { id: made.itemId } };
  });
});

describe("an issue's own fields", () => {
  it("sends the title, the description, the labels and the type in one edit of the issue, and reads the item back by its id in the Project", async () => {
    const item = await current();
    const outcome = await writer().update(item, { title: "Checkout fails", description: "Now it says why.", labels: ["bug", "checkout"], type: "Bug" }, people);
    expect(sent()).toEqual([["PATCH", "/repos/acme/shop/issues/2", { title: "Checkout fails", body: "Now it says why.", labels: ["bug", "checkout"], type: "Bug" }]]);
    expect(outcome.item?.workItem).toMatchObject({ id: "gh:acme/shop#2", title: "Checkout fails", description: "Now it says why.", labels: ["bug", "checkout"], kind: "bug", source: { type: "Bug" } });
    expect(server.requests.map((request) => request.path)).toContain(`${PROJECT_PATH}/items/5002?fields%5B%5D=3`);
    // What the audit trail keeps names the fields, and no token.
    expect(outcome.response).toEqual({ edited: ["title", "body", "labels", "type"] });
    expect(JSON.stringify(outcome)).not.toContain("write-token");
  });

  it("sends every change with the write token as a bearer, and the API's version", async () => {
    const item = await current();
    await writer().update(item, { title: "Again" }, people);
    const [change] = server.writes();
    expect(change?.headers).toMatchObject({ authorization: "Bearer write-token", "x-github-api-version": "2026-03-10", "content-type": "application/json" });
  });

  it("takes an issue's type away for the type that means none, and leaves a type it has already", async () => {
    issueNamed("acme/shop#2").type = "Bug";
    await writer().update(await current(), { type: "Issue" }, people);
    expect(sent()).toEqual([["PATCH", "/repos/acme/shop/issues/2", { type: null }]]);
    const unchanged = await writer().update(await current(), { type: "Issue" }, people);
    expect(sent()).toEqual([]);
    expect(unchanged.response).toEqual({ edited: [] });
  });

  it("replaces the first assignee and leaves the others (choice 4), and takes only the first away for nobody", async () => {
    await writer().update(await current(), { assigneeId: "github-user:robin" }, people);
    expect(sent()).toEqual([["PATCH", "/repos/acme/shop/issues/2", { assignees: ["robin", "alex"] }]]);
    await writer().update(await current(), { assigneeId: null }, people);
    expect(sent()).toEqual([["PATCH", "/repos/acme/shop/issues/2", { assignees: ["alex"] }]]);
  });

  it("refuses somebody GitHub never showed, before anything is sent", async () => {
    const item = await current();
    await expect(writer().update(item, { title: "Not sent", assigneeId: "jira-only@example.com" }, people)).rejects.toThrow(/Only in Jira can't be assigned in GitHub: the sync has never seen them there/);
    expect(sent()).toEqual([]);
  });

  it("refuses the fields a Project keeps as its own, which aren't mapped yet", async () => {
    const item = await current();
    const refused = writer().update(item, { title: "Not sent", points: 3, endDate: "2026-12-31" }, people);
    await expect(refused).rejects.toBeInstanceOf(WriteRefusedError);
    await expect(refused).rejects.toThrow("GitHub keeps points, end date in a Project's own fields, which this app doesn't change yet. Take them out of the draft, and set them on GitHub.");
    expect(sent()).toEqual([]);
  });
});

describe("the status", () => {
  it("sets the Project's Status to the option of that name, by its id", async () => {
    const outcome = await writer().update(await current(), { state: "In Progress" }, people);
    expect(sent()).toEqual([["PATCH", `${PROJECT_PATH}/items/5002`, { fields: [{ id: STATUS_FIELD, value: "opt-doing" }] }]]);
    expect(outcome.item?.workItem).toMatchObject({ status: "in_progress", source: { state: "In Progress" } });
  });

  it("clears it for an item without a Status, and sends nothing for the one it has", async () => {
    await writer().update(await current(), { state: "No Status" }, people);
    expect(sent()).toEqual([["PATCH", `${PROJECT_PATH}/items/5002`, { fields: [{ id: STATUS_FIELD, value: null }] }]]);
    await writer().update(await current(), { state: "No Status" }, people);
    expect(sent()).toEqual([]);
  });

  it("refuses a status the Project doesn't have, and says which it has", async () => {
    const item = await current();
    await expect(writer().update(item, { title: "Not sent", state: "Blocked" }, people)).rejects.toThrow('acme/1 has no Status "Blocked". It has: Todo, In Progress, Done.');
    expect(sent()).toEqual([]);
  });

  it("says what was saved when GitHub refuses the status after the issue's edit", async () => {
    server.on("PATCH", /^\/orgs\/acme\/projectsV2\/1\/items\/\d+$/, { status: 422, body: { message: "Validation Failed" } });
    const item = await current();
    const failed = await writer()
      .update(item, { title: "Checkout fails", state: "Done" }, people)
      .catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(PartialWriteError);
    const partial = failed as PartialWriteError;
    expect(partial.message).toMatch(/^Saved on acme\/shop#2: title\. GitHub refused the status: /);
    // The item as it is now, so the snapshot follows what did land.
    expect(partial.item?.workItem).toMatchObject({ title: "Checkout fails", source: { state: "Todo" } });
  });

  it("moves a card by setting Status alone, and sends nothing for the column it's in", async () => {
    const outcome = await writer().move(await current(), { board, column: "Done" });
    expect(sent()).toEqual([["PATCH", `${PROJECT_PATH}/items/5002`, { fields: [{ id: STATUS_FIELD, value: "opt-done" }] }]]);
    expect(outcome.item?.workItem.source.state).toBe("Done");
    const again = await writer().move(await current(), { board, column: "Done" });
    expect([sent(), again.response]).toEqual([[], { unchanged: true }]);
  });

  it("refuses a column the Project doesn't have", async () => {
    const item = await current();
    await expect(writer().move(item, { board, column: "Blocked" })).rejects.toThrow("Shop has no column Blocked. The next sync refreshes the Project's columns.");
    expect(sent()).toEqual([]);
  });
});

describe("the parent", () => {
  it("reads an issue's parent from the issue itself", async () => {
    expect((await current("acme/shop#3")).workItem.parentId).toBe("gh:acme/shop#1");
    expect((await current("acme/shop#2")).workItem.parentId).toBeUndefined();
  });

  it("makes the issue a sub-issue of its new parent, by the issue's own id, taking it from the parent it had", async () => {
    const outcome = await writer().update(await current(), { parentId: "gh:acme/shop#1" }, people);
    expect(sent()).toEqual([["POST", "/repos/acme/shop/issues/1/sub_issues", { sub_issue_id: 9002, replace_parent: true }]]);
    expect(outcome.item?.workItem.parentId).toBe("gh:acme/shop#1");
    expect(outcome.response).toEqual({ edited: [], parent: "acme/shop#1" });
  });

  it("takes it out from under the parent it has, and sends nothing for the parent it has already", async () => {
    const outcome = await writer().update(await current("acme/shop#3"), { parentId: null }, people);
    expect(sent()).toEqual([["DELETE", "/repos/acme/shop/issues/1/sub_issue", { sub_issue_id: 9003 }]]);
    expect(outcome.item?.workItem.parentId).toBeUndefined();
    issueNamed("acme/shop#3").parent = "acme/shop#1";
    await writer().update(await current("acme/shop#3"), { parentId: "gh:acme/shop#1" }, people);
    expect(sent()).toEqual([]);
  });

  it("refuses a parent of another owner, which GitHub doesn't take, and one no Project here holds", async () => {
    const item = await current();
    await expect(writer().update(item, { parentId: "gh:other/tools#7" }, people)).rejects.toThrow(
      "GitHub takes a sub-issue only under an issue of the same owner: acme/shop#2 is acme's and other/tools#7 is other's. Pick a parent among acme's issues.",
    );
    await expect(writer().update(item, { parentId: "gh:acme/shop#99" }, people)).rejects.toThrow("acme/shop#99 isn't in a Project this app reads any more, so it can't be made a parent from here. Nothing was changed.");
    await expect(writer().update(item, { parentId: "jira:jira/SHOP-1" }, people)).rejects.toThrow("jira:jira/SHOP-1 isn't a GitHub issue, and a GitHub issue's parent has to be one.");
    expect(sent()).toEqual([]);
  });
});

describe("a new issue", () => {
  it("is made in its parent's repository as a sub-issue of it, added to the Project, and given its status", async () => {
    const made = await writer().create({ system: "github", project: PROJECT, type: "Bug" }, { title: "Cart forgets its coupon", description: "After a reload.", labels: ["checkout"], assigneeId: "github-user:sam", parentId: "gh:acme/shop#1", state: "In Progress" }, people);
    expect(sent()).toEqual([
      ["POST", "/repos/acme/shop/issues", { title: "Cart forgets its coupon", body: "After a reload.", labels: ["checkout"], assignees: ["sam"], type: "Bug", parent_issue_id: 9001 }],
      ["POST", `${PROJECT_PATH}/items`, { type: "Issue", id: 9040 }],
      ["PATCH", `${PROJECT_PATH}/items/5040`, { fields: [{ id: STATUS_FIELD, value: "opt-doing" }] }],
    ]);
    expect(made.item.workItem).toMatchObject({ id: "gh:acme/shop#40", title: "Cart forgets its coupon", kind: "bug", parentId: "gh:acme/shop#1", source: { project: PROJECT, state: "In Progress", type: "Bug" } });
    expect(made.response).toEqual({ created: "acme/shop#40", project: PROJECT });
  });

  it("leaves out what it doesn't have: no type for a plain issue, and the status the Project gives it", async () => {
    await writer().create({ system: "github", project: PROJECT, type: "Issue" }, { title: "Plain", parentId: "gh:acme/shop#1" }, people);
    expect(sent()).toEqual([
      ["POST", "/repos/acme/shop/issues", { title: "Plain", parent_issue_id: 9001 }],
      ["POST", `${PROJECT_PATH}/items`, { type: "Issue", id: 9040 }],
    ]);
  });

  it("is refused without a parent: there's no repository to make it in yet (choice 8)", async () => {
    await expect(writer().create({ system: "github", project: PROJECT, type: "Issue" }, { title: "Nowhere" }, people)).rejects.toThrow(
      "A new GitHub issue is made in a repository, and this app can't ask which one yet. Give it a parent, so it goes into its parent's repository, or make it on GitHub. Nothing was changed.",
    );
    expect(sent()).toEqual([]);
  });

  it("says the issue exists when adding it to the Project fails, so the draft isn't applied twice", async () => {
    server.on("POST", `${PROJECT_PATH}/items`, { status: 403, body: { message: "Resource not accessible by personal access token" } });
    await expect(writer().create({ system: "github", project: PROJECT, type: "Issue" }, { title: "Half made", parentId: "gh:acme/shop#1" }, people)).rejects.toThrow(
      /^Created acme\/shop#40 on GitHub, but couldn't add it to acme\/1: .* Add it to the Project on GitHub, and discard this draft: applying it again would make a second issue\.$/,
    );
  });
});

describe("a comment, and what isn't done from here", () => {
  it("posts a comment as the Markdown it is, and hands back the comment GitHub stored", async () => {
    const outcome = await writer().addComment(await current(), "Fixed in **the next** release.");
    expect(sent()).toEqual([["POST", "/repos/acme/shop/issues/2/comments", { body: "Fixed in **the next** release." }]]);
    expect(outcome.comment).toMatchObject({ id: "gh:acme/shop#2/700", itemId: "gh:acme/shop#2", body: "Fixed in **the next** release." });
    expect(outcome.item?.comments).toHaveLength(1);
  });

  it("refuses a delete, a file, a link and a card's new place, each in words, and sends nothing", async () => {
    const item = await current();
    const relation = { type: "blocks", from: "gh:acme/shop#2", to: "gh:acme/shop#1", source: { system: "github", rawType: "blocked_by" } } as const;
    const refusals = [
      [writer().delete(item), "A GitHub issue isn't deleted from this app: on GitHub a delete is for good. Delete acme/shop#2 on GitHub, or close it there as not planned."],
      [writer().addAttachment(item, { name: "a.txt", contentType: "text/plain", content: new Uint8Array() }), "GitHub takes no file from this app: its API has no upload. Add the file to the issue on GitHub."],
      [writer().addLink(item, relation), "Links between GitHub issues aren't read or changed by this app yet. Add the link on GitHub."],
      [writer().removeLink(item, relation), "Links between GitHub issues aren't read or changed by this app yet. Remove the link on GitHub."],
      [writer().rank(item, { afterId: "gh:acme/shop#1" }), "A card's place in its column can't be changed in a GitHub Project from this app yet. Move it on GitHub; the next whole read brings the new order."],
    ] as const;
    for (const [refused, words] of refusals) {
      await expect(refused).rejects.toBeInstanceOf(WriteRefusedError);
      await expect(refused).rejects.toThrow(words);
    }
    expect(sent()).toEqual([]);
    // No image store either, so the applier refuses an image in a description before anything is sent.
    expect(writer().uploadImage).toBeUndefined();
  });
});

describe("a change that GitHub holds back or refuses", () => {
  it("waits out a limit and sends the change once more, since GitHub did nothing", async () => {
    let asked = 0;
    server.on("PATCH", "/repos/acme/shop/issues/2", () => (asked++ === 0 ? { status: 403, body: { message: "You have exceeded a secondary rate limit." }, headers: { "retry-after": "2" } } : { status: 200, body: {} }));
    const item = await current();
    await writer().update(item, { title: "Once more" }, people);
    expect(server.writes()).toHaveLength(2);
  });

  it("doesn't send again a change GitHub refused for another reason, and says what GitHub said", async () => {
    server.on("PATCH", "/repos/acme/shop/issues/2", { status: 403, body: { message: "Resource not accessible by personal access token" } });
    const item = await current();
    await expect(writer().update(item, { title: "Refused" }, people)).rejects.toThrow(/the account behind the write token has no permission for this.*GitHub said: Resource not accessible by personal access token/);
    expect(server.writes()).toHaveLength(1);
  });

  it("says the change may have been made when GitHub couldn't be reached, and doesn't try again", async () => {
    server.on("PATCH", "/repos/acme/shop/issues/2", new Error("socket hang up"));
    const item = await current();
    await expect(writer().update(item, { title: "Lost" }, people)).rejects.toThrow("The change may or may not have been made: check the issue on GitHub before trying again.");
    expect(server.writes()).toHaveLength(1);
  });
});
