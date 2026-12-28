/**
 * duplicates.scan-item (PLAN.md sections 12 and 13, docs/notes/duplicate-scan.md): when I click
 * Scan on an item, or the agent asks: the open items most alike by meaning (exactly, over every
 * vector) and by words, merged, cut down by the rules, stored at once so they show, then one
 * call to the judge for the closest ten. Nothing searches or judges in the background.
 *
 * Reads and writes this app's own tables only. Decisions are mine, made in the app. The models
 * are models.ts, the vectors embeddings.ts, the judge's call judge.ts.
 */
import { createHash } from "node:crypto";
import {
  errorText,
  fuseRanks,
  JUDGE_INSTRUCTIONS,
  judgePrompt,
  pairKey,
  SCAN,
  selectCandidates,
  verdictsOf,
  type Candidate,
  type FoundPair,
  type JudgeAnswer,
  type JudgeSide,
  type Verdict,
} from "@planner/core";
import {
  nearestByMeaning,
  readJudgeExamples,
  readJudgeSides,
  readPairHashes,
  readScanFacts,
  recordItemScan,
  saveItemPairs,
  saveVerdict,
  titleSimilarities,
  wordMatches,
  type Db,
} from "@planner/db";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

import { updateEmbeddings } from "./embeddings";
import type { Embed } from "./models";

/** The judge: the prompt for one scan and how many candidates it has, its checked answer back. */
export type Judge = (prompt: string, count: number) => Promise<JudgeAnswer>;

/** Why an item can't be scanned. The message is for the person who asked. */
export class ScanItemError extends Error {}

/** The judge didn't answer. The pairs the search found are stored and shown anyway. */
export class ScanJudgeError extends Error {}

export interface ScanResult {
  /** Its text changed since it was last embedded, so it was embedded again first. */
  embedded: boolean;
  /** Pairs the scan kept: the closest for the judge, and pairs the tool links as duplicates. */
  found: number;
  /** Of the closest, the ones the judge gave a verdict, now or (unchanged since) before. */
  judged: number;
  /** The judge's verdicts were all still current, so it wasn't asked again. */
  unchanged: boolean;
  /** How long the search took, and the judge, in milliseconds. */
  searchMs: number;
  judgeMs: number;
}

/** What the judge reads of a pair, hashed with the model and the instructions: the same hash, the same verdict. */
const pairHash = (model: string, item: JudgeSide, other: JudgeSide) => sha256(`${model}\n${JUDGE_INSTRUCTIONS}\n${judgePrompt(item, [other])}`);

/**
 * Scans one open item for duplicates: embeds it if it changed; takes the open items most alike
 * by meaning (exactly, from each connection of each tool) and by words (full text and the title's letters); merges
 * the lists by rank; and keeps what the rules allow. The closest SCAN.judged are stored at once
 * (`onFound` tells the page), then judged in one call. When every one of them has a verdict on
 * the same texts already, the judge isn't asked again.
 */
export async function scanItem(deps: {
  db: Db;
  itemId: string;
  embed?: Embed | undefined;
  embeddingModel?: string | undefined;
  judge?: Judge | undefined;
  judgeModel?: string | undefined;
  now?: () => Date;
  onFound?: () => Promise<void>;
}): Promise<ScanResult> {
  const now = deps.now ?? (() => new Date());
  const started = Date.now();
  const facts = await readScanFacts(deps.db, [deps.itemId]);
  const item = facts.items.get(deps.itemId);
  if (!item || item.status === "removed") throw new ScanItemError(`${deps.itemId} isn't among the synced items any more, so there's nothing to compare it with.`);
  if (item.status === "done") throw new ScanItemError(`${deps.itemId} is done. Duplicates are only looked for among open items.`);

  let embedded = false;
  let meaning: { id: string; similarity: number }[] = [];
  if (deps.embed && deps.embeddingModel) {
    embedded = (await updateEmbeddings({ db: deps.db, embed: deps.embed, model: deps.embeddingModel, ids: [item.id], now })).embedded > 0;
    meaning = await nearestByMeaning(deps.db, deps.embeddingModel, item.id, { perConnection: SCAN.perConnection, minSimilarity: SCAN.minSimilarity });
  }
  const words = await wordMatches(deps.db, item.id, SCAN.words);
  // Pairs the tool links as duplicates are confirmed, however far apart their texts are.
  const linked = facts.relations.filter((relation) => relation.type === "duplicates").flatMap((relation) => [relation.from, relation.to]).filter((id) => id !== item.id);
  const ranked = fuseRanks([meaning.map((match) => match.id), words.fullText, words.titles]);

  const others = [...new Set([...linked, ...ranked])];
  const [scores, pairFacts] = await Promise.all([titleSimilarities(deps.db, item.id, others), readScanFacts(deps.db, [item.id, ...others])]);
  const similarity = new Map(meaning.map((match) => [match.id, match.similarity]));
  const found = new Map<string, FoundPair>();
  for (const id of others) {
    found.set(pairKey(item.id, id), { wordScore: linked.includes(id) ? 1 : (scores.get(id) ?? 0), ...(similarity.has(id) ? { similarity: similarity.get(id)! } : {}) });
  }
  const rank = new Map(ranked.map((id, index) => [id, index]));
  const otherOf = (candidate: Candidate) => (candidate.aId === item.id ? candidate.bId : candidate.aId);
  const allowed = selectCandidates(found, pairFacts).sort((a, b) => (rank.get(otherOf(a)) ?? Infinity) - (rank.get(otherOf(b)) ?? Infinity));
  const confirmed = allowed.filter((candidate) => candidate.status === "confirmed");
  const closest = allowed.filter((candidate) => candidate.status === "candidate").slice(0, SCAN.judged);
  await saveItemPairs(deps.db, item.id, [...confirmed, ...closest], now());
  // Scanned, whatever the judge does next: the details say when, also when it found nothing.
  await recordItemScan(deps.db, item.id, { found: confirmed.length + closest.length, at: now() });
  const searchMs = Date.now() - started;
  await deps.onFound?.();

  const result: ScanResult = { embedded, found: confirmed.length + closest.length, judged: 0, unchanged: false, searchMs, judgeMs: 0 };
  if (!deps.judge || !deps.judgeModel || closest.length === 0) return result;

  const otherIds = closest.map(otherOf);
  const sides = await readJudgeSides(deps.db, [item.id, ...otherIds]);
  const itemSide = sides.get(item.id);
  const candidateSides = otherIds.map((id) => sides.get(id));
  if (!itemSide || candidateSides.some((side) => !side)) return result;
  const hashes = closest.map((candidate, index) => pairHash(deps.judgeModel!, itemSide, candidateSides[index]!));
  const previous = await readPairHashes(deps.db, closest.map((candidate) => candidate.pairId));
  if (closest.every((candidate, index) => previous.get(candidate.pairId) === hashes[index])) {
    return { ...result, judged: closest.length, unchanged: true };
  }

  const judging = Date.now();
  let answer: JudgeAnswer;
  try {
    answer = await deps.judge(judgePrompt(itemSide, candidateSides as JudgeSide[], await readJudgeExamples(deps.db)), closest.length);
  } catch (error) {
    throw new ScanJudgeError(`The AI judge didn't answer, so the closest items show without a verdict: ${errorText(error)}`);
  }
  const verdicts: Map<string, Verdict> = verdictsOf(answer, otherIds);
  for (const [index, candidate] of closest.entries()) {
    const verdict = verdicts.get(otherIds[index]!);
    if (verdict) await saveVerdict(deps.db, candidate.pairId, verdict, { pairHash: hashes[index]! });
  }
  return { ...result, judged: verdicts.size, judgeMs: Date.now() - judging };
}
