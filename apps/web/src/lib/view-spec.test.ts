import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanQuery, lastView, parseViewSearch, rememberView, toSearch } from "./view-spec";

describe("parseViewSearch", () => {
  it("opens an old link that grouped the board by the tools' swimlanes without lanes", () => {
    expect(parseViewSearch("board", { groupBy: "lane", focus: "ado:1" })).toEqual({ ok: true, spec: { view: "board", query: {}, focus: "ado:1" } });
    expect(parseViewSearch("board", { groupBy: "assignee" })).toEqual({ ok: true, spec: { view: "board", query: {}, groupBy: "assignee" } });
  });

  it("opens a view with no search params", () => {
    expect(parseViewSearch("graph", {})).toEqual({ ok: true, spec: { view: "graph", query: {} } });
  });

  it("takes the view from the path, even if the search says otherwise", () => {
    expect(parseViewSearch("list", { view: "graph" })).toEqual({ ok: true, spec: { view: "list", query: {} } });
  });

  it("reads what the agent's show_view tool will send", () => {
    const spec = { view: "graph", query: { kinds: ["bug"] }, focus: "jira:SHOP-1" };
    expect(parseViewSearch("graph", spec)).toEqual({ ok: true, spec });
  });

  it("opens an old link without the graph's Hide done, which the Status filter replaced", () => {
    expect(parseViewSearch("graph", { hideDone: false, focus: "jira:SHOP-1" })).toEqual({ ok: true, spec: { view: "graph", query: {}, focus: "jira:SHOP-1" } });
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
    const spec = { view: "graph" as const, query: { kinds: ["bug" as const] }, focus: "ado:1" };
    expect(toSearch(spec)).toEqual({ query: { kinds: ["bug"] }, focus: "ado:1" });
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


describe("the last view", () => {
  const store = new Map<string, string>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });

  it("defaults to the graph", () => {
    expect(lastView()).toEqual({ type: "graph", search: {} });
  });

  it("comes back as it was left", () => {
    rememberView("list", { query: { kinds: ["bug"] } });
    expect(lastView()).toEqual({ type: "list", search: { query: { kinds: ["bug"] } } });
  });

  it("falls back to the graph when what's stored can't be used", () => {
    for (const stored of ["not json", '{"type":"gantt","search":{}}', '{"type":"list","search":{"merge":true}}']) {
      store.set("planner.lastView", stored);
      expect(lastView()).toEqual({ type: "graph", search: {} });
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
    expect(() => rememberView("list", {})).not.toThrow();
    expect(lastView()).toEqual({ type: "graph", search: {} });
  });
});
