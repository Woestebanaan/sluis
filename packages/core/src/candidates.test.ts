import { describe, expect, it } from "vitest";
import { compatibleKinds, embeddingText, fitEmbedding, fuseRanks, isAncestor, JUDGE_INSTRUCTIONS, judgeAnswerSchema, judgePrompt, pairScope, SCOPE_LABELS, selectCandidates, verdictsOf, type FoundPair } from "./candidates";
import { pairKey } from "./duplicates";
import { sampleItems, sampleRelations } from "./sample";
import type { WorkItem } from "./schemas";

const items = new Map(sampleItems.map((item) => [item.id, item]));
const get = (id: string) => items.get(id)!;
const with_ = (id: string, change: Partial<WorkItem> & { project?: string }) => {
  const { project, ...rest } = change;
  const item = get(id);
  return { ...item, ...rest, source: { ...item.source, ...(project ? { project } : {}) } };
};

describe("compatibleKinds", () => {
  it("allows a story and a task only between projects, and a bug and a story anywhere", () => {
    const story = get("jira:jira/SHOP-14");
    const task = get("jira:jira/SHOP-21");
    expect(compatibleKinds(story, task)).toBe(false);
    expect(compatibleKinds(story, with_("jira:jira/SHOP-21", { project: "PAY" }))).toBe(true);
    // Another connection of the tool is another site (PLAN.md M40): a project of the same key there is another project.
    expect(compatibleKinds(story, { ...task, id: "jira:work/SHOP-21" })).toBe(true);
    expect(compatibleKinds(story, get("jira:jira/SHOP-18"))).toBe(true);
    expect(compatibleKinds(get("jira:jira/SHOP-1"), get("ado:azureDevOps/140"))).toBe(true);
    expect(compatibleKinds(get("jira:jira/SHOP-1"), get("jira:jira/SHOP-14"))).toBe(false);
  });
});

describe("pairScope", () => {
  it("is the widest that holds: two tools, two connections of one, two projects, one project", () => {
    const story = get("jira:jira/SHOP-14");
    expect(pairScope(story, get("ado:azureDevOps/1231"))).toBe("between-tools");
    expect(pairScope(story, { ...story, id: "jira:work/SHOP-14" })).toBe("between-connections");
    expect(pairScope(story, with_("jira:jira/SHOP-21", { project: "PAY" }))).toBe("same-tool");
    expect(pairScope(story, get("jira:jira/SHOP-21"))).toBe("same-project");
    expect(SCOPE_LABELS[pairScope(story, { ...story, id: "jira:work/SHOP-14" })]).toBe("Between two connections");
  });

  it("is never between connections for GitHub's issues, which are the same whichever connection reads them", () => {
    const issue = (id: string, connection: string, project: string): WorkItem => ({ ...get("jira:jira/SHOP-14"), id, source: { ...get("jira:jira/SHOP-14").source, system: "github", connection, project } });
    expect(pairScope(issue("gh:acme/shop#1", "github", "acme/1"), issue("gh:acme/shop#2", "mine", "acme/1"))).toBe("same-project");
    expect(pairScope(issue("gh:acme/shop#1", "github", "acme/1"), issue("gh:acme/web#2", "mine", "acme/2"))).toBe("same-tool");
  });
});

describe("isAncestor", () => {
  it("follows parents up the tree", () => {
    expect(isAncestor(items, "ado:azureDevOps/100", "ado:azureDevOps/1231")).toBe(true);
    expect(isAncestor(items, "ado:azureDevOps/1231", "ado:azureDevOps/100")).toBe(false);
  });
});

describe("selectCandidates", () => {
  const found = (...pairs: [string, string, FoundPair][]) => new Map(pairs.map(([a, b, pair]) => [pairKey(a, b), pair]));

  it("keeps pairs within a project, within a tool and between tools, Jira first", () => {
    const candidates = selectCandidates(
      found(["ado:azureDevOps/1231", "jira:jira/SHOP-14", { wordScore: 0.9, similarity: 0.93 }], ["jira:jira/SHOP-18", "jira:jira/SHOP-25", { similarity: 0.9 }]),
      { items, relations: [], decided: new Set() },
    );
    expect(candidates).toEqual([
      { pairId: pairKey("ado:azureDevOps/1231", "jira:jira/SHOP-14"), aId: "jira:jira/SHOP-14", bId: "ado:azureDevOps/1231", scope: "between-tools", status: "candidate", wordScore: 0.9, similarity: 0.93 },
      { pairId: pairKey("jira:jira/SHOP-18", "jira:jira/SHOP-25"), aId: "jira:jira/SHOP-18", bId: "jira:jira/SHOP-25", scope: "same-project", status: "candidate", similarity: 0.9 },
    ]);
  });

  it("never suggests an item with its own parent or child, links that mean different work, or decided pairs", () => {
    const candidates = selectCandidates(
      found(
        ["ado:azureDevOps/140", "ado:azureDevOps/1231", { similarity: 0.95 }],
        ["ado:azureDevOps/100", "ado:azureDevOps/140", { similarity: 0.95 }],
        ["ado:azureDevOps/1215", "ado:azureDevOps/1207", { similarity: 0.95 }],
        ["jira:jira/SHOP-14", "ado:azureDevOps/1231", { similarity: 0.95 }],
      ),
      { items, relations: sampleRelations, decided: new Set([pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231")]) },
    );
    expect(candidates).toEqual([]);
  });

  it("counts a pair the tool links as duplicates as confirmed", () => {
    const [confirmed] = selectCandidates(found(["jira:jira/SHOP-25", "jira:jira/SHOP-18", { wordScore: 0.7 }]), { items, relations: sampleRelations, decided: new Set() });
    expect(confirmed).toMatchObject({ status: "confirmed", scope: "same-project" });
  });
});

describe("the judge's input", () => {
  it("shows the item and its candidates labelled C1, C2, with my decisions as examples", () => {
    const prompt = judgePrompt(
      { item: get("jira:jira/SHOP-14"), parentTitle: "Checkout redesign", links: ["blocked by SHOP-15"] },
      [
        { item: get("ado:azureDevOps/1231"), parentTitle: "Checkout revamp", links: [] },
        { item: get("jira:jira/SHOP-18"), links: [] },
      ],
      [{ a: "Add iDEAL", b: "Add Bancontact", decision: "different" }],
    );
    expect(prompt).toContain('- "Add iDEAL" and "Add Bancontact": not the same work');
    expect(prompt).toContain("Item: Jira Story in SHOP\nTitle: Show the delivery date on the cart page");
    expect(prompt).toContain("C1: Azure DevOps User Story in Phoenix");
    expect(prompt).toContain("C2: Jira");
    expect(prompt).toContain("Linked to: blocked by SHOP-15");
    expect(prompt).toMatch(/For each candidate, C1 to C2: is it the same work as the item\?$/);
    expect(embeddingText(get("jira:jira/SHOP-14"), "Checkout redesign")).toBe("story: Show the delivery date on the cart page\nPart of: Checkout redesign");
  });

  it("is told of every tool an item can be from (M34)", () => {
    expect(JUDGE_INSTRUCTIONS).toMatch(/^You compare one work item from Jira, Azure DevOps or GitHub with candidates/);
    expect(JUDGE_INSTRUCTIONS).toContain("twice: in two tools, in two projects, or twice in one project.");
  });
});

describe("fitEmbedding", () => {
  const cosine = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i]!, 0) / (Math.hypot(...a) * Math.hypot(...b));

  it("keeps a vector of the width as it is", () => {
    expect(fitEmbedding([0.6, 0.8, 0], 3)).toEqual([0.6, 0.8, 0]);
  });

  it("pads a narrower vector with zeros, which leaves how alike two are as it was", () => {
    expect(fitEmbedding([3, 4], 4)).toEqual([3, 4, 0, 0]);
    expect(cosine(fitEmbedding([1, 2], 4), fitEmbedding([2, 1], 4))).toBeCloseTo(cosine([1, 2], [2, 1]));
  });

  it("keeps a wider vector's first numbers, at length 1", () => {
    const fitted = fitEmbedding([3, 4, 12, 84], 2);
    expect(fitted).toHaveLength(2);
    expect(fitted[0]).toBeCloseTo(0.6);
    expect(fitted[1]).toBeCloseTo(0.8);
    expect(fitEmbedding([0, 0, 1], 2)).toEqual([0, 0]);
  });
});

describe("the judge's answer", () => {
  it("is one verdict per candidate, kept by id, with a reason only for duplicates and overlaps", () => {
    const schema = judgeAnswerSchema(3);
    expect(schema.safeParse({ verdicts: [{ candidate: "C1", verdict: "duplicate", confidence: 0.9 }] }).success).toBe(false);
    expect(schema.safeParse({ verdicts: [1, 2, 3, 4].map((n) => ({ candidate: `C${n}`, verdict: "different", confidence: 0.5 })) }).success).toBe(false);
    const answer = schema.parse({
      verdicts: [
        { candidate: "C2", verdict: "duplicate", confidence: 0.95, reason: " Same page, same date. " },
        { candidate: "C1", verdict: "different", confidence: 0.9, reason: "Never shown." },
        { candidate: "C2", verdict: "different", confidence: 0.1 },
      ],
    });
    expect(verdictsOf(answer, ["ado:azureDevOps/1", "ado:azureDevOps/2", "ado:azureDevOps/3"])).toEqual(
      new Map([
        ["ado:azureDevOps/2", { verdict: "duplicate", confidence: 0.95, reason: "Same page, same date." }],
        ["ado:azureDevOps/1", { verdict: "different", confidence: 0.9, reason: "" }],
      ]),
    );
  });
});

describe("merging the scan's lists", () => {
  it("puts an item high in two lists above one at the top of one", () => {
    expect(fuseRanks([["a", "b", "c"], ["b", "d"], ["e", "b"]])).toEqual(["b", "a", "e", "d", "c"]);
    expect(fuseRanks([])).toEqual([]);
  });
});
