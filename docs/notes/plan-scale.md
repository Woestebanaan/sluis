# The Planning view at a million items

Measured 2026-11-19 for M20 (PLAN.md), after building it. The question: do the Planning view's reads
stay within the graph's (milestone 9), and does a chart of 2,000 rows scroll smoothly.

## Setup

- **Data:** the generator with dates (`packages/db/src/seed-scale.ts`; run then as `pnpm db:seed:scale`,
  `graph-scale.md`, Data): 1,000,002 items as in
  `graph-scale.md`. Six in ten epics and features and one in ten of the rest have dates of their own
  (116,947 items), within 200 days of today. All 800 sprints have dates, two weeks each, and half the
  stories, tasks and bugs are in one. So **548,155 items are planned**, more than half the table.
  27,209 blocking links join stories, features and bugs in twos and threes within a project.
- **Server:** PostgreSQL 17.12 on the dev machine, with production's memory settings
  (`shared_buffers` 128 MB, `work_mem` 4 MB, JIT off), warm cache.
- **Numbers:** the median of three calls after a warm-up call, of the function the route calls
  (`readTreeLevel`, `readCriticalPath`) from Node over a local connection: Postgres and the mapping to
  cards, no HTTP.

## The outline

| Read | Time | |
|---|---:|---|
| The graph's top level without filters, for comparison | 56 ms | 50 cards of 28,742 |
| Top level, every item, with spans | 110 ms | the spans cost about 55 ms for 50 cards |
| **Top level, only planned, with spans (the first look)** | **473 ms** | 50 cards of 21,607 |
| The same without spans | 404 ms | |
| Under the biggest epic, only planned, with spans | 276 ms | 50 cards of 64 |
| Under "Stories without a parent", only planned, with spans | 297 ms | 50 cards of 14,241 |
| Top level, planned in one project | 555 ms | 50 cards of 1,130 |
| Top level, planned and not done | 432 ms | 50 cards of 16,756 |

A filter that matches half the table costs what it costs on the graph: the tags' "No tags" (494,887
items) took 528 ms there (`tags.md`). The planned filter is that kind of filter, because sprints with
dates plan half the items. With fewer planned items it falls towards the unfiltered 56 ms.

**No index for the dates.** A partial index on items with a date of their own would cover a fifth of
the planned items; the rest come by their sprint, and Postgres reads the table for a filter this
wide either way. If the production data turns out to be mostly dated by the items themselves, a
partial index on `(id) WHERE start_date IS NOT NULL OR end_date IS NOT NULL` is the thing to try.

## The critical path

| Read | Time | Linked items |
|---|---:|---:|
| No filters | 688 ms | 14,659 |
| The same in working days | 687 ms | 14,659 |
| One project | 100 ms | 879 |
| Not done only | 391 ms | 4,343 |

The links drive the query (27,209 of them), each end checked against the filters by primary key;
the path itself (`criticalPath` in `packages/core`) takes a few milliseconds of that. A chain of
20,000 items in a row is in its unit tests.

## Scrolling

Playwright with tracing and video off, the tree route answered with one level of 2,000 dated rows
and 600 blocking links, a 1600 by 900 window, headless Chromium on the dev machine. The chart
scrolled its whole height in four seconds, then 6,000 px sideways:

| | Frames | Median | 95th | Longest |
|---|---:|---:|---:|---:|
| Down | 250 | 16.0 ms | 17.0 ms | 20.0 ms |
| Sideways | 250 | 16.0 ms | 16.0 ms | 17.0 ms |

33 rows are in the page at a time. No frame took two.
