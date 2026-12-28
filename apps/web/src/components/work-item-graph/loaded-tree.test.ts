import type { TreeCard, TreeLevel, ViewItem } from "@planner/core";
import { describe, expect, it } from "vitest";
import { addPage, buildLoadedGraph, collapseOneLevel, expandOneLevel, expandTop, MAX_LOADED, openWithinLimit, replaceLevels, runsOf, visibleIds, type Levels } from "./loaded-tree";

const item = (id: string, childCount = 0): TreeCard => ({
  kind: "item",
  item: {
    id,
    kind: "story",
    title: id,
    status: "todo",
    labels: [],
    createdAt: "2026-11-10T08:00:00.000Z",
    updatedAt: "2026-11-10T08:00:00.000Z",
    source: { system: "jira", project: "P", externalId: id, url: `https://example.com/${id}`, type: "Story", state: "To Do", revision: "1" },
  } as ViewItem,
  matches: true,
  childCount,
  childTotal: childCount,
  rollup: null,
});

const page = (parent: string | null, offset: number, ids: string[], total: number, next: string | null, start: string | null = null, counts: Record<string, number> = {}): TreeLevel => ({
  parent,
  cards: ids.map((id) => item(id, counts[id] ?? 0)),
  offset,
  total,
  next,
  start,
  filtered: false,
});

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `c${from + i}`);

describe("the graph's loaded pages", () => {
  it("joins pages that follow each other into one run, and shows a gap where cards aren't loaded", () => {
    let levels: Levels = new Map();
    levels = addPage(levels, page(null, 0, range(0, 3), 10, "after-2"));
    levels = addPage(levels, page(null, 3, range(3, 6), 10, "after-5", "after-2"));
    expect(levels.get("")!.segments).toHaveLength(1);
    const graph = buildLoadedGraph(levels, new Set());
    expect(graph.tree.roots).toEqual([...range(0, 6), "more::6"]);
    expect(graph.gaps.get("more::6")).toMatchObject({ offset: 6, count: 4, after: "after-5", unread: false });
    expect(graph.loadedCount).toBe(6);
  });

  it("keeps a page loaded further on apart, with a gap before it that loads from the run before", () => {
    let levels: Levels = new Map();
    levels = addPage(levels, page(null, 0, range(0, 3), 20, "after-2"));
    levels = addPage(levels, page(null, 12, range(12, 15), 20, "after-14", "from-12"));
    const graph = buildLoadedGraph(levels, new Set());
    expect(graph.tree.roots).toEqual([...range(0, 3), "more::3", ...range(12, 15), "more::15"]);
    expect(graph.gaps.get("more::3")).toMatchObject({ count: 9, after: "after-2" });
    // Loading the gap until it closes joins the two runs.
    levels = addPage(levels, page(null, 3, range(3, 12), 20, "after-11", "after-2"));
    expect(buildLoadedGraph(levels, new Set()).tree.roots).toEqual([...range(0, 15), "more::15"]);
    // Read again, a run starts at its first page.
    expect(runsOf(levels, [""])).toEqual([{ parent: null, cards: 15 }]);
  });

  it("with filters, ends an open level with the children that don't match, to show as exceptions", () => {
    const filtered = (level: TreeLevel): TreeLevel => ({ ...level, filtered: true });
    const some = { ...item("a", 2), childTotal: 40 };
    const none = { ...item("b", 0), childTotal: 7 };
    const all = item("c", 3);
    let levels: Levels = new Map();
    levels = addPage(levels, filtered({ ...page(null, 0, [], 3, null), cards: [some, none, all] }));
    levels = addPage(levels, filtered(page("a", 0, ["a1", "a2"], 2, null)));
    levels = addPage(levels, filtered(page("c", 0, ["c1", "c2", "c3"], 3, null)));
    const expanded = new Set(["a", "b", "c"]);
    const graph = buildLoadedGraph(levels, expanded);
    // 2 of 40 match: the two, then the other 38 as one card.
    expect(graph.tree.children.get("a")).toEqual(["a1", "a2", "rest:a"]);
    expect(graph.gaps.get("rest:a")).toMatchObject({ parent: "a", count: 38, rest: true, unread: false });
    // None match: nothing under it until they're exceptions. All match: nothing more to show.
    expect(graph.tree.children.get("b")).toBeUndefined();
    expect(graph.tree.children.get("c")).toEqual(["c1", "c2", "c3"]);
    expect(visibleIds(graph, expanded)).toEqual(["a", "a1", "a2", "rest:a", "b", "c", "c1", "c2", "c3"]);
    // "Expand a level" opens what matches, so a card whose children are all left out stays closed.
    expect(expandTop(graph)).toEqual(new Set(["a", "c"]));
    // Without filters, counts that differ (drafts moving a card) add no such card.
    expect(buildLoadedGraph(addPage(addPage(new Map(), { ...page(null, 0, [], 1, null), cards: [some] }), page("a", 0, ["a1", "a2"], 2, null)), new Set(["a"])).tree.children.get("a")).toEqual(["a1", "a2"]);
  });

  it("hangs levels under their cards, and shows a gap for an opened card whose children are on their way", () => {
    let levels: Levels = new Map();
    levels = addPage(levels, page(null, 0, ["a", "b"], 2, null, null, { a: 2, b: 5 }));
    levels = addPage(levels, page("a", 0, ["a1", "a2"], 2, null));
    const expanded = new Set(["a", "b"]);
    const graph = buildLoadedGraph(levels, expanded);
    expect(graph.tree.children.get("a")).toEqual(["a1", "a2"]);
    expect(graph.tree.children.get("b")).toEqual(["more:b:0"]);
    expect(graph.gaps.get("more:b:0")).toMatchObject({ count: 5, unread: true, after: null });
    expect(visibleIds(graph, expanded)).toEqual(["a", "a1", "a2", "b", "more:b:0"]);
    expect(visibleIds(graph, new Set())).toEqual(["a", "b"]);
  });

  it("opens and closes a level at a time by what the cards say they hold", () => {
    let levels: Levels = new Map();
    levels = addPage(levels, page(null, 0, ["a", "b", "c"], 3, null, null, { a: 1, b: 1 }));
    levels = addPage(levels, page("a", 0, ["a1"], 1, null, null, { a1: 2 }));
    const graph = buildLoadedGraph(levels, new Set());
    const top = expandTop(graph);
    expect([...top]).toEqual(["a", "b"]);
    const opened = buildLoadedGraph(levels, top);
    const more = expandOneLevel(opened, top);
    expect([...more].sort()).toEqual(["a", "a1", "b"]);
    expect([...collapseOneLevel(buildLoadedGraph(levels, more), more)].sort()).toEqual(["a", "b"]);
  });

  it("opens a level's cards in order while what they'd load fits, and a loaded level for nothing", () => {
    const top = range(0, MAX_LOADED - 40);
    let levels: Levels = addPage(new Map(), page(null, 0, top, top.length, null, null, { c0: 30, c1: 80, c2: 5 }));
    // 40 cards of room: c0's 30 fit, c1's first page of 50 doesn't, and nothing after it is tried.
    expect(openWithinLimit(buildLoadedGraph(levels, new Set()), levels, ["c0", "c1", "c2"])).toEqual(["c0"]);
    expect(openWithinLimit(buildLoadedGraph(levels, new Set()), levels, ["c2", "c0", "c1"])).toEqual(["c2", "c0"]);
    // c0's children are loaded: 10 of room left, which opening c0 doesn't use.
    levels = addPage(levels, page("c0", 0, Array.from({ length: 30 }, (_, i) => `d${i}`), 30, null));
    expect(openWithinLimit(buildLoadedGraph(levels, new Set()), levels, ["c0", "c2", "c1"])).toEqual(["c0", "c2"]);
  });

  it("replaces a level read again, and keeps a card in one place only", () => {
    let levels: Levels = new Map();
    levels = addPage(levels, page(null, 0, ["a", "b"], 2, null));
    levels = replaceLevels(levels, [page(null, 0, ["b", "a", "c"], 3, null)]);
    expect(buildLoadedGraph(levels, new Set()).tree.roots).toEqual(["b", "a", "c"]);
    levels = addPage(levels, page(null, 0, ["b", "c"], 3, null));
    expect(buildLoadedGraph(levels, new Set()).tree.roots).toEqual(["b", "c"]);
  });
});
