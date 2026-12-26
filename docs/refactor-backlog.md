# Refactor backlog

Known slow or tangled spots that are still open, each with why it was left. The first are from the
audit of 2026-11-14; later ones say when they were added. Each says where to start and what would
prove it. Take one at a time, and delete its
entry when it's done.

## Performance

- **Each view as its own download.** Tried: `React.lazy` for the graph, board and list in
  `apps/web/src/routes/_site/views.$type.tsx` turns one 481 kB chunk into 57 kB (list), 154 kB
  (board) and 262 kB (graph). Reverted, because the details sidebar then shows before the graph
  does, and "Change" on a parent pressed in that moment finds no options
  (`e2e/editing.spec.ts`, "drafts changing and removing a parent from the details"). The details'
  graph part has to wait for the graph first. The service worker that precached every chunk went
  in M27; the desktop app serves them from this machine.
- **A change from the app refetches every view twice.** Measured on 2026-11-15: one comment from
  the details gave two each of `POST /api/list`, `GET /api/items/:id` and `GET /api/drafts`
  (and of `/api/list/count`, since removed with the menu's Mine). One round is `refresh` in `apps/web/src/lib/changes.tsx`, the other the
  `drafts.changed` event in `lib/live-updates.ts`; whichever comes second cancels the first and
  asks again. Not fixed: letting the second join a request already under way
  (`cancelRefetch: false`) can show old data when that request started before the change was
  stored, and skipping the event for a moment loses another tab's change. A clean fix needs the
  event to say which change it is about, so the tab that made it can ignore it.
- **The tools sync one after the other.** `syncProjects` in `apps/worker/src/jobs.ts`, the loop
  `syncPoll` and `syncFull` share, could run the readers together. No gain while one tool is connected, and tools storing at
  once all match people by email in `people`, which would need a look first.
- **An apply reads the item's discussion twice** (`applier.ts`, the conflict check and then the
  writer's own read), and all boards up to three times. Left: it's one request and two small
  queries a click, in the apply path and the writers, where a change needs the most care.
- **Placements are rebuilt for every item after any poll** (`rebuildPlacements`), though
  `placementsForItem` exists for one item. Left: the placements queue holds one waiting job, so
  the changed ids can't ride on it, and doing it inside the poll changes the order of what
  follows a sync (reconcile, embeddings, the announcement). Measure a rebuild on the real data
  first (the job logs its counts, not its time). In the desktop app the cost is everyone's, not only the job's: one connection, so at a million items every page waits its turn for the 25 s this takes, and each rebuild grows the folder (`docs/notes/desktop.md`).
- **A reveal under a broad filter groups the top level's matches twice.** Measured on 2026-11-23
  at a million items (`docs/notes/graph-scale.md`, "Exceptions and conditions"): opening the graph
  at an item takes 842 ms with "all bugs" on and 1.7 s with a word, against 74 and 80 ms without
  filters, because `levelsDownTo` in `packages/db/src/graph.ts` asks `positionOf` for the card's
  place (one pass over the matches) and then `filteredLevel` for its page (another). One query
  could count the cards before the key beside the page it already reads (a third part of the
  `UNION ALL` in `filteredLevel`). Left: it was there before exceptions, which add about 5%, and
  on a real project the top level is a few hundred cards. It would show first as a slow "Showing
  it anyway" on a big database.
- **What's left of the Activity query** is the `NOT EXISTS` over two JSON paths of every applied
  change (`docs/notes/activity-scale.md`). A column for the revision a change produced would
  replace it, if it ever shows.

- **`blocked`, `blocking`, `start` and `end` in a query aren't measured on a big database**
  (added 2026-12-05, `blockedFilter`, `blockingFilter` and `spanDay` in `packages/db/src/query.ts`).
  The first two are an `IN` over the "blocks" links of `relations` and `local_links` joined to the
  item at the other end; the dates are a `CASE` over the item's own two columns with a look at its
  sprint when it has neither, which no index helps. Right on the sample data, and fast there.
  Where to start: `pnpm --filter @planner/desktop seed:scale` (sluis stopped), then `EXPLAIN ANALYZE` of a list view
  with `blocked = yes` and one with `end < 2026-12-05`, against the budgets the views have on a
  million items (PLAN.md section 19: a first look under a second). If the dates are slow, an
  expression index on the item's own end date covers the usual case.

- **CI's slowest job is one test file** (added 2026-12-11): `packages/db/src/board.test.ts`, "the
  board at a few thousand items", whose tests page every cell of 3,000 items and take 8 to 14 s
  each on the Mac (51 s for the file, 197 s on the runner). Vitest runs one file's tests one after
  the other, so the database's unit tests take as long as this file, and CI as long as them. It's
  the queries' work, not the database's setup, which `test-support.ts` already copies. Where to
  start: split the scale tests into files of their own, each seeding its own 3,000 items, so
  vitest runs them side by side; or page fewer of the combinations, if fewer prove as much.

- **A press of a field's agent that reads nothing still takes two model calls** (M30, `apps/agent/src/field.ts`; seen 2026-12-12). llama.cpp takes tools or an answer's form, not both (`docs/notes/llama-settings.md`), so the reading is a call with tools and the answer a call without. When the model reads nothing, the first call's text ("I have what I need") is thrown away: about 2 s of a 6.5 s press. Two ways out, neither tried: a field whose task needs no other item (Type, Priority from the description) skips the reading by its kind or by a switch in its memory; or the first call offers a tool `answer` with the form as its arguments, which the model can call instead of reading.

## Simpler

- **Three spots still go by the tool where a tool has several connections** (M40, left
  2026-12-26). (1) Whether a project has a Feature level is asked by tool and project key
  (`HierarchyOptions.hasFeatures(system, project)` in `packages/core/src/tree.ts`, answered by
  `hierarchyOptions` in `apps/web/src/lib/editing.ts`, the graph and
  `packages/core/src/field-suggestions.ts`): two
  connections with a project of one key, one with Features and one without, get the answer
  of the first. It needs the item's connection in the question. (2) A board and a sprint
  don't show which connection they're of, so two boards of one name in two sites look the
  same in the board's picker. (3) Duplicate detection's "within a tool" and "between tools"
  count a pair in two connections of one tool as within that tool (`pairScope` in
  `packages/core/src/candidates.ts`; two projects of one key in two connections do count as
  two projects), though its link is kept in this app as a pair between tools is.

- **Leave alone**: `sendWrite` is nearly the same in both writers, but sharing it would put write
  code in a third file, against hard rule 2.

- **Leave alone**: the index `work_items_card_parent_idx` (`packages/db/src/schema.ts`) was made
  for the board's lanes by parent, taken out on 2026-11-26, but the board's counts and its stacks
  read it: without it a count of one tool's cards takes four to six times as long (measured
  2026-12-23: `docs/notes/board-list-scale.md`, "The index by parent").
