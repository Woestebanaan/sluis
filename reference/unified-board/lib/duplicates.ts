/**
 * Finds work items that describe the same work in Jira and Azure DevOps.
 *
 * Teams that use both tools often track one piece of work twice, and neither
 * tool can see the other. This module compares items across the two tools by
 * title, type, parent and assignee, and returns scored suggestions. A person
 * then confirms or dismisses each one. A confirmed pair becomes a "duplicates"
 * Relation that your app stores itself (source.system "app"), because neither
 * tool can link to an item in the other.
 *
 * The matching runs in the browser on a few hundred items without trouble. For
 * thousands, run it on your server after each sync and store the suggestions.
 */
import type { Kind, WorkItem } from "./unified-board";
import type { Relation } from "./work-graph";

export type Strictness = "strict" | "balanced" | "loose";

/** Minimum score for a suggestion. Lower finds more pairs, and more wrong ones. */
export const STRICTNESS: Record<Strictness, { label: string; threshold: number }> = {
  strict: { label: "Strict", threshold: 0.75 },
  balanced: { label: "Balanced", threshold: 0.6 },
  loose: { label: "Loose", threshold: 0.4 },
};

export interface DuplicateCandidate {
  /** Stable for the pair whatever the order. Use it to store dismissals. */
  id: string;
  a: WorkItem;
  b: WorkItem;
  /** 0 to 1. Confirmed pairs are 1. */
  score: number;
  /** Why the pair matched, in plain words, strongest first. */
  reasons: string[];
  /** "confirmed": a duplicates link exists. "suggested": found by matching. */
  status: "confirmed" | "suggested";
}

export interface DuplicateOptions {
  /** Minimum score for a suggestion. Defaults to the balanced threshold. */
  threshold?: number;
  /** Pair ids that someone marked as "not a duplicate". */
  dismissed?: Iterable<string>;
  /** Also compare items within one tool. Off by default: each tool's own duplicate links cover that. */
  withinTool?: boolean;
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}~${b}` : `${b}~${a}`);

// ---------------------------------------------------------------------------
// Title similarity
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set(
  "a an the to for of on in at by with and or is are be as from into per our we it its this that all".split(" "),
);

/** Words that mean the same thing in work item titles. Add your teams' own vocabulary here. */
const SYNONYMS: Record<string, string> = {
  revamp: "redesign",
  rework: "redesign",
  overhaul: "redesign",
  support: "add",
  enable: "add",
  introduce: "add",
  update: "upgrade",
  bump: "upgrade",
  delete: "remove",
  drop: "remove",
  voucher: "coupon",
  shipping: "delivery",
  user: "customer",
  shopper: "customer",
};

/** A crude stemmer: enough to make "codes" match "code" and "expired" match "expire". */
function stem(word: string): string {
  let w = word;
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

interface Normalized {
  /** Canonical token to the first original word it came from, for showing evidence. */
  tokens: Map<string, string>;
  grams: Set<string>;
}

export function normalizeTitle(title: string): Normalized {
  const tokens = new Map<string, string>();
  for (const raw of title.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw || STOP_WORDS.has(raw)) continue;
    const token = stem(SYNONYMS[raw] ?? raw);
    if (!tokens.has(token)) tokens.set(token, raw);
  }
  const text = ` ${[...tokens.keys()].join(" ")} `;
  const grams = new Set<string>();
  for (let i = 0; i < text.length - 2; i++) grams.add(text.slice(i, i + 3));
  return { tokens, grams };
}

function dice<T>(a: Set<T> | Map<T, unknown>, b: Set<T> | Map<T, unknown>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const key of a.keys()) if (b.has(key)) shared++;
  return (2 * shared) / (a.size + b.size);
}

/** 0 to 1. Mostly shared words, plus character overlap to catch spelling variants. */
export function titleSimilarity(a: string, b: string): number {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  return 0.7 * dice(x.tokens, y.tokens) + 0.3 * dice(x.grams, y.grams);
}

// ---------------------------------------------------------------------------
// Kinds that can describe the same work
// ---------------------------------------------------------------------------

/**
 * How likely two kinds are to describe the same work. A Jira epic is often an
 * Azure DevOps feature, and a Jira "Task" often sits at story level.
 */
const KIND_FIT: Record<string, number> = {
  "epic+feature": 0.95,
  "story+task": 0.9,
  "bug+story": 0.75,
};

function kindFit(a: Kind, b: Kind): number {
  if (a === b) return 1;
  return KIND_FIT[[a, b].sort().join("+")] ?? 0;
}

const KIND_NAMES: Record<Kind, string> = { epic: "epic", feature: "feature", story: "story", task: "task", bug: "bug" };
const TOOL_NAMES = { jira: "Jira", "azure-devops": "Azure DevOps" } as const;

// ---------------------------------------------------------------------------
// Finding candidates
// ---------------------------------------------------------------------------

/** Below this title score a pair is never suggested, whatever the other signals say. */
const MIN_TITLE_SCORE = 0.3;
const PARENT_BOOST = 0.1;
const ASSIGNEE_BOOST = 0.05;

const shortId = (item: WorkItem) =>
  item.source.system === "azure-devops" ? `#${item.source.externalId}` : item.source.externalId;

/**
 * Confirmed duplicates (from "duplicates" links) and suggested ones (from
 * matching), strongest first. Each pair appears once.
 */
export function findDuplicates(
  items: WorkItem[],
  relations: Relation[],
  options: DuplicateOptions = {},
): DuplicateCandidate[] {
  const threshold = options.threshold ?? STRICTNESS.balanced.threshold;
  const dismissed = new Set(options.dismissed ?? []);
  const live = items.filter((item) => item.status !== "removed");
  const byId = new Map(live.map((item) => [item.id, item]));
  const comparable = (a: WorkItem, b: WorkItem) => options.withinTool || a.source.system !== b.source.system;
  // Jira first, so lists read the same way for every pair.
  const ordered = (x: WorkItem, y: WorkItem): [WorkItem, WorkItem] =>
    x.source.system === "azure-devops" && y.source.system === "jira" ? [y, x] : [x, y];

  // Pairs someone already linked as duplicates.
  const confirmed = new Map<string, DuplicateCandidate>();
  for (const r of relations) {
    if (r.type !== "duplicates") continue;
    const from = byId.get(r.from);
    const to = byId.get(r.to);
    if (!from || !to || !comparable(from, to)) continue;
    const [a, b] = ordered(from, to);
    const id = pairKey(a.id, b.id);
    confirmed.set(id, {
      id,
      a,
      b,
      score: 1,
      reasons: [r.source.system === "app" ? "Confirmed as the same work" : "Linked as duplicates", ...(r.comment ? [r.comment] : [])],
      status: "confirmed",
    });
  }

  // Score every comparable pair on title and kind first. Parent matches need these base scores.
  const norm = new Map(live.map((item) => [item.id, normalizeTitle(item.title)]));
  const base = new Map<string, { a: WorkItem; b: WorkItem; title: number; fit: number }>();
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const [a, b] = ordered(live[i], live[j]);
      if (!comparable(a, b)) continue;
      const fit = kindFit(a.kind, b.kind);
      if (fit === 0) continue;
      const x = norm.get(a.id)!;
      const y = norm.get(b.id)!;
      const title = 0.7 * dice(x.tokens, y.tokens) + 0.3 * dice(x.grams, y.grams);
      if (title < MIN_TITLE_SCORE) continue;
      base.set(pairKey(a.id, b.id), { a, b, title, fit });
    }
  }

  const parentsMatch = (a: WorkItem, b: WorkItem) => {
    if (!a.parentId || !b.parentId) return false;
    const key = pairKey(a.parentId, b.parentId);
    if (confirmed.has(key)) return true;
    const p = base.get(key);
    return !!p && p.title * p.fit >= threshold;
  };

  const suggested: DuplicateCandidate[] = [];
  for (const [id, { a, b, title, fit }] of base) {
    if (confirmed.has(id) || dismissed.has(id)) continue;
    const reasons: string[] = [];
    let score = title * fit;

    const x = norm.get(a.id)!;
    const y = norm.get(b.id)!;
    const shared = [...x.tokens.entries()].filter(([token]) => y.tokens.has(token)).map(([, word]) => word);
    reasons.push(
      shared.length > 0
        ? `Titles match ${Math.round(title * 100)}%: ${shared.slice(0, 4).join(", ")}`
        : `Titles match ${Math.round(title * 100)}%`,
    );
    if (a.kind !== b.kind) {
      reasons.push(
        `${TOOL_NAMES[a.source.system]} ${KIND_NAMES[a.kind]} and ${TOOL_NAMES[b.source.system]} ${KIND_NAMES[b.kind]} often describe the same work`,
      );
    }
    if (parentsMatch(a, b)) {
      score += PARENT_BOOST;
      const pa = byId.get(a.parentId!);
      const pb = byId.get(b.parentId!);
      reasons.push(`Parents match too${pa && pb ? `: ${shortId(pa)} and ${shortId(pb)}` : ""}`);
    }
    if (a.assignee && b.assignee && (a.assignee.id === b.assignee.id || a.assignee.name === b.assignee.name)) {
      score += ASSIGNEE_BOOST;
      reasons.push(`Same assignee: ${a.assignee.name}`);
    }

    score = Math.min(score, 0.99);
    if (score < threshold) continue;
    suggested.push({ id, a, b, score, reasons, status: "suggested" });
  }

  suggested.sort((p, q) => q.score - p.score || p.id.localeCompare(q.id));
  return [...confirmed.values(), ...suggested];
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

/** The relation to store when someone confirms a pair. */
export function duplicateRelation(candidate: DuplicateCandidate, comment?: string): Relation {
  return {
    from: candidate.a.id,
    to: candidate.b.id,
    type: "duplicates",
    comment,
    source: { system: "app", rawType: "duplicates" },
  };
}
