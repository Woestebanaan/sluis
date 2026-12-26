import { describe, expect, it } from "vitest";
import type { Meta } from "@planner/core";
import { findItemRefs, itemRefContext, type ItemRefContext } from "./item-refs";

const all: ItemRefContext = { ado: true, github: true, jiraKeys: new Set(["SHOP", "PAY"]), connections: [] };
const ids = (text: string, context = all) => findItemRefs(text, context).map((ref) => [text.slice(ref.start, ref.end), ref.id]);

describe("findItemRefs", () => {
  it("finds the ids the agent writes, the way the tools show them", () => {
    expect(ids("* #375416 — Node Taint alert\n* SHOP-14 — Delivery date (and PAY-3)")).toEqual([
      ["#375416", "ado:azureDevOps/375416"],
      ["SHOP-14", "jira:jira/SHOP-14"],
      ["PAY-3", "jira:jira/PAY-3"],
    ]);
    expect(ids("Note #457137 will drop off, see #12.")).toEqual([
      ["#457137", "ado:azureDevOps/457137"],
      ["#12", "ado:azureDevOps/12"],
    ]);
    // GitHub's issue with its repository, whole: not the #12 at its end, and not a Jira key inside it.
    expect(ids("acme/storefront#12 blocks #1207, as do Acme-Org/my_repo.js#3 and acme/SHOP-1#7.")).toEqual([
      ["acme/storefront#12", "gh:acme/storefront#12"],
      ["#1207", "ado:azureDevOps/1207"],
      ["Acme-Org/my_repo.js#3", "gh:Acme-Org/my_repo.js#3"],
      ["acme/SHOP-1#7", "gh:acme/SHOP-1#7"],
    ]);
  });

  it("leaves words that only look like ids", () => {
    // Not a Jira project the app syncs.
    expect(ids("UTF-8 and ISO-8601, in COVID-19 times")).toEqual([]);
    // Inside words, web addresses and entities, or running on.
    expect(ids("abc#12 https://x.example/#123 &#123; SHOP-14a xSHOP-14 #12-3")).toEqual([]);
    // An address's path, a repository alone, and an issue running on.
    expect(ids("github.com/acme/shop#12 x.example/board#12 acme/shop acme/shop#12a acme/shop#12-3")).toEqual([]);
  });

  it("writes an id with the connection its tool is read from (PLAN.md M40)", () => {
    const context = itemRefContext({ projects: [{ source: "jira", connection: "work", key: "SHOP" }, { source: "azure-devops", connection: "azureDevOps", key: "Phoenix" }] } as unknown as Meta);
    expect(ids("SHOP-14 and #1207", context)).toEqual([
      ["SHOP-14", "jira:work/SHOP-14"],
      ["#1207", "ado:azureDevOps/1207"],
    ]);
  });

  it("only links a tool that's connected", () => {
    const text = "#1207, SHOP-14 and acme/shop#12";
    expect(ids(text, { ado: false, github: false, jiraKeys: new Set(["SHOP"]), connections: [] })).toEqual([["SHOP-14", "jira:jira/SHOP-14"]]);
    expect(ids(text, { ado: true, github: false, jiraKeys: new Set(), connections: [] })).toEqual([["#1207", "ado:azureDevOps/1207"]]);
    expect(ids(text, { ado: false, github: true, jiraKeys: new Set(), connections: [] })).toEqual([["acme/shop#12", "gh:acme/shop#12"]]);
  });
});
