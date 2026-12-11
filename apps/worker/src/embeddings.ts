/**
 * embeddings.update (PLAN.md sections 12 and 13): after each sync, embeds open items that are
 * new or changed, skipping those whose text is the same, so every open item has a vector when
 * I scan one for duplicates. Done and removed items are skipped, and their vectors dropped.
 * Every vector is kept 1,024 wide, whatever width the model gives (`fitEmbedding` in core).
 */
import { createHash } from "node:crypto";
import { embeddingText, fitEmbedding } from "@planner/core";
import {
  dropFinishedEmbeddings,
  EMBEDDING_DIMENSIONS,
  markEmbeddingsChecked,
  readStaleEmbeddingInputs,
  saveEmbeddings,
  type Db,
} from "@planner/db";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

import type { Embed } from "./models";

/**
 * How much the embedding job holds at once: items read from the database per page, and texts
 * per request to the embeddings model, by count and by characters together. A request's texts
 * go through the server's one slot one by one, so small requests cost no speed, and the job's
 * memory and the server's stay flat however big the projects get (docs/notes/embeddings.md).
 */
export const EMBEDDING_LIMITS = { page: 200, batch: 16, batchChars: 16_000 };

/** Consecutive runs of at most `count` entries and `chars` characters. A longer entry goes alone. */
export function* textBatches<T extends { text: string }>(entries: readonly T[], count: number, chars: number): Generator<T[]> {
  let batch: T[] = [];
  let size = 0;
  for (const entry of entries) {
    if (batch.length > 0 && (batch.length >= count || size + entry.text.length > chars)) {
      yield batch;
      batch = [];
      size = 0;
    }
    batch.push(entry);
    size += entry.text.length;
  }
  if (batch.length > 0) yield batch;
}

/**
 * Embeds open items that are new or changed since they were last embedded, a page of items
 * and a small batch of texts at a time. Which items those are is one query over the index,
 * so a run after a poll reads only what the poll changed. Done and removed items lose their
 * vectors: duplicate detection skips them.
 */
export async function updateEmbeddings(deps: {
  db: Db;
  embed: Embed;
  model: string;
  limits?: Partial<typeof EMBEDDING_LIMITS>;
  /** Only these items: a scan embeds its item first, if it changed. */
  ids?: readonly string[];
  now?: () => Date;
}): Promise<{ embedded: number; unchanged: number; dropped: number }> {
  const limits = { ...EMBEDDING_LIMITS, ...deps.limits };
  const now = deps.now ?? (() => new Date());
  const dropped = deps.ids ? 0 : await dropFinishedEmbeddings(deps.db);
  let embedded = 0;
  let unchanged = 0;
  let after: string | undefined;
  for (;;) {
    const page = await readStaleEmbeddingInputs(deps.db, deps.model, { ...(after === undefined ? {} : { after }), limit: limits.page, ...(deps.ids ? { ids: deps.ids } : {}) });
    if (page.length === 0) break;
    after = page.at(-1)!.item.id;
    const checked: { itemId: string; itemRevision: string; parentTitle: string | null }[] = [];
    const stale: { itemId: string; itemRevision: string; parentTitle: string | null; text: string; hash: string }[] = [];
    for (const { item, parentTitle, textHash } of page) {
      const text = embeddingText(item, parentTitle);
      const hash = sha256(`${deps.model}\n${text}`);
      const seen = { itemId: item.id, itemRevision: item.source.revision, parentTitle: parentTitle ?? null };
      // A new revision with the same text (another state, say) keeps its vector.
      if (hash === textHash) checked.push(seen);
      else stale.push({ ...seen, text, hash });
    }
    await markEmbeddingsChecked(deps.db, deps.model, checked);
    unchanged += checked.length;
    for (const batch of textBatches(stale, limits.batch, limits.batchChars)) {
      const vectors = await deps.embed(batch.map((entry) => entry.text));
      if (vectors.length !== batch.length) throw new Error(`The embeddings model returned ${vectors.length} vectors for ${batch.length} texts.`);
      await saveEmbeddings(
        deps.db,
        batch.map((entry, index) => ({ itemId: entry.itemId, model: deps.model, textHash: entry.hash, vector: fitEmbedding(vectors[index]!, EMBEDDING_DIMENSIONS), itemRevision: entry.itemRevision, parentTitle: entry.parentTitle })),
        now(),
      );
      embedded += batch.length;
    }
    if (page.length < limits.page) break;
  }
  return { embedded, unchanged, dropped };
}
