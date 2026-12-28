/**
 * The links between work items as the views name them: each kind's words from either end, the
 * items that block one, and one item's links grouped by kind for its details.
 *
 * A link is stored once, in a fixed direction, as the model says (PLAN.md section 6). Everything
 * comes in as arguments, so this stays pure.
 */
import { displayId } from "./board";
import { acrossConnections } from "./ids";
import type { EdgeType, Relation, RelationType, WorkItem } from "./schemas";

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

/** Items that block this one and aren't done yet. */
export function openBlockers(items: WorkItem[], relations: Relation[], itemId: string): WorkItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return relations
    .filter((r) => r.type === "blocks" && r.to === itemId)
    .map((r) => byId.get(r.from))
    .filter((item): item is WorkItem => item !== undefined && item.status !== "done" && item.status !== "removed");
}

/** One link of an item, seen from that item. */
interface Connection<R extends Relation = Relation> {
  /** The item at the other end. */
  item: WorkItem;
  relation: R;
  /** The ends live in different tools, so neither tool can store this link; the app does. */
  crossTool: boolean;
}

export interface ConnectionGroup<R extends Relation = Relation> {
  /** "Blocked by", "Relates to": the link's kind, from the item's side. */
  label: string;
  items: Connection<R>[];
}

type ItemLink = Exclude<RelationType, "link">;

/** The order the details list the groups in. */
const GROUP_ORDER = ["Blocked by", "Blocks", "Duplicates", "Duplicated by", "Relates to", "Tests", "Tested by", "Clones", "Cloned by"];

/**
 * One item's links to the items in `others`, grouped and labelled from that item's side. Parent
 * and children aren't links here, and a web link leads to no item. A link to an item that isn't
 * in `others`, or that is removed, is left out, and the same link given twice shows once: the
 * first of them.
 */
export function connectionsOf<R extends Relation>(item: WorkItem, others: readonly WorkItem[], relations: readonly R[]): ConnectionGroup<R>[] {
  if (item.status === "removed") return [];
  const byId = new Map(others.filter((other) => other.status !== "removed").map((other) => [other.id, other]));
  const groups = new Map<string, ConnectionGroup<R>>();
  const seen = new Set<string>();

  for (const relation of relations) {
    if (relation.type === "link" || relation.from === relation.to) continue;
    const outgoing = relation.from === item.id;
    if (!outgoing && relation.to !== item.id) continue;
    const other = byId.get(outgoing ? relation.to : relation.from);
    if (!other) continue;
    const meta = EDGE_META[relation.type satisfies ItemLink];
    // A link without a direction is the same link from either end.
    const key = `${relation.type}:${meta.directed && !outgoing ? "from" : "to"}:${other.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = outgoing ? meta.outgoing : meta.incoming;
    const group = groups.get(label) ?? { label, items: [] };
    group.items.push({ item: other, relation, crossTool: item.source.system !== other.source.system || acrossConnections(item.id, other.id) });
    groups.set(label, group);
  }

  for (const group of groups.values()) {
    group.items.sort((a, b) => displayId(a.item).localeCompare(displayId(b.item), undefined, { numeric: true }));
  }
  return [...groups.values()].sort((a, b) => GROUP_ORDER.indexOf(a.label) - GROUP_ORDER.indexOf(b.label));
}
