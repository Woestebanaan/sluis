/**
 * The board's stacks (PLAN.md section 15, "Views"): each cell is a tree. A card sits under its
 * highest ancestor the api named, which is the highest that passes the filters, with every level
 * between; one that doesn't pass shows dimmed, as on the graph. A named item that's a card in the
 * cell heads its own stack and drags like any card; one that isn't is only a heading there. A card
 * the api names with nothing below it loaded yet heads a stack too: its cards load as it opens.
 * Everything sits where the first card at or below it comes in the cell's order. A drag reorders a
 * card only among the cards beside it, under the same item. Pure: stacks.test.ts.
 */
import type { BoardCard, BoardParent } from "@planner/core";

export interface StackNode {
  id: string;
  /** What the api said about it: whether it passes the filters, and how many cards are below it in the cell. */
  parent: BoardParent | undefined;
  /** It's a card in this cell. */
  card: BoardCard | undefined;
  children: StackNode[];
  /** Cards below it that are loaded. */
  loaded: number;
}

export interface CellTree {
  roots: StackNode[];
  /** Each node's parent in the tree, by id. */
  up: ReadonlyMap<string, string>;
}

/** The item a card goes under in its cell: its parent, when the api named it. */
export const stackOf = (card: BoardCard, parents: ReadonlyMap<string, BoardParent>): string | undefined =>
  card.item.parentId !== undefined && parents.has(card.item.parentId) ? card.item.parentId : undefined;

export function treeOf(cards: readonly BoardCard[], parents: ReadonlyMap<string, BoardParent>): CellTree {
  const nodes = new Map<string, StackNode>();
  const up = new Map<string, string>();
  const roots: StackNode[] = [];
  const nodeOf = (id: string): StackNode => {
    let node = nodes.get(id);
    if (!node) {
      node = { id, parent: parents.get(id), card: undefined, children: [], loaded: 0 };
      nodes.set(id, node);
    }
    return node;
  };
  const attached = new Set<string>();
  const attach = (node: StackNode, climbing: Set<string>) => {
    if (attached.has(node.id)) return;
    attached.add(node.id);
    climbing.add(node.id);
    const parentId = node.card?.item.parentId ?? node.parent?.item.parentId;
    // A loop of parents ends at the top.
    if (parentId !== undefined && parents.has(parentId) && !climbing.has(parentId)) {
      const above = nodeOf(parentId);
      above.children.push(node);
      up.set(node.id, parentId);
      attach(above, climbing);
    } else {
      roots.push(node);
    }
  };
  for (const card of cards) {
    const node = nodeOf(card.item.id);
    node.card = card;
    attach(node, new Set());
    for (let id = up.get(node.id); id !== undefined; id = up.get(id)) nodes.get(id)!.loaded += 1;
  }
  return { roots, up };
}

/** A node heads a stack when something is below it in the cell, loaded or not. */
export const isStack = (node: StackNode) => node.children.length > 0 || (node.parent !== undefined && (node.parent.count > 0 || node.parent.hidden > 0));

/** How many cards a stack says it holds: the api's count for the whole cell, or more once more have loaded or a drop brought one. */
export const stackCount = (node: StackNode) => Math.max(node.parent?.count ?? 0, node.loaded);

/** The cards in the order the cell shows them: each card, then what's below it. */
export function shownOrder(roots: readonly StackNode[]): BoardCard[] {
  const cards: BoardCard[] = [];
  const visit = (node: StackNode) => {
    if (node.card) cards.push(node.card);
    node.children.forEach(visit);
  };
  roots.forEach(visit);
  return cards;
}

/** The items a card sits under in the cell, its parent first. */
export function aboveOf(tree: CellTree, id: string): string[] {
  const above: string[] = [];
  for (let at = tree.up.get(id); at !== undefined; at = tree.up.get(at)) above.push(at);
  return above;
}

/**
 * The cards a dropped card is ranked against: the nearest before and after it, from the same
 * tool and board, and under the same item. Ids in the order shown.
 */
export function rankNeighbors(order: readonly string[], cardId: string, alike: (id: string) => boolean): { afterId?: string; beforeId?: string } {
  const position = order.indexOf(cardId);
  if (position < 0) return {};
  const afterId = order.slice(0, position).reverse().find(alike);
  const beforeId = order.slice(position + 1).find(alike);
  return { ...(afterId ? { afterId } : {}), ...(beforeId ? { beforeId } : {}) };
}

/** A stack's key, unique on the board: its cell and its item. */
export const stackKey = (cell: string, id: string) => `${cell}\u0001${id}`;
