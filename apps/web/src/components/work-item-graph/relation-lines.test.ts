import type { TreeLink, WorkItem } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { describe, expect, it } from "vitest";
import { NODE_WIDTH } from "./layout";
import { LINE_ANCHOR_Y, relationEdges, relationPath } from "./relation-lines";

const items = new Map<string, WorkItem>(sampleItems.map((item) => [item.id, item]));
const link = (from: string, type: TreeLink["type"], to: string, extra: Partial<TreeLink> = {}): TreeLink => ({ from, to, type, source: { system: "jira", rawType: type }, ...extra });

describe("the graph's lines for links between cards", () => {
  it("draw a link only when both its cards are on the canvas, once, with what kind it is", () => {
    const edges = relationEdges(
      [link("jira:jira/SHOP-15", "blocks", "jira:jira/SHOP-14"), link("jira:jira/SHOP-15", "blocks", "jira:jira/SHOP-14"), link("jira:jira/SHOP-14", "relates", "jira:jira/SHOP-23"), link("jira:jira/SHOP-25", "duplicates", "jira:jira/SHOP-18")],
      new Set(["jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-23"]),
      items,
      null,
    );
    expect(edges.map((edge) => [edge.source, edge.data?.label, edge.target])).toEqual([
      ["jira:jira/SHOP-15", "blocks", "jira:jira/SHOP-14"],
      ["jira:jira/SHOP-14", "relates to", "jira:jira/SHOP-23"],
    ]);
    expect(edges.map((edge) => edge.data?.directed)).toEqual([true, false]);
    expect(edges[0]).toMatchObject({ type: "relation", data: { title: "SHOP-15 blocks SHOP-14", draft: false, active: false } });
  });

  it("say when this app keeps a link, its comment and a draft that adds it, and draw the selected card's last", () => {
    const edges = relationEdges(
      [
        link("ado:azureDevOps/1220", "blocks", "jira:jira/SHOP-21", { source: { system: "app", rawType: "blocks" }, comment: "Ships with the SDK." }),
        link("jira:jira/SHOP-14", "relates", "jira:jira/SHOP-23", { draftId: "d1" }),
        link("ado:azureDevOps/1220", "blocks", "ado:azureDevOps/1211"),
      ],
      new Set(["ado:azureDevOps/1220", "ado:azureDevOps/1211", "jira:jira/SHOP-21", "jira:jira/SHOP-14", "jira:jira/SHOP-23"]),
      items,
      "jira:jira/SHOP-14",
    );
    expect(edges.map((edge) => edge.id)).toEqual(["link:ado:azureDevOps/1220|blocks|jira:jira/SHOP-21", "link:ado:azureDevOps/1220|blocks|ado:azureDevOps/1211", "link:jira:jira/SHOP-14|relates|jira:jira/SHOP-23"]);
    expect(edges[0]!.data?.title).toBe("#1220 blocks SHOP-21\nKept in this app: neither tool can link to the other's items.\n“Ships with the SDK.”");
    expect(edges[2]!.data).toMatchObject({ draft: true, active: true, title: expect.stringContaining("A draft adds this link") });
  });

  it("run between the facing sides of cards in different columns, with the arrow on the card it points to", () => {
    const line = relationPath({ x: 0, y: 0 }, { x: 600, y: 200 }, true);
    expect(line.path.startsWith(`M ${NODE_WIDTH},${LINE_ANCHOR_Y} `)).toBe(true);
    expect(line.path.endsWith(` ${600 - 8},${200 + LINE_ANCHOR_Y}`)).toBe(true);
    expect(line.arrow).toBe(`M 600,${200 + LINE_ANCHOR_Y} L 592,${200 + LINE_ANCHOR_Y - 4.5} L 592,${200 + LINE_ANCHOR_Y + 4.5} Z`);
    // Leftwards: from the left side to the right one.
    const back = relationPath({ x: 600, y: 0 }, { x: 0, y: 0 }, false);
    expect(back.path.startsWith(`M 600,${LINE_ANCHOR_Y} `)).toBe(true);
    expect(back.path.endsWith(` ${NODE_WIDTH},${LINE_ANCHOR_Y}`)).toBe(true);
    expect(back.arrow).toBeNull();
    expect(back.labelX).toBeCloseTo((600 + NODE_WIDTH) / 2);
  });

  it("bow out to the right between two cards in one column, short of the next column", () => {
    const line = relationPath({ x: 0, y: 0 }, { x: 0, y: 1000 }, true);
    expect(line.path.startsWith(`M ${NODE_WIDTH},${LINE_ANCHOR_Y} `)).toBe(true);
    expect(line.arrow).toContain(`M ${NODE_WIDTH},${1000 + LINE_ANCHOR_Y}`);
    expect(line.labelX).toBeGreaterThan(NODE_WIDTH);
    // dagre leaves 72 px between columns.
    expect(line.labelX).toBeLessThan(NODE_WIDTH + 72);
    expect(line.labelY).toBeCloseTo(500 + LINE_ANCHOR_Y);
  });
});
