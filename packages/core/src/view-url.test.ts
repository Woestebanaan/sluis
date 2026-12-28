import { describe, expect, it } from "vitest";
import { viewOpened, viewSpecFromInput } from "./agent";
import { cleanQuery, viewPath } from "./view-url";

describe("viewPath", () => {
  it("writes a view the way the web app's router does", () => {
    expect(viewPath({ view: "list", query: {} })).toBe("/views/list");
    expect(viewPath({ view: "graph", query: { sources: ["jira"], text: "" }, focus: "jira:jira/SHOP-1" })).toBe(
      `/views/graph?focus=jira%3Ajira%2FSHOP-1&query=${encodeURIComponent('{"sources":["jira"]}')}`,
    );
    // A string that would read as JSON is quoted, so it comes back as a string.
    expect(viewPath({ view: "list", query: {}, groupBy: "123" })).toBe(`/views/list?groupBy=${encodeURIComponent('"123"')}`);
  });

  it("opens an item's details beside any view the agent shows", () => {
    for (const view of ["graph", "board", "list"] as const) {
      expect(viewPath(viewSpecFromInput({ view, focus: "jira:jira/SHOP-14" }))).toBe(`/views/${view}?focus=jira%3Ajira%2FSHOP-14`);
    }
    // The model fills in every parameter, with "" where it means none.
    expect(viewPath(viewSpecFromInput({ view: "board", focus: "" }))).toBe("/views/board");
  });
});

describe("cleanQuery", () => {
  it("drops exceptions with nothing named, and keeps the ones that are", () => {
    expect(cleanQuery({ also: { ids: [], childrenOf: [] } })).toEqual({});
    expect(cleanQuery({ kinds: [], also: { ids: ["jira:jira/SHOP-14"], childrenOf: [] } })).toEqual({ also: { ids: ["jira:jira/SHOP-14"] } });
    expect(cleanQuery({ includeDrafts: false, also: { childrenOf: ["ado:azureDevOps/101"] } })).toEqual({ includeDrafts: false, also: { childrenOf: ["ado:azureDevOps/101"] } });
  });

  it("keeps the two falses that filter: Hide drafts and only the items without possible duplicates", () => {
    expect(cleanQuery({ duplicates: false, drafted: false, planned: false })).toEqual({ duplicates: false });
    expect(cleanQuery({ duplicates: true })).toEqual({ duplicates: true });
    expect(cleanQuery({ includeDrafts: false, duplicates: false })).toEqual({ includeDrafts: false, duplicates: false });
  });

  it("keeps a where as it is", () => {
    expect(cleanQuery({ text: "", where: { not: { field: "kind", in: ["bug"] } } })).toEqual({ where: { not: { field: "kind", in: ["bug"] } } });
  });
});

describe("what show_view tells the model about the view it opened", () => {
  const all = 24;

  it("says how many items the filters find", () => {
    expect(viewOpened({ query: { kinds: ["story"] } }, { items: 9, all })).toEqual({ items: 9 });
    expect(viewOpened({ query: { kinds: ["story"] } }, { items: 0, all })).toEqual({ items: 0 });
  });

  it("says in words when that's every item, since that's what a filter that didn't take looks like", () => {
    const nothing = viewOpened({ query: { updatedSince: "2025-06-18T00:00:00Z" } }, { items: all, all });
    expect(nothing).toEqual({ items: all, note: expect.stringMatching(/^The filters leave nothing out: this is every item\./) });
    expect(viewOpened({}, { items: all, all }).note).toBe(nothing.note);
  });

  it("names where with id in for exceptions that stand alone: also only adds", () => {
    const alone = viewOpened({ query: { also: { ids: ["jira:jira/SHOP-14", "ado:azureDevOps/1220"], childrenOf: [] } } }, { items: all, all });
    expect(alone).toEqual({ items: all, note: expect.stringMatching(/^also only adds to what the filters find.*where: id in \(…\), or parent in \(…\)/) });
    expect(viewOpened({ query: { also: { childrenOf: ["jira:jira/SHOP-1"] } } }, { items: all, all }).note).toMatch(/^also only adds/);
    // With a filter that narrows, the exceptions are what was asked for. Empty lists are the model's way of saying none.
    expect(viewOpened({ query: { kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"] } } }, { items: 5, all })).toEqual({ items: 5 });
    expect(viewOpened({ query: { also: { ids: [], childrenOf: [] } } }, { items: all, all }).note).toMatch(/^The filters leave nothing out/);
  });

  it("says that unlabeled: false filters nothing, which a model writes for items that have a tag", () => {
    const tagged = viewOpened({ query: { kinds: ["story"], unlabeled: false } }, { items: 14, all });
    expect(tagged).toEqual({ items: 14, note: "unlabeled: false filters nothing. If only items that have a tag were asked for, that's where: tag is not empty." });
    // Beside tags it's the model filling in a field: the tags filter.
    expect(viewOpened({ query: { labels: ["payments"], unlabeled: false } }, { items: 3, all })).toEqual({ items: 3 });
    expect(viewOpened({ query: { unlabeled: true } }, { items: 6, all })).toEqual({ items: 6 });
    // Said too when the view couldn't be counted, and after the note that it's every item.
    expect(viewOpened({ query: { unlabeled: false } }, undefined)).toEqual({ note: tagged.note });
    expect(viewOpened({ query: { unlabeled: false } }, { items: all, all }).note).toMatch(/^The filters leave nothing out.* unlabeled: false filters nothing\./);
  });

  it("says nothing more about a view opened at one item with nothing filtered, or one that couldn't be counted", () => {
    expect(viewOpened({ view: "graph", focus: "jira:jira/SHOP-1" } as { focus: string }, { items: all, all })).toEqual({});
    expect(viewOpened({ query: { kinds: ["story"] }, focus: "jira:jira/SHOP-14" }, { items: 9, all })).toEqual({ items: 9 });
    expect(viewOpened({ query: { kinds: ["story"] } }, undefined)).toEqual({});
    // Nothing synced yet.
    expect(viewOpened({}, { items: 0, all: 0 })).toEqual({ items: 0 });
  });
});
