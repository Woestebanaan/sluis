/**
 * Graph model for work items and the links between them.
 *
 * Nodes are WorkItems. Edges come from three places: the parentId on each item
 * (hierarchy), Relation records (blocks, relates, duplicates, ...), and
 * suggested duplicates found by matching (see duplicates.ts). Each relation is
 * stored once, in a fixed direction, as described in the model.
 *
 * With `merge` on, items that are the same work collapse into one node, so the
 * graph shows the work once instead of once per tool.
 */
import { duplicateGroups, type DuplicateCandidate } from "./duplicates";
import { displayId, type Source, type WorkItem } from "./unified-board";

export type RelationType = "relates" | "blocks" | "duplicates" | "clones" | "tests" | "link";

/** One edge between two work items, stored once in a fixed direction ("from blocks to"). */
export interface Relation {
  from: string;
  /** WorkItem id, or a URL when type is "link". */
  to: string;
  type: RelationType;
  comment?: string;
  source: {
    /** "app" for links your app stores itself, such as links between a Jira issue and an Azure DevOps item. */
    system: Source | "app";
    /** "System.LinkTypes.Dependency-Forward", "Blocks", ... */
    rawType: string;
    /** Jira link id. Azure DevOps links have none. */
    linkId?: string;
  };
}

export type EdgeType = "parent" | Exclude<RelationType, "link"> | "possible-duplicate";

export const EDGE_META: Record<
  EdgeType,
  { label: string; outgoing: string; incoming: string; directed: boolean }
> = {
  parent: { label: "Parent", outgoing: "Children", incoming: "Parent", directed: true },
  blocks: { label: "Blocks", outgoing: "Blocks", incoming: "Blocked by", directed: true },
  relates: { label: "Relates", outgoing: "Relates to", incoming: "Relates to", directed: false },
  duplicates: { label: "Duplicates", outgoing: "Duplicates", incoming: "Duplicated by", directed: true },
  "possible-duplicate": {
    label: "Possible duplicate",
    outgoing: "Possible duplicate",
    incoming: "Possible duplicate",
    directed: false,
  },
  clones: { label: "Clones", outgoing: "Clones", incoming: "Cloned by", directed: true },
  tests: { label: "Tests", outgoing: "Tests", incoming: "Tested by", directed: true },
};

export const EDGE_TYPES = Object.keys(EDGE_META) as EdgeType[];

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  type: EdgeType;
  /** The ends live in different tools, so neither tool can store this link; your app does. */
  crossTool: boolean;
  relation?: Relation;
  /** Set on "possible-duplicate" edges. */
  candidate?: DuplicateCandidate;
}

export interface GraphNode {
  item: WorkItem;
  /** The item itself, followed by the items merged into this node. One entry unless `merge` is on. */
  members: WorkItem[];
  /** Number of visible edges touching this node. */
  degree: number;
  /** Blocked by at least one item that isn't done, counting all items, not only visible ones. */
  blocked: boolean;
}

export interface WorkGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** With `merge` on: member item id to the id of the node it was merged into. */
  repOf: Map<string, string>;
}

export interface GraphFilter {
  sources?: Source[];
  types?: EdgeType[];
  /** Keep only items within `depth` steps of this item, following edges in either direction. */
  focus?: { id: string; depth: number };
  /** Suggested duplicates from findDuplicates(). They become "possible-duplicate" edges. */
  candidates?: DuplicateCandidate[];
  /** Collapse items that are the same work (duplicates links and suggestions) into one node. */
  merge?: boolean;
}

/** Edge types that actually occur in the data, so the UI only offers filters that do something. */
export function presentEdgeTypes(
  items: WorkItem[],
  relations: Relation[],
  candidates: DuplicateCandidate[] = [],
): EdgeType[] {
  return EDGE_TYPES.filter((type) =>
    type === "parent"
      ? items.some((item) => item.parentId)
      : type === "possible-duplicate"
        ? candidates.some((c) => c.status === "suggested")
        : relations.some((r) => r.type === type),
  );
}

/** Items that block this one and aren't done yet. */
export function openBlockers(items: WorkItem[], relations: Relation[], itemId: string): WorkItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return relations
    .filter((r) => r.type === "blocks" && r.to === itemId)
    .map((r) => byId.get(r.from))
    .filter((item): item is WorkItem => item !== undefined && item.status !== "done" && item.status !== "removed");
}

/** Ids within `depth` steps of `start`, following edges in either direction. */
export function neighborhood(edges: GraphEdge[], start: string, depth: number): Set<string> {
  const adjacent = new Map<string, string[]>();
  for (const e of edges) {
    adjacent.set(e.from, [...(adjacent.get(e.from) ?? []), e.to]);
    adjacent.set(e.to, [...(adjacent.get(e.to) ?? []), e.from]);
  }
  const seen = new Set([start]);
  let frontier = [start];
  for (let step = 0; step < depth; step++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of adjacent.get(id) ?? []) {
        if (!seen.has(other)) {
          seen.add(other);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  return seen;
}

export function buildGraph(items: WorkItem[], relations: Relation[], filter: GraphFilter = {}): WorkGraph {
  const visibleItems = items
    .filter((item) => item.status !== "removed")
    .filter((item) => !filter.sources || filter.sources.includes(item.source.system));
  const visible = new Map(visibleItems.map((item) => [item.id, item]));
  const types = new Set(filter.types ?? EDGE_TYPES);
  const suggested = (filter.candidates ?? []).filter((c) => c.status === "suggested");

  // Merged items share the node of the item that represents their group.
  const repOf = filter.merge ? duplicateGroups(visibleItems, relations, suggested) : new Map<string, string>();
  const nodeOf = (id: string) => repOf.get(id) ?? id;

  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  const add = (from: string, to: string, type: EdgeType, extra: Pick<GraphEdge, "relation" | "candidate"> = {}) => {
    const a = visible.get(from);
    const b = visible.get(to);
    if (!a || !b || !types.has(type)) return;
    const [na, nb] = [nodeOf(from), nodeOf(to)];
    // Links inside a merged group disappear with the group.
    if (na === nb) return;
    // Undirected links are stored with sorted ends so the same pair never appears twice.
    const [x, y] = EDGE_META[type].directed ? [na, nb] : [na, nb].sort();
    const id = `${type}:${x}->${y}`;
    if (seen.has(id)) return;
    seen.add(id);
    edges.push({ id, from: x, to: y, type, crossTool: a.source.system !== b.source.system, ...extra });
  };

  for (const item of visibleItems) if (item.parentId) add(item.parentId, item.id, "parent");
  for (const relation of relations) {
    if (relation.type !== "link") add(relation.from, relation.to, relation.type, { relation });
  }
  for (const candidate of suggested) add(candidate.a.id, candidate.b.id, "possible-duplicate", { candidate });

  const members = new Map<string, WorkItem[]>();
  for (const item of visibleItems) {
    const id = nodeOf(item.id);
    members.set(id, [...(members.get(id) ?? []), item]);
  }

  let keep = new Set(members.keys());
  const focusId = filter.focus ? nodeOf(filter.focus.id) : undefined;
  if (filter.focus && focusId && members.has(focusId)) keep = neighborhood(edges, focusId, filter.focus.depth);
  const keptEdges = edges.filter((e) => keep.has(e.from) && keep.has(e.to));

  const degree = new Map<string, number>();
  for (const e of keptEdges) {
    degree.set(e.from, (degree.get(e.from) ?? 0) + 1);
    degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  }

  const nodes = [...members.entries()]
    .filter(([id]) => keep.has(id))
    .map(([id, group]) => ({
      item: visible.get(id)!,
      members: group,
      degree: degree.get(id) ?? 0,
      blocked: group.some((item) => openBlockers(items, relations, item.id).length > 0),
    }));

  return { nodes, edges: keptEdges, repOf };
}

export interface ConnectionGroup {
  label: string;
  items: { item: WorkItem; edge: GraphEdge }[];
}

const GROUP_ORDER = [
  "Parent",
  "Children",
  "Blocked by",
  "Blocks",
  "Duplicates",
  "Duplicated by",
  "Possible duplicate",
  "Relates to",
  "Tests",
  "Tested by",
  "Clones",
  "Cloned by",
];

/** The visible links of one item, grouped and labelled from that item's point of view. */
export function connectionsOf(graph: WorkGraph, itemId: string): ConnectionGroup[] {
  const byId = new Map(graph.nodes.map((n) => [n.item.id, n.item]));
  const groups = new Map<string, ConnectionGroup>();

  for (const edge of graph.edges) {
    const outgoing = edge.from === itemId;
    if (!outgoing && edge.to !== itemId) continue;
    const item = byId.get(outgoing ? edge.to : edge.from);
    if (!item) continue;
    const label = outgoing ? EDGE_META[edge.type].outgoing : EDGE_META[edge.type].incoming;
    const group = groups.get(label) ?? { label, items: [] };
    group.items.push({ item, edge });
    groups.set(label, group);
  }

  for (const group of groups.values()) {
    group.items.sort((a, b) => displayId(a.item).localeCompare(displayId(b.item), undefined, { numeric: true }));
  }
  return [...groups.values()].sort((a, b) => GROUP_ORDER.indexOf(a.label) - GROUP_ORDER.indexOf(b.label));
}
