# A scan of one item for duplicates: what it does and how long it takes

Milestone 7, rebuilt on 2026-11-14 at my request: the most accurate answer for one item, within 10
seconds, in a set of about 20,000 open items. It replaced the background search and its daily judge
budget; milestone 10 (a million items, `duplicates-scale.md`) was dropped with it. The design is in
`PLAN.md`, section 13; this note has the measurements behind it.

## The time budget

| Step | Time | How it was measured |
|---|---:|---|
| The worker picks the job up | ≤ 0.5 s | pg-boss polls the scan's queue every half second, its least (`pollingIntervalSeconds`) |
| Embed the item, only if it changed since the last sync | about 0.1 s | the cluster's embeddings server, about 12 texts a second on 8 CPU threads (`embeddings.md`) |
| The search: meaning, words, the rules, storing the ten | 180–280 ms, median 266 | `scanItem` against 19,972 open items with synthetic vectors, 12 items |
| The judge, one call for ten candidates | 6.3–7.4 s | the cluster's `qwen3.8-27b`, see below |
| **All of it** | **about 8 s** | the closest show after about 1 s |

The page reads the scan's state every half second and gets the pairs through live updates
(`duplicates.changed`), once after the search and once after the judge.

## The search, at 20,000 open items

PostgreSQL 17.11 with pgvector 0.8.0 on the dev machine (`shared_buffers` 128 MB, warm cache),
42,002 items from `pnpm db:seed:scale`, 19,972 of them open, each with a random 1024-dimension vector
(108 MB with its table). Three runs each, for one item:

| Query | Time |
|---|---:|
| Exact nearest by meaning: 15 from each tool, `ORDER BY vector <=> $1`, no index | 141–161 ms |
| Full text: any of the item's own words, title first, at most 40, `ts_rank` | 11–28 ms |
| Title letters: `title % $1` on the trigram index, by `similarity` | 15–16 ms |

Exact search scans every vector, so it never misses a neighbour the way an index can (the HNSW
index returned at most 40 rows before the tool filter, `duplicates-scale.md`), and at this size it's
fast enough that the index isn't worth its memory. Migration 0016 drops it. The whole search phase of
`scanItem` (with a stand-in for the embedding call, both meaning lists, both word searches, the title
similarities, the rules' facts and storing ten pairs) took 180 to 280 ms for each of 12 items.

At about 100,000 open items exact search would take on the order of a second; past that, an index
(per tool, `halfvec`, as measured in `duplicates-scale.md`) would come back.

## The judge, on the cluster's GPU

`qwen3.8-27b` on llama.cpp (CUDA, one slot), through a port-forward, with an item and ten candidates
about the same feature (one true duplicate, one overlap, the rest related or different), about 1,200
prompt tokens. The GPU reads the prompt in about a second (60 to 960 ms, depending on the cache) and
writes **about 51 tokens a second** whatever the settings, so the answer's length is the time:

| Settings | Tokens out | Time | The duplicate and the overlap |
|---|---:|---:|---|
| Thinking `low`, a reason for every candidate | 1,038 and 1,461 | 22.2 and 28.9 s | both right |
| Thinking `medium`, a reason for every candidate | 1,748 | 35.7 s | right |
| No thinking (`enable_thinking: false`), a reason for every candidate, at most 15 words | 517 | 11.4 s | right |
| **No thinking, a reason only for duplicate and overlap** | **312 and 315** | **6.3 and 7.4 s** | **right** |

So the judge runs without thinking, with Qwen's settings for that (temperature 0.7, top_p 0.8,
top_k 20, min_p 0), and gives a reason only where it matters. `JUDGE_REASONING_EFFORT` (chart
`duplicates.judgeReasoningEffort`; now "Judge effort" on the Settings page, under Duplicate detection, and still the variable for `pnpm eval:duplicates`) brings thinking back at `low`, `medium` or `xhigh`, for 20 seconds
and more. One call for all ten also lets the model compare them with each other, which a call per
pair couldn't; it took about 10 s a pair before (`duplicate-test-data.md`).

The model has one slot, shared with chat. A scan's judge call waits behind a chat answer in progress,
which is why the closest items show first.

## Accuracy

- **On the sample data, with the real judge and words only** (no embeddings model runs here):
  `pnpm eval:duplicates -- --data sample` met 2 of 2 expectations, SHOP-14's duplicate in Azure
  DevOps judged `duplicate` at 95% in 2.1 s (one candidate), and a pair the rules forbid never found.
- **Still to measure:** the test projects' 14 expectations (`duplicate-test-data.md`) with the real
  embeddings model, which needs it running: it's off in the cluster (`duplicates.enabled`). The two
  rewordings word matching never found (#74 and #78) are what the meaning search is for.

## Checked here, and not

Unit tests for the scan (`apps/worker/src/duplicates.test.ts`), the internal `analyze` route
(`apps/api/src/internal.test.ts`) and the judge's prompt and answer (`packages/core`), on PGlite and
PostgreSQL 17; Playwright for the details showing the closest first and the verdict after.

Not yet on the cluster: a scan with the deployed embeddings server and the judge together, and the
first fill of the production project's vectors (about 1,250 items, a couple of minutes).
