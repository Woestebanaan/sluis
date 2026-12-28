import { buildTree, type TreeCard } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { describe, expect, it } from "vitest";
import { findNodeAt, layoutTree, NODE_HEIGHT, NODE_WIDTH, READABLE_ZOOM, START_ZOOM, startViewport } from "./layout";
import { visibleIds, type LoadedGraph } from "./loaded-tree";

const tree = buildTree(sampleItems);
const counts = (id: string) => {
  const n = tree.children.get(id)?.length ?? 0;
  return { childCount: n, childTotal: n, rollup: null };
};
// Everything loaded, as if every level had been read.
const graph: LoadedGraph = {
  tree,
  cards: new Map<string, TreeCard>([
    ...[...tree.items.values()].map((item): [string, TreeCard] => [item.id, { kind: "item", item, matches: true, ...counts(item.id) }]),
    ...[...tree.groups.values()].map((group): [string, TreeCard] => [group.id, { kind: "group", group, ...counts(group.id) }]),
  ]),
  gaps: new Map(),
  loadedCount: tree.items.size,
};
// The top level open: it and its children show.
const visible = visibleIds(graph, new Set(tree.roots));
const layout = layoutTree(graph, visible);
const at = (id: string) => layout.positions.get(id)!;

describe("layoutTree", () => {
  it("places every card on the canvas, and an edge from each parent shown", () => {
    expect([...layout.positions.keys()].sort()).toEqual([...visible].sort());
    expect(layout.edges.map((edge) => edge.id)).toContain("ado:azureDevOps/100->ado:azureDevOps/140");
    expect(layout.edges.map((edge) => edge.id)).toContain("group:jira:bug->jira:jira/SHOP-18");
    expect(layout.edges.some((edge) => edge.target === "ado:azureDevOps/1230")).toBe(false);
  });

  it("keeps siblings in the tool's backlog order, top to bottom", () => {
    const ys = tree.children.get("jira:jira/SHOP-1")!.map((id) => at(id).y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
  });

  it("puts children to the right of their parent", () => {
    expect(at("ado:azureDevOps/140").x).toBeGreaterThan(at("ado:azureDevOps/100").x + NODE_WIDTH);
  });

  it("puts Azure DevOps' tree to the right of Jira's", () => {
    const jiraRight = Math.max(...visible.filter((id) => id.startsWith("jira:") || id.startsWith("group:jira")).map((id) => at(id).x + NODE_WIDTH));
    const adoLeft = Math.min(...visible.filter((id) => id.startsWith("ado:") || id.startsWith("group:azure")).map((id) => at(id).x));
    expect(adoLeft).toBeGreaterThan(jiraRight);
  });

  it("finds the card under a point, leaving out the one being dragged", () => {
    const center = { x: at("ado:azureDevOps/140").x + NODE_WIDTH / 2, y: at("ado:azureDevOps/140").y + NODE_HEIGHT / 2 };
    expect(findNodeAt(layout, visible, center, "ado:azureDevOps/1224")).toBe("ado:azureDevOps/140");
    expect(findNodeAt(layout, visible, center, "ado:azureDevOps/140")).toBeNull();
  });
});

describe("startViewport", () => {
  it("fits the whole tree when its cards stay readable", () => {
    expect(startViewport(layout, 4000, 4000)).toBeNull();
  });

  it("starts at the tree's top-left corner, at a readable zoom, when fitting would make the cards too small", () => {
    const start = startViewport(layout, 1400, 700)!;
    expect(start.zoom).toBe(START_ZOOM);
    expect(START_ZOOM).toBeGreaterThanOrEqual(READABLE_ZOOM);
    const left = Math.min(...[...layout.positions.values()].map((p) => p.x));
    const top = Math.min(...[...layout.positions.values()].map((p) => p.y));
    // The top-left card lands just inside the canvas, below the toolbar.
    expect(start.x + left * start.zoom).toBe(24);
    expect(start.y + top * start.zoom).toBeGreaterThan(0);
  });

  it("has nothing to say about an empty canvas", () => {
    expect(startViewport({ positions: new Map(), edges: [] }, 1400, 700)).toBeNull();
  });
});
