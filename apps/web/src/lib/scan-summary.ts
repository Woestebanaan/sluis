/**
 * What a finished scan found, in a sentence (PLAN.md section 13): how many of the closest open
 * items the judge compared, and what it said of them, as in "Compared with the 10 closest:
 * 1 overlap, 6 related, 3 different." A scan always takes the closest, however close they are,
 * so how many it found says nothing; the verdicts do.
 */
import type { CandidateRef } from "@planner/core";

export type ScanVerdict = NonNullable<CandidateRef["verdict"]>;

const ORDER: readonly ScanVerdict[] = ["duplicate", "overlap", "related", "different"];
const WORDS: Record<ScanVerdict, readonly [one: string, many: string]> = {
  duplicate: ["duplicate", "duplicates"],
  overlap: ["overlap", "overlaps"],
  related: ["related", "related"],
  different: ["different", "different"],
};

/** `verdicts`: one per pair the scan left, undecided; undefined where the judge didn't answer. */
export function judgedSummary(verdicts: readonly (ScanVerdict | undefined)[]): string {
  if (verdicts.length === 0) return "No open item came close.";
  const count = (verdict: ScanVerdict | undefined) => verdicts.filter((v) => v === verdict).length;
  const parts = ORDER.flatMap((verdict) => {
    const n = count(verdict);
    return n === 0 ? [] : [`${n} ${WORDS[verdict][n === 1 ? 0 : 1]}`];
  });
  const unjudged = count(undefined);
  if (unjudged > 0) parts.push(`${unjudged} not judged`);
  const closest = verdicts.length === 1 ? "the closest" : `the ${verdicts.length} closest`;
  return `Compared with ${closest}: ${parts.join(", ")}.`;
}
