/**
 * The graph's dashed lines for the links between cards (blocks, relates to, duplicates, clones,
 * tests): which to draw, from the links the api sends (POST /api/tree/links), and where they run
 * (PLAN.md section 15, Views, Graph). The toolbar turns them on and off. relation-edge.tsx draws
 * them; this part is pure, so it's tested on its own.
 *
 * A line leaves a card's side a third of the way down, clear of the parent line and the chip in
 * the middle. Between columns it runs from the facing sides; between two cards in one column it
 * bows out to their right, where only an opened card's children lines are.
 */
import { displayId, EDGE_META, isTempId, type TreeLink, type WorkItem } from "@planner/core";
import type { Edge } from "@xyflow/react";
import { NODE_HEIGHT, NODE_WIDTH } from "./layout";

interface RelationEdgeData {
  /** On the line: "blocks", "relates to". */
  label: string;
  /** "SHOP-15 blocks SHOP-14", and what else there is to know about the link. */
  title: string;
  /** An arrow at the card it points to. "relates to" has none. */
  directed: boolean;
  /** A draft adds it: it isn't in the tool yet. */
  draft: boolean;
  /** It touches the selected card. */
  active: boolean;
  /** Allows indexing, which React Flow's edge data needs. */
  [key: string]: unknown;
}

export type RelationFlowEdge = Edge<RelationEdgeData, "relation">;

const nameOf = (items: ReadonlyMap<string, WorkItem>, id: string): string => {
  const item = items.get(id);
  if (!item) return id;
  return isTempId(item.id) ? `the new ${item.source.type}` : displayId(item);
};

/**
 * The lines for the links whose two cards are both on the canvas (`shown`). The selected card's
 * come last, so they're drawn over the others.
 */
export function relationEdges(links: readonly TreeLink[], shown: ReadonlySet<string>, items: ReadonlyMap<string, WorkItem>, selectedId: string | null): RelationFlowEdge[] {
  const seen = new Set<string>();
  const edges: RelationFlowEdge[] = [];
  for (const link of links) {
    if (link.type === "link" || !shown.has(link.from) || !shown.has(link.to)) continue;
    const id = `link:${link.from}|${link.type}|${link.to}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const meta = EDGE_META[link.type];
    const label = meta.outgoing.toLowerCase();
    const notes = [
      link.source.system === "app" ? "Kept in this app: neither tool can link to the other's items." : "",
      link.comment ? `“${link.comment}”` : "",
      link.draftId ? "A draft adds this link; it reaches the tool once it's applied." : "",
    ].filter(Boolean);
    edges.push({
      id,
      type: "relation",
      source: link.from,
      target: link.to,
      data: {
        label,
        title: [`${nameOf(items, link.from)} ${label} ${nameOf(items, link.to)}`, ...notes].join("\n"),
        directed: meta.directed,
        draft: link.draftId !== undefined,
        active: selectedId !== null && (link.from === selectedId || link.to === selectedId),
      },
    });
  }
  return edges.sort((a, b) => Number(a.data!.active) - Number(b.data!.active));
}

/** How far down a card's side a line leaves it. */
export const LINE_ANCHOR_Y = Math.round(NODE_HEIGHT / 3);
/** The arrow's length, from its tip on the card's side. */
const ARROW = 8;

export interface RelationPath {
  /** The SVG path, ending at the arrow's base when there is one. */
  path: string;
  /** The arrowhead, or null. */
  arrow: string | null;
  /** The middle of the line, for its label. */
  labelX: number;
  labelY: number;
}

type Point = { x: number; y: number };

/**
 * The line from the card at `from` to the card at `to` (top-left corners, as React Flow keeps them).
 * A cubic curve that leaves and reaches each card's side level, so it reads as coming out of it.
 */
export function relationPath(from: Point, to: Point, directed: boolean): RelationPath {
  const sameColumn = Math.abs(from.x - to.x) < NODE_WIDTH;
  // Each end's side: +1 the right one, -1 the left one.
  const fromSide = sameColumn || to.x > from.x ? 1 : -1;
  const toSide = sameColumn ? 1 : -fromSide;
  const sideX = (corner: Point, side: number) => corner.x + (side === 1 ? NODE_WIDTH : 0);
  const start = { x: sideX(from, fromSide), y: from.y + LINE_ANCHOR_Y };
  const tip = { x: sideX(to, toSide), y: to.y + LINE_ANCHOR_Y };
  const end = directed ? { x: tip.x + toSide * ARROW, y: tip.y } : tip;

  // In one column the curve bows out by at most 60 px, which stays in the room before the next column.
  const reach = sameColumn ? Math.min(80, 28 + Math.abs(end.y - start.y) * 0.2) : Math.min(240, Math.max(40, Math.abs(end.x - start.x) * 0.5));
  const c1 = { x: start.x + fromSide * reach, y: start.y };
  const c2 = { x: end.x + toSide * reach, y: end.y };
  const round = (n: number) => Math.round(n * 10) / 10;
  const path = `M ${round(start.x)},${round(start.y)} C ${round(c1.x)},${round(c1.y)} ${round(c2.x)},${round(c2.y)} ${round(end.x)},${round(end.y)}`;
  const arrow = directed
    ? `M ${round(tip.x)},${round(tip.y)} L ${round(end.x)},${round(end.y - 4.5)} L ${round(end.x)},${round(end.y + 4.5)} Z`
    : null;
  // A cubic Bézier's point halfway along t.
  return { path, arrow, labelX: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8, labelY: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8 };
}
