import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanQuery, draftsModeOf, draftsPatch, duplicatesModeOf, duplicatesPatch, nextShowMode, parseViewSearch, rememberedFilters, rememberedTools, rememberFilters, rememberTools, showsDrafts, toolsIn, toSearch } from "./view-spec";

describe("parseViewSearch", () => {
  it("opens an old link that grouped the board by the tools' swimlanes without lanes", () => {
    expect(parseViewSearch("board", { groupBy: "lane", focus: "ado:azureDevOps/1" })).toEqual({ ok: true, spec: { view: "board", query: {}, focus: "ado:azureDevOps/1" } });
    expect(parseViewSearch("board", { groupBy: "assignee" })).toEqual({ ok: true, spec: { view: "board", query: {}, groupBy: "assignee" } });
  });

  it("opens a link from before ids said their connection at the items it meant (PLAN.md M40)", () => {
    expect(parseViewSearch("list", { focus: "jira:SHOP-14", query: { parentId: "ado:1207", sprintIds: ["jira:37"], also: { ids: ["jira:SHOP-9"] } } })).toEqual({
      ok: true,
      spec: { view: "list", focus: "jira:jira/SHOP-14", query: { parentId: "ado:azureDevOps/1207", sprintIds: ["jira:jira/37"], also: { ids: ["jira:jira/SHOP-9"] } } },
    });
    expect(parseViewSearch("list", { focus: "new:dft_1" })).toEqual({ ok: true, spec: { view: "list", query: {}, focus: "new:dft_1" } });
  });

  it("opens a view with no search params", () => {
    expect(parseViewSearch("graph", {})).toEqual({ ok: true, spec: { view: "graph", query: {} } });
  });

  it("takes the view from the path, even if the search says otherwise", () => {
    expect(parseViewSearch("list", { view: "graph" })).toEqual({ ok: true, spec: { view: "list", query: {} } });
  });

  it("reads what the agent's show_view tool will send", () => {
    const spec = { view: "graph", query: { kinds: ["bug"] }, focus: "jira:jira/SHOP-1" };
    expect(parseViewSearch("graph", spec)).toEqual({ ok: true, spec });
  });

  it("opens an old link without the graph's Hide done, which the Status filter replaced", () => {
    expect(parseViewSearch("graph", { hideDone: false, focus: "jira:jira/SHOP-1" })).toEqual({ ok: true, spec: { view: "graph", query: {}, focus: "jira:jira/SHOP-1" } });
    expect(parseViewSearch("board", { groupBy: "lane" })).toEqual({ ok: true, spec: { view: "board", query: {} } });
    expect(parseViewSearch("board", { groupBy: "assignee" })).toEqual({ ok: true, spec: { view: "board", query: {}, groupBy: "assignee" } });
  });

  it("refuses the old graph's settings for links and duplicates", () => {
    expect(parseViewSearch("graph", { merge: true })).toEqual({ ok: false, problem: expect.stringContaining("merge") });
  });

  it("says what's wrong with a bad link", () => {
    const parsed = parseViewSearch("board", { groupBy: "mood" });
    expect(parsed).toEqual({ ok: false, problem: expect.stringContaining("groupBy") });
  });

  it("refuses another view's settings", () => {
    expect(parseViewSearch("list", { withStatus: true }).ok).toBe(false);
  });
});

describe("toSearch", () => {
  it("leaves out the view, defaults and empty values", () => {
    expect(toSearch({ view: "graph", query: {} })).toEqual({});
  });

  it("keeps what a person chose, and goes back through parseViewSearch", () => {
    const spec = { view: "graph" as const, query: { kinds: ["bug" as const] }, focus: "ado:azureDevOps/1" };
    expect(toSearch(spec)).toEqual({ query: { kinds: ["bug"] }, focus: "ado:azureDevOps/1" });
    expect(parseViewSearch("graph", toSearch(spec))).toEqual({ ok: true, spec });
  });
});

describe("cleanQuery", () => {
  it("drops filters with nothing picked", () => {
    expect(cleanQuery({ kinds: [], text: "", sources: ["jira"] })).toEqual({ sources: ["jira"] });
  });

  it("keeps drafts turned off, since views show them unless that's said", () => {
    expect(cleanQuery({ includeDrafts: false })).toEqual({ includeDrafts: false });
    expect(cleanQuery({ includeDrafts: undefined, kinds: [] })).toEqual({});
  });
});


describe("what a view does with drafts", () => {
  it("shows them unless the query says Only or Hide", () => {
    expect(draftsModeOf({})).toBe("show");
    expect(draftsModeOf({ drafted: true })).toBe("only");
    expect(draftsModeOf({ includeDrafts: false })).toBe("hide");
    // drafted = yes typed with drafts hidden: Only, and the view has to read the drafts to find them.
    expect(draftsModeOf({ drafted: true, includeDrafts: false })).toBe("only");
  });

  it("sets one of the two and clears the other, and each comes back as itself through the URL", () => {
    for (const mode of ["show", "only", "hide"] as const) {
      const query = cleanQuery({ kinds: ["bug"], drafted: true, includeDrafts: false, ...draftsPatch(mode) });
      expect(draftsModeOf(query)).toBe(mode);
      expect(query.kinds).toEqual(["bug"]);
      const back = parseViewSearch("list", toSearch({ view: "list", query }));
      expect(back.ok && draftsModeOf(back.spec.query)).toBe(mode);
    }
    // Show is nothing in the URL; Only shows drafts as the views send them.
    expect(cleanQuery(draftsPatch("show"))).toEqual({});
    expect(showsDrafts(cleanQuery(draftsPatch("only")))).toBe(true);
    expect(showsDrafts(cleanQuery(draftsPatch("hide")))).toBe(false);
  });

  it("goes round on Enter: Show, Only, Hide", () => {
    expect([nextShowMode("show"), nextShowMode("only"), nextShowMode("hide")]).toEqual(["only", "hide", "show"]);
  });
});

describe("what a view does with possible duplicates", () => {
  it("is the query's duplicates, and each mode comes back as itself through the URL, Hide too", () => {
    expect(duplicatesModeOf({})).toBe("show");
    for (const mode of ["show", "only", "hide"] as const) {
      const query = cleanQuery({ kinds: ["bug"], duplicates: true, ...duplicatesPatch(mode) });
      expect(duplicatesModeOf(query)).toBe(mode);
      expect(query.kinds).toEqual(["bug"]);
      const back = parseViewSearch("board", toSearch({ view: "board", query }));
      expect(back.ok && duplicatesModeOf(back.spec.query)).toBe(mode);
    }
    expect(cleanQuery(duplicatesPatch("show"))).toEqual({});
    expect(cleanQuery(duplicatesPatch("hide"))).toEqual({ duplicates: false });
  });
});

describe("what the views remember", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });

  it("opens a view without filters when none were left", () => {
    expect(rememberedFilters()).toEqual({});
  });

  it("gives the filters back as they were left, without what's of the moment", () => {
    rememberFilters({ kinds: ["bug"], sources: [], text: "login", limit: 50, includeDrafts: false, also: { ids: ["ado:azureDevOps/1"] } });
    expect(rememberedFilters()).toEqual({ kinds: ["bug"], includeDrafts: false });
    rememberFilters({});
    expect(rememberedFilters()).toEqual({});
  });

  it("still reads the filters of the whole view an older build kept", () => {
    store.set("planner.lastView", '{"type":"list","search":{"query":{"kinds":["bug"],"text":"login"},"groupBy":"project","focus":"ado:azureDevOps/1"}}');
    expect(rememberedFilters()).toEqual({ kinds: ["bug"] });
    store.set("planner.lastView", '{"type":"graph","search":{}}');
    expect(rememberedFilters()).toEqual({});
  });

  it("opens a view without filters when the ones kept can't be used", () => {
    for (const stored of ["not json", "null", "[]", '{"type":"list"}', '{"search":{"query":{"kinds":["moon"]}}}', '{"search":{"query":{"merge":true}}}']) {
      store.set("planner.lastView", stored);
      expect(rememberedFilters(), stored).toEqual({});
    }
  });

  it("keeps each view's own tools apart, without the filters and the selected item, and forgets the ones set back", () => {
    rememberTools("board", { query: { kinds: ["bug"] }, focus: "ado:azureDevOps/1", groupBy: "assignee", unstacked: true });
    rememberTools("list", { groupBy: "project", sort: [{ field: "title", dir: "asc" }] });
    expect(rememberedTools("board")).toEqual({ groupBy: "assignee", unstacked: true });
    expect(rememberedTools("list")).toEqual({ groupBy: "project", sort: [{ field: "title", dir: "asc" }] });
    expect(rememberedTools("plan")).toEqual({});
    rememberTools("board", { query: { kinds: ["bug"] } });
    expect(rememberedTools("board")).toEqual({});
    expect(rememberedTools("list")).toMatchObject({ groupBy: "project" });
    expect(toolsIn({ query: {}, focus: "ado:azureDevOps/1" })).toEqual({});
  });

  it("opens a view without tools when the ones kept can't be used", () => {
    for (const stored of ["not json", "[]", '{"board":{"groupBy":"moon"}}', '{"plan":{"zoom":"century"}}']) {
      store.set("planner.viewTools", stored);
      expect([rememberedTools("board"), rememberedTools("plan")], stored).toEqual([{}, {}]);
    }
  });

  it("survives storage being blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => rememberFilters({})).not.toThrow();
    expect(() => rememberTools("list", {})).not.toThrow();
    expect(rememberedTools("list")).toEqual({});
    expect(rememberedFilters()).toEqual({});
  });
});
