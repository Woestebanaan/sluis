/** One item's links by kind, and what blocks an item (graph.ts). */
import { describe, expect, it } from "vitest";
import { connectionsOf, openBlockers } from "./graph";
import { sampleItems as items, sampleRelations as relations } from "./sample";
import type { Relation } from "./schemas";

const item = (id: string) => items.find((found) => found.id === id)!;
const shape = (groups: ReturnType<typeof connectionsOf>) => groups.map((group) => ({ label: group.label, items: group.items.map((link) => link.item.id) }));

describe("connectionsOf", () => {
  it("groups an item's links by kind from its side, each group in the items' order", () => {
    expect(shape(connectionsOf(item("ado:azureDevOps/1220"), items, relations))).toEqual([
      { label: "Blocks", items: ["ado:azureDevOps/1211", "ado:azureDevOps/1230", "jira:jira/SHOP-21"] },
      { label: "Relates to", items: ["ado:azureDevOps/1224"] },
    ]);
    expect(shape(connectionsOf(item("jira:jira/SHOP-21"), items, relations))).toContainEqual({ label: "Blocked by", items: ["ado:azureDevOps/1220"] });
  });

  it("says when the ends are in different tools", () => {
    const blocks = connectionsOf(item("ado:azureDevOps/1220"), items, relations).find((group) => group.label === "Blocks")!;
    expect(blocks.items.map((link) => link.crossTool)).toEqual([false, false, true]);
  });

  it("says so too when they're in two connections of one tool, which are two sites (PLAN.md M40)", () => {
    const from = item("jira:jira/SHOP-14");
    const other = { ...item("jira:jira/SHOP-15"), id: "jira:work/SHOP-15" };
    const relation: Relation = { ...relations[0]!, from: from.id, to: other.id, type: "relates", source: { system: "app", rawType: "relates" } };
    expect(connectionsOf(from, [other], [relation])[0]!.items.map((link) => link.crossTool)).toEqual([true]);
  });

  it("leaves out web links, a link to an item it wasn't given or that's removed, and a link it has already", () => {
    const from = item("jira:jira/SHOP-14");
    const link = (to: string, type: Relation["type"]): Relation => ({ ...relations[0]!, from: from.id, to, type });
    const others = [item("jira:jira/SHOP-15"), { ...item("jira:jira/SHOP-16"), status: "removed" as const }];
    const given = [
      link("jira:jira/SHOP-15", "relates"),
      { ...link("jira:jira/SHOP-15", "relates"), from: "jira:jira/SHOP-15", to: from.id },
      link("jira:jira/SHOP-16", "relates"),
      link("jira:jira/SHOP-17", "relates"),
      link("https://example.com", "link"),
    ];
    const groups = connectionsOf(from, others, given);
    expect(shape(groups)).toEqual([{ label: "Relates to", items: ["jira:jira/SHOP-15"] }]);
    expect(groups[0]!.items[0]!.relation).toBe(given[0]);
  });

  it("keeps a link's two directions apart", () => {
    const from = item("jira:jira/SHOP-14");
    const blocks: Relation = { ...relations[0]!, from: from.id, to: "jira:jira/SHOP-15", type: "blocks" };
    const groups = connectionsOf(from, [item("jira:jira/SHOP-15")], [blocks, { ...blocks, from: "jira:jira/SHOP-15", to: from.id }]);
    expect(shape(groups)).toEqual([
      { label: "Blocked by", items: ["jira:jira/SHOP-15"] },
      { label: "Blocks", items: ["jira:jira/SHOP-15"] },
    ]);
  });
});

describe("openBlockers", () => {
  it("lists the items that block one and aren't done", () => {
    const blocked = items.map((found) => [found.id, openBlockers(items, relations, found.id).map((blocker) => blocker.id)] as const).filter(([, found]) => found.length > 0);
    expect(Object.fromEntries(blocked)).toEqual({
      "jira:jira/SHOP-14": ["jira:jira/SHOP-15"],
      "jira:jira/SHOP-21": ["ado:azureDevOps/1220"],
      "ado:azureDevOps/1207": ["ado:azureDevOps/1215"],
      "ado:azureDevOps/1211": ["ado:azureDevOps/1220"],
      "ado:azureDevOps/1230": ["ado:azureDevOps/1220"],
    });
  });
});
