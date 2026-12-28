# Activity at scale

Measured on 2026-11-15, PostgreSQL 17 on the dev machine, warm cache.

**Data:** 300,001 generated items (`pnpm db:seed:scale --items 300000`, the generator as it was run then on a Postgres server (`graph-scale.md`, Data)), three stored versions
each (900,003 rows in `work_item_versions`, about 1.5 kB of JSON a row, 1.4 GB), 2,000 applied
changes and 3,000 drafts. The scale seed doesn't make versions; they were inserted by hand with
`generate_series`.

**Before.** `readPageRows` in `packages/db/src/activity.ts` put changes, drafts and versions in
one `UNION ALL`, sorted all of it and kept 51 rows. `work_item_versions.valid_from` had no index.

| | first page | a page 200 days back |
|---|---|---|
| with parallel workers (2) | 129 ms | 118 ms |
| without (`max_parallel_workers_per_gather = 0`) | 408 ms | |

**After.** Each of the three branches orders and limits its own rows before the merge, and
`work_item_versions_valid_from_idx` (migration 0018, 19 MB here) lets the versions' branch read
53 rows instead of 900,003.

| | first page | a page 200 days back |
|---|---|---|
| the query | 11 ms | 11 ms |
| `readActivity` whole, with its other reads | 17 to 19 ms | |

Limits inside the branches alone, without the index, changed nothing (124 ms): the versions
still have to be sorted.

What's left of the 11 ms is the `NOT EXISTS` that leaves out versions a change from here
produced: it hashes two JSON paths of every applied change (2,000 here). It grows with the
number of changes I applied, not with the items. If that ever shows, store the produced
revision in a column of `applied_changes`.

Several versions often share one `valid_from` (a sync stores a batch with one time). The index
is on the time alone and Postgres sorts each such group by key (an incremental sort), so a first
full sync's thousands of rows with one time are sorted together when a page lands on them.
