# The graph at a million items

Measured 2026-11-10 for milestone 9, before building anything. The question: which queries can
serve a graph that loads one branch at a time, with filters, over a million work items, and what
they need from the database.

## Setup

- **Data:** the generator in `packages/db/src/seed-scale.ts`, run then as `pnpm db:seed:scale` on a
  Postgres server. That command went with the server in M27; `pnpm --filter @planner/desktop seed:scale
  --items N` runs the same generator on a data folder, always with boards and 250 drafts. 1,000,002 items: Jira 7,500
  epics, 225,001 stories, 149,998 sub-tasks and 117,501 bugs over 20 projects; Azure DevOps 2,000
  epics, 18,000 features, 200,001 user stories, 180,001 tasks and 100,000 bugs over 20 projects.
  Projects differ in size up to 15 times; parents are picked with a skew (the biggest Jira epic
  has 438 children); 70,145 Jira bugs and 59,775 Azure DevOps bugs have no parent; 11,855 items
  point at a parent that isn't stored; 1% are removed and half are done. The top level of the tree
  then has about 21,000 cards (9,500 epics and the items whose parent isn't stored) plus 7 groups.
  These numbers come from the generator's first version, which drew everything from one random
  seed in one connection (44 minutes). It now generates 8 projects at a time, each with its own
  seed, so the counts per kind are the same but which item sits where differs a little.
- **Size:** 1.2 GB of table, 2.4 GB with today's indexes (the full-text index alone is 297 MB).
- **Server:** PostgreSQL 17.11 on the dev machine (production runs 18.6), with production's
  memory settings: `shared_buffers` 128 MB, `work_mem` 4 MB, JIT off. The machine has 93 GB of RAM,
  so the operating system cached the whole table: **these are warm-cache numbers.**
- **Numbers:** the median of three runs after a first warm-up run, planning plus execution, from
  `EXPLAIN (ANALYZE, BUFFERS)`. That's time in Postgres only: no network, no JSON. Each page asks
  for 51 rows (50 cards and one to know there's more).

## Without filters

The order is today's `compareItems`: each tool's rank (Azure DevOps ranks compared as numbers,
Jira's LexoRank byte by byte, so `collate "C"`), items without a rank last, then priority, then
title. In SQL that is one expression, zero-padding numeric ranks so they sort as text.

| Query | Today's indexes | With tree-order indexes |
|---|---:|---:|
| Top level, first page | 2,130 ms | 9.4 ms |
| Top level, a page 1,000 epics in (cursor) | 1,175 ms | 8.6 ms |
| The groups and their sizes | 98 ms | 94 ms |
| Children of the biggest epic | 1.6 ms | 0.6 ms |
| Its next page (cursor) | 1.4 ms | 0.6 ms |
| "Bugs without a parent" (69,430), first page | 114 ms | 1.3 ms |
| The same, 30,000 in (cursor) | 115 ms | 1.0 ms |
| Number of children of 50 cards | 0.9 ms | 0.7 ms |
| Number of children of the 50 biggest parents | 13.9 ms | 2.7 ms |

The tree-order indexes: one on the order expression over all items, with `kind`, `parent_id` and
`status` included, and one on `parent_id` followed by the order. Each is about 140 MB at a million
items, most of it the title, which is the last tie-breaker.

## Search

Full-text search already has its GIN index. Each match's chain of parents is a recursive walk up
`parent_id`, at most four or five steps.

| Search | Matches | First 50 | With their parents |
|---|---:|---:|---:|
| `checkout` (very common) | 601,081 | 1.0 ms | 1.7 ms |
| `webhook` | 38,958 | 4.5 ms | |
| `coupon` | 36,601 | 3.3 ms | |
| `wd93591` (rarer) | 4,968 | 23 ms | 29 ms |
| An item's key, `K1-12` | 1 | 68 ms | |

Looking up an item by its key reads the whole table: `external_id` has no index.

## With filters

What the graph shows with a filter on: a branch lists only items that match or have a match below
them. The top level is the expensive part, since "below" is then the whole tree. I tried four ways,
on filters from 412 to 495,061 matches (single assignees, sets of assignees, a sprint, a project,
a kind, "open", one tool):

| Matches | A: up from the matches | A, hash joins off | A: down from the tops | B: up via a stored path | C: grouped by stored top |
|---:|---:|---:|---:|---:|---:|
| 412 | 10 ms | | 946 ms | 4.1 ms | 3.5 ms |
| 3,959 | 79 ms | 77 ms | 867 ms | 25 ms | |
| 11,394 | 1,375 ms | 236 ms | 87 ms | 78 ms | |
| 16,846 (one Azure DevOps project) | | | **4,914 ms** | 31 ms | 18 ms |
| 29,748 | 1,645 ms | 583 ms | 40 ms | 157 ms | |
| 99,990 | 2,484 ms | 1,701 ms | 22 ms | 379 ms | 187 ms |
| 215,329 (all bugs) | 2,678 ms | | 16 ms | | 155 ms |
| 247,830 | 3,652 ms | | 15 ms | | 187 ms |
| 490,792 (open items) | 5,479 ms | | 16 ms | 1,835 ms | 226 ms |
| 495,061 (all of Azure DevOps) | | | | | 163 ms |

- **A** needs nothing new: a recursive walk up `parent_id` from the matches, or for each top in
  order a recursive walk down until a match turns up. Up grows with the number of matches. Down is
  fast when matches are everywhere and very slow when they're all in one corner: for one Azure
  DevOps project it first proves that each of the 9,500 Jira epics has no match.
- **B** stores `path`, the ids of an item's stored ancestors with the top first, with a GIN index.
  Up becomes one read per match, wherever the matches are.
- **C** also stores `top_id`, the top-level card each item sits under: its top epic, the item
  itself when its parent isn't stored, or its group (`group:jira:bug`). The top level is then the
  matches grouped by `top_id`, one lookup per top that has a match, and a sort of at most a few
  thousand rows. It's the only one under 250 ms for every filter, with no switching between
  strategies.

A filtered **branch** with `path` (the biggest epic's children that match or have a match below,
with how many): 0.9 ms to 11.5 ms for all the filters above.

### Plans to avoid

Three times Postgres picked a plan that was hundreds of times slower than a reasonable one. The
queries have to be shaped so there's only one plan to pick:

- **Walking up recursively:** Postgres assumes each step finds ten times more rows than it does, so
  from about 10,000 matches it scans the whole table at every step (4 × 280 ms) instead of looking
  up a few thousand parents by id.
- **Joining the matched tops to the tree order:** it walked the order index and, for each of 16,000
  tops, scanned all 100,000 grouped matches: 88 seconds.
- **`(matches) or exists (match below)`:** it turned the `exists` into a hashed subplan that first
  finds every match below anything: 6 to 8 seconds for a single branch.

What works: the matches grouped by `top_id` in a `MATERIALIZED` CTE, joined to `work_items` by
primary key, then sorted and limited. That is query C:

```sql
with hits as materialized (
  select top_id, count(*) as matches from work_items w
  where w.status <> 'removed' and <filter> group by 1),
tops as materialized (
  select w.*, h.matches from hits h join work_items w on w.id = h.top_id)
select ... from tops order by <tree order> limit 51;   -- groups: hits where top_id like 'group:%'
```

## What this means for milestone 9

- **Store `path` and `top_id` on `work_items`,** written by the sync jobs (rule 4 allows it: they're
  part of the snapshot). An item's values change when an ancestor's parent changes, or when an
  ancestor is removed, so the sync recomputes the subtree of every item whose parent or status
  changed, and writes only rows whose values differ. Filling a million rows from nothing took 73 s
  here, once. Items in a loop of parents need a rule (today `buildTree` cuts the loop once).
- **"Hide done" with a filter** also needs "something above is done", which `path` alone can't say
  without a lookup per ancestor. Measure a stored flag next to `path` while building.
- **Indexes:** the order expression in one place (a generated `rank_key` column or an immutable
  function); `parent_id` plus the order for branches; the order over top-level cards only (a
  partial index where `top_id = id`, which is small); GIN on `path`; `top_id`; `external_id`.
- **Show drafts:** `path` and `top_id` describe synced data. Open drafts are few, so the api
  applies their parent changes and new items to each page it returns.
- **Memory:** a million items is about 2.5 GB of table and indexes, and the database pod's limit was
  1 GiB. Warm-cache numbers won't hold there. Raise the database's memory (limit and
  `shared_buffers`) before the data gets that big; that is a chart value
  (`database.cluster.resources`, and `database.cluster.parameters` since milestone 9: 4 GiB, 1 GB).
- **Targets:** the milestone's targets (top level under 1 s, a branch under 300 ms, search under
  500 ms, a filtered top level under 1 s, at the api) leave room: the database's share measured
  here is 9 ms, under 2 ms, under 30 ms and at most 226 ms.

## Built (milestone 9)

What went in differs from the plan above in a few places, all measured on the same million
items (generator v2, 491,462 open):

- **The tree is kept by triggers, not by the sync's code.** Migration 0009 adds `tree_parent`
  (the card's parent in the graph: a stored live parent, a group, or null at the top), `path`,
  `top_id`, `done_above` (something above is done, for "Hide done" with filters; dropped by
  migration 0045 on 2026-12-23, long after "Hide done" went) and a generated
  `rank_key`. Statement-level triggers on `work_items` call `work_items_tree_refresh` for the
  items whose parent, kind or tool changed, that were removed or came back, new ones, and the children of deleted ones,
  with their subtrees, top down from a stored parent's own path. So every writer keeps the tree:
  a sync, the re-sync after an apply, the seeds and the tests. A loop of parents is cut at the
  item with the lowest id in it (buildTree cuts at the first in backlog order). The first fill on
  a million items took 2 minutes with the new indexes; the generator's 200,000 items took 87 s
  with the triggers against 77 s without.
- **One index serves every unfiltered level:** `(tree_parent, the order, status, type)` where the
  item isn't removed, 311 MB. Postgres only walks it in order when the level is fixed, and it
  doesn't count `tree_parent IS NULL` as fixed, so the top level orders by `tree_parent` too
  (56 ms to 0.3 ms). No separate `top_id` index was needed; the path index is 23 MB, the key
  index 58 MB.
- **Counting each card's children with matches** has to be one path-index lookup per card. Left
  to itself, Postgres scanned every match once per card (1.4 s), or combined the lookup with the
  status index for every card (0.6 s); a subquery behind `OFFSET 0` keeps it to the path index.
  Counting them for all tops in the grouping instead sorted every match (1.3 s).
- **Search ranks the first 1,000 word matches**, after an item's own key. Ranking all 600,000
  matches of a common word took 0.7 s; this takes 13 ms.

At the api, over HTTP on this machine (median of three after a warm-up; `POST /api/tree/levels`
unless it says otherwise):

| Request | Time | Size |
|---|---:|---:|
| Top level, first page | 13 ms | 32 KB |
| Top level, next page | 5 ms | 31 KB |
| The first page's 25 cards' children, in one request (520 cards) | 18 ms | 336 KB |
| The biggest epic's children, and its next page | 6 ms, 5 ms | 32 KB |
| "Bugs without a parent" (69,768), first page | 14 ms | 30 KB |
| "Hide done", top level | 13 ms | 32 KB |
| Filtered top level: one assignee / one project / all bugs | 20 / 247 / 212 ms | 30 KB |
| Filtered top level: open items / all of Azure DevOps / the word "checkout" | 288 / 462 / 697 ms | 32 KB |
| A filtered branch, any of these filters | 4–5 ms | |
| `POST /api/tree/reveal`: a deep item (4 levels) / a bug 69,666 cards into its group | 131 / 254 ms | 56–65 KB |
| A search for "checkout" with each match's place / for a key (a route of its own then, `POST /api/tree/search`, since removed) | 13 / 3 ms | 6 KB |

The milestone's targets (top level under 1 s, a branch under 300 ms, search under 500 ms, a
filtered top level under 1 s) hold for all of them. Still warm-cache numbers: the chart now gives
the database 4 GiB and 1 GB of shared buffers for this. An `around:` filter first walks the
links near its item over every stored edge, about 1–1.5 s at this size, before the level itself.

## Exceptions and conditions (M21 and M22), 2026-11-23

Measured for the exceptions clause (`also`) and the `where` tree, on the same million items
(seeded again that day, with `--boards`), PostgreSQL 17.12 on the dev machine with 1 GB of
`shared_buffers`, 64 MB of `work_mem` and JIT off. These are calls of the functions behind the
routes (`readTreeLevel`, `revealInTree`, `readList`, `readBoard`) in one process against that
server, the median of three after a warm-up: without the HTTP round trip the table above has, so
compare them with each other, not with it.

**Exceptions.** Each filter alone, and with 100 items and 100 parents excepted (99 parents of 5
to 60 children and the biggest epic, 442 children):

| Filter | Graph top level | with exceptions | A branch | the excepted epic's level | List, first page | with exceptions | Board, first look | with exceptions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| One assignee | 17 ms | 24 ms | 2 ms | 5 ms | 6 ms | 11 ms | 33 ms | 161 ms |
| One project | 55 | 56 | 6 | 4 | 33 | 42 | 46 | 169 |
| All bugs | 344 | 365 | 4 | 5 | 260 | 316 | 287 | 426 |
| Open items | 372 | 397 | 5 | 4 | 11 | 120 | 296 | 464 |
| All of Azure DevOps | 468 | 366 | 1 | 3 | 258 | 322 | 311 | 489 |
| The word "checkout" | 694 | 710 | 6 | 4 | 582 | 603 | 650 | 794 |
| One tag | 14 | 21 | 3 | 4 | 5 | 11 | 57 | 158 |

The budgets of M9, M11 and M12 hold with exceptions: a filtered top level under a second, a
branch under 300 ms, the list's and the board's first look under a second. The exceptions are a
plain `or` beside the filters inside the materialized matches (`filtersOf`); Postgres answers the
two lookups by index (the primary key for `ids`, `work_items_tree_idx` for `childrenOf`), so the
branches of their own that were planned weren't needed. A level whose parent is in `childrenOf`
is read as a level without filters: "Bugs without a parent" (69,768 members) with all of them
excepted gives its first page in 12 ms, and the top level with that group excepted takes 80 ms.

**A reveal under filters was slow before, and still is.** Opening the graph at an item two or
more levels down:

| Filter | A match, no exceptions | the same, with 100 and 100 exceptions | An excepted item | Without filters |
|---|---:|---:|---:|---:|
| One assignee | 172 ms | 200 ms | 41 ms | 93 ms |
| One project | 99 | 114 | 120 | 29 |
| All bugs | 842 | 892 | 730 | 74 |
| Open items | 721 | 744 | 761 | 20 |
| The word "checkout" | 1,679 | 1,717 | 1,397 | 80 |

M9's 500 ms for a reveal was measured without filters. With a broad filter it takes two to three
times the filtered top level, since the top level's matches are grouped once for the page and
once more for the card's place in it. Exceptions add about 5%. It matters more now that opening
a hidden item reveals it as an exception; `docs/refactor-backlog.md` has the fix that wasn't made.

**Conditions (`where`).** The shapes the plan named, alone:

| Where | Graph top level | A branch | List, first page | Board, first look |
|---|---:|---:|---:|---:|
| `assignee = A or tag = T` | 23 ms | 2 ms | 11 ms | 58 ms |
| `not kind in (bug)` | 399 | 7 | 274 | 338 |
| `not assignee = A` | 413 | 5 | 281 | 349 |
| `(assignee = A or tag = T) and not kind in (bug)` | 22 | 4 | 11 | 58 |
| `project = K1 and (tag = T or assignee is empty)` | 30 | 10 | 22 | 28 |
| `text ~ "checkout" or tag = T` | 689 | 6 | 609 | 668 |
| `not (assignee = A or tag = T)` | 406 | 6 | 279 | 338 |

All within the same budgets. An `or` between two fields with an index is as fast as either
alone; a `not` matches most of the table and costs what "open items" costs; an `or` with the
words costs what the words cost.

## Reproducing

The numbers above were measured on Postgres 17 in a container, which is gone since 2026-12-08
(`PLAN.md` M27): sluis runs on PGlite only. The same generator fills a data folder now, on
PGlite's one connection, so it takes longer:

```bash
pnpm --filter @planner/desktop seed:scale --items 1000000   # sluis stopped; SLUIS_DATA_DIR picks the folder
```

It only deletes items it generated itself unless you pass `--replace`.
