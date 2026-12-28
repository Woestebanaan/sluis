import type { BoardCard, BoardParent, NativeBoard, WorkItem } from "@planner/core";
import { sampleItems } from "@planner/core/sample";
import { describe, expect, it } from "vitest";
import { aboveOf, isStack, rankNeighbors, shownOrder, stackCount, stackOf, treeOf, type StackNode } from "./stacks";

const board: NativeBoard = { id: "jira:jira/42", system: "jira", name: "Shop", columns: [{ name: "To Do", category: "todo" }] };
const item = (id: string, parentId?: string): WorkItem => {
  const { parentId: _parentId, ...base } = sampleItems[0]!;
  return { ...base, id, ...(parentId ? { parentId } : {}) };
};
const card = (id: string, parentId?: string): BoardCard => ({ item: item(id, parentId), placement: { itemId: id, boardId: board.id, column: "To Do" }, board, columnId: "To Do", laneKey: "all" });
const parent = (id: string, count: number, { parentId, matches = true, hidden = 0 }: { parentId?: string; matches?: boolean; hidden?: number } = {}): BoardParent => ({ item: item(id, parentId), matches, count, hidden });
const parents = (...list: BoardParent[]) => new Map(list.map((p) => [p.item.id, p]));
const ids = (cards: readonly BoardCard[]) => cards.map((c) => c.item.id);
/** The tree as text: "E[F[a,b],c]". */
const shape = (nodes: readonly StackNode[]): string => nodes.map((node) => (node.children.length > 0 ? `${node.id}[${shape(node.children)}]` : node.id)).join(",");

describe("the board's stacks", () => {
  it("puts each card under the highest item named above it, with the levels between, where the first card below comes", () => {
    // Epic E over feature F over stories a and d; feature G under E too; b has no parent.
    const named = parents(parent("E", 4), parent("F", 2, { parentId: "E", matches: false }), parent("G", 1, { parentId: "E" }));
    const tree = treeOf([card("a", "F"), card("b"), card("c", "G"), card("d", "F")], named);
    expect(shape(tree.roots)).toBe("E[F[a,d],G[c]],b");
    expect(ids(shownOrder(tree.roots))).toEqual(["a", "d", "c", "b"]);
    expect(aboveOf(tree, "a")).toEqual(["F", "E"]);
    expect(tree.roots[0]!.loaded).toBe(3);
  });

  it("makes a card with cards below it the head of their stack", () => {
    // Story s is a card; its tasks t1 and t2 sit under it.
    const named = parents(parent("s", 2));
    const tree = treeOf([card("t1", "s"), card("s"), card("t2", "s")], named);
    expect(shape(tree.roots)).toBe("s[t1,t2]");
    expect(tree.roots[0]!.card?.item.id).toBe("s");
    expect(ids(shownOrder(tree.roots))).toEqual(["s", "t1", "t2"]);
  });

  it("makes a card a stack when the api counts cards below it that haven't loaded, or only hidden ones", () => {
    expect(isStack(treeOf([card("s")], parents(parent("s", 3))).roots[0]!)).toBe(true);
    expect(isStack(treeOf([card("s")], parents(parent("s", 0, { hidden: 2 }))).roots[0]!)).toBe(true);
    expect(isStack(treeOf([card("s")], new Map()).roots[0]!)).toBe(false);
  });

  it("leaves a card on its own when its parent isn't named", () => {
    const named = parents(parent("F", 3));
    expect(shape(treeOf([card("a", "X"), card("b")], named).roots)).toBe("a,b");
    expect(stackOf(card("a", "X"), named)).toBeUndefined();
    expect(stackOf(card("a", "F"), named)).toBe("F");
  });

  it("ends a loop of parents at the top", () => {
    const named = parents(parent("A", 1, { parentId: "B" }), parent("B", 1, { parentId: "A" }));
    const tree = treeOf([card("c", "A")], named);
    expect(shape(tree.roots)).toBe("B[A[c]]");
  });

  it("counts what the api counted, or what's loaded when that's more", () => {
    const tree = treeOf([card("a", "G"), card("b", "G")], parents(parent("G", 1)));
    expect(stackCount(tree.roots[0]!)).toBe(2);
    expect(stackCount(treeOf([card("a", "F")], parents(parent("F", 3))).roots[0]!)).toBe(3);
  });

  it("ranks a dropped card against the nearest alike cards on either side", () => {
    const inF = new Set(["a", "d", "e"]);
    expect(rankNeighbors(["a", "d", "e", "b"], "d", (id) => inF.has(id))).toEqual({ afterId: "a", beforeId: "e" });
    expect(rankNeighbors(["a", "d", "e", "b"], "e", (id) => inF.has(id))).toEqual({ afterId: "d" });
    expect(rankNeighbors(["a"], "a", () => true)).toEqual({});
    expect(rankNeighbors(["a"], "z", () => true)).toEqual({});
  });
});
