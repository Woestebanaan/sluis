import { pairKey, type Candidate } from "@planner/core";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { markEmbeddingsChecked, nearestByMeaning, readJudgeExamples, saveEmbeddings, saveItemPairs, saveVerdict } from "./duplicate-store";
import { appliedChanges, draftBatches, drafts, duplicateCandidates, EMBEDDING_DIMENSIONS, embeddings, workItems } from "./schema";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});

afterEach(async () => {
  await close();
});

const MODEL = "test-model";
const NOW = new Date("2026-11-15T10:00:00.000Z");
const vector = (first: number) => [first, ...Array.from({ length: EMBEDDING_DIMENSIONS - 1 }, () => 0)];
const embedding = (itemId: string, textHash: string, first = 1) => ({ itemId, model: MODEL, textHash, vector: vector(first), itemRevision: "1", parentTitle: null });
const stored = async () => (await db.select().from(embeddings).orderBy(embeddings.itemId)).map((row) => ({ itemId: row.itemId, textHash: row.textHash, first: row.vector[0], itemRevision: row.itemRevision, parentTitle: row.parentTitle }));

describe("the nearest items by meaning", () => {
  /** A vector at an angle to the first axis: the nearer `first` is to 1, the nearer to vector(1). */
  const near = (first: number) => [first, Math.sqrt(1 - first * first), ...Array.from({ length: EMBEDDING_DIMENSIONS - 2 }, () => 0)];
  const at = (itemId: string, first: number) => ({ ...embedding(itemId, itemId), vector: near(first) });

  it("looks in every tool, each with a list of its own, best first", async () => {
    const [row] = await db.select().from(workItems).where(eq(workItems.id, "jira:jira/SHOP-15"));
    await db.insert(workItems).values({ ...row!, id: "gh:acme/shop#7", source: "github", externalId: "acme/shop#7", project: "acme/shop" });
    await saveEmbeddings(db, [at("jira:jira/SHOP-14", 1), at("jira:jira/SHOP-15", 0.99), at("jira:jira/SHOP-23", 0.98), at("ado:azureDevOps/1231", 0.9), at("gh:acme/shop#7", 0.8), at("jira:jira/SHOP-18", 0.2)], NOW);

    const found = await nearestByMeaning(db, MODEL, "jira:jira/SHOP-14", { perConnection: 1, minSimilarity: 0.5 });
    // Jira's second nearest is nearer than the other tools' first, and still doesn't take their place.
    expect(found.map((match) => match.id)).toEqual(["jira:jira/SHOP-15", "ado:azureDevOps/1231", "gh:acme/shop#7"]);
    expect(found[0]!.similarity).toBeCloseTo(0.99, 5);
    expect((await nearestByMeaning(db, MODEL, "jira:jira/SHOP-14", { perConnection: 5, minSimilarity: 0.95 })).map((match) => match.id)).toEqual(["jira:jira/SHOP-15", "jira:jira/SHOP-23"]);
  });

  it("looks in every connection of a tool, each with a list of its own: one site's items don't crowd out the other's (PLAN.md M40)", async () => {
    const [row] = await db.select().from(workItems).where(eq(workItems.id, "jira:jira/SHOP-15"));
    await db.insert(workItems).values({ ...row!, id: "jira:work/SHOP-15", connection: "work" });
    await saveEmbeddings(db, [at("jira:jira/SHOP-14", 1), at("jira:jira/SHOP-15", 0.99), at("jira:jira/SHOP-23", 0.98), at("jira:work/SHOP-15", 0.9)], NOW);
    // The nearest in the other Jira site is further than two of this one's, and is still found.
    expect((await nearestByMeaning(db, MODEL, "jira:jira/SHOP-14", { perConnection: 1, minSimilarity: 0.5 })).map((match) => match.id)).toEqual(["jira:jira/SHOP-15", "jira:work/SHOP-15"]);
    // Asked from the other site, this one's are its neighbours.
    expect((await nearestByMeaning(db, MODEL, "jira:work/SHOP-15", { perConnection: 2, minSimilarity: 0.5 })).map((match) => match.id)).toEqual(["jira:jira/SHOP-23", "jira:jira/SHOP-15"]);
  });

  it("finds nothing for an item without a vector, and leaves out items that are done", async () => {
    await saveEmbeddings(db, [at("jira:jira/SHOP-15", 0.99), at("jira:jira/SHOP-9", 0.99)], NOW);
    expect(await nearestByMeaning(db, MODEL, "jira:jira/SHOP-14", { perConnection: 5, minSimilarity: 0 })).toEqual([]);
    await saveEmbeddings(db, [at("jira:jira/SHOP-14", 1)], NOW);
    expect((await nearestByMeaning(db, MODEL, "jira:jira/SHOP-14", { perConnection: 5, minSimilarity: 0 })).map((match) => match.id)).toEqual(["jira:jira/SHOP-15"]);
  });
});

describe("embeddings", () => {
  it("stores many vectors at once, and replaces the ones it has", async () => {
    await saveEmbeddings(db, [embedding("jira:jira/SHOP-14", "a"), embedding("ado:azureDevOps/1231", "b")], NOW);
    await saveEmbeddings(db, [{ ...embedding("jira:jira/SHOP-14", "a2", 0.5), itemRevision: "2", parentTitle: "Checkout redesign" }, embedding("jira:jira/SHOP-18", "c")], NOW);
    expect(await stored()).toEqual([
      { itemId: "ado:azureDevOps/1231", textHash: "b", first: 1, itemRevision: "1", parentTitle: null },
      { itemId: "jira:jira/SHOP-14", textHash: "a2", first: 0.5, itemRevision: "2", parentTitle: "Checkout redesign" },
      { itemId: "jira:jira/SHOP-18", textHash: "c", first: 1, itemRevision: "1", parentTitle: null },
    ]);
  });

  it("keeps the last of two vectors for one item in a batch, and takes an empty batch", async () => {
    await saveEmbeddings(db, [], NOW);
    await saveEmbeddings(db, [embedding("jira:jira/SHOP-14", "a"), embedding("jira:jira/SHOP-14", "b")], NOW);
    expect((await stored()).map((row) => row.textHash)).toEqual(["b"]);
  });

  it("remembers items as checked without touching their vectors", async () => {
    await saveEmbeddings(db, [embedding("jira:jira/SHOP-14", "a"), embedding("ado:azureDevOps/1231", "b"), embedding("jira:jira/SHOP-18", "c")], NOW);
    await markEmbeddingsChecked(db, MODEL, []);
    await markEmbeddingsChecked(db, MODEL, [
      { itemId: "jira:jira/SHOP-14", itemRevision: "7", parentTitle: "Checkout redesign" },
      { itemId: "ado:azureDevOps/1231", itemRevision: "8", parentTitle: null },
    ]);
    await markEmbeddingsChecked(db, "another-model", [{ itemId: "jira:jira/SHOP-18", itemRevision: "9", parentTitle: null }]);
    expect(await stored()).toEqual([
      { itemId: "ado:azureDevOps/1231", textHash: "b", first: 1, itemRevision: "8", parentTitle: null },
      { itemId: "jira:jira/SHOP-14", textHash: "a", first: 1, itemRevision: "7", parentTitle: "Checkout redesign" },
      { itemId: "jira:jira/SHOP-18", textHash: "c", first: 1, itemRevision: "1", parentTitle: null },
    ]);
  });
});

describe("a scan's pairs", () => {
  const candidate = (other: string, wordScore: number): Candidate => ({ pairId: pairKey("jira:jira/SHOP-23", other), aId: "jira:jira/SHOP-23", bId: other, scope: "same-project", status: "candidate", wordScore });
  const pairs = async () => (await db.select().from(duplicateCandidates).where(eq(duplicateCandidates.aId, "jira:jira/SHOP-23"))).map((row) => ({ b: row.bId, score: row.score, verdict: row.verdict, decision: row.decision })).sort((x, y) => x.b.localeCompare(y.b));

  it("are stored at once; a pair found again keeps its verdict, the undecided rest goes, decisions stay", async () => {
    expect(await saveItemPairs(db, "jira:jira/SHOP-23", [candidate("jira:jira/SHOP-14", 0.4), candidate("jira:jira/SHOP-15", 0.3), candidate("jira:jira/SHOP-16", 0.2)], NOW)).toEqual({ added: 3, removed: 0 });
    await saveVerdict(db, pairKey("jira:jira/SHOP-23", "jira:jira/SHOP-14"), { verdict: "related", confidence: 0.8, reason: "Both about the cart." }, { pairHash: "h" });
    await db.update(duplicateCandidates).set({ decision: "different" }).where(eq(duplicateCandidates.pairId, pairKey("jira:jira/SHOP-23", "jira:jira/SHOP-16")));

    expect(await saveItemPairs(db, "jira:jira/SHOP-23", [candidate("jira:jira/SHOP-14", 0.5), candidate("jira:jira/SHOP-17", 0.1)], NOW)).toEqual({ added: 1, removed: 1 });
    expect(await pairs()).toEqual([
      { b: "jira:jira/SHOP-14", score: 0.5, verdict: "related", decision: null },
      { b: "jira:jira/SHOP-16", score: 0.2, verdict: null, decision: "different" },
      { b: "jira:jira/SHOP-17", score: 0.1, verdict: null, decision: null },
    ]);
    expect(await saveItemPairs(db, "jira:jira/SHOP-23", [], NOW)).toEqual({ added: 0, removed: 2 });
  });
});

describe("the judge's examples", () => {
  it("are the pairs I decided on most recently, by when I decided, not by when they were scanned", async () => {
    const decide = async (n: number, a: string, b: string, decision: "same" | "different", at: string, scanned: string) => {
      const pairId = pairKey(a, b);
      await db.insert(duplicateCandidates).values({ pairId, aId: a, bId: b, score: 0.5, decision, computedAt: new Date(scanned) }).onConflictDoUpdate({ target: duplicateCandidates.pairId, set: { decision, computedAt: new Date(scanned) } });
      const op = { kind: "duplicate-decision" as const, pairId, decision };
      await db.insert(draftBatches).values({ id: `bat_${n}`, author: "me" });
      await db.insert(drafts).values({ id: `dft_${n}`, batchId: `bat_${n}`, author: "me", reason: "", op, state: "applied" });
      await db.insert(appliedChanges).values({ id: `chg_${n}`, draftId: `dft_${n}`, at: new Date(at), system: "app", itemId: pairId, op });
    };
    // Scanned first, decided last.
    await decide(1, "jira:jira/SHOP-14", "jira:jira/SHOP-15", "different", "2026-11-14T12:00:00Z", "2026-11-01T00:00:00Z");
    await decide(2, "jira:jira/SHOP-18", "jira:jira/SHOP-21", "different", "2026-11-12T12:00:00Z", "2026-11-10T00:00:00Z");
    const different = (await readJudgeExamples(db)).filter((example) => example.decision === "different");
    const titleOf = async (id: string) => (await db.select({ title: workItems.title }).from(workItems).where(eq(workItems.id, id)))[0]!.title;
    expect(different.map((example) => [example.a, example.b].sort())).toEqual([
      [await titleOf("jira:jira/SHOP-14"), await titleOf("jira:jira/SHOP-15")].sort(),
      [await titleOf("jira:jira/SHOP-18"), await titleOf("jira:jira/SHOP-21")].sort(),
    ]);
    // The sample's confirmed pair has no applied change: it still counts, after the dated ones.
    expect((await readJudgeExamples(db)).some((example) => example.decision === "same")).toBe(true);
  });
});
