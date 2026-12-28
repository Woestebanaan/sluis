import { describe, expect, it } from "vitest";
import { compileQuery, DEFAULT_QUERY_LIMIT, fullTextSearch, isException, matchesQuery, passesFilters, titleSearchTerms, UNASSIGNED } from "./query";
import { sampleItems } from "./sample";
import type { Query, Where, WorkItem } from "./schemas";

const item = (id: string): WorkItem => sampleItems.find((item) => item.id === id)!;

describe("compileQuery", () => {
  it("fills in the defaults", () => {
    const plan = compileQuery({});
    expect(plan.limit).toBe(DEFAULT_QUERY_LIMIT);
    expect(plan.limit).toBe(500);
    expect(plan.includeDrafts).toBe(false);
    expect(plan.status).toEqual(["todo", "in_progress", "done"]);
  });

  it("leaves removed items out unless asked", () => {
    expect(compileQuery({}).status).not.toContain("removed");
    expect(compileQuery({ status: ["removed"] }).status).toEqual(["removed"]);
  });

  it("treats an empty list as no filter and drops repeats", () => {
    const plan = compileQuery({ sources: [], projects: ["SHOP", "SHOP"], status: [] });
    expect(plan.sources).toBeUndefined();
    expect(plan.projects).toEqual(["SHOP"]);
    expect(plan.status).toEqual(["todo", "in_progress", "done"]);
  });

  it("ignores blank text", () => {
    expect(compileQuery({ text: "   " }).text).toBeUndefined();
    expect(compileQuery({ text: " coupon " }).text).toBe("coupon");
  });

  it("follows every link type by default", () => {
    const plan = compileQuery({ around: { id: "jira:jira/SHOP-1", depth: 2 } });
    expect(plan.around?.links).toEqual(["parent", "relates", "blocks", "duplicates", "clones", "tests", "possible-duplicate"]);
    expect(compileQuery({ around: { id: "a", depth: 1, links: ["blocks"] } }).around?.links).toEqual(["blocks"]);
  });

  it("shows drafted items with their drafts", () => {
    expect(compileQuery({ drafted: true })).toMatchObject({ drafted: true, includeDrafts: true });
    expect(compileQuery({})).toMatchObject({ drafted: false, includeDrafts: false });
  });

  it("throws on something that isn't a query", () => {
    expect(() => compileQuery({ limit: 0 })).toThrow();
    expect(() => compileQuery({ owner: "me" } as never)).toThrow();
  });
});

describe("matchesQuery", () => {
  const coupon = item("jira:jira/SHOP-18");
  const matches = (query: Parameters<typeof compileQuery>[0], target = coupon, around?: Set<string>) =>
    matchesQuery(target, compileQuery(query), around);

  it("passes when no filter excludes it", () => {
    expect(matches({})).toBe(true);
  });

  it("keeps only items a draft marks for drafted", () => {
    expect(matches({ drafted: true })).toBe(false);
    const marked = { ...coupon, draft: { draftIds: ["draft-1"], changed: ["state" as const], isNew: false, pendingDelete: false } };
    expect(matchesQuery(marked, compileQuery({ drafted: true }))).toBe(true);
    expect(matchesQuery({ ...marked, draft: { ...marked.draft, draftIds: [] } }, compileQuery({ drafted: true }))).toBe(false);
  });

  it("checks each filter", () => {
    expect(matches({ sources: ["jira"] })).toBe(true);
    expect(matches({ sources: ["azure-devops"] })).toBe(false);
    expect(matches({ projects: ["Phoenix"] })).toBe(false);
    expect(matches({ kinds: ["bug"] })).toBe(true);
    expect(matches({ kinds: ["epic"] })).toBe(false);
    expect(matches({ status: ["done"] })).toBe(false);
    expect(matches({ assigneeIds: ["priya@example.com"] })).toBe(true);
    expect(matches({ assigneeIds: ["daan@example.com"] })).toBe(false);
    expect(matches({ sprintIds: ["s1"] })).toBe(false);
    expect(matches({ parentId: "jira:jira/SHOP-1" })).toBe(false);
    expect(matches({ parentId: "jira:jira/SHOP-1" }, item("jira:jira/SHOP-14"))).toBe(true);
  });

  it("keeps the items of the connections asked for, by where they were stored or what their id says (PLAN.md M40)", () => {
    expect(matches({ connections: ["jira"] })).toBe(true);
    expect(matches({ connections: ["work"] })).toBe(false);
    expect(matches({ connections: ["work", "jira"] })).toBe(true);
    // An empty list picks nothing, so it doesn't filter.
    expect(matches({ connections: [] })).toBe(true);
    // The same key in the other site: the project alone takes both, the connection one.
    const atWork = { ...coupon, id: "jira:work/SHOP-18", source: { ...coupon.source, connection: "work" } };
    expect([matches({ projects: ["SHOP"] }), matches({ projects: ["SHOP"] }, atWork)]).toEqual([true, true]);
    expect([matches({ projects: ["SHOP"], connections: ["work"] }), matches({ projects: ["SHOP"], connections: ["work"] }, atWork)]).toEqual([false, true]);
    // A condition says the same, and can say "not".
    expect(matches({ where: { field: "connection", in: ["work"] } }, atWork)).toBe(true);
    expect(matches({ where: { not: { field: "connection", in: ["work"] } } }, atWork)).toBe(false);
    // A GitHub issue's id says no connection: it's of the one it was stored under.
    const issue = { ...coupon, id: "gh:acme/shop#12", source: { ...coupon.source, system: "github" as const, connection: "mine", project: "acme/1" } };
    expect([matches({ connections: ["mine"] }, issue), matches({ connections: ["github"] }, issue)]).toEqual([true, false]);
    // A draft's new item is of the connection its target says, and of none where it says none.
    const fresh = { ...coupon, id: "new:1", source: { ...coupon.source, connection: "work" } };
    const { connection: _none, ...sourceWithout } = fresh.source;
    expect([matches({ connections: ["work"] }, fresh), matches({ connections: ["work"] }, { ...fresh, source: sourceWithout })]).toEqual([true, false]);
  });

  it("excludes an unassigned item when filtering by assignee", () => {
    expect(matches({ assigneeIds: ["priya@example.com"] }, item("jira:jira/SHOP-23"))).toBe(false);
  });

  it("keeps unassigned items for UNASSIGNED, alone or with people", () => {
    expect(matches({ assigneeIds: [UNASSIGNED] }, item("jira:jira/SHOP-23"))).toBe(true);
    expect(matches({ assigneeIds: [UNASSIGNED] })).toBe(false);
    expect(matches({ assigneeIds: ["priya@example.com", UNASSIGNED] })).toBe(true);
    expect(matches({ assigneeIds: ["priya@example.com", UNASSIGNED] }, item("jira:jira/SHOP-23"))).toBe(true);
  });

  it("checks tags: any of them, all of them, or none", () => {
    // SHOP-18 is tagged coupons and regression.
    expect(matches({ labels: ["coupons", "ux"] })).toBe(true);
    expect(matches({ labels: ["coupons", "ux"], labelsMatch: "all" })).toBe(false);
    expect(matches({ labels: ["coupons", "regression"], labelsMatch: "all" })).toBe(true);
    expect(matches({ labels: ["Coupons"] })).toBe(false);
    expect(matches({ unlabeled: true })).toBe(false);
    expect(matches({ unlabeled: true }, item("jira:jira/SHOP-1"))).toBe(true);
    expect(matches({ labels: ["ux"], unlabeled: true }, item("jira:jira/SHOP-1"))).toBe(true);
  });

  it("needs every word of the text", () => {
    expect(matches({ text: "coupon expired" })).toBe(true);
    expect(matches({ text: "COUPON" })).toBe(true);
    expect(matches({ text: "coupon delivery" })).toBe(false);
  });

  it("reads a dash on its own as punctuation", () => {
    expect(matches({ text: "coupon - expired" })).toBe(true);
    expect(matches({ text: "coupon -- expired -" })).toBe(true);
  });

  it("compares updatedSince as a moment in time", () => {
    expect(matches({ updatedSince: "2026-01-01T00:00:00+02:00" })).toBe(true);
    expect(matches({ updatedSince: "2027-01-01T00:00:00Z" })).toBe(false);
  });

  it("checks the neighborhood when there is one", () => {
    const query = { around: { id: "x", depth: 1 as const } };
    expect(matches(query, coupon, new Set(["jira:jira/SHOP-18"]))).toBe(true);
    expect(matches(query, coupon, new Set(["other"]))).toBe(false);
  });
});

describe("fullTextSearch", () => {
  it("drops a dash that stands on its own", () => {
    expect(fullTextSearch("Task 1 - test2").split(/\s+/)).toEqual(["Task", "1", "test2"]);
    expect(fullTextSearch("- a -- b -").trim().split(/\s+/)).toEqual(["a", "b"]);
  });

  it("keeps a dash inside a word or against one", () => {
    expect(fullTextSearch("SHOP-14 e-mail -draft")).toBe("SHOP-14 e-mail -draft");
  });
});

describe("titleSearchTerms", () => {
  it("looks for each word inside titles, lowercased", () => {
    expect(titleSearchTerms("NorthGate")).toEqual({ include: ["northgate"], exclude: [] });
    expect(titleSearchTerms("northgate redis")).toEqual({ include: ["northgate", "redis"], exclude: [] });
  });

  it("keeps quoted text together, and leaves out what has a dash before it", () => {
    expect(titleSearchTerms('"data hub" -draft')).toEqual({ include: ["data hub"], exclude: ["draft"] });
    expect(titleSearchTerms('northgate -"old dock"')).toEqual({ include: ["northgate"], exclude: ["old dock"] });
    // A dash on its own is punctuation, as for full-text search.
    expect(titleSearchTerms("Task 1 - test2")).toEqual({ include: ["task", "1", "test2"], exclude: [] });
  });

  it("leaves it to full-text search for an or, or when every word is short", () => {
    expect(titleSearchTerms("redis or mqtt")).toBeUndefined();
    expect(titleSearchTerms("a b")).toBeUndefined();
    expect(titleSearchTerms("-redis")).toBeUndefined();
    expect(titleSearchTerms("")).toBeUndefined();
  });
});

describe("exceptions (also)", () => {
  const story = item("jira:jira/SHOP-14");
  const bug = item("jira:jira/SHOP-18");
  const shows = (query: Parameters<typeof compileQuery>[0], target: WorkItem) => matchesQuery(target, compileQuery(query));

  it("leaves a plan without any alone, and drops repeats and empty lists", () => {
    expect(compileQuery({}).also).toBeUndefined();
    expect(compileQuery({ also: { ids: [], childrenOf: [] } }).also).toBeUndefined();
    expect(compileQuery({ also: { ids: ["a", "a"] } }).also).toEqual({ ids: ["a"], childrenOf: [] });
  });

  it("shows a named item whatever the filters say", () => {
    expect(shows({ kinds: ["bug"] }, story)).toBe(false);
    expect(shows({ kinds: ["bug"], also: { ids: [story.id] } }, story)).toBe(true);
    expect(shows({ kinds: ["bug"], text: "nothing has these words", also: { ids: [story.id] } }, story)).toBe(true);
    expect(matchesQuery(story, compileQuery({ around: { id: "x", depth: 1 }, also: { ids: [story.id] } }), new Set(["x"]))).toBe(true);
  });

  it("shows the children of a named item, and of a graph group", () => {
    expect(shows({ kinds: ["bug"], also: { childrenOf: ["jira:jira/SHOP-1"] } }, story)).toBe(true);
    expect(shows({ kinds: ["bug"], also: { childrenOf: ["jira:jira/SHOP-26"] } }, story)).toBe(false);
    // A bug without a parent sits in its tool's group of bugs.
    expect(shows({ kinds: ["story"], also: { childrenOf: ["group:jira:bug"] } }, bug)).toBe(true);
    expect(shows({ kinds: ["story"], also: { childrenOf: ["group:azure-devops:bug"] } }, bug)).toBe(false);
  });

  it("never shows a removed item, and keeps to parentId", () => {
    expect(shows({ also: { ids: [story.id] } }, { ...story, status: "removed" })).toBe(false);
    expect(shows({ parentId: "jira:jira/SHOP-26", also: { ids: [story.id] } }, story)).toBe(false);
    expect(shows({ parentId: "jira:jira/SHOP-1", kinds: ["bug"], also: { ids: [story.id] } }, story)).toBe(true);
  });

  it("tells an exception from an item that passes the filters", () => {
    const plan = compileQuery({ kinds: ["bug"], also: { ids: [story.id, bug.id] } });
    expect([isException(story, plan), passesFilters(story, plan)]).toEqual([true, false]);
    expect([isException(bug, plan), passesFilters(bug, plan)]).toEqual([true, true]);
  });

  it("takes at most a hundred of each", () => {
    const many = Array.from({ length: 101 }, (_, i) => `jira:jira/X-${i}`);
    expect(() => compileQuery({ also: { ids: many } })).toThrow();
    expect(() => compileQuery({ also: { childrenOf: many.slice(0, 100) } })).not.toThrow();
  });
});

describe("where: conditions with and, or and not", () => {
  const story = item("jira:jira/SHOP-14"); // Sanne's, tags cart and ux, under SHOP-1
  const orphan = item("ado:azureDevOps/1224"); // nobody's, tag "tech debt", no parent
  const passes = (where: Where, target: WorkItem = story, extra: Parameters<typeof compileQuery>[0] = {}) => matchesQuery(target, compileQuery({ ...extra, where }));

  it("reads each field as the flat filters do", () => {
    expect(passes({ field: "tool", in: ["jira"] })).toBe(true);
    expect(passes({ field: "project", in: ["SHOP"] })).toBe(true);
    expect(passes({ field: "kind", in: ["bug", "task"] })).toBe(false);
    expect(passes({ field: "status", in: ["todo"] })).toBe(true);
    expect(passes({ field: "assignee", in: ["sanne@example.com"] })).toBe(true);
    expect(passes({ field: "assignee", in: [UNASSIGNED] }, orphan)).toBe(true);
    expect(passes({ field: "tag", in: ["ux", "payments"] })).toBe(true);
    expect(passes({ field: "id", in: [story.id] })).toBe(true);
    expect(passes({ field: "parent", in: ["jira:jira/SHOP-1"] })).toBe(true);
    expect(passes({ field: "parent", in: ["jira:jira/SHOP-1"] }, orphan)).toBe(false);
    expect(passes({ field: "text", has: "delivery date" })).toBe(true);
    expect(passes({ field: "text", has: "SHOP-14" })).toBe(true);
    expect(passes({ field: "updated", since: "2000-01-01T00:00:00Z" })).toBe(true);
    expect(passes({ field: "updated", before: "2000-01-01T00:00:00Z" })).toBe(false);
    const { startDate: _start, endDate: _end, sprint: _sprint, ...undated } = story;
    expect(passes({ field: "planned", is: true }, { ...undated, endDate: "2026-12-01" })).toBe(true);
    expect(passes({ field: "planned", is: true }, undated)).toBe(false);
  });

  it("compares an item's first and last day as the plan chart draws them: its own, or its sprint's", () => {
    const { startDate: _start, endDate: _end, sprint: _sprint, ...undated } = story;
    const end = (compare: "<" | "<=" | "=" | ">=" | ">", day: string): Where => ({ field: "end", compare, day });
    const dated = { ...undated, startDate: "2026-02-02", endDate: "2026-02-13" };
    expect(passes(end("<", "2026-02-14"), dated)).toBe(true);
    expect(passes(end("<", "2026-02-13"), dated)).toBe(false);
    expect(passes(end("<=", "2026-02-13"), dated)).toBe(true);
    expect(passes(end("=", "2026-02-13"), dated)).toBe(true);
    expect(passes(end(">", "2026-02-13"), dated)).toBe(false);
    expect(passes({ field: "start", compare: ">=", day: "2026-02-02" }, dated)).toBe(true);
    // Without a last day nothing compares, so its "not" holds, and "is empty" says so.
    expect(passes(end("<", "2099-01-01"), undated)).toBe(false);
    expect(passes({ not: end("<", "2099-01-01") }, undated)).toBe(true);
    expect(passes({ field: "end", empty: true }, undated)).toBe(true);
    expect(passes({ field: "end", empty: true }, dated)).toBe(false);
    expect(passes({ field: "start", empty: true }, { ...undated, endDate: "2026-02-13" })).toBe(true);
    // Its sprint's days when it has none of its own, and the later of two the wrong way round.
    const inSprint = { ...undated, sprint: { id: "jira:jira/37", name: "Sprint 37", start: "2026-03-02", end: "2026-03-13" } };
    expect(passes(end("=", "2026-03-13"), inSprint)).toBe(true);
    expect(passes(end("=", "2026-02-13"), { ...undated, startDate: "2026-02-13", endDate: "2026-02-02" })).toBe(true);
  });

  it("takes blocked and blocking from what the links say, since an item doesn't hold its links", () => {
    const facts = { blocked: new Set([story.id]), blocking: new Set([orphan.id]), duplicates: new Set<string>() };
    const holds = (where: Where, target: WorkItem) => matchesQuery(target, compileQuery({ where }), undefined, facts);
    expect(holds({ field: "blocked", is: true }, story)).toBe(true);
    expect(holds({ field: "blocked", is: true }, orphan)).toBe(false);
    expect(holds({ field: "blocking", is: true }, orphan)).toBe(true);
    expect(holds({ not: { field: "blocking", is: true } }, story)).toBe(true);
    // Nobody read the links: nothing is blocked.
    expect(passes({ field: "blocked", is: true })).toBe(false);
    expect(compileQuery({ where: { or: [{ field: "kind", in: ["bug"] }, { not: { field: "blocking", is: true } }] } }).usesFacts).toBe(true);
    expect(compileQuery({ where: { field: "kind", in: ["bug"] } }).usesFacts).toBe(false);
  });

  it("takes possible duplicates from the pairs scans found, as a field and as a condition", () => {
    const facts = { blocked: new Set<string>(), blocking: new Set<string>(), duplicates: new Set([story.id]) };
    const shows = (query: Query, target: WorkItem) => matchesQuery(target, compileQuery(query), undefined, facts);
    expect(shows({ duplicates: true }, story)).toBe(true);
    expect(shows({ duplicates: true }, orphan)).toBe(false);
    // False is "only the items without", not "no filter".
    expect(shows({ duplicates: false }, story)).toBe(false);
    expect(shows({ duplicates: false }, orphan)).toBe(true);
    expect(shows({ where: { field: "duplicates", is: true } }, story)).toBe(true);
    expect(shows({ where: { not: { field: "duplicates", is: true } } }, story)).toBe(false);
    // Nobody read the pairs: nothing has a possible duplicate.
    expect(matchesQuery(story, compileQuery({ duplicates: true }))).toBe(false);
    expect(compileQuery({ duplicates: false }).usesFacts).toBe(true);
    expect(compileQuery({ where: { field: "duplicates", is: true } }).usesFacts).toBe(true);
    // Only these read the ids of the items with possible duplicates, once a request.
    expect(compileQuery({ duplicates: false }).usesDuplicates).toBe(true);
    expect(compileQuery({ where: { not: { field: "duplicates", is: true } } }).usesDuplicates).toBe(true);
    expect(compileQuery({ where: { field: "blocked", is: true } }).usesDuplicates).toBe(false);
    expect(compileQuery({}).usesDuplicates).toBe(false);
    expect(compileQuery({}).duplicates).toBeUndefined();
  });

  it("knows a field without a value", () => {
    expect(passes({ field: "assignee", empty: true }, orphan)).toBe(true);
    expect(passes({ field: "assignee", empty: true })).toBe(false);
    expect(passes({ field: "sprint", empty: true })).toBe(true);
    expect(passes({ field: "tag", empty: true })).toBe(false);
    expect(passes({ field: "parent", empty: true }, orphan)).toBe(true);
  });

  it("joins them with and, or and not", () => {
    const mine: Where = { field: "assignee", in: ["sanne@example.com"] };
    const debt: Where = { field: "tag", in: ["tech debt"] };
    expect(passes({ or: [mine, debt] })).toBe(true);
    expect(passes({ or: [mine, debt] }, orphan)).toBe(true);
    expect(passes({ and: [mine, debt] })).toBe(false);
    expect(passes({ not: mine })).toBe(false);
    // Without an assignee, "not Sanne's" holds.
    expect(passes({ not: mine }, orphan)).toBe(true);
    expect(passes({ and: [{ not: debt }, { or: [mine, { field: "kind", in: ["bug"] }] }] })).toBe(true);
  });

  it("counts together with the flat fields", () => {
    expect(passes({ field: "tag", in: ["ux"] }, story, { kinds: ["story"] })).toBe(true);
    expect(passes({ field: "tag", in: ["ux"] }, story, { kinds: ["bug"] })).toBe(false);
  });

  it("asks for the drafts when a condition is about them", () => {
    expect(compileQuery({ where: { not: { field: "drafted", is: true } } })).toMatchObject({ usesDrafted: true, includeDrafts: true, drafted: false });
    expect(compileQuery({ where: { field: "kind", in: ["bug"] } })).toMatchObject({ usesDrafted: false, includeDrafts: false });
    expect(passes({ field: "drafted", is: true }, { ...story, draft: { draftIds: ["dft_1"] } } as WorkItem)).toBe(true);
    expect(passes({ field: "drafted", is: true })).toBe(false);
  });

  it("refuses a value its field doesn't have, and a query that's too big or too deep", () => {
    expect(() => compileQuery({ where: { field: "kind", in: ["saga"] } as never })).toThrow();
    expect(() => compileQuery({ where: { field: "tag", in: [] } })).toThrow();
    expect(() => compileQuery({ where: { field: "sprint", is: true } as never })).toThrow();
    const leaf: Where = { field: "tag", in: ["a"] };
    expect(() => compileQuery({ where: { or: Array.from({ length: 51 }, () => leaf) } })).toThrow();
    expect(() => compileQuery({ where: { not: { not: { not: { not: leaf } } } } })).not.toThrow();
    expect(() => compileQuery({ where: { not: { not: { not: { not: { not: leaf } } } } } })).toThrow(/at most/);
  });
});
