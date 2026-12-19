# Duplicate detection at a million items

> **History.** Milestone 10, which this note set up, was dropped on 2026-11-14: duplicate
> detection is now a scan of one item on request, aimed at about 20,000 open items
> (`duplicate-scan.md`). The background search, the agent's tool that read every pair and the
> first fill's expiry measured here no longer exist.

Measured 2026-11-10, right after the graph's measurements (`graph-scale.md`), to answer whether
duplicate detection still works with a million items. Short answer: the worker's incremental jobs
hold up, but four things break, so it's **off unless `DUPLICATES_ENABLED=true`** (chart
`ai.duplicates.enabled`; since milestone 24 the switch is on the Settings page, and the chart value only deploys the embeddings server) until milestone 10 fixes them.

## Setup

- **Items:** the same 1,000,002 generated items (`pnpm db:seed:scale`), 491,462 of them open. Only
  open items are embedded, searched and judged.
- **Vectors:** the embeddings model doesn't run on the dev machine, so every open item got a
  synthetic 1024-dimension vector: one random vector per word of its kind, title and parent's title,
  summed, plus a tool part, a project part and a little noise, normalized. Items that share words
  are close, as with a real model. They are the real model's size, so sizes and timings hold. How
  close the items are doesn't: the generated titles are mostly random words, and the tool part makes
  the two tools' items further apart than real text may be. So the recall numbers below show how
  the search behaves, not how good real results would be.
- **Embedding rate:** from the cluster (`embeddings.md`), 2,420 texts in 195 s on 8 CPU threads,
  about 12 a second.
- **Server:** as in `graph-scale.md`: PostgreSQL 17.11 with pgvector 0.8.0, `shared_buffers`
  128 MB, `work_mem` 4 MB, warm cache. Production runs PostgreSQL 18.6 with CloudNativePG's
  standard image, which includes pgvector.

## What holds up

| What | Time |
|---|---:|
| `duplicates.candidates`, the real job code, first search | 56,800 items in 120 s, so about 17 minutes for all 491,462 |
| A worker run's look for work when nothing changed: stale embeddings, items to search, finished vectors | 1.1 s, 0.85 s, 0.4 s |
| An item's possible duplicates on its page | by index on `a_id` and `b_id` |
| The judge's next pairs and its budget | by the partial index from migration 0008 |

The first-search figure is flattered: in that run the cross-tool lists came back empty (next
section), so there were fewer pairs to check and store.

## What breaks

1. **The agent's `find_duplicates` and `analyze_item` take the api down.** `agentDuplicates` and
   `agentAnalyze` (`packages/db/src/agent-reads.ts`) read every live item and every stored pair into
   the api on each call, and filter in memory. Reading the items alone took 5.6 s and **3.2 GB** of
   heap; the api's limit is 512 MiB. With no pairs stored yet, they also run word matching over all
   items, which compares every pair: about 5 × 10¹¹ comparisons.
2. **Matches in the other tool can go missing, silently.** `neighborsOf` asks the HNSW index for the
   nearest items and keeps those from the other tool afterwards. pgvector's HNSW scan returns at most
   `hnsw.ef_search` rows (40) before such a filter, so when 40 items of the same tool are closer
   than the best match in the other tool, the cross-tool list comes back short or empty. On these
   vectors, which cluster by tool, **none of 100 items probed got a single cross-tool neighbour**;
   all got 8 from their own tool. Iterative index scans (`hnsw.iterative_scan = relaxed_order`,
   pgvector 0.8) took 12.7 s per 100 items instead of 0.27 s and still left 36 empty, stopping at
   `hnsw.max_scan_tuples` (20,000).
3. **Memory.** `vector(1024)` is 4 KB a row: 491,462 vectors take 2,658 MB of table and 3,840 MB of
   HNSW index, **6.5 GB**, on top of the graph's 2.5 GB. HNSW is only fast when its index is in
   memory, and the database pod has 1 GiB.
4. **The first fill outlasts its jobs.** Embedding 491,462 texts at 12 a second is about 11 hours.
   `embeddings.update` and `duplicates.candidates` have pg-boss's default 15-minute expiry. After it,
   pg-boss marks the job failed and its signal aborted, and fetches nothing more on that queue until
   the handler returns. The handlers ignore the signal, so they run on while the job shows as failed
   and retries line up. Nothing is searched or judged until all 11 hours are done.

Smaller ones:

- **Without an embeddings model**, word matching compares every open item with every other, in the
  worker (`duplicates.candidates` and "Scan for duplicates"). That never finishes at this size.
- **The judge** reaches 200 pairs a day by design (`JUDGE_PAIRS_PER_DAY`). At about 2 candidate pairs
  per open item, as measured in the cluster, a million items make about a million pairs. AI verdicts
  will cover a small share; unjudged pairs show when word matching scores 0.6 or more.
- **`around:`** counts duplicate suggestions as links, and its walk reads every parent edge and every
  pair each time: 0.9 s at depth 1 and 1.5 s at depth 2 here, with no pairs stored.

## Fixes, measured

**One search per tool, half-precision vectors.** The same vectors as `halfvec(1024)` with a `source`
column and one partial HNSW index per tool (`WHERE source = 'jira'` and `'azure-devops'`). The two
lists become "the 8 nearest in Jira" and "the 8 nearest in Azure DevOps", with nothing filtered
after the index:

| | Today | Per tool, `halfvec` |
|---|---:|---:|
| Table | 2,658 MB | 1,346 MB |
| Index | 3,840 MB | 1,280 MB (both) |
| Index build, 7 parallel workers | 40 s | 22 s + 19 s |
| 100 items' neighbours | 0.27 s, cross-tool lists empty | 0.37 s, both lists full for all 100 |

Against an exact search for 20 of those items, the index found every neighbour with a similarity
of 0.6 or more (19 of 19). The ones it missed were all below 0.6, under the 0.75 floor anyway.
Qwen3-Embedding allows shorter vectors (down to 32 dimensions); 512 would halve the size again, but
needs measuring for quality first.

Building an HNSW index with parallel workers needs dynamic shared memory the size of
`maintenance_work_mem`. On the dev machine `/dev/shm` holds 64 MB and the build failed until Postgres
used files instead (`dynamic_shared_memory_type = mmap`). Check the database pod's `/dev/shm` before
a migration builds these indexes again.

The other fixes aren't measured yet: reading the agent's pairs in SQL (the stored pairs in scope,
best first, 50 at most), time slices for the first fill, and a size limit for word matching.
`PLAN.md`, milestone 10, lists them.

## Turned off for now

`DUPLICATES_ENABLED` (api and worker; chart `ai.duplicates.enabled`, default off; now the Duplicate detection switch on the Settings page):

- the worker queues no embedding, search or judge jobs after a sync, and jobs queued before the
  switch do nothing;
- the api refuses a scan of one item (409) and says how to turn it on; `GET /api/meta` has
  `duplicates: false`;
- the agent's `find_duplicates` and `analyze_item` answer 409, telling the agent it's off;
- the web app hides an item's "Possible duplicates" and the chat's "Find possible duplicates"
  suggestion;
- the chart leaves out the embeddings server, its model download, volume and network policies.

Pairs already stored stay in the database, hidden. The e2e server and the agent evals keep it on,
on their small data.
