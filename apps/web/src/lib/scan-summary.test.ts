import { describe, expect, it } from "vitest";
import { judgedSummary } from "./scan-summary";

describe("judgedSummary", () => {
  it("says what the judge found among the closest, the strongest first", () => {
    const verdicts = ["related", "different", "overlap", "related", "related", "different", "related", "related", "different", "related"] as const;
    expect(judgedSummary(verdicts)).toBe("Compared with the 10 closest: 1 overlap, 6 related, 3 different.");
  });

  it("counts duplicates and overlaps in the plural, and what the judge didn't answer", () => {
    expect(judgedSummary(["duplicate", "duplicate", "overlap", "overlap", undefined])).toBe("Compared with the 5 closest: 2 duplicates, 2 overlaps, 1 not judged.");
    expect(judgedSummary([undefined, undefined])).toBe("Compared with the 2 closest: 2 not judged.");
  });

  it("speaks of one, and of none", () => {
    expect(judgedSummary(["duplicate"])).toBe("Compared with the closest: 1 duplicate.");
    expect(judgedSummary([])).toBe("No open item came close.");
  });
});
