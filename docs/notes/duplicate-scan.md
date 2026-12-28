# A scan of one item for duplicates: what it does and how long it takes

Milestone 7, rebuilt on 2026-11-14 at my request: the most accurate answer for one item, within 10
seconds, in a set of about 20,000 open items. It replaced the background search and its daily judge
budget; milestone 10 (a million items) was dropped with it, and what was measured for it about a vector
index is at the end of this note. The design is in
`PLAN.md`, section 13; this note has the measurements behind it.

## The time budget

| Step | Time | How it was measured |
|---|---:|---|
| The worker picks the job up | ≤ 0.5 s | pg-boss polls the scan's queue every half second, its least (`pollingIntervalSeconds`) |
| Embed the item, only if it changed since the last sync | about 0.1 s | the cluster's embeddings server, about 12 texts a second on 8 CPU threads (`embeddings.md`) |
| The search: meaning, words, the rules, storing the ten | 312–526 ms, median 475, on PGlite (the desktop app); 180–280 ms, median 266, on PostgreSQL 17 | `scanItem` against about 20,000 open items with synthetic vectors, 12 items ("On PGlite", below) |
| The judge, one call for ten candidates | 6.3–7.4 s | the cluster's `qwen3.8-27b`, see below |
| **All of it** | **about 8 s** | the closest show after about 0.75 s, at most about 1.1 s on PGlite |

The page reads the scan's state every half second and gets the pairs through live updates
(`duplicates.changed`), once after the search and once after the judge.

## The search, at 20,000 open items, on PostgreSQL (2026-11-14)

PostgreSQL 17.11 with pgvector 0.8.0 on the dev machine (`shared_buffers` 128 MB, warm cache),
42,002 items from the generator (`pnpm db:seed:scale` then; `graph-scale.md`, Data), 19,972 of them open, each with a random 1024-dimension vector
(108 MB with its table). Three runs each, for one item:

| Query | Time |
|---|---:|
| Exact nearest by meaning: 15 from each tool, `ORDER BY vector <=> $1`, no index | 141–161 ms |
| Full text: any of the item's own words, title first, at most 40, `ts_rank` | 11–28 ms |
| Title letters: `title % $1` on the trigram index, by `similarity` | 15–16 ms |

Exact search scans every vector, so it never misses a neighbour the way an index can (the HNSW
index returned at most 40 rows before the tool filter: "A vector index, should one come back", below), and at this size it's
fast enough that the index isn't worth its memory. Migration 0016 drops it. The whole search phase of
`scanItem` (with a stand-in for the embedding call, both meaning lists, both word searches, the title
similarities, the rules' facts and storing ten pairs) took 180 to 280 ms for each of 12 items.

At about 100,000 open items exact search would take on the order of a second; past that, an index
(per tool, `halfvec`: "A vector index, should one come back", below) would come back.

## On PGlite, the desktop app's database (2026-12-09)

PLAN.md M25's last open box: the same search on PGlite 0.5.15 with its pgvector, in the desktop app's
own folder code, on the same dev machine as above. A folder filled by `pnpm --filter
@planner/desktop seed:scale --items 42000` (42,002 items in 3.5 minutes, 20,047 of them open), a
random 1024-dimension unit vector for each open item (20.8 s to store), then 12 items picked by
their id's hash, from a script that was not kept:

| Query | Time |
|---|---:|
| `nearestByMeaning`: 15 from each tool, exact, both tools (36 runs) | 234–265 ms, median 240 |
| The exact search alone, one `ORDER BY vector <=> $1 LIMIT 15` (`EXPLAIN ANALYZE`) | 166 ms |
| The whole search phase of `scanItem`, the embedding call a stand-in and no judge (12 runs) | 312–526 ms, median 475 |

Since 2026-12-27 the lists are one for each connection of each tool (PLAN.md M40), so two sites
of one tool don't crowd each other out. With one connection of each tool, as measured here, it's
the same query with one read before it (`SELECT DISTINCT source, connection` over the open
items). With more connections it's one more list each: not measured.

About twice PostgreSQL's times, as PGlite runs PostgreSQL in WebAssembly on one thread; the
process held 424 MB before and 494 MB after. The plan shows the vectors stored apart from their
rows (TOAST: 1024 floats are 4 KB, past PostgreSQL's 2 KB): 294,000 buffers read for 20,047 rows.
Added up: the worker picks the scan up within half a second, embeds the item in about 0.1 s only
if it changed (the cluster's server; a server of mine on the Settings page does its own speed),
and searches in about half a second, so **the closest show after about 0.75 s, at most about
1.1 s**: M7's "within a second" holds most of the time, at its edge when the item changed just
before. If it ever needs to be faster, `halfvec` (2 KB a vector) would read half as much; that's
a change to the database, so it isn't made.

Not measured here: a real embeddings server (the cluster's went with it; embedding 20,000 items
at its 12 a second took about half an hour), and the judge, which is the model's time.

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

## The filter: Possible duplicates in every view, on PGlite (2026-12-13)

The Filter menu's Possible duplicates (`PLAN.md` section 15) finds the items with a pair the
details would suggest: a `duplicate` or `overlap` verdict, or before the judge an alike title,
not decided, the other item still in its tool. Measured on the desktop app's backend over
HTTP, JSON included, the median of five after a warm-up, on the dev machine (20 cores, warm
cache):

- **Data:** `pnpm --filter @planner/desktop seed:scale --items 20000` (19,795 items not removed,
  9,662 open), and about 96,500 pairs as the scan of every open item leaves them: each open
  item's ten closest, as random other open items, with a made-up mix of verdicts. Two mixes:
  **stress**, 12% of pairs suggested, which marks 8,848 items (92% of the open ones); and
  **typical**, 1% suggested, which marks 1,701 (18%). The script is the session's
  (`seed-pairs.mts`); only the number of pairs and the share suggested matter to the cost.

**First, the filter as built** (one SQL subquery over the pairs, in each query that filters):
it took 43 to 51 ms each time, two passes over the pairs and one over `work_items` to check the
other item. The board asks about a hundred queries for one look (per column and lane), so:

| Stress mix | Show | Only | Hide |
|---|---:|---:|---:|
| The list, first page | 30 ms | 188 ms | 161 ms |
| The board | 232 ms | **5,067 ms** | **7,246 ms** |
| The graph, top level | 27 ms | 690 ms | 133 ms |
| Planning, top level | 42 ms | **1,534 ms** | 166 ms |

For comparison on the same board, "blocked = yes", the same shape over the links, took 317 ms:
there are far fewer links than pairs.

**What was tried**, for one count over every item, Only and Hide:

| Shape | Time |
|---|---:|
| The subquery as built | 51 ms, 43 ms |
| An anti-join to removed items instead of a join to all | 63 ms, 53 ms |
| The same, with partial indexes on the suggested pairs and on removed items | 12 ms, 6 ms |
| The ids read once (55 ms), then `id = ANY($1::text[])` with all 8,848 | 5 ms, 5 ms |

**What's built:** the ids are read once a request (`possibleDuplicateIds` in
`packages/db/src/query.ts`, the same subquery) and each query gets them as one array parameter
(`FilterIds.duplicates`), as a request already reads `around`'s neighborhood once. No index, no
migration. A query built without them still looks them up itself, as `factsAmong` does for the
few items a draft changed.

| | Show | Only, stress | Hide, stress | Only, typical | Hide, typical |
|---|---:|---:|---:|---:|---:|
| The list, first page | 31 ms | 109 ms | 102 ms | 50 ms | 51 ms |
| The list, by assignee | 46 ms | 131 ms | 110 ms | 67 ms | 79 ms |
| The board | 226 ms | 740 ms | 861 ms | 263 ms | 433 ms |
| The graph, top level | 25 ms | 87 ms | 85 ms | 49 ms | 66 ms |
| Planning, top level | 41 ms | 87 ms | 91 ms | 49 ms | 66 ms |

Every view under a second at 20,000 items, the desktop app's budget, even when nine in ten open
items are marked. What's left on the board is the array in each of its queries, which grows with
how many items are marked; the partial indexes above would take the one read from 55 ms to 12 ms,
not worth a migration now. Not measured: 100,000 items, and a million, where the board already
misses its budget without this filter (`desktop.md`).

## Accuracy

- **On the sample data, with the real judge and words only** (no embeddings model runs here):
  `pnpm eval:duplicates -- --data sample` met 2 of 2 expectations, SHOP-14's duplicate in Azure
  DevOps judged `duplicate` at 95% in 2.1 s (one candidate), and a pair the rules forbid never found.
- **Still to measure:** the test projects' 14 expectations (`duplicate-test-data.md`) with the real
  embeddings model, which needs one running: the cluster's was off, and went with the cluster in M27. The two
  rewordings word matching never found (#74 and #78) are what the meaning search is for.

## Checked here, and not

Unit tests for the scan (`apps/worker/src/duplicates.test.ts`), the internal `analyze` route
(`apps/api/src/internal.test.ts`) and the judge's prompt and answer (`packages/core`), on PGlite and
PostgreSQL 17; Playwright for the details showing the closest first and the verdict after.

Never tried on the cluster, which went in M27: a scan with a real embeddings server and the judge together,
and the first fill of the real project's vectors (about 1,250 items, a couple of minutes). Both are still to
try in the desktop app.

## A vector index, should one come back (measured 2026-11-10)

Milestone 10 asked whether the first duplicate detection, a search in the background for every open item,
held at a million items. It didn't, and it was dropped on 2026-11-14 for the scan this note is about; the
background search, the daily judge budget and the agent's tool that read every pair are gone. What it
found out about pgvector still holds, and matters again when a scan has to search more open items than
an exact search can (about 100,000, above). Measured on PostgreSQL 17.11 with pgvector 0.8.0
(`shared_buffers` 128 MB, `work_mem` 4 MB, warm cache), on 491,462 open items of a generated million, each
with a synthetic 1024-dimension vector that shares parts with items of the same words, tool and project:

- **An HNSW scan returns at most `hnsw.ef_search` rows (40) before any filter.** Asked for the nearest
  items and filtered to the other tool afterwards, none of 100 items probed got a single neighbour from
  the other tool, where 40 of their own were closer. Iterative scans (`hnsw.iterative_scan =
  relaxed_order`) took 12.7 s per 100 items instead of 0.27 s, and still left 36 empty, stopping at
  `hnsw.max_scan_tuples` (20,000).
- **One partial index per tool finds them**, with nothing filtered after the index, and half-precision
  vectors halve the size:

  | | `vector(1024)`, one index | `halfvec(1024)`, an index per tool |
  |---|---:|---:|
  | Table | 2,658 MB | 1,346 MB |
  | Index | 3,840 MB | 1,280 MB (both) |
  | Index build, 7 parallel workers | 40 s | 22 s + 19 s |
  | 100 items' neighbours | 0.27 s, the other tool's lists empty | 0.37 s, both lists full for all 100 |

  Against an exact search for 20 of those items, the index found every neighbour with a similarity of 0.6
  or more (19 of 19); the ones it missed were all below 0.6. Qwen3-Embedding allows shorter vectors (down
  to 32 dimensions); 512 would halve the size again, and needs measuring for quality first.
- **HNSW is only fast while its index is in memory**: `vector(1024)` is 4 KB a row, so the table and index
  above are 6.5 GB together.
- **Building an HNSW index with parallel workers needs dynamic shared memory** the size of
  `maintenance_work_mem`. With 64 MB in `/dev/shm` the build failed until Postgres used files instead
  (`dynamic_shared_memory_type = mmap`). Not tried on PGlite.
- **Embedding a first fill is slow**: 2,420 texts in 195 s on 8 CPU threads, about 12 a second
  (`embeddings.md`), so 491,462 texts take about 11 hours, longer than pg-boss's default 15-minute expiry
  of a job.
