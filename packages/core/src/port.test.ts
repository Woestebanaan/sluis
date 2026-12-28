/**
 * The board mapping must give the earlier prototype's exact results, and the sample's possible
 * duplicates are the ones its matcher found. prototype-baseline.json was captured by running
 * the prototype (unified-board, in the repository until 2026-12-23) on its own sample data;
 * what's left of it is what these tests read.
 */
import { describe, expect, it } from "vitest";
import baseline from "./__fixtures__/prototype-baseline.json";
import {
  buildBoard,
  nativeColumnsFor,
  planMove,
  type BoardFilter,
} from "./board";
import { ADO_BOARD, sampleConfig as config, samplePlacements as placements, sampleDuplicates as candidates, sampleItems as items } from "./sample";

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
    const card = board.lanes[0]!.cells["todo"]!.find((c) => c.item.id === "jira:jira/SHOP-14")!;
    expect(planMove(card, "review", config)).toEqual(baseline.planMove.ok);
    expect(planMove(card, "todo", config)).toEqual(baseline.planMove.noop);
    expect(planMove(card, "nope", config)).toEqual(baseline.planMove.blocked);
  });
});
