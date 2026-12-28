import {
  KIND_LABELS,
  LIST_FIELDS,
  LIST_GROUP_FIELDS,
  LIST_PAGE,
  listSchema,
  SOURCE_LABELS,
  STATUS_LABELS,
  compareItems,
  displayId,
  type List,
  type ListField,
  type ListGroupField,
  type ListRowsPage,
  type ListSort,
  type Query,
  type WorkItem,
} from "@planner/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { ListCursorError, readList, readListPages, revealInList } from "./list";
import { runQuery } from "./query";
import { draftBatches, drafts } from "./schema";
import { seedSampleData } from "./seed";
import { seedScale } from "./seed-scale";
import { createTestDb } from "./test-support";

const NONE = "—";
const lower = (value: string) => value.toLowerCase();
const natural = (item: WorkItem) => {
  const id = displayId(item);
  if (id.startsWith("#")) return `#${id.slice(1).padStart(12, "0")}`;
  const [prefix, number] = id.split("-");
  return `${lower(prefix ?? "")}-${(number ?? "").padStart(12, "0")}`;
};

/** What each column sorted by in the table, written again in plain TypeScript. */
const KEY: Record<Exclude<ListField, "rank">, (item: WorkItem) => string | number> = {
  id: natural,
  title: (item) => lower(item.title),
  kind: (item) => lower(KIND_LABELS[item.kind]),
  type: (item) => lower(item.source.type),
  state: (item) => lower(item.source.state),
  status: (item) => lower(STATUS_LABELS[item.status]).replace(" ", "_"),
  assignee: (item) => (item.assignee ? lower(item.assignee.name) : NONE),
  priority: (item) => (item.priority ? String(item.priority) : NONE),
  sprint: (item) => (item.sprint ? lower(item.sprint.name) : NONE),
  points: (item) => item.estimate?.points ?? -1,
  remaining: (item) => item.estimate?.remainingHours ?? -1,
  start: (item) => item.startDate ?? "",
  end: (item) => item.endDate ?? "",
  labels: (item) => lower(item.labels.join(", ")),
  project: (item) => lower(item.source.project),
  tool: (item) => lower(SOURCE_LABELS[item.source.system]).replace(" ", "-"),
  parent: (item) => (item.parentId ? lower(item.parentId) : NONE),
  updated: (item) => Date.parse(item.updatedAt),
  created: (item) => Date.parse(item.createdAt),
};

const compare = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);

/** The table's order: the sort's columns, then most recently changed, then the id. */
function sorted(items: readonly WorkItem[], sort: ListSort): string[] {
  return [...items]
    .sort((a, b) => {
      for (const { field, dir } of sort) {
        // The backlog order is the board's.
        const by = field === "rank" ? compareItems(a, b) : compare(KEY[field](a), KEY[field](b));
        if (by !== 0) return dir === "desc" ? -by : by;
      }
      return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || compare(a.id, b.id);
    })
    .map((item) => item.id);
}

/** Every page of the list, or of one group. */
async function wholeRows(db: Db, request: { query?: Query; sort?: ListSort; groupBy?: ListGroupField }, first: ListRowsPage): Promise<string[]> {
  const ids = first.rows.map((row) => row.id);
  let page = first;
  while (page.next) {
    page = (await readListPages(db, { ...request, pages: [{ kind: "rows", group: first.group, after: page.next }] })).pages[0]!;
    ids.push(...page.rows.map((row) => row.id));
  }
  return ids;
}

const parse = (list: List) => listSchema.parse(JSON.parse(JSON.stringify(list)));

describe("the list a page at a time, on the sample data", () => {
  let db: Db;
  let close: () => Promise<void>;
  let items: WorkItem[];
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await seedSampleData(db);
    items = (await runQuery(db, { limit: 10_000 })).items;
  });
  afterAll(() => close());
  afterEach(async () => {
    await db.delete(drafts);
    await db.delete(draftBatches);
  });

  it("is most recently changed first without a sort, and counts everything", async () => {
    const list = parse(await readList(db, {}));
    expect(list).toMatchObject({ total: items.length, order: "sort", groups: null });
    expect(await wholeRows(db, {}, list.pages[0]!)).toEqual(items.map((item) => item.id));
  });

  for (const field of LIST_FIELDS) {
    for (const dir of ["asc", "desc"] as const) {
      it(`sorts by ${field}, ${dir === "asc" ? "ascending" : "descending"}, as the table did`, async () => {
        const sort: ListSort = [{ field, dir }];
        const list = parse(await readList(db, { sort }));
        expect(await wholeRows(db, { sort }, list.pages[0]!)).toEqual(sorted(items, sort));
      });
    }
  }

  it("lists exceptions with what the filters find, and reads a where as the query does", async () => {
    const queries: Query[] = [
      { kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"], childrenOf: ["jira:jira/SHOP-26", "group:azure-devops:story"] } },
      { where: { or: [{ field: "assignee", in: ["sanne@example.com"] }, { not: { field: "tool", in: ["jira"] } }] } },
      { sources: ["jira"], where: { not: { field: "tag", in: ["ux"] } }, also: { ids: ["ado:azureDevOps/100"] } },
      // What the links and the dates say: blocked items, and what's past its last day.
      { where: { field: "blocked", is: true } },
      { status: ["todo", "in_progress"], where: { or: [{ field: "blocking", is: true }, { field: "end", compare: "<", day: "2026-02-14" }] } },
    ];
    for (const query of queries) {
      const found = (await runQuery(db, { ...query, limit: 10_000 })).items.map((item) => item.id);
      const list = parse(await readList(db, { query }));
      expect(list.total, JSON.stringify(query)).toBe(found.length);
      expect((await wholeRows(db, { query }, list.pages[0]!)).sort()).toEqual([...found].sort());
    }
    expect(parse(await readList(db, { query: queries[0]! })).total).toBeGreaterThan(parse(await readList(db, { query: { kinds: ["bug"] } })).total);
  });

  it("sorts by more than one column", async () => {
    const sort: ListSort = [
      { field: "kind", dir: "asc" },
      { field: "priority", dir: "desc" },
      { field: "title", dir: "asc" },
    ];
    expect(await wholeRows(db, { sort }, (await readList(db, { sort })).pages[0]!)).toEqual(sorted(items, sort));
  });

  it("gives the phone's to-do list: in progress, then to do, each in the backlog order", async () => {
    const request: { query: Query; groupBy: ListGroupField; sort: ListSort } = {
      query: { status: ["todo", "in_progress"] },
      groupBy: "status",
      sort: [
        { field: "status", dir: "asc" },
        { field: "rank", dir: "asc" },
      ],
    };
    const list = parse(await readList(db, request));
    expect(list.groups!.groups.map((group) => group.label)).toEqual([STATUS_LABELS.in_progress, STATUS_LABELS.todo]);
    for (const status of ["in_progress", "todo"] as const) {
      const group = list.groups!.groups.find((g) => g.label === STATUS_LABELS[status])!;
      const ids = await wholeRows(db, request, list.pages.find((page) => page.group === group.key)!);
      expect(ids).toEqual(items.filter((item) => item.status === status).sort(compareItems).map((item) => item.id));
    }
  });

  for (const groupBy of LIST_GROUP_FIELDS) {
    it(`groups by ${groupBy}, every group's rows in order and counted`, async () => {
      const sort: ListSort = [{ field: "title", dir: "asc" }];
      const list = parse(await readList(db, { sort, groupBy }));
      const groups = list.groups!.groups;
      expect(list.groups!.total).toBe(groups.length);
      expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(items.length);
      for (const group of groups) {
        const first = list.pages.find((page) => page.group === group.key) ?? (await readListPages(db, { sort, groupBy, pages: [{ kind: "rows", group: group.key }] })).pages[0]!;
        const ids = await wholeRows(db, { sort, groupBy }, first);
        expect(ids, group.key).toHaveLength(group.count);
        const members = items.filter((item) => ids.includes(item.id));
        expect(ids, group.key).toEqual(sorted(members, sort));
      }
    });
  }

  it("orders groups by the grouped column when it's sorted, and names them as the table did", async () => {
    const list = await readList(db, { groupBy: "status", sort: [{ field: "status", dir: "asc" }] });
    expect(list.groups!.groups.map((group) => group.label)).toEqual(["Done", "In progress", "To do"]);
    const recent = await readList(db, { groupBy: "kind" });
    const newest = (kind: string) => Math.max(...items.filter((item) => item.kind === kind).map((item) => Date.parse(item.updatedAt)));
    const kinds = recent.groups!.groups.map((group) => group.key.slice(2));
    expect(kinds).toEqual([...kinds].sort((a, b) => newest(b) - newest(a)));
  });

  it("ranks word matches, an item's own key first", async () => {
    const list = await readList(db, { query: { text: "SHOP-14" } });
    expect(list.order).toBe("relevance");
    expect(list.pages[0]!.rows[0]!.id).toBe("jira:jira/SHOP-14");
  });

  it("shows drafted values in place, and puts what only a draft makes match first", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { title: "Retitled in a draft" } }, state: "open" },
      { id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Closed" } }, state: "open" },
    ]);
    const done = items.filter((item) => item.status === "done");
    const list = await readList(db, { query: { status: ["done"], includeDrafts: true } });
    expect(list.total).toBe(done.length + 1);
    expect(list.pages[0]!.rows[0]).toMatchObject({ id: "ado:azureDevOps/1207", status: "done", draft: { changed: ["state"] } });

    const all = await readList(db, { query: { includeDrafts: true } });
    const ids = all.pages[0]!.rows.map((row) => row.id);
    expect(ids.indexOf("jira:jira/SHOP-27")).toBe(items.findIndex((item) => item.id === "jira:jira/SHOP-27"));
    expect(all.pages[0]!.rows.find((row) => row.id === "jira:jira/SHOP-27")?.title).toBe("Retitled in a draft");

    // #1207 is blocked by #1215. A row a draft changed is checked in memory, where its links are read for it.
    const blocked = await readList(db, { query: { includeDrafts: true, where: { field: "blocked", is: true } } });
    expect(blocked.pages[0]!.rows.map((row) => row.id).sort()).toEqual(["ado:azureDevOps/1207", "ado:azureDevOps/1211", "ado:azureDevOps/1230", "jira:jira/SHOP-14", "jira:jira/SHOP-21"]);
    expect(blocked.total).toBe(5);

    const open = await readList(db, { query: { status: ["todo", "in_progress"], includeDrafts: true } });
    expect(open.pages[0]!.rows.some((row) => row.id === "ado:azureDevOps/1207")).toBe(false);
    expect(open.total).toBe(items.filter((item) => item.status !== "done").length - 1);
  });

  it("lists only drafted rows for drafted, grouped and counted", async () => {
    const empty = await readList(db, { query: { drafted: true } });
    expect(empty.total).toBe(0);
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { title: "Retitled in a draft" } }, state: "open" },
      { id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Closed" } }, state: "open" },
      { id: "d3", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1198", fields: { title: "Applied long ago" } }, state: "applied" },
    ]);
    const list = await readList(db, { query: { drafted: true } });
    expect(list.total).toBe(2);
    expect(list.pages[0]!.rows.map((row) => row.id).sort()).toEqual(["ado:azureDevOps/1207", "jira:jira/SHOP-27"]);

    const grouped = await readList(db, { groupBy: "status", query: { drafted: true } });
    const done = grouped.groups!.groups.find((group) => group.key === "v:done")!;
    expect(done.count).toBe(1);
    const rows = (await readListPages(db, { groupBy: "status", query: { drafted: true }, pages: [{ kind: "rows", group: "v:done" }] })).pages[0]!;
    expect(rows.rows.map((row) => row.id)).toEqual(["ado:azureDevOps/1207"]);
  });

  it("moves a drafted row to the group its draft puts it in", async () => {
    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Closed" } }, state: "open" });
    const list = await readList(db, { groupBy: "status", query: { includeDrafts: true } });
    const done = list.groups!.groups.find((group) => group.key === "v:done")!;
    expect(done.count).toBe(items.filter((item) => item.status === "done").length + 1);
    const rows = (await readListPages(db, { groupBy: "status", query: { includeDrafts: true }, pages: [{ kind: "rows", group: "v:done" }] })).pages[0]!;
    expect(rows.rows[0]?.id).toBe("ado:azureDevOps/1207");
  });

  it("says where each item's row is, grouped or not, as the pages put it", async () => {
    const cases: { sort?: ListSort; groupBy?: ListGroupField; query?: Query }[] = [
      {},
      { sort: [{ field: "title", dir: "asc" }] },
      { sort: [{ field: "assignee", dir: "desc" }, { field: "priority", dir: "asc" }] },
      { sort: [{ field: "rank", dir: "asc" }], groupBy: "status" },
      { groupBy: "assignee" },
      { groupBy: "sprint", sort: [{ field: "updated", dir: "asc" }], query: { sources: ["jira"] } },
      { query: { text: "checkout" } },
    ];
    for (const request of cases) {
      const list = await readList(db, request);
      const groups = list.groups ? list.groups.groups.map((group) => group.key) : [null];
      for (const group of groups) {
        const first = list.pages.find((page) => page.group === group) ?? (await readListPages(db, { ...request, pages: [{ kind: "rows", group }] })).pages[0]!;
        const ids = await wholeRows(db, request, first);
        for (const [index, itemId] of ids.entries()) {
          expect(await revealInList(db, { ...request, itemId }), `${itemId} in ${JSON.stringify(request)}`).toEqual({ found: true, group, index });
        }
      }
    }
  });

  it("says why the list leaves an item out, and puts a drafted one where its draft does", async () => {
    const bugs = { query: { kinds: ["bug" as const] } };
    const story = items.find((item) => item.kind === "story")!;
    expect(await revealInList(db, { ...bugs, itemId: story.id })).toEqual({ found: false, reason: expect.stringContaining("The filters leave it out") });
    expect(await revealInList(db, { itemId: "jira:jira/NOPE-1" })).toEqual({ found: false, reason: expect.stringContaining("isn't in Jira, Azure DevOps or GitHub any more") });

    await db.insert(draftBatches).values({ id: "b1", author: "me", createdAt: new Date() });
    await db.insert(drafts).values([
      { id: "d1", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Closed" } }, state: "open" },
      { id: "d2", batchId: "b1", author: "me", reason: "", op: { kind: "update", itemId: "jira:jira/SHOP-27", fields: { title: "Retitled in a draft" } }, state: "open" },
    ]);
    const grouped = { groupBy: "status" as const, query: { includeDrafts: true } };
    // Its draft closes it: first in Done.
    expect(await revealInList(db, { ...grouped, itemId: "ado:azureDevOps/1207" })).toEqual({ found: true, group: "v:done", index: 0 });
    // A new title keeps it in its stored place, under the drafted row that arrives there.
    const shop27 = items.find((item) => item.id === "jira:jira/SHOP-27")!;
    const group = `v:${shop27.status}`;
    const first = (await readListPages(db, { ...grouped, pages: [{ kind: "rows", group }] })).pages[0]!;
    const index = (await wholeRows(db, grouped, first)).indexOf("jira:jira/SHOP-27");
    expect(await revealInList(db, { ...grouped, itemId: "jira:jira/SHOP-27" })).toEqual({ found: true, group, index });
    // Its draft takes it out of what's still open.
    expect(await revealInList(db, { query: { status: ["todo", "in_progress"], includeDrafts: true }, itemId: "ado:azureDevOps/1207" })).toEqual({ found: false, reason: expect.stringContaining("Its drafts take it out") });
  });

  it("refuses a cursor or a group it didn't make", async () => {
    await expect(readListPages(db, { pages: [{ kind: "rows", group: null, after: "nope" }] })).rejects.toThrow(ListCursorError);
    await expect(readListPages(db, { groupBy: "kind", pages: [{ kind: "rows", group: "bug" }] })).rejects.toThrow(ListCursorError);
    await expect(readListPages(db, { pages: [{ kind: "rows", group: "v:bug" }] })).rejects.toThrow(ListCursorError);
    await expect(readListPages(db, { pages: [{ kind: "groups", after: "nope" }] })).rejects.toThrow(ListCursorError);
  });
});

describe("the list at a few thousand items", () => {
  let db: Db;
  let close: () => Promise<void>;
  let items: WorkItem[];
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    await seedScale(db, { items: 3000, concurrency: 2 });
    items = (await runQuery(db, { limit: 10_000 })).items;
  }, 120_000);
  afterAll(() => close());

  const cases: [string, ListSort, Query][] = [
    ["default", [], {}],
    ["title", [{ field: "title", dir: "asc" }], {}],
    ["priority, then created", [{ field: "priority", dir: "desc" }, { field: "created", dir: "asc" }], {}],
    ["assignee", [{ field: "assignee", dir: "asc" }], { kinds: ["bug"] }],
    ["id", [{ field: "id", dir: "desc" }], { sources: ["azure-devops"] }],
  ];
  for (const [name, sort, query] of cases) {
    it(`pages through every row once, in order: ${name}`, async () => {
      const list = await readList(db, { sort, query });
      const ids = await wholeRows(db, { sort, query }, list.pages[0]!);
      const expected = sorted(
        items.filter((item) => (!query.kinds || query.kinds.includes(item.kind)) && (!query.sources || query.sources.includes(item.source.system))),
        sort,
      );
      expect(list.total).toBe(expected.length);
      expect(ids).toEqual(expected);
      expect(list.pages[0]!.rows).toHaveLength(LIST_PAGE);
    }, 60_000);
  }

  it("pages through groups and through a big group's rows", async () => {
    const list = await readList(db, { groupBy: "assignee" });
    expect(list.groups!.next).not.toBeNull();
    const second = (await readListPages(db, { groupBy: "assignee", pages: [{ kind: "groups", after: list.groups!.next! }] })).groups[0]!;
    const keys = [...list.groups!.groups, ...second.groups].map((group) => group.key);
    expect(new Set(keys).size).toBe(keys.length);
    const biggest = list.groups!.groups.reduce((a, b) => (b.count > a.count ? b : a));
    const first = list.pages.find((page) => page.group === biggest.key) ?? (await readListPages(db, { groupBy: "assignee", pages: [{ kind: "rows", group: biggest.key }] })).pages[0]!;
    expect(await wholeRows(db, { groupBy: "assignee" }, first)).toHaveLength(biggest.count);
  }, 60_000);

  it("reaches a far row in one longer page, as going to the selected item does", async () => {
    const sort: ListSort = [{ field: "title", dir: "asc" }];
    const itemId = sorted(items, sort)[2_345]!;
    const found = await revealInList(db, { sort, itemId });
    expect(found).toEqual({ found: true, group: null, index: 2_345 });
    const list = await readList(db, { sort });
    const page = (await readListPages(db, { sort, pages: [{ kind: "rows", group: null, after: list.pages[0]!.next!, size: 2_345 + 1 - LIST_PAGE }] })).pages[0]!;
    expect(page.rows.at(-1)?.id).toBe(itemId);
    // The next page carries on after it.
    const next = (await readListPages(db, { sort, pages: [{ kind: "rows", group: null, after: page.next! }] })).pages[0]!;
    expect(next.offset).toBe(2_346);
    expect(next.rows[0]?.id).toBe(sorted(items, sort)[2_346]);
  }, 60_000);
});
