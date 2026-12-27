/**
 * Duplicate detection, stages 1 and 2 (PLAN.md section 13): which pairs are candidates,
 * what the AI judge reads about them and what it answers, and how well its verdicts
 * have held up against my decisions. Everything here is pure; the worker does the I/O.
 *
 * Duplicates are looked for between the tools, between two connections of one tool (PLAN.md
 * M40: two sites, where one piece of work is as easily tracked twice as in two tools), within
 * one tool across projects, and within one project.
 */
import { z } from "zod";
import { ANY_TOOL, SOURCE_LABELS, SOURCE_ORDER } from "./board";
import { pairKey } from "./duplicates";
import { acrossConnections } from "./ids";
import type { Kind, Relation, WorkItem } from "./schemas";

export const PAIR_SCOPES = ["between-tools", "between-connections", "same-tool", "same-project"] as const;
export type PairScope = (typeof PAIR_SCOPES)[number];

/** Where a pair's two items are to each other: the widest that holds. A GitHub issue is no connection's, so two of them are never "between connections". */
export function pairScope(a: WorkItem, b: WorkItem): PairScope {
  if (a.source.system !== b.source.system) return "between-tools";
  if (acrossConnections(a.id, b.id)) return "between-connections";
  return a.source.project !== b.source.project ? "same-tool" : "same-project";
}

export const SCOPE_LABELS: Record<PairScope, string> = {
  "between-tools": "Between the tools",
  "between-connections": "Between two connections",
  "same-tool": "Within one tool",
  "same-project": "Within one project",
};

const pairOf = (a: Kind, b: Kind) => [a, b].sort().join("+");
/** Kinds that can be the same work anywhere. */
const ANYWHERE = new Set([pairOf("bug", "story")]);
/** Levels that processes draw differently, so they only match between projects or tools. */
const ACROSS = new Set([pairOf("epic", "feature"), pairOf("story", "task")]);

/**
 * Within one project: the same kind, or a bug and a story. Between projects or tools also an
 * epic and a feature, and a story and a task. Within one project a story and a task are
 * different levels on purpose.
 */
export function compatibleKinds(a: WorkItem, b: WorkItem): boolean {
  if (a.kind === b.kind) return true;
  const kinds = pairOf(a.kind, b.kind);
  if (ANYWHERE.has(kinds)) return true;
  return pairScope(a, b) !== "same-project" && ACROSS.has(kinds);
}

/** Whether one item is the other's ancestor, following parents. */
export function isAncestor(items: ReadonlyMap<string, Pick<WorkItem, "parentId">>, ancestorId: string, id: string): boolean {
  let current = items.get(id)?.parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = items.get(current)?.parentId;
  }
  return false;
}

export interface PairFacts {
  items: ReadonlyMap<string, WorkItem>;
  relations: readonly Relation[];
  /** Pairs I've decided on, either way. They aren't looked at again. */
  decided: ReadonlySet<string>;
}

/** Links that make two items different work by definition, keyed by pair. */
function linkIndex(relations: readonly Relation[]) {
  const different = new Set<string>();
  const duplicate = new Set<string>();
  for (const relation of relations) {
    if (relation.type === "link") continue;
    const key = pairKey(relation.from, relation.to);
    if (relation.type === "blocks" || relation.type === "tests") different.add(key);
    if (relation.type === "duplicates") duplicate.add(key);
  }
  return { different, duplicate };
}

type PairVerdict =
  | { kind: "candidate"; scope: PairScope }
  /** The tool already links them as duplicates: confirmed, not a suggestion. */
  | { kind: "confirmed"; scope: PairScope }
  | { kind: "never"; reason: string };

/** Whether two items can be a duplicate suggestion at all, and if not, why. */
function judgePair(a: WorkItem, b: WorkItem, facts: Pick<PairFacts, "items" | "decided">, links = linkIndex([])): PairVerdict {
  if (a.id === b.id) return { kind: "never", reason: "the same item" };
  if (a.status === "removed" || b.status === "removed") return { kind: "never", reason: "removed" };
  const key = pairKey(a.id, b.id);
  const scope = pairScope(a, b);
  if (links.duplicate.has(key)) return { kind: "confirmed", scope };
  if (facts.decided.has(key)) return { kind: "never", reason: "already decided" };
  if (isAncestor(facts.items, a.id, b.id) || isAncestor(facts.items, b.id, a.id)) return { kind: "never", reason: "one is under the other" };
  if (links.different.has(key)) return { kind: "never", reason: "linked as different work" };
  if (!compatibleKinds(a, b)) return { kind: "never", reason: "kinds that aren't the same level" };
  return { kind: "candidate", scope };
}

export interface FoundPair {
  /** Word matching's score, when it found the pair. */
  wordScore?: number;
  /** Embedding similarity (1 minus cosine distance), when the nearest-neighbour search found it. */
  similarity?: number;
}

export interface Candidate {
  pairId: string;
  aId: string;
  bId: string;
  scope: PairScope;
  status: "candidate" | "confirmed";
  wordScore?: number;
  similarity?: number;
}

/**
 * Stage 1: the pairs word matching and embeddings found, cut down to the ones that can be
 * the same work. Jira's item comes first in a pair between the tools, as elsewhere.
 */
export function selectCandidates(found: ReadonlyMap<string, FoundPair>, facts: PairFacts): Candidate[] {
  const links = linkIndex(facts.relations);
  const candidates: Candidate[] = [];
  for (const [pairId, pair] of found) {
    const [firstId, secondId] = pairId.split("~");
    const first = firstId ? facts.items.get(firstId) : undefined;
    const second = secondId ? facts.items.get(secondId) : undefined;
    if (!first || !second) continue;
    const [a, b] = SOURCE_ORDER[first.source.system] > SOURCE_ORDER[second.source.system] ? [second, first] : [first, second];
    const verdict = judgePair(a, b, facts, links);
    if (verdict.kind === "never") continue;
    candidates.push({
      pairId,
      aId: a.id,
      bId: b.id,
      scope: verdict.scope,
      status: verdict.kind,
      ...(pair.wordScore !== undefined ? { wordScore: pair.wordScore } : {}),
      ...(pair.similarity !== undefined ? { similarity: pair.similarity } : {}),
    });
  }
  return candidates.sort((x, y) => x.pairId.localeCompare(y.pairId));
}

/** The text an item is embedded by: its kind, title, parent's title and the start of its description. */
export function embeddingText(item: WorkItem, parentTitle?: string, limit = 2_000): string {
  const lines = [`${item.kind}: ${item.title}`];
  if (parentTitle) lines.push(`Part of: ${parentTitle}`);
  const description = item.description?.trim();
  if (description) lines.push(description.length > limit ? description.slice(0, limit) : description);
  return lines.join("\n");
}

/**
 * A model's vector made `width` wide, the width the database keeps. A narrower one gets zeros
 * at the end, which leaves its cosine similarity to every other as it was. A wider one keeps
 * its first `width` numbers, scaled back to length 1: how a model trained for shorter vectors
 * (Matryoshka, as Qwen3-Embedding is) is asked for them, and a rougher cut for one that isn't.
 */
export function fitEmbedding(vector: readonly number[], width: number): number[] {
  if (vector.length <= width) return [...vector, ...Array.from({ length: width - vector.length }, () => 0)];
  const kept = vector.slice(0, width);
  const length = Math.hypot(...kept);
  return length > 0 ? kept.map((value) => value / length) : kept;
}

// ---------------------------------------------------------------------------
// The scan of one item
// ---------------------------------------------------------------------------

/**
 * What a scan of one item looks at (PLAN.md section 13): the items most alike by meaning,
 * exactly, over every open item's vector, from each tool; and by words, from the full-text
 * index and the title's letters. The lists are merged by rank, the rules remove what can't be
 * the same work, and the judge looks at the best few in one call.
 */
export const SCAN = {
  /** Nearest items by meaning, from each connection of each tool. */
  perConnection: 15,
  /** Best word matches, from each of the two word searches. */
  words: 30,
  /** How many the judge looks at, in one call. */
  judged: 10,
  /** Items less alike than this by meaning come only through their words. */
  minSimilarity: 0.5,
} as const;

/**
 * Reciprocal rank fusion: each list, best first, adds 1 / (k + rank) to an id's score, so an
 * item high in two lists beats one at the top of one. Ties keep the order they were first seen.
 */
export function fuseRanks(lists: readonly (readonly string[])[], k = 60): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + rank + 1)));
  }
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/**
 * A scan of one item I asked for (POST /api/items/:id/duplicates/scan), as the details show
 * it: waiting for the worker, running (the search, then the judge on the closest), done, or failed.
 */
export const itemScanSchema = z.object({
  state: z.enum(["none", "queued", "running", "done", "failed"]),
  /** When the last one finished. */
  finishedAt: z.string().optional(),
  /** Items the search kept for the judge. */
  found: z.number().int().optional(),
  /** Of those, the ones the judge gave a verdict. */
  judged: z.number().int().optional(),
  /** Why it failed, in plain words. */
  problem: z.string().optional(),
});
export type ItemScan = z.infer<typeof itemScanSchema>;

// ---------------------------------------------------------------------------
// The judge
// ---------------------------------------------------------------------------

const verdictSchema = z.object({
  verdict: z.enum(["duplicate", "overlap", "related", "different"]),
  confidence: z.number().min(0).max(1),
  /** A short reason a person can check. Only duplicates and overlaps have one: it costs the model time. */
  reason: z.string().max(300),
});
export type Verdict = z.infer<typeof verdictSchema>;

/** Verdicts that show as suggestions. */
export const SUGGESTED_VERDICTS: readonly Verdict["verdict"][] = ["duplicate", "overlap"];

/**
 * How alike two titles have to be for a pair the judge hasn't looked at (or without a chat model)
 * to show as a suggestion: the details' Possible duplicates and the query's `duplicates` both.
 */
export const UNJUDGED_SUGGESTION_SCORE = 0.6;

/** What the judge reads about one item. */
export interface JudgeSide {
  item: WorkItem;
  parentTitle?: string | undefined;
  /** Titles of the items it's linked to, with the link type. */
  links: string[];
}

/** How much of a description the judge reads: more of the item's, less of each candidate's, so the prompt stays quick. */
const ITEM_DESCRIPTION = 1_200;
const CANDIDATE_DESCRIPTION = 600;

function sideText(label: string, side: JudgeSide, limit: number): string {
  const { item } = side;
  const lines = [
    `${label}: ${SOURCE_LABELS[item.source.system]} ${item.source.type} in ${item.source.project}`,
    `Title: ${item.title}`,
    `State: ${item.source.state}`,
  ];
  if (side.parentTitle) lines.push(`Parent: ${side.parentTitle}`);
  if (item.assignee) lines.push(`Assignee: ${item.assignee.name}`);
  if (side.links.length > 0) lines.push(`Linked to: ${side.links.slice(0, 6).join("; ")}`);
  const description = item.description?.trim();
  lines.push(`Description: ${description ? (description.length > limit ? `${description.slice(0, limit)}…` : description) : "(none)"}`);
  return lines.join("\n");
}

/**
 * The judge's instructions. Without reasoning, the model writes about 50 tokens a second on the
 * GPU it was measured on, so the answer is kept short: a verdict and confidence for every candidate, and a
 * reason only for duplicates and overlaps (docs/notes/duplicate-scan.md).
 */
export const JUDGE_INSTRUCTIONS = `You compare one work item from ${ANY_TOOL} with candidates and decide, for each candidate, whether it describes the same work as the item. Teams sometimes track one piece of work twice: in two tools, in two projects, or twice in one project.

Verdicts:
- duplicate: the same work. Doing one would finish the other.
- overlap: one covers part of the other, or they share a large part of the work.
- related: connected, such as the same feature area or one depending on the other, but different work.
- different: unrelated.

Judge by what the work is, not by the wording: titles can say the same thing in other words, and similar titles can still be different work, such as two different payment methods. An epic or feature and a story are rarely duplicates. Give every candidate a verdict and a confidence from 0 to 1. Give a reason of at most 15 words that a person can check against the items only for duplicate and overlap; leave it out for related and different.`;

export interface JudgeExample {
  a: string;
  b: string;
  /** What I decided: same work or not. */
  decision: "same" | "different";
}

/** The label of the candidate at `index` in the judge's prompt. */
const candidateLabel = (index: number) => `C${index + 1}`;

/** The judge's question for one scan: the item, its candidates labelled C1, C2, …, and my earlier decisions as examples. */
export function judgePrompt(item: JudgeSide, candidates: readonly JudgeSide[], examples: readonly JudgeExample[] = []): string {
  const parts: string[] = [];
  if (examples.length > 0) {
    parts.push("Pairs the person already decided on:");
    for (const example of examples.slice(0, 5)) parts.push(`- "${example.a}" and "${example.b}": ${example.decision === "same" ? "the same work" : "not the same work"}`);
    parts.push("");
  }
  parts.push(sideText("Item", item, ITEM_DESCRIPTION), "", "Candidates:");
  candidates.forEach((candidate, index) => parts.push("", sideText(candidateLabel(index), candidate, CANDIDATE_DESCRIPTION)));
  parts.push("", `For each candidate, ${candidateLabel(0)} to ${candidateLabel(candidates.length - 1)}: is it the same work as the item?`);
  return parts.join("\n");
}

/** The judge's answer for `count` candidates: one verdict each, by label. */
export function judgeAnswerSchema(count: number) {
  const labels = Array.from({ length: count }, (_, index) => candidateLabel(index));
  return z.object({
    verdicts: z
      .array(
        z.object({
          candidate: z.enum(labels as [string, ...string[]]),
          verdict: verdictSchema.shape.verdict,
          confidence: verdictSchema.shape.confidence,
          reason: z.string().max(300).optional(),
        }),
      )
      .min(count)
      .max(count),
  });
}
export type JudgeAnswer = z.infer<ReturnType<typeof judgeAnswerSchema>>;

/** The answer's verdicts by candidate id. A label it gave twice counts once; one it left out has no verdict. */
export function verdictsOf(answer: JudgeAnswer, candidateIds: readonly string[]): Map<string, Verdict> {
  const verdicts = new Map<string, Verdict>();
  for (const entry of answer.verdicts) {
    const id = candidateIds[Number(entry.candidate.slice(1)) - 1];
    if (!id || verdicts.has(id)) continue;
    const suggested = (SUGGESTED_VERDICTS as readonly string[]).includes(entry.verdict);
    verdicts.set(id, { verdict: entry.verdict, confidence: entry.confidence, reason: suggested ? (entry.reason ?? "").trim() : "" });
  }
  return verdicts;
}

/** POST /api/duplicates/:pairId/decision. */
export const duplicateDecisionRequestSchema = z.strictObject({ decision: z.enum(["same", "different"]) });
