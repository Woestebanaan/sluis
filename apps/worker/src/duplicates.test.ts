import { NO_AI, pairKey, type JudgeAnswer } from "@planner/core";
import { countIndexedOpenItems, countOpenItems, duplicateCandidates, embeddings, EMBEDDING_DIMENSIONS, readItemDetail, readItemScan, seedSampleData, workItems, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanItem, ScanItemError, ScanJudgeError, type Judge } from "./duplicates";
import { textBatches, updateEmbeddings } from "./embeddings";
import { embeddingsClient, modelSettingsOf, type Embed } from "./models";
import { judgeModelOptions } from "./judge";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
});
afterEach(async () => {
  await close();
});

/** Stands in for the embeddings model: character trigrams of the words, hashed into the vector. Similar wording, similar vectors. */
const fakeEmbed: Embed = async (texts) =>
  texts.map((text) => {
    const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    for (const word of text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2)) {
      for (let i = 0; i + 3 <= word.length + 2; i++) {
        const gram = ` ${word} `.slice(i, i + 3);
        let hash = 0;
        for (const char of gram) hash = (hash * 31 + char.charCodeAt(0)) % EMBEDDING_DIMENSIONS;
        vector[hash] = (vector[hash] ?? 0) + 1;
      }
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
    return vector.map((value) => value / norm);
  });

const MODEL = "fake-embedding";

describe("embeddings.update", () => {
  it("embeds every live item once, and again only when its text changes", async () => {
    let calls = 0;
    const embed: Embed = async (texts) => {
      calls += texts.length;
      return fakeEmbed(texts);
    };
    expect(await countIndexedOpenItems(db, MODEL)).toBe(0);
    const first = await updateEmbeddings({ db, embed, model: MODEL });
    expect(first.embedded).toBeGreaterThan(20);
    // What the job's line says the index holds: every open item, and only this model's vectors.
    expect(await countIndexedOpenItems(db, MODEL)).toBe(await countOpenItems(db));
    expect(await countIndexedOpenItems(db, "another-model")).toBe(0);
    // Nothing changed: nothing is read again.
    expect(await updateEmbeddings({ db, embed, model: MODEL })).toEqual({ embedded: 0, unchanged: 0, dropped: 0 });
    expect(calls).toBe(first.embedded);
    const [row] = await db.select().from(embeddings).where(eq(embeddings.itemId, "jira:jira/SHOP-14"));
    expect(row?.vector).toHaveLength(EMBEDDING_DIMENSIONS);
  });

  it("keeps a wider or narrower model's vectors at the width the database has", async () => {
    // Qwen3-Embedding 8B gives 4,096 numbers (issue 9), others 768.
    for (const width of [4096, 768]) {
      await db.delete(embeddings);
      const embed: Embed = async (texts) => texts.map((_, index) => Array.from({ length: width }, (__, i) => (i === index % 4 ? 2 : 0.01)));
      expect((await updateEmbeddings({ db, embed, model: `width-${width}` })).embedded).toBeGreaterThan(20);
      const [row] = await db.select().from(embeddings).where(eq(embeddings.itemId, "jira:jira/SHOP-14"));
      expect(row?.vector).toHaveLength(EMBEDDING_DIMENSIONS);
    }
  });

  it("reads a page of items and sends a small batch of texts at a time, and still embeds each item once", async () => {
    await db.delete(embeddings);
    const requests: string[][] = [];
    const embed: Embed = async (texts) => {
      requests.push([...texts]);
      return fakeEmbed(texts);
    };
    const result = await updateEmbeddings({ db, embed, model: MODEL, limits: { page: 5, batch: 3, batchChars: 400 } });
    expect(result.embedded).toBeGreaterThan(20);
    expect(requests.flat()).toHaveLength(result.embedded);
    expect(new Set(requests.flat()).size).toBe(result.embedded);
    for (const texts of requests) {
      expect(texts.length).toBeLessThanOrEqual(3);
      // Only a text longer than the limit by itself goes over it, alone.
      if (texts.length > 1) expect(texts.join("").length).toBeLessThanOrEqual(400);
    }
    expect(await updateEmbeddings({ db, embed, model: MODEL, limits: { page: 5 } })).toEqual({ embedded: 0, unchanged: 0, dropped: 0 });
  });

  it("embeds again only what a sync changed, and drops the vectors of finished items", async () => {
    await updateEmbeddings({ db, embed: fakeEmbed, model: MODEL });
    const texts: string[] = [];
    const embed: Embed = async (batch) => {
      texts.push(...batch);
      return fakeEmbed(batch);
    };
    const vectorOf = async (id: string) => (await db.select().from(embeddings).where(eq(embeddings.itemId, id)))[0];

    // A new revision with the same text, such as another state: checked, and its vector kept.
    const before = await vectorOf("jira:jira/SHOP-14");
    await db.update(workItems).set({ revision: "r-state", state: "In Progress" }).where(eq(workItems.id, "jira:jira/SHOP-14"));
    expect(await updateEmbeddings({ db, embed, model: MODEL })).toEqual({ embedded: 0, unchanged: 1, dropped: 0 });
    expect((await vectorOf("jira:jira/SHOP-14"))?.embeddedAt).toEqual(before?.embeddedAt);

    // A new title embeds the item, and its children, whose text names their parent.
    await db.update(workItems).set({ revision: "r-title", title: "Checkout, redesigned" }).where(eq(workItems.id, "jira:jira/SHOP-1"));
    const renamed = await updateEmbeddings({ db, embed, model: MODEL });
    expect(texts.some((text) => text.startsWith("epic: Checkout, redesigned"))).toBe(true);
    expect(texts.some((text) => text.includes("Part of: Checkout, redesigned"))).toBe(true);
    expect(renamed.embedded).toBe(texts.length);

    // Done: no longer anyone's neighbour.
    await db.update(workItems).set({ revision: "r-done", status: "done", state: "Done" }).where(eq(workItems.id, "jira:jira/SHOP-14"));
    expect((await updateEmbeddings({ db, embed, model: MODEL })).dropped).toBe(1);
    expect(await vectorOf("jira:jira/SHOP-14")).toBeUndefined();
  });
});

describe("textBatches", () => {
  const entries = (...lengths: number[]) => lengths.map((length, index) => ({ id: index, text: "x".repeat(length) }));
  const ids = (batches: Iterable<{ id: number }[]>) => [...batches].map((batch) => batch.map((entry) => entry.id));

  it("cuts by count and by characters, whichever comes first", () => {
    expect(ids(textBatches(entries(10, 10, 10, 10, 10), 2, 1_000))).toEqual([[0, 1], [2, 3], [4]]);
    expect(ids(textBatches(entries(40, 40, 40), 10, 100))).toEqual([[0, 1], [2]]);
  });

  it("sends a text longer than the limit alone rather than dropping it", () => {
    expect(ids(textBatches(entries(10, 500, 10), 10, 100))).toEqual([[0], [1], [2]]);
    expect(ids(textBatches([], 10, 100))).toEqual([]);
  });
});

/**
 * Stands in for the judge: "duplicate" for the candidates whose titles are in `same`, "different"
 * for the rest, and it remembers what it was asked.
 */
function fakeJudge(same: readonly string[]) {
  const asked: { prompt: string; count: number }[] = [];
  const judge: Judge = async (prompt, count) => {
    asked.push({ prompt, count });
    const labels = [...prompt.matchAll(/^(C\d+): .*\nTitle: (.*)$/gm)].map((match) => ({ label: match[1]!, title: match[2]! }));
    const answer: JudgeAnswer = {
      verdicts: labels.map(({ label, title }) =>
        same.includes(title) ? { candidate: label, verdict: "duplicate", confidence: 0.9, reason: "The same page and the same date." } : { candidate: label, verdict: "different", confidence: 0.8 },
      ),
    };
    return answer;
  };
  return { judge, asked };
}

const titleOf = async (id: string) => (await db.select({ title: workItems.title }).from(workItems).where(eq(workItems.id, id)))[0]!.title;
const pairsOf = async (id: string) => (await db.select().from(duplicateCandidates)).filter((row) => row.aId === id || row.bId === id);

describe("duplicates.scan-item", () => {
  it("finds the closest by meaning and words, shows them before the judge, then judges them in one call", async () => {
    await updateEmbeddings({ db, embed: fakeEmbed, model: MODEL });
    const order: string[] = [];
    const { judge, asked } = fakeJudge([await titleOf("ado:azureDevOps/1231")]);
    const scan = await scanItem({
      db,
      itemId: "jira:jira/SHOP-14",
      embed: fakeEmbed,
      embeddingModel: MODEL,
      judge: async (prompt, count) => {
        order.push(`judge, ${(await pairsOf("jira:jira/SHOP-14")).length} pairs stored`);
        return judge(prompt, count);
      },
      judgeModel: "qwen",
      onFound: async () => void order.push("found"),
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.count).toBeGreaterThan(1);
    expect(asked[0]!.count).toBeLessThanOrEqual(10);
    expect(order).toEqual(["found", `judge, ${scan.found} pairs stored`]);
    expect(scan).toMatchObject({ embedded: false, judged: asked[0]!.count, unchanged: false });

    const pair = (await pairsOf("jira:jira/SHOP-14")).find((row) => row.pairId === pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231"));
    expect(pair).toMatchObject({ verdict: "duplicate", confidence: 0.9, reason: "The same page and the same date.", scope: "between-tools" });
    expect(pair?.similarity).toBeGreaterThan(0.5);
    // Everything else is judged too, without a reason: only a suggestion carries one.
    const others = (await pairsOf("jira:jira/SHOP-14")).filter((row) => row.pairId !== pair?.pairId && row.status === "candidate");
    expect(others.every((row) => row.verdict === "different" && row.reason === "")).toBe(true);
    // The details show it as a suggestion.
    const detail = await readItemDetail(db, "jira:jira/SHOP-14");
    expect(detail?.candidates.find((candidate) => candidate.id === pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231"))?.status).toBe("suggested");
  });

  it("keeps the verdicts when nothing changed, without asking the judge again", async () => {
    const { judge, asked } = fakeJudge([]);
    const first = await scanItem({ db, itemId: "jira:jira/SHOP-14", judge, judgeModel: "qwen" });
    const again = await scanItem({ db, itemId: "jira:jira/SHOP-14", judge, judgeModel: "qwen" });
    expect(asked).toHaveLength(1);
    expect(again).toMatchObject({ unchanged: true, judged: first.judged });
    // A changed item is judged again.
    await db.update(workItems).set({ revision: "r-2", description: "Now with the carrier's name too." }).where(eq(workItems.id, "jira:jira/SHOP-14"));
    expect((await scanItem({ db, itemId: "jira:jira/SHOP-14", judge, judgeModel: "qwen" })).unchanged).toBe(false);
    expect(asked).toHaveLength(2);
  });

  it("records when it scanned the item and what it kept, also when its judge fails", async () => {
    expect(await readItemScan(db, "jira:jira/SHOP-14")).toBeUndefined();
    const at = new Date("2026-12-13T09:00:00.000Z");
    const scan = await scanItem({ db, itemId: "jira:jira/SHOP-14", now: () => at });
    expect(await readItemScan(db, "jira:jira/SHOP-14")).toEqual({ scannedAt: at, found: scan.found });
    const later = new Date("2026-12-13T10:00:00.000Z");
    const failing: Judge = async () => {
      throw new Error("The chat model's server didn't answer.");
    };
    await expect(scanItem({ db, itemId: "jira:jira/SHOP-14", judge: failing, judgeModel: "qwen", now: () => later })).rejects.toThrow(ScanJudgeError);
    expect((await readItemScan(db, "jira:jira/SHOP-14"))?.scannedAt).toEqual(later);
  });

  it("compares words only without an embeddings model, and shows how alike the titles are without a judge", async () => {
    const scan = await scanItem({ db, itemId: "jira:jira/SHOP-14" });
    expect(scan).toMatchObject({ embedded: false, judged: 0 });
    const pair = (await pairsOf("jira:jira/SHOP-14")).find((row) => row.pairId === pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231"));
    expect(pair).toMatchObject({ verdict: null, similarity: null });
    expect(pair?.score).toBeGreaterThan(0.3);
  });

  it("never pairs an item with its own parent or child, and counts a pair the tool links as duplicates as confirmed, without judging it", async () => {
    await updateEmbeddings({ db, embed: fakeEmbed, model: MODEL });
    const { judge, asked } = fakeJudge([]);
    await scanItem({ db, itemId: "jira:jira/SHOP-25", embed: fakeEmbed, embeddingModel: MODEL, judge, judgeModel: "qwen" });
    const pairs = await pairsOf("jira:jira/SHOP-25");
    expect(pairs.find((row) => row.pairId === pairKey("jira:jira/SHOP-25", "jira:jira/SHOP-18"))).toMatchObject({ status: "confirmed", scope: "same-project", verdict: null });
    expect(asked[0]?.prompt ?? "").not.toContain(`Title: ${await titleOf("jira:jira/SHOP-18")}\n`);
    const items = new Map((await db.query.workItems.findMany()).map((item) => [item.id, item]));
    for (const row of pairs) {
      expect(items.get(row.aId)?.parentId, row.pairId).not.toBe(row.bId);
      expect(items.get(row.bId)?.parentId, row.pairId).not.toBe(row.aId);
    }
  });

  it("finds the same work in another connection of its tool, by words alone and by meaning (PLAN.md M40)", async () => {
    // A second Jira site, "work", tracks what SHOP-14 is about under a key of its own.
    const [row] = await db.select().from(workItems).where(eq(workItems.id, "jira:jira/SHOP-14"));
    await db.insert(workItems).values({ ...row!, id: "jira:work/WEB-7", connection: "work", project: "WEB", externalId: "WEB-7", parentId: null });
    const pairId = pairKey("jira:jira/SHOP-14", "jira:work/WEB-7");
    const found = async () => (await pairsOf("jira:jira/SHOP-14")).find((pair) => pair.pairId === pairId);

    await scanItem({ db, itemId: "jira:jira/SHOP-14" });
    expect(await found()).toMatchObject({ status: "candidate", scope: "between-connections", similarity: null });

    await updateEmbeddings({ db, embed: fakeEmbed, model: MODEL });
    const { judge } = fakeJudge([row!.title]);
    await scanItem({ db, itemId: "jira:jira/SHOP-14", embed: fakeEmbed, embeddingModel: MODEL, judge, judgeModel: "qwen" });
    expect(await found()).toMatchObject({ scope: "between-connections", verdict: "duplicate" });
    expect((await found())?.similarity).toBeGreaterThan(0.8);
    // Scanned from the other site, it's the same pair.
    await scanItem({ db, itemId: "jira:work/WEB-7", embed: fakeEmbed, embeddingModel: MODEL });
    expect((await pairsOf("jira:work/WEB-7")).map((pair) => pair.pairId)).toContain(pairId);
  });

  it("replaces the item's undecided pairs with what it finds now, and keeps my decisions", async () => {
    const stale = pairKey("jira:jira/SHOP-14", "jira:jira/SHOP-1");
    const decided = pairKey("jira:jira/SHOP-14", "jira:jira/SHOP-23");
    await db.insert(duplicateCandidates).values([
      { pairId: stale, aId: "jira:jira/SHOP-1", bId: "jira:jira/SHOP-14", score: 0.1 },
      { pairId: decided, aId: "jira:jira/SHOP-14", bId: "jira:jira/SHOP-23", score: 0.1, decision: "different" },
    ]);
    await scanItem({ db, itemId: "jira:jira/SHOP-14" });
    const ids = (await pairsOf("jira:jira/SHOP-14")).map((row) => row.pairId);
    expect(ids).not.toContain(stale);
    expect(ids).toContain(decided);
  });

  it("stores what it found when the judge doesn't answer, and says so", async () => {
    const failing: Judge = async () => Promise.reject(new Error("timeout"));
    await expect(scanItem({ db, itemId: "jira:jira/SHOP-14", judge: failing, judgeModel: "qwen" })).rejects.toThrow(ScanJudgeError);
    await expect(scanItem({ db, itemId: "jira:jira/SHOP-14", judge: failing, judgeModel: "qwen" })).rejects.toThrow(/closest items show without a verdict: timeout/);
    expect((await pairsOf("jira:jira/SHOP-14")).map((row) => row.pairId)).toContain(pairKey("jira:jira/SHOP-14", "ado:azureDevOps/1231"));
  });

  it("refuses a done item, and one that's gone, saying why", async () => {
    await expect(scanItem({ db, itemId: "jira:jira/SHOP-9" })).rejects.toThrow(ScanItemError);
    await expect(scanItem({ db, itemId: "jira:jira/SHOP-9" })).rejects.toThrow(/is done/);
    await expect(scanItem({ db, itemId: "jira:jira/NOPE-1" })).rejects.toThrow(/isn't among the synced items/);
  });
});

describe("the models' settings and clients", () => {
  it("leave out what Settings doesn't name, and pass on the chat model's key", () => {
    const chat = { baseUrl: "http://l/v1", model: "m", reasoningEffort: "low" as const, judgeEffort: "off" as const };
    const on = NO_AI;
    expect(modelSettingsOf({ ...NO_AI, problems: [] })).toEqual({ enabled: false });
    expect(modelSettingsOf({ chat, embeddings: { baseUrl: "http://e/v1", model: "q" }, duplicates: true, problems: [] })).toEqual({
      enabled: true,
      embeddings: { baseUrl: "http://e/v1", model: "q" },
      chat: { baseUrl: "http://l/v1", model: "m", judgeEffort: "off" },
    });
    expect(modelSettingsOf({ ...on, chat: { ...chat, judgeEffort: "medium" }, problems: [] }).chat?.judgeEffort).toBe("medium");
    expect(modelSettingsOf({ ...on, chat, chatKey: "secret", problems: [] }).chat?.apiKey).toBe("secret");
    expect(modelSettingsOf({ ...on, chat, problems: [] }).chat).not.toHaveProperty("apiKey");
  });

  it("use each model once it's set, whether or not the other is: there's no switch for AI", () => {
    const chat = { baseUrl: "http://l/v1", model: "m", reasoningEffort: "low" as const, judgeEffort: "off" as const };
    const embeddings = { baseUrl: "http://e/v1", model: "q" };
    // The embeddings model alone: a scan compares meanings, and nobody judges.
    expect(modelSettingsOf({ chat: null, embeddings, duplicates: true, embeddingsKey: "secret", problems: [] })).toEqual({ enabled: true, embeddings: { ...embeddings, apiKey: "secret" } });
    // The chat model alone: a scan compares words, and the chat model judges.
    expect(modelSettingsOf({ chat, embeddings: null, duplicates: true, problems: [] })).toEqual({ enabled: true, chat: { baseUrl: "http://l/v1", model: "m", judgeEffort: "off" } });
    // Neither: by words, and nobody judges.
    expect(modelSettingsOf({ chat: null, embeddings: null, duplicates: true, problems: [] })).toEqual({ enabled: true });
  });

  it("turn the judge's thinking off with Qwen's own settings for that", () => {
    expect(judgeModelOptions("off")).toMatchObject({ chat_template_kwargs: { enable_thinking: false }, temperature: 0.7, top_p: 0.8, top_k: 20 });
    expect(judgeModelOptions("low")).toMatchObject({ chat_template_kwargs: { reasoning_effort: "low" }, temperature: 1.0, top_p: 0.95 });
  });

  it("read llama.cpp's embeddings in the texts' order", async () => {
    const send = (async (url: string) => {
      if (url.endsWith("/embeddings")) return new Response(JSON.stringify({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] }));
      return new Response("", { status: 404 });
    }) as typeof fetch;
    expect(await embeddingsClient({ baseUrl: "http://e/v1", model: "q" }, send)(["a", "b"])).toEqual([[1, 0], [0, 1]]);
  });

  it("read llama.cpp's own answer too, at an address without the /v1", async () => {
    const own = (embedding: number[][]) => (async () => new Response(JSON.stringify([{ index: 1, embedding: [[0, 1]] }, { index: 0, embedding }]))) as typeof fetch;
    expect(await embeddingsClient({ baseUrl: "http://e", model: "q" }, own([[1, 0]]))(["a", "b"])).toEqual([[1, 0], [0, 1]]);
    await expect(embeddingsClient({ baseUrl: "http://e", model: "q" }, own([[1, 0], [0, 1]]))(["a", "b"])).rejects.toThrow(
      "The embeddings server at http://e gives q's vectors a word at a time, not one a text. Start it with --pooling last (or mean).",
    );
    const other = (async () => Response.json({ something: "else" })) as typeof fetch;
    await expect(embeddingsClient({ baseUrl: "http://e", model: "q" }, other)(["a"])).rejects.toThrow("The embeddings server at http://e answered, but not with embeddings. An address for OpenAI's API usually ends in /v1.");
  });

  it("say what a refusal means, in its own words and never the server's", async () => {
    const answer = (status: number) => (async () => Response.json({ error: { message: "SERVER'S OWN WORDS" } }, { status })) as typeof fetch;
    const embed = (status: number) => embeddingsClient({ baseUrl: "https://llama.example/v1", model: "Qwen/Qwen3-Embedding-8B-GGUF:Q8_0" }, answer(status))(["a"]);
    // llama.cpp's answer for a model it didn't start with --embeddings (issue 9).
    await expect(embed(501)).rejects.toThrow(
      "The embeddings server at https://llama.example/v1 doesn't make embeddings with Qwen/Qwen3-Embedding-8B-GGUF:Q8_0. llama.cpp makes them only with a model it starts with --embeddings: in Settings, under AI, pick one it starts that way, or start this one so.",
    );
    await expect(embed(503)).rejects.toThrow("The embeddings server at https://llama.example/v1 answered 503. Check that it's running and has Qwen/Qwen3-Embedding-8B-GGUF:Q8_0; it may still be loading it.");
    await expect(embed(400)).rejects.toThrow("The embeddings server at https://llama.example/v1 answered 400 when asked for embeddings from Qwen/Qwen3-Embedding-8B-GGUF:Q8_0. Its own log says why.");
    expect(String(await embed(500).catch((error: unknown) => error))).not.toContain("SERVER'S OWN WORDS");
  });

  it("send the embeddings server its key when there is one, and say so when it's refused or missing", async () => {
    const sent: (string | null)[] = [];
    const answer = (status: number) =>
      (async (_url: string, init?: RequestInit) => {
        sent.push(new Headers(init?.headers).get("authorization"));
        return new Response(JSON.stringify({ data: [{ index: 0, embedding: [1] }] }), { status });
      }) as typeof fetch;
    await embeddingsClient({ baseUrl: "http://e/v1", model: "q", apiKey: "embeddings-key" }, answer(200))(["a"]);
    await embeddingsClient({ baseUrl: "http://e/v1", model: "q" }, answer(200))(["a"]);
    expect(sent).toEqual(["Bearer embeddings-key", null]);
    await expect(embeddingsClient({ baseUrl: "http://e/v1", model: "q", apiKey: "embeddings-key" }, answer(401))(["a"])).rejects.toThrow("The embeddings server at http://e/v1 refused the key. Give it one in Settings, under AI.");
    await expect(embeddingsClient({ baseUrl: "http://e/v1", model: "q" }, answer(401))(["a"])).rejects.toThrow("The embeddings server at http://e/v1 asks for a key. Give it one in Settings, under AI.");
    expect(modelSettingsOf({ ...NO_AI, chat: { baseUrl: "http://l/v1", model: "m", reasoningEffort: "low", judgeEffort: "off" }, embeddings: { baseUrl: "http://e/v1", model: "q" }, embeddingsKey: "embeddings-key", problems: [] }).embeddings).toEqual({ baseUrl: "http://e/v1", model: "q", apiKey: "embeddings-key" });
  });
});
