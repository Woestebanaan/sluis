/**
 * A pair of work items that may be the same work: its id, its shape for the views, and which
 * of the two is the duplicate. Finding the pairs is a scan of one item (candidates.ts, PLAN.md
 * section 13); the sample data lists its own (sample.ts).
 */
import type { WorkItem } from "./schemas";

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
