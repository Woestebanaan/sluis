/**
 * A pair of work items that may be the same work: its id, its shape for the views, which of
 * the two is the duplicate, and the groups that pairs and "duplicates" links form. Finding the pairs is a scan of one item
 * (candidates.ts, PLAN.md section 13); the sample data lists its own (sample.ts).
 */
import type { Relation, WorkItem } from "./schemas";

export interface DuplicateCandidate {
  /** Stable for the pair whatever the order. Use it to store dismissals. */
  id: string;
  a: WorkItem;
  b: WorkItem;
  /** 0 to 1. Confirmed pairs are 1. */
  score: number;
  /** Why the pair matched, in plain words, strongest first. */
  reasons: string[];
  /** "confirmed": a duplicates link exists. "suggested": found by matching. "unjudged": found by a scan, not judged yet. "compared": looked at, not suggested. */
  status: "confirmed" | "suggested" | "unjudged" | "compared";
}

export const DUPLICATE_PAIR_SEPARATOR = "~";

export const pairKey = (a: string, b: string) =>
  a < b ? `${a}${DUPLICATE_PAIR_SEPARATOR}${b}` : `${b}${DUPLICATE_PAIR_SEPARATOR}${a}`;

/** The number at the end of an item's id: Azure DevOps's id, or a Jira key's number. */
function idNumber(item: WorkItem): number {
  const match = /(\d+)$/.exec(item.source.externalId);
  return match ? Number(match[1]) : 0;
}

/**
 * For two items that are the same work, which is the duplicate: the newer one, as the tools
 * say it ("Duplicate Of" the older one). Made at the same moment, the higher number is newer.
 */
export function duplicateOf(a: WorkItem, b: WorkItem): { duplicate: WorkItem; original: WorkItem } {
  const age = Date.parse(a.createdAt) - Date.parse(b.createdAt) || idNumber(a) - idNumber(b);
  return age > 0 ? { duplicate: a, original: b } : { duplicate: b, original: a };
}

/**
 * Groups items that are the same work, following duplicates links and the
 * given suggestions. Returns member id to the id of the item that represents
 * the group: the member listed first in `items`. Items without duplicates are
 * left out.
 */
export function duplicateGroups(
  items: WorkItem[],
  relations: Relation[],
  candidates: DuplicateCandidate[] = [],
): Map<string, string> {
  const order = new Map(items.map((item, i) => [item.id, i]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const join = (a: string, b: string) => {
    if (!order.has(a) || !order.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // The member listed first represents the group.
    if (order.get(ra)! <= order.get(rb)!) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  for (const r of relations) if (r.type === "duplicates") join(r.from, r.to);
  for (const c of candidates) join(c.a.id, c.b.id);

  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) {
    const root = find(id);
    groups.set(root, [...(groups.get(root) ?? []), id]);
  }
  const repOf = new Map<string, string>();
  for (const [root, members] of groups) {
    if (members.length > 1) for (const id of members) repOf.set(id, root);
  }
  return repOf;
}

