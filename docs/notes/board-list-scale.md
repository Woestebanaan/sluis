# The board and the list at a million items

Measured 2026-11-11 for milestones 11 and 12. The question: which queries can serve a board that
loads one cell at a time and a list that sorts and groups in Postgres, over a million work items,
and what they need from the database.

## Setup

- **Data:** the million items of `docs/notes/graph-scale.md` (1,000,002 items over 40 projects),
  with boards from `pnpm db:seed:scale --boards-only --raw-bytes 2000 --drafts 50`, the generator as it
  was run then (`graph-scale.md`, Data; `seedScaleBoards` in `packages/db/src/seed-scale.ts`, with 2,000
  bytes of raw response an item and 50 drafts of each kind): 83 boards (one per Jira project and a
  second "program" board on the three biggest; a Stories board with lanes and a split Resolved
  column, a Features board and an Epics board per Azure DevOps project), 954,328 placements,
  806,946 items with a card and 183,206 on no board (Azure DevOps tasks, and 1% of Jira items in
  a status no column shows); 0.2% of Azure DevOps cards sit in a column their board no longer has.
  Every raw response is padded to about 2 KB, so reading them costs what real ones do. 250 open
  drafts: 50 each of field changes, moves, ranks, new items and deletes.
- **Server:** PostgreSQL 17.11 on the dev machine (production runs 18.6) with production's memory
  settings since milestone 9: `shared_buffers` 1 GB, `effective_cache_size` 3 GB, `work_mem` 4 MB,
  `maintenance_work_mem` 256 MB, JIT off. 93 GB of RAM: **warm-cache numbers.**
- **Numbers:** queries alone are the median of three runs after a warm-up, from `EXPLAIN
  (ANALYZE, BUFFERS)`. "At the api" is the same, over HTTP to the api on this machine, JSON
  included (`board-times.mjs` and `list-times.mjs` in the session's scratchpad, as for M9).

## Each item's card, stored

The board needs, for every item, the one card buildBoard gives it: its first placement by board
(source, name, id). Every placement of an item that matches a view counts, so that choice doesn't
depend on filters, and it can be stored. Migration 0010 adds `board_id`, `board_column` and
`board_lane` to `work_items` (0011 dropped `board_lane` with the tools' swimlanes), kept by statement-level triggers on `placements` and on board
renames, and `work_items_card_idx` on `(board_id, board_column, card order)`. A cell is then the
union of a few ranges of one index, one per (board, native column) that lands in it.

Joining matches to `placements` instead is the plan shape milestone 9 had to avoid: Postgres can't
combine a filter's index with the cell's order across two tables.

## The board

| Query (no filters unless said) | Time |
|---|---:|
| Cards per (board, native column), from the card index alone | 83 ms |
| Items on no board, without an index | 211 ms |
| The same, with `work_items_unplaced_idx` (1.3 MB) | 10 ms |
| Totals, one assignee | 2.4 ms |
| Totals, open items | 227 ms |
| Totals, the word `checkout` (594,922 matches) | 494 ms |
| Totals, all bugs | 198 ms |
| A "To do" cell over all 103 (board, column) ranges, first page | 14 ms |
| The same, a later page | 15 ms |
| "In progress", 123 ranges | 16 ms |
| "To do", one rare assignee (205 items) | 39 ms |
| "To do", one sprint | 45 ms |
| "To do", a rare word | 92 ms |
| "Done", updated in the last 7 days | 41 ms |
| Lanes by assignee (2,992), first page | 256 ms |
| Lanes by parent (121,101), first page, labels joined before paging | 1,175 ms |
| The same, ordered by the parent's id, labels for the page only | 753 ms |
| The same, with `work_items_card_parent_idx` | 141 ms |
| The same, filtered to mapped columns (needs the board columns in the index) | 637 → 181 ms |
| Cells by priority, project or native lane, all at once | ~300 ms |

A cell walks each of its ranges in card order and stops at a page; Postgres chooses, per range,
between walking it and collecting a filter's matches first, and chose well in every case above,
so the board doesn't pick a shape itself.

### Plans to avoid

- **A range a lane has no cards in.** Lanes by project read every board's range for the column,
  and each range for another project was walked to its end looking for a match: 1.6 s for the
  first look. A cell now reads only the (board, column) ranges its lane has cards in: the lane
  query counts them, and the cursor carries them.
- **`status IN ('todo','in_progress','done')`.** It means "not removed", but the card index can't
  answer it, so every count read the table: 268 ms instead of 83 ms. Without other filters the
  board and the list write `status <> 'removed'`, which the partial indexes hold.
- **Labels before paging.** Lanes by parent sort by label ("SHOP-14 Title"); joining 121,000
  parents for their labels before taking 50 cost 1.2 s. A parent's id orders exactly as its label
  does (the label starts with the key, the id ends with it), so lanes page by id and only the
  page's labels are read.

## The list

| Query, first page of 100 (no filters unless said) | Time |
|---|---:|
| Most recently changed (`work_items_updated_idx`) | 0.9 ms |
| By title, no index | 352 ms |
| By title, `work_items_title_sort_idx` (70 MB) | 1.1 ms |
| By created, no index | 270 ms |
| By priority, status, points or kind, no index | 277–281 ms |
| By assignee (joins people), no index | 341 ms |
| By id in natural order (`SHOP-14`, `#1207`), no index | 326 ms |
| Grouped by parent (229,285 groups), no index | 779 ms |
| The same, `work_items_parent_updated_idx` (37 MB) | 190 ms |
| Counting the `checkout` matches | 553 ms |
| The first 101 `checkout` matches, newest first | 2.2 ms |

Sorting and grouping happen over every match; rows page by keyset (the last row's sort keys, as
the text Postgres gives them, so timestamps keep their microseconds); groups page by offset, since
their aggregate has to be counted anyway.

### Plans to avoid

- **A constant first sort key.** Any single word counted as a possible key, so a word search
  sorted by `(lower(external_id) = 'checkout') DESC` first, and Postgres couldn't walk the
  date index: 665 ms a page. A key now has to look like one (`SHOP-14`, `1207`); a page of a broad
  search takes 8 ms.
- **Wide rows through a top-N sort.** A sort without an index sorts a million rows; carrying every
  column through it cost 430–560 ms. The list sorts ids and keys alone, then reads the page's 100
  rows by id: 280–330 ms.
- **Counting on every page.** The count is only needed for the first look; later pages carry it in
  the cursor, along with the order chosen (by relevance, or newest first when more than 20,000
  match).

## Writing

| | Time |
|---|---:|
| Migration 0010 on a million items: card columns filled, eight indexes built | 47 s |
| Generating 954,328 placements through the triggers | 42 s |
| `placements.rebuild`, as it was (delete and insert every placement) | not measured: it would also rewrite every item's card |
| The same, writing only what changed: read every raw value / write | 7.7 s / 10.5 s, 86 MB of WAL with nothing changed |
| …with unchanged rows skipped before the upsert (no row locks) | 7.5 s / 8.1 s, 1.5 MB of WAL |
| …with the new rows sent as arrays, 20,000 a statement | 7.4 s / 4.2 s |

A rebuild runs after every sync that changed something. At a million items it takes about 12 s and
writes only the placements that moved. Reading every raw value is now most of it; reading only the
items synced since the last rebuild would cut that, but the rebuild queue keeps one job, so the ids
can't travel in the job. Left for later.

## Index sizes at a million items

| Index | Size |
|---|---:|
| `work_items_card_idx` | 112 MB |
| `work_items_title_sort_idx` | 82 MB |
| `work_items_parent_updated_idx` | 37 MB |
| `work_items_created_idx` | 33 MB |
| `work_items_card_assignee_idx` | 25 MB |
| `work_items_card_parent_idx` | 15 MB |
| `placements_board_idx` | 7 MB |
| `work_items_unplaced_idx` | 6 MB |

About 320 MB together, on top of milestone 9's 2.5 GB.

## Built (milestones 11 and 12)

At the api over HTTP, median of three after a warm-up.

**Board**

| Request | Time |
|---|---:|
| First look, no filters | 73 ms |
| First look, no filters, 250 open drafts | 440 ms |
| First look, one project (its own columns) | 65 ms |
| First look, one assignee / one sprint / one Azure DevOps project | 22 / 10 / 37 ms |
| First look, the word `checkout` / open items / all bugs | 603 / 242 / 222 ms |
| A cell's next page | 6–32 ms (236 ms with 250 drafts) |
| Lanes by assignee, first look / next lanes | 317 / 230 ms |
| Lanes by parent, first look / next lanes | 302 / 262 ms |
| Lanes by assignee or parent, all bugs: first look / next lanes | 690–723 / 463–473 ms |
| Lanes by project, by priority, by mapped lane | 709 / 370 / 670 ms |
| "Show more" in a lane's cell | 6–75 ms (201 ms by mapped lane) |

**List**

| Request | First page | Next |
|---|---:|---:|
| Most recently changed, by title, by created | 24–25 ms | 5–6 ms |
| By priority, assignee, id, points or state, no filters | 279–325 ms | 281–403 ms |
| One assignee, any sort | 5–6 ms | 9–11 ms |
| All bugs, by title / by assignee | 213 / 247 ms | 6 / 254 ms |
| Open items, by title / by assignee | 13 / 278 ms | 6 / 305 ms |
| The word `checkout` (594,922 matches), newest first / by title | 518 / 514 ms | 6 / 6 ms |
| The word `checkout`, by assignee | 620 ms | 624 ms |
| A rare word (6,902 matches), by relevance | 34 ms | 60 ms |
| 250 open drafts, by title / by assignee | 194 / 472 ms | 172 / 528 ms |
| Grouped by kind, status, assignee, sprint, project or state (also all bugs) | 229–297 ms | groups 209–242 ms, rows 4–32 ms |
| Grouped by parent (229,285 groups) / the same, all bugs | 154 / 529 ms | groups 150 / 514 ms |

The first page counts its matches beside its rows rather than before them: a broad search's count
alone takes 553 ms.

### Against "Done when"

Every first look and first page is under a second, filtered or not, with drafts or not (the slowest
is 847 ms, lanes by project for all bugs). Every cell's and group's next rows are under 300 ms. Not
every next page is:

- **Sorts without an index, without filters,** take 281–403 ms a page: priority, assignee, id,
  points and state each sort a million rows per page. An index each (25–80 MB) would make them
  instant; title and created have one, as the sorts used most.
- **Sorting by assignee with a broad filter or drafts:** 528–624 ms a page.
- **Lane and group pages with a filter** take 460–515 ms (lanes by assignee or parent, groups by
  parent, all bugs): the filter needs the table, so an index alone can't count them.

The `around` filter still finds its neighbourhood on every request (1–1.5 s at a million items, as
milestone 9 noted), so a board or list around an item stays that slow.

## Exceptions and conditions (M21 and M22), 2026-11-23

The list's first page and the board's first look with exceptions (`also`) and with a `where`,
on the million items, are in `docs/notes/graph-scale.md` under the same heading: the board's
first look goes from 33 to 161 ms for one assignee with 100 items and 100 parents excepted and
stays under 800 ms for every filter there; the list's first page stays under 610 ms. Both read
the exceptions and the conditions through `filtersOf`, as the graph does.

## The board's stacks (2026-11-26)

With `stacks: true` each cell page also reads its cards' parents (by primary key) and counts the
cell's cards under each (`parentsOf`, on `work_items_card_parent_idx`: tree parent, board, column).
With filters, two more queries: which of those parents pass the filters themselves, and how many
of each one's cards in the column the filters hide ("Show 3 that don't match").
Measured on a fresh million (the same generator, as `pnpm db:seed:scale --boards --raw-bytes 2000 --drafts 50` then: 806,931
cards, 83 boards, 250 drafts), PostgreSQL 17.12 with the settings above, at the db functions
(`readBoard`, `readBoardPages`), median of three after a warm-up. The biggest cell (To do, no lanes)
holds 393,346 cards; its 10th page names 19 parents, the biggest with 304 cards there.

| View | First look, without / with stacks | A cell's 2nd and 10th page, without / with |
|---|---:|---:|
| No lanes | 64 / 69 ms | 13, 12 / 15, 15 ms |
| No lanes, stories only (no parent passes) | 242 / 253 ms | 9, 9 / 12, 13 ms |
| No lanes, epics and stories (page 10: 23 parents, 122 cards hidden) | 262 / 265 ms | 14, 13 / 17, 18 ms |
| No lanes, 250 drafts shown | 430 / 427 ms | 206, 195 / 194, 190 ms |
| Lanes by assignee | 302 / 309 ms | 16, 16 / 16, 17 ms |

An earlier run the same day, before the filter checks and with a colder cache, had the first look
without lanes at 153 / 188 ms and its pages at 20, 31 / 35, 60 ms. First looks vary by more than
stacks add, run to run. A page gains up to about 30 ms, well within milestone 11's 300 ms.

### With items on no board and the stacks as a tree (2026-11-26)

With stacks, items on no board come in (183,221 of the million: tasks, features, epics), each in
the first column of its status, read from `work_items_loose_card_idx` (migration 0021: status, then
card order, for items on no board; it took under a second to build on the million). Each page then
names what's above its cards, up from each one's highest ancestor that passes the filters, and
counts the cell's cards below each with one lookup in `work_items_path_idx` (`path @> ARRAY[id]`),
as the graph counts; the page's own cards are counted too, so a card with cards below it heads a
stack. The same database and method as above:

| View | First look, without / with stacks | A cell's 2nd and 10th page, without / with |
|---|---:|---:|
| No lanes (To do: 393,346 cards, 498,561 with items on no board) | 65 / 69 ms | 14, 13 / 18, 18 ms |
| No lanes, stories only | 251 / 273 ms | 9, 10 / 15, 14 ms |
| No lanes, epics and stories (page 10: 38 named, 146 hidden) | 267 / 286 ms | 14, 14 / 21, 23 ms |
| No lanes, 250 drafts shown | 414 / 389 ms | 192, 186 / 201, 202 ms |
| Lanes by assignee | 297 / 557 ms | 14, 13 / 30, 29 ms |

Lanes by assignee pay most: every lane now counts its items on no board too. All within milestone
11's budgets (a first look under a second, a page under 300 ms).

## The index by parent (2026-12-23)

`work_items_card_parent_idx` (tree parent, board, column; only cards) was made for the board's
lanes by parent, which were taken out on 2026-11-26. The question was whether it could go. It
can't: the board still uses it, for two other things.

Measured on the desktop app's database (PGlite 0.5.15, its own settings) with 100,005 generated
items (`pnpm --filter @planner/desktop seed:scale --items 100000`: 80,732 cards on 83 boards,
18,293 items on no board, 250 open drafts), on a shared machine with 4 cores. 276 calls of
`readBoard`, `readBoardPages` and `revealOnBoard` (15 sets of filters, each without lanes, by
assignee and by priority, without and with stacks, with a next page and a Go to) and four of the
list and the graph, which send 3,337 different statements. Each was explained with the index,
after `DROP INDEX`, and with the index made again; the 93 whose plan used it, all the board's,
were run with `EXPLAIN (ANALYZE, BUFFERS)`, the median
of five after a warm-up. The index is 2.2 MB there, the smallest of the cards' three
(`work_items_card_assignee_idx` 5.7 MB, `work_items_card_idx` 15.8 MB).

| Statement | With | Without | The plan without it |
|---|---:|---:|---|
| Cards per (board, column), no filter: the first look's totals | 54.5 ms | 61.5 ms | index-only scan of `work_items_card_assignee_idx` |
| The same, one tool's items (Jira; Azure DevOps), with drafts shown | 75.6; 57.9 ms | 285.6; 261.0 ms | a scan of the whole table |
| The same by priority, one tool's items | 80.3; 58.0 ms | 316.5; 382.2 ms | a scan of the whole table |
| The same, updated in the last 7 days | 19.9 ms | 27.6 ms | `work_items_card_assignee_idx` |
| The same, one project | 14.5 ms | 15.3 ms | the project's index alone |
| Lanes by assignee, updated in the last 7 days | 29.8 ms | 43.6 ms | `work_items_card_assignee_idx` |
| Lanes by assignee, one tool's items | 82.2 ms | 86.6 ms | `work_items_card_idx` |
| The stacks' hidden children of a page's parents (`ancestorsOf`), 81 statements | 20.0 ms together, 2.0 ms at most | 25.6 ms together, 2.2 ms at most | `work_items_tree_idx`, with `work_items_card_idx` in a few |

- **As the smallest index that holds exactly the cards.** A count over the cards reads it
  alone, and a count under a filter joins it to the filter's index (a `BitmapAnd`) to leave out
  what has no card. Without it the planner takes the next smallest where that's still cheaper,
  and for a filter that half the items pass it reads the whole table instead: four to six times
  as long, each of five runs.
- **For what the stacks need by parent.** The children the filters hide are read by tree parent
  and then by the cell's boards and columns, which is this index's order. Without it they come
  from `work_items_tree_idx`: under a millisecond more.

A whole call varied more from run to run than the index changes it (the two runs with the index
differ by 14% at the median; all the calls took 101.2 s with it, 101.2 s without and 107.2 s with
it again), so the statements' own times are what to read. It stays; its comment in
`packages/db/src/schema.ts` says what for.
