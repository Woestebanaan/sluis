/**
 * The ported graph builder and board mapping must give the prototype's exact results, and
 * the sample's possible duplicates are the ones its matcher found. prototype-baseline.json was captured by running the unmodified
 * code in reference/unified-board on its own sample data.
 */
import { describe, expect, it } from "vitest";
import baseline from "./__fixtures__/prototype-baseline.json";
import {
  buildBoard,
  nativeColumnsFor,
  planMove,
  type BoardFilter,
} from "./board";
import { duplicateGroups } from "./duplicates";
import { buildGraph, connectionsOf, openBlockers, type WorkGraph } from "./graph";
import { ADO_BOARD, sampleConfig as config, samplePlacements as placements, sampleDuplicates as candidates, sampleRelations as relations, sampleItems as items } from "./sample";

const graph = (g: WorkGraph) => ({
  nodes: g.nodes.map((n) => ({ id: n.item.id, members: n.members.map((m) => m.id), degree: n.degree, blocked: n.blocked })),
  edges: g.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, type: e.type, crossTool: e.crossTool })),
  repOf: [...g.repOf.entries()],
});

describe("the sample data", () => {
  it("has the prototype's 24 items", () => {
    expect(items).toHaveLength(baseline.itemCount);
    expect(items).toHaveLength(24);
  });

  it("sorts newest first in the order it's listed", () => {
    const sorted = [...items].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    expect(sorted.map((item) => item.id)).toEqual(items.map((item) => item.id));
  });
});

describe("the sample's possible duplicates", () => {
  it("has 7 suggested pairs and 1 confirmed, as the prototype's matcher found", () => {
    expect(candidates.map((c) => ({ id: c.id, a: c.a.id, b: c.b.id, reasons: c.reasons, status: c.status }))).toEqual(
      baseline.duplicates.balanced.map(({ score: _score, ...rest }) => rest),
    );
    expect(candidates.map((c) => c.score)).toEqual(baseline.duplicates.balanced.map((c) => Math.round(c.score * 100) / 100));
  });

  it("matches the prototype's groups", () => {
    const suggested = candidates.filter((c) => c.status === "suggested");
    expect([...duplicateGroups(items, relations, suggested).entries()]).toEqual(baseline.duplicateGroups);
  });
});

describe("graph builder", () => {
  it("merges 24 items into 16 nodes at balanced", () => {
    expect(buildGraph(items, relations, { candidates }).nodes).toHaveLength(24);
    expect(buildGraph(items, relations, { candidates, merge: true }).nodes).toHaveLength(16);
  });

  it("matches the prototype exactly", () => {
    expect(graph(buildGraph(items, relations, { candidates }))).toEqual(baseline.graph.balanced.plain);
    expect(graph(buildGraph(items, relations, { candidates, merge: true }))).toEqual(baseline.graph.balanced.merged);
  });

  it("matches the prototype when focused on one item", () => {
    expect(graph(buildGraph(items, relations, { candidates, focus: { id: "jira:SHOP-14", depth: 2 } }))).toEqual(baseline.focus);
  });

  it("matches the prototype's blockers and connections", () => {

    const blockers = items
      .map((item) => [item.id, openBlockers(items, relations, item.id).map((b) => b.id)] as const)
      .filter(([, found]) => found.length > 0);
    expect(Object.fromEntries(blockers)).toEqual(baseline.openBlockers);

    const connections = connectionsOf(buildGraph(items, relations, { candidates }), "ado:1220");
    expect(connections.map((g) => ({ label: g.label, items: g.items.map((i) => i.item.id) }))).toEqual(baseline.connections);
  });
});

describe("board mapping", () => {
  // Which cards land in which cell. The order within a cell changed on purpose in milestone 4:
  // each tool's cards follow its rank, so dragging within a column means something.
  type View = { totals: unknown; unmapped: string[]; lanes: { label: string; count: number; cells: Record<string, string[]> }[] };
  const unordered = (view: View): View => ({
    ...view,
    lanes: view.lanes.map((lane) => ({
      ...lane,
      cells: Object.fromEntries(Object.entries(lane.cells).map(([column, ids]) => [column, [...ids].sort()])),
    })),
  });
  const view = (filter: BoardFilter): View => {
    const board = buildBoard(items, placements, config, filter);
    return {
      totals: board.totals,
      unmapped: board.unmapped.map((x) => x.item.id),
      lanes: board.lanes.map((lane) => ({
        label: lane.label,
        count: lane.count,
        cells: Object.fromEntries(Object.entries(lane.cells).map(([column, cards]) => [column, cards.map((c) => c.item.id)])),
      })),
    };
  };

  it.each(["none", "assignee", "priority"] as const)(
    "matches the prototype grouped by %s",
    (groupBy) => {
      expect(unordered(view({ groupBy }))).toEqual(unordered(baseline.board[groupBy] as View));
    },
  );

  it("orders each tool's cards by its own rank, Jira's first", () => {
    const cells = view({ groupBy: "none" }).lanes[0]!.cells;
    const rankOf = new Map(items.map((item) => [item.id, item.rank]));
    for (const ids of Object.values(cells)) {
      const jira = ids.filter((id) => id.startsWith("jira:"));
      const ado = ids.filter((id) => id.startsWith("ado:"));
      expect(ids).toEqual([...jira, ...ado]);
      expect(jira.map((id) => rankOf.get(id))).toEqual(jira.map((id) => rankOf.get(id)).sort());
      expect(ado.map((id) => Number(rankOf.get(id)))).toEqual(ado.map((id) => Number(rankOf.get(id))).sort((a, b) => a - b));
    }
  });

  it("matches the prototype's column lookups", () => {
    expect(nativeColumnsFor(config, ADO_BOARD, "todo")).toEqual(baseline.nativeColumnsFor);
  });

  it("matches the prototype's move planning", () => {
    const board = buildBoard(items, placements, config, { groupBy: "none" });
    const card = board.lanes[0]!.cells["todo"]!.find((c) => c.item.id === "jira:SHOP-14")!;
    expect(planMove(card, "review", config)).toEqual(baseline.planMove.ok);
    expect(planMove(card, "todo", config)).toEqual(baseline.planMove.noop);
    expect(planMove(card, "nope", config)).toEqual(baseline.planMove.blocked);
  });
});
