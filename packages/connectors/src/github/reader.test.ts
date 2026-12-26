import { mappingSchema, statusCategoryByName, type GithubMapping, type ItemPage, type SyncedItem } from "@planner/core";
import { describe, expect, it } from "vitest";
import { createReplayFetch, loadFixtureFile } from "../fixtures";
import type { FetchLike } from "../http";
import { placementsForItem } from "../placements";
import { kindOf, parentOfUrl, parseIssueRef, statusOf } from "./map";
import { createGithubReader, githubBoardId, parseProjectRef } from "./reader";

const BASE = "https://api.github.com";
const fixture = loadFixtureFile("github.json");
const PROJECT = "acme/1";
const NOW = new Date("2026-12-19T20:00:00.000Z");

/** GitHub's part of the mapping as the schema fills it in, with what a test changes. */
const mappingWith = (part: Partial<GithubMapping> = {}): GithubMapping => {
  const whole = mappingSchema.parse({ github: part }).github;
  if (!whole) throw new Error("The mapping has no GitHub part.");
  return whole;
};

function setup(overrides: { mapping?: Partial<GithubMapping>; fetch?: FetchLike } = {}) {
  const sent: { url: string; method: string; headers: Record<string, string> }[] = [];
  const replay = createReplayFetch(fixture.exchanges, BASE);
  const fetch: FetchLike = (url, init) => {
    sent.push({ url, method: init.method ?? "GET", headers: init.headers as Record<string, string> });
    return (overrides.fetch ?? replay)(url, init);
  };
  const reader = createGithubReader({ connection: "github", token: "not-a-token", projects: [PROJECT], mapping: mappingWith(overrides.mapping), fetch, now: () => NOW, sleep: async () => {} });
  return { reader, sent, replay };
}

async function all(pages: AsyncIterable<ItemPage>): Promise<ItemPage[]> {
  const read: ItemPage[] = [];
  for await (const page of pages) read.push(page);
  return read;
}

const byId = (pages: readonly ItemPage[]) => new Map(pages.flatMap((page) => page.items).map((item) => [item.workItem.source.externalId, item]));
const the = (items: Map<string, SyncedItem>, id: string): SyncedItem => {
  const item = items.get(id);
  if (!item) throw new Error(`${id} wasn't read.`);
  return item;
};

describe("reading a Project whole", () => {
  it("reads every issue over both pages, and leaves out the pull request and the draft, counted", async () => {
    const { reader, sent } = setup();
    const pages = await all(reader.readItems(PROJECT, null));
    expect(pages.map((page) => [page.items.length, page.ignored, page.skipped.length])).toEqual([
      [5, 1, 0],
      [3, 1, 0],
    ]);
    expect(pages.flatMap((page) => page.items).map((item) => item.workItem.id)).toEqual([
      "gh:acme/shop#1",
      "gh:acme/shop#2",
      "gh:acme/shop#3",
      "gh:acme/shop#4",
      "gh:acme/web#1",
      "gh:acme/web#2",
      "gh:acme/web#3",
      "gh:acme/web#4",
    ]);
    expect(pages.every((page) => page.asOf === NOW.toISOString())).toBe(true);
    // The second page is asked for where the first one's Link header points, which is another path.
    expect(sent.filter((request) => request.url.includes("/items?")).map((request) => request.url.slice(BASE.length))).toEqual([
      "/orgs/acme/projectsV2/1/items?per_page=100&fields%5B%5D=3",
      "/organizations/1001/projectsV2/1/items?per_page=100&fields%5B%5D=3&after=CURSOR2",
    ]);
  });

  it("only ever sends GET, with the token as a bearer and the API's version", async () => {
    const { reader, sent } = setup();
    await all(reader.readItems(PROJECT, null));
    await reader.readCatalog();
    await reader.discover();
    expect(new Set(sent.map((request) => request.method))).toEqual(new Set(["GET"]));
    expect(sent.every((request) => request.headers.authorization === "Bearer not-a-token" && request.headers["x-github-api-version"] === "2026-03-10")).toBe(true);
    expect(sent.every((request) => request.url.startsWith(`${BASE}/`))).toBe(true);
  });

  it("maps an issue as the work item it is", async () => {
    const { reader } = setup();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    const item = the(items, "acme/shop#2");
    expect(item.workItem).toEqual({
      id: "gh:acme/shop#2",
      kind: "task",
      title: "Show the delivery date on the order page",
      description: "What happens now, and what should happen.\n\n- [ ] first step\n- [ ] second step",
      status: "in_progress",
      assignee: { id: "github-user:sam", name: "Sam Lee" },
      rank: "000001",
      labels: [],
      createdAt: "2026-10-02T09:00:00.000Z",
      // The item changed after its issue did: the later of the two.
      updatedAt: "2026-12-19T19:00:03.000Z",
      source: { system: "github", project: PROJECT, externalId: "acme/shop#2", url: "https://github.com/acme/shop/issues/2", type: "Issue", state: "In Progress", revision: "2026-12-19T19:00:03.000Z" },
    });
    expect(item.relations).toEqual([]);
    expect(item.rankUnread).toBeUndefined();
    // Both assignees are people the sync knows; the first is the item's.
    expect(item.people).toEqual([
      { id: "github-user:sam", name: "Sam Lee", githubLogin: "sam" },
      { id: "github-user:robin", name: "robin", githubLogin: "robin" },
    ]);
  });

  it("gives each item its place in the Project's list as its rank, the left-out ones counted too", async () => {
    const { reader } = setup();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    // shop#2 is followed by the pull request, and web#1 by the draft.
    expect([...items.values()].map((item) => item.workItem.rank)).toEqual(["000000", "000001", "000003", "000004", "000005", "000007", "000008", "000009"]);
  });

  it("reads a state from Status and from open or closed", async () => {
    const { reader } = setup();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    const stateOf = (id: string) => [the(items, id).workItem.source.state, the(items, id).workItem.status];
    expect(stateOf("acme/shop#1")).toEqual(["Todo", "todo"]);
    expect(stateOf("acme/shop#2")).toEqual(["In Progress", "in_progress"]);
    // Closed as completed is done, and closed as not planned was never done, whatever Status says.
    expect(stateOf("acme/shop#3")).toEqual(["Done", "done"]);
    expect(stateOf("acme/shop#4")).toEqual(["Todo", "removed"]);
    // No Status at all: to do, and named as GitHub heads that column.
    expect(stateOf("acme/web#1")).toEqual(["No Status", "todo"]);
  });

  it("takes a kind from the issue's type, else a task: its labels say nothing", async () => {
    const { reader } = setup();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    const kindAndType = (id: string) => [the(items, id).workItem.kind, the(items, id).workItem.source.type];
    expect(kindAndType("acme/web#2")).toEqual(["bug", "Bug"]);
    expect(the(items, "acme/web#3").workItem.labels).toContain("bug");
    expect(kindAndType("acme/web#3")).toEqual(["task", "Issue"]);
    expect(kindAndType("acme/web#4")).toEqual(["task", "Issue"]);
  });

  it("knows a person by their public email when they show one, and writes a description's line ends one way", async () => {
    const { reader } = setup();
    const item = the(byId(await all(reader.readItems(PROJECT, null))), "acme/web#4");
    expect(item.workItem.assignee).toEqual({ id: "alex@example.com", name: "Alex Kim", email: "alex@example.com" });
    expect(item.workItem.description).toBe("First line\nSecond line, which mentions acme/shop #2\n");
  });

  it("reads the comments of an issue that has any, oldest first, and asks nothing for the others", async () => {
    const { reader, sent } = setup();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    expect(the(items, "acme/shop#2").comments).toEqual([
      { id: "gh:acme/shop#2/7001", itemId: "gh:acme/shop#2", author: { id: "github-user:sam", name: "Sam Lee" }, body: "Seen on the test shop as well.\nIt started after the last release.", createdAt: "2026-12-01T12:00:00.000Z" },
      { id: "gh:acme/shop#2/7002", itemId: "gh:acme/shop#2", author: { id: "github-user:sam", name: "Sam Lee" }, body: "Fixed in the branch; needs a look.", createdAt: "2026-12-02T12:00:00.000Z", updatedAt: "2026-12-03T12:00:00.000Z" },
    ]);
    // An issue without comments has none, said so: the sync then clears what it stored.
    expect(the(items, "acme/shop#1").comments).toEqual([]);
    expect(sent.filter((request) => request.url.includes("/comments")).map((request) => request.url.slice(BASE.length))).toEqual(["/repos/acme/shop/issues/2/comments?per_page=100"]);
    // Each person is looked up once, however many issues they're on.
    expect(sent.filter((request) => request.url.endsWith("/users/sam"))).toHaveLength(1);
  });

  it("keeps the item as GitHub sent it, with each field's value by the field's id and the repository cut down", async () => {
    const { reader } = setup();
    const raw = the(byId(await all(reader.readItems(PROJECT, null))), "acme/shop#2").raw as { values: Record<string, { id: string }>; content: { repository: Record<string, unknown> } };
    expect(raw.values["3"]?.id).toBe("47fc9ee4");
    expect(raw.content.repository).toEqual({ id: expect.any(Number), name: "shop", full_name: "acme/shop", private: false, html_url: "https://github.com/acme/shop" });
  });

  it("skips an item it can't read, and says which, without losing the page", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) => {
      const response = await replay(url, init);
      if (!url.includes("/orgs/acme/projectsV2/1/items?")) return response;
      const items = (await response.json()) as { content: Record<string, unknown> }[];
      // The first issue comes without its times.
      delete items[0]?.content.updated_at;
      return new Response(JSON.stringify(items), { status: 200, headers: response.headers });
    };
    const [first] = await all(setup({ fetch }).reader.readItems(PROJECT, null));
    expect(first?.items).toHaveLength(4);
    expect(first?.skipped).toEqual([{ externalId: "acme/shop#1", itemId: "gh:acme/shop#1", reason: "GitHub response doesn't match what we expect, at: updated_at." }]);
  });

  it("takes a Status option's meaning from Mapping when it's set there", async () => {
    const { reader } = setup({ mapping: { statuses: { Todo: "in_progress" } } });
    const items = byId(await all(reader.readItems(PROJECT, null)));
    expect(the(items, "acme/shop#1").workItem.status).toBe("in_progress");
  });
});

/**
 * An issue's parent. No issue of mine is a sub-issue yet, so the recorded answers have none: these
 * put `parent_issue_url` into them by hand, in the two forms GitHub's API description allows
 * (docs/notes/github-api.md).
 */
describe("an issue's parent", () => {
  const withParents = (urls: Record<number, string>, more?: (url: string) => Response | undefined): FetchLike => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    return async (url, init) => {
      const own = more?.(url);
      if (own) return own;
      const response = await replay(url, init);
      if (!url.includes("/orgs/acme/projectsV2/1/items?")) return response;
      const items = (await response.json()) as { content: { number: number; parent_issue_url?: string; repository?: { full_name: string } } }[];
      for (const item of items) {
        const parent = item.content.repository?.full_name === "acme/shop" ? urls[item.content.number] : undefined;
        if (parent) item.content.parent_issue_url = parent;
      }
      return new Response(JSON.stringify(items), { status: 200, headers: response.headers });
    };
  };

  it("is read from the issue when it names its parent's own address, with no request more", async () => {
    const { reader, sent } = setup({ fetch: withParents({ 2: `${BASE}/repos/acme/web/issues/1` }) });
    const items = byId(await all(reader.readItems(PROJECT, null)));
    // A parent in another repository of the same owner: GitHub takes that.
    expect(the(items, "acme/shop#2").workItem.parentId).toBe("gh:acme/web#1");
    expect(the(items, "acme/shop#1").workItem.parentId).toBeUndefined();
    expect(sent.filter((request) => request.url.endsWith("/parent"))).toEqual([]);
  });

  it("is asked for when the issue only says where to ask, once for each sub-issue", async () => {
    const parent = (url: string) =>
      url === `${BASE}/repos/acme/shop/issues/2/parent` ? new Response(JSON.stringify({ id: 9001, number: 1, repository_url: `${BASE}/repos/acme/shop` }), { status: 200, headers: { "content-type": "application/json" } }) : undefined;
    const { reader, sent } = setup({ fetch: withParents({ 2: `${BASE}/repos/acme/shop/issues/2/parent` }, parent) });
    const items = byId(await all(reader.readItems(PROJECT, null)));
    expect(the(items, "acme/shop#2").workItem.parentId).toBe("gh:acme/shop#1");
    expect(sent.filter((request) => request.url.endsWith("/parent")).map((request) => request.url)).toEqual([`${BASE}/repos/acme/shop/issues/2/parent`]);
  });

  it("stays unread when GitHub has no parent after all, or names it in a way this app doesn't know", async () => {
    const gone = (url: string) => (url.endsWith("/parent") ? new Response(JSON.stringify({ message: "Not Found" }), { status: 404, headers: { "content-type": "application/json" } }) : undefined);
    const { reader } = setup({ fetch: withParents({ 2: `${BASE}/repos/acme/shop/issues/2/parent`, 3: "https://example.com/somewhere/else" }, gone) });
    const items = byId(await all(reader.readItems(PROJECT, null)));
    expect(the(items, "acme/shop#2").workItem.parentId).toBeUndefined();
    expect(the(items, "acme/shop#3").workItem.parentId).toBeUndefined();
  });

  it("reads the address two ways, and nothing from another site", () => {
    expect(parentOfUrl(`${BASE}/repos/acme/shop/issues/12`)).toEqual({ id: "gh:acme/shop#12" });
    expect(parentOfUrl(`${BASE}/repos/acme/shop/issues/15/parent`)).toEqual({ ask: true });
    for (const not of [null, undefined, "", "https://github.com/acme/shop/issues/12", "https://evil.example/repos/acme/shop/issues/12", `${BASE}/repos/acme/shop/issues/12/comments`]) {
      expect(parentOfUrl(not), String(not)).toBeUndefined();
    }
  });
});

describe("reading what changed", () => {
  it("asks the Project for what changed since the day before, and hands on what changed after the moment", async () => {
    const { reader, sent } = setup();
    const pages = await all(reader.readItems(PROJECT, new Date("2026-12-18T00:00:00Z")));
    expect(sent.find((request) => request.url.includes("/items?"))?.url.slice(BASE.length)).toBe("/orgs/acme/projectsV2/1/items?per_page=100&fields%5B%5D=3&q=updated%3A%3E%3D2026-12-17");
    // The filter also brought web#4, changed earlier on the 17th: that one was read before.
    expect(pages.flatMap((page) => page.items).map((item) => [item.workItem.id, item.workItem.updatedAt])).toEqual([
      ["gh:acme/shop#2", "2026-12-18T10:00:03.000Z"],
      ["gh:acme/web#2", "2026-12-18T11:30:03.000Z"],
    ]);
  });

  it("gives those items no rank and says so, since their place is known from the whole list alone", async () => {
    const { reader } = setup();
    const items = (await all(reader.readItems(PROJECT, new Date("2026-12-18T00:00:00Z")))).flatMap((page) => page.items);
    expect(items.map((item) => [item.workItem.rank, item.rankUnread])).toEqual([
      [undefined, true],
      [undefined, true],
    ]);
  });
});

describe("one issue", () => {
  it("finds the issue itself among what mentions it, and null when no Project holds it", async () => {
    const { reader } = setup();
    const found = await reader.readItem("acme/shop#2");
    expect(found?.workItem.id).toBe("gh:acme/shop#2");
    expect(found?.rankUnread).toBe(true);
    expect(found?.comments).toHaveLength(2);
    await expect(reader.readItem("acme/shop#99")).resolves.toBeNull();
    await expect(reader.readItem("SHOP-14")).resolves.toBeNull();
  });

  it("reads one item of a Project by its id there, as the writer does after a change, and null when the Project doesn't hold it", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) => {
      const asked = /\/orgs\/acme\/projectsV2\/1\/items\/(\d+)\?fields%5B%5D=3$/.exec(url);
      if (!asked) return replay(url, init);
      const list = (await (await replay(`${BASE}/orgs/acme/projectsV2/1/items?per_page=100&fields%5B%5D=3`, init)).json()) as { id: number }[];
      const item = list.find((candidate) => candidate.id === Number(asked[1]));
      return new Response(JSON.stringify(item ?? { message: "Not Found" }), { status: item ? 200 : 404, headers: { "content-type": "application/json" } });
    };
    const { reader } = setup({ fetch });
    const whole = the(byId(await all(reader.readItems(PROJECT, null))), "acme/shop#2");
    const kept = whole.raw as { id: number };
    const one = await reader.readProjectItem(PROJECT, kept.id);
    // The same item as the sync reads it, but for its place in the list, which one item doesn't say.
    expect(one?.workItem).toEqual({ ...whole.workItem, rank: undefined });
    expect(one?.comments).toEqual(whole.comments);
    await expect(reader.readProjectItem(PROJECT, 1)).resolves.toBeNull();
  });
});

describe("the catalog", () => {
  it("has a board for the Project, its Status options in order as the columns", async () => {
    const { reader } = setup();
    const catalog = await reader.readCatalog();
    expect(catalog.errors).toEqual([]);
    expect(catalog.boardsComplete).toBe(true);
    expect(catalog.boards).toEqual([
      {
        id: "gh:acme/1",
        source: "github",
        name: "Shop work",
        config: {
          tool: "github",
          project: PROJECT,
          field: { id: "3", name: "Status" },
          columns: [
            { name: "Todo", category: "todo", optionId: "f75ad846" },
            { name: "In Progress", category: "in_progress", optionId: "47fc9ee4" },
            { name: "Done", category: "done", optionId: "98236657" },
          ],
          url: "https://github.com/orgs/acme/projects/1",
        },
      },
    ]);
    expect(githubBoardId(PROJECT)).toBe("gh:acme/1");
  });

  it("has the organization's issue types and one for an issue without a type, each with the Status options as its states", async () => {
    const { reader } = setup();
    const { types } = await reader.readCatalog();
    expect(types.map((type) => [type.name, type.kind])).toEqual([
      ["Task", "task"],
      ["Bug", "bug"],
      ["Feature", "feature"],
      ["Issue", "task"],
    ]);
    expect(types[0]?.states).toEqual([
      { name: "Todo", category: "todo" },
      { name: "In Progress", category: "in_progress" },
      { name: "Done", category: "done" },
      { name: "No Status", category: "todo" },
    ]);
  });

  it("names the scope to tick when the token may not list the organization's issue types, and has the rest", async () => {
    const replay = createReplayFetch(fixture.exchanges, BASE);
    const fetch: FetchLike = async (url, init) => (url.endsWith("/orgs/acme/issue-types") ? new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }) : replay(url, init));
    const catalog = await setup({ fetch }).reader.readCatalog();
    expect(catalog.errors).toHaveLength(1);
    expect(catalog.errors[0]).toMatch(/^The issue types of acme\/1 couldn't be read: .*tick read:org and select Update token/);
    expect(catalog.types.map((type) => type.name)).toEqual(["Issue"]);
    expect(catalog.boards).toHaveLength(1);
    expect(catalog.boardsComplete).toBe(true);
  });

  it("puts each card in its Status option's column, and one without a Status in none", async () => {
    const { reader } = setup();
    const { boards } = await reader.readCatalog();
    const items = byId(await all(reader.readItems(PROJECT, null)));
    expect(placementsForItem(boards, the(items, "acme/shop#2"))).toEqual([{ itemId: "gh:acme/shop#2", boardId: "gh:acme/1", column: "In Progress" }]);
    expect(placementsForItem(boards, the(items, "acme/shop#3"))).toEqual([{ itemId: "gh:acme/shop#3", boardId: "gh:acme/1", column: "Done" }]);
    expect(placementsForItem(boards, the(items, "acme/web#1"))).toEqual([]);
  });

  it("says a Project that can't be read, and leaves its board alone", async () => {
    const reader = createGithubReader({ connection: "github", token: "not-a-token", projects: ["acme/2"], mapping: mappingWith(), fetch: createReplayFetch(fixture.exchanges, BASE), sleep: async () => {} });
    const catalog = await reader.readCatalog();
    expect(catalog.boards).toEqual([]);
    expect(catalog.boardsComplete).toBe(false);
    expect(catalog.errors[0]).toContain("acme/2 couldn't be read");
  });
});

describe("counting, the token's owner, and what Mapping can offer", () => {
  it("counts the Project's issues by type, without the pull request and the draft", async () => {
    await expect(setup().reader.countByType(PROJECT)).resolves.toEqual({ Issue: 7, Bug: 1 });
  });

  it("says whose token it is, by their email in lower case", async () => {
    await expect(setup().reader.whoAmI()).resolves.toEqual({ id: "alex@example.com", name: "Alex Kim", githubLogin: "alex" });
  });

  it("doesn't fail when GitHub won't say who the token is", async () => {
    const fetch: FetchLike = async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    await expect(setup({ fetch }).reader.whoAmI()).resolves.toBeUndefined();
  });

  it("tries every read and finds the Status options and the types", async () => {
    const discovery = await setup().reader.discover();
    expect(discovery.checks.filter((line) => !line.ok)).toEqual([]);
    expect(discovery.checks.map((line) => line.label)).toEqual(["Who the token is", "acme/1: the Project", "acme/1: its fields", "acme/1: Status", "acme/1: issue types", "acme/1: its items"]);
    expect(discovery.checks.at(-1)?.detail).toBe("8 issues: 7 Issue, 1 Bug");
    expect(discovery.found).toEqual({ github: { statuses: ["Todo", "In Progress", "Done"], types: ["Task", "Bug", "Feature"] } });
  });

  it("says what's wrong, and what to do, when the token is refused", async () => {
    const fetch: FetchLike = async () => new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 });
    const discovery = await setup({ fetch }).reader.discover();
    expect(discovery.checks[0]).toMatchObject({ label: "Who the token is", ok: false });
    expect(discovery.checks[0]?.detail).toContain("GitHub rejected the read token");
  });
});

describe("the parts", () => {
  it("reads a Project and an issue from how sluis names them, and nothing else", () => {
    expect(parseProjectRef("acme/1")).toEqual({ owner: "acme", number: 1 });
    expect(() => parseProjectRef("acme")).toThrow("its owner and number");
    expect(() => parseProjectRef("acme/shop/1")).toThrow();
    expect(() => parseProjectRef("../orgs/x/1")).toThrow();
    expect(parseIssueRef("acme/shop#12")).toEqual({ repository: "acme/shop", number: 12 });
    expect(parseIssueRef("shop#12")).toBeUndefined();
    expect(parseIssueRef("acme/shop#12 and more")).toBeUndefined();
  });

  it("names a kind by the type's own name when Mapping doesn't", () => {
    const mapping = mappingWith({ kinds: { Incident: "bug" } });
    expect(["Bug", "Feature", "Epic", "Story", "Task", "Incident", "Question"].map((type) => kindOf(type, mapping))).toEqual(["bug", "feature", "epic", "story", "task", "bug", "task"]);
    // No type at all.
    expect(kindOf(undefined, mapping)).toBe("task");
  });

  it("reads what a state means", () => {
    const mapping = mappingWith({ statuses: { Parked: "done" } });
    expect(statusOf({ state: "open" }, "In review", mapping)).toBe("in_progress");
    expect(statusOf({ state: "open" }, "Parked", mapping)).toBe("done");
    expect(statusOf({ state: "open" }, undefined, mapping)).toBe("todo");
    expect(statusOf({ state: "closed", state_reason: "completed" }, "Todo", mapping)).toBe("done");
    expect(statusOf({ state: "closed", state_reason: null }, "Todo", mapping)).toBe("done");
    expect(statusOf({ state: "closed", state_reason: "duplicate" }, "Done", mapping)).toBe("removed");
    expect(["Todo", "Backlog", "Ready", "In Progress", "In review", "Done", "Shipped 🚀", "Undone thoughts"].map(statusCategoryByName)).toEqual(["todo", "todo", "todo", "in_progress", "in_progress", "done", "done", "todo"]);
  });
});
