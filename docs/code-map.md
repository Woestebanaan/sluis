# Code map

Where each feature lives, and the path a request takes. Every source file starts with a comment
that says what it owns, so once you have the file, read its first lines. Keep this map current
when a file moves or a feature gets a new home.

## The pieces

```
window (apps/desktop/shell, or a browser with the run's key)
   │
   └──► apps/desktop :8780, one process on 127.0.0.1, behind the key made at each start
           ├── apps/web's build                       React, TanStack Router and Query
           ├── apps/api  public    /api/*             queries, drafts, apply. Only the app's own window
           ├── /agent/* passed on ──► apps/agent :8790  the chat model with packages/tools; no tokens;
           │                                           a process of its own, started beside it
           ├── apps/api  :8781 internal  /internal/*   reads and drafts, for the agent only
           └── apps/worker's jobs on pg-boss            read Jira and Azure DevOps, write the snapshot

PGlite        in the data folder: snapshot tables (the jobs only), drafts and app data (api), the
              job queue, and what the settings page holds: the connections, the models, the
              tokens sealed with the folder's two keys
```

`pnpm dev` (`scripts/dev.mjs`) is the same backend under watch, on `.sluis-dev`, with Vite in front
on :5173 passing on the key.

Who may import what is enforced by `.dependency-cruiser.cjs` (part of `pnpm lint`):

- `packages/core` imports nothing of ours and no Node built-ins. Everyone imports it.
- `apps/web` imports only `packages/core`.
- `apps/agent` and `packages/tools` never reach `packages/db` or `packages/connectors`, nor `packages/settings`,
  where `settings.json`'s store is.
- The writers (`packages/connectors/src/*/writer.ts`) are imported only from `apps/api/src/apply/`.
- `apps/api/src/internal.ts` never reaches `apps/api/src/apply/` or the connectors.
- `apps/worker` never reaches `apps/api/src/apply/` or a writer: nothing writes in the background,
  also where the jobs run in the api's process (the desktop app).
- `apps/desktop` imports `apps/api/src/apply/` only from `desktop.ts`, where the public port is put
  together; it reaches none of the agent's code, and nothing imports it.

`knip.json` (also part of `pnpm lint`) fails on a file, an export or a dependency nothing uses. An
export kept for a later step says so with `@public`.

## What happens when

**A sync** (`apps/worker`). `worker.ts` registers the jobs on the queue it's handed (`startWorker`, which the desktop app calls); `jobs.ts` runs them. Which tools there
are to read comes from the settings page when the job starts (`live.ts`), and so does the mapping:
a tool that has no part of it yet is looked in first, and its part filled in. A job asks a reader
(`packages/connectors/src/{jira,azure-devops}/reader.ts`, mapped by `map.ts`) for items, and
`packages/db/src/sync.ts` writes them: the only writer of `work_items`, `relations` and
`work_item_versions`. After a sync: `placements` (where cards sit on boards), `reconcile`
(`packages/core/src/drafts/reconcile.ts`, open drafts against the new snapshot), embeddings when
duplicate detection is on, and notifications (`notify.ts`).

**A view loads** (`apps/web` → `POST /api/...` in `apps/api/src/app.ts`). Each view has a paged
reader in `packages/db` and its shapes in `packages/core`:

| View | Web | Route | Database | Shapes |
|---|---|---|---|---|
| Graph | `components/work-item-graph/` | `/api/tree/*` | `graph.ts` | `tree.ts`, `tree-pages.ts` |
| Board | `components/board/` | `/api/board`, `/api/board/pages`, `/api/board/reveal` (Go to the selected item: `revealOnBoard`) | `board.ts` | `board.ts`, `board-pages.ts` |
| List | `components/list/` (`list-view.tsx`, `use-list.ts`, `list-cells.tsx`) | `/api/list`, `/api/list/pages` | `list.ts` | `list-pages.ts` |
| Planning | `components/plan/` (`plan-view.tsx`, `plan-switches.tsx`, `time-scale.ts`, `plan-layout.ts`), with the graph's `use-tree-pages.ts` and `loaded-tree.ts` | `/api/tree/*` with `spans`, `/api/plan/critical-path` | `graph.ts`, `plan.ts` | `tree-pages.ts`, `plan.ts`, `dates.ts` |
| Details | `components/item-details.tsx` and `item-*.tsx` | `/api/items/:id` | `items.ts` | `schemas.ts` |
| Activity | `components/activity-*.tsx`; the search is the activity page's (`activity-page.tsx`), the job icons `job-icon.tsx` | `/api/activity` (`search`: `activityMatch` in `activity.ts`) | `activity.ts` (which job stored a version and who changed it: `work_item_versions.synced_by`, `changed_by`, written by `upsertSyncedItems` in `sync.ts`) | `history.ts`, `jobs.ts` |
| Command menu | `components/command-menu.tsx` (its commands and their groups); which show for what's typed, and with nothing typed only Go to and Create: `matchingCommands` in `lib/command-search.ts` | `/api/views/resolve` | `views.ts`, `query.ts` | `views.ts`, `query.ts` |

A view is its URL (`packages/core/src/view-url.ts`, `apps/web/src/lib/view-spec.ts`). Filters are a
`Query` (`packages/core/src/query.ts` fills in defaults, `packages/db/src/query.ts` runs it): the
flat fields the filter bar's dropdowns edit, `where` for conditions with or and not, and `also`
for exceptions. Every view's filters become SQL in one place, `filtersOf` in
`packages/db/src/query.ts`, and are checked in memory for drafted items by `matchesQuery`.

**I change something** (`apps/web/src/lib/changes.tsx` is the one place every change goes
through). An edit in the details becomes a draft first (`lib/item-drafts.ts`,
`packages/core/src/drafts/field-edit.ts`, `POST /api/items/:id/draft`). Apply, a drag on the
board and a direct edit go to `apps/api/src/apply/routes.ts`, then `apply/applier.ts`, which
checks for a conflict, calls the tool's writer, records the change and re-syncs the item. Nothing
else reaches a writer.

**The agent drafts** (`apps/web/src/components/agent-sidebar.tsx`, with `agent-messages.tsx`, `agent-steps.tsx`, `agent-queue.tsx`, `lib/agent-examples.ts`, `lib/agent-commands.ts` (`/clear`), `lib/agent-queue.ts` and `lib/agent-conversations.ts` → `POST /agent/chat` in
`apps/agent/src/app.ts`). The model calls tools from `packages/tools/src/tools.ts`, which call the
api's internal port (`packages/tools/src/internal-api.ts` → `apps/api/src/internal.ts` →
`packages/db/src/agent-reads.ts` and `draft-store.ts`). A draft it proposes waits like any other
until I apply it. The system prompt is `apps/agent/src/prompt.ts`; what the agent sees and sends
is typed in `packages/core/src/agent.ts`.

**A duplicate scan** ("Scan for duplicates" in the details → `POST /api/items/:id/duplicates/scan`
queues a job → `apps/worker/src/duplicates.ts`; the vectors are kept up by `embeddings.ts`, the
models named in `models.ts`). Word matching and candidates are in
`packages/core/src/candidates.ts` and `duplicates.ts`, the vector search in
`packages/db/src/duplicate-store.ts`, the model's verdict in `apps/worker/src/judge.ts`. Design
and measurements: `docs/notes/duplicate-scan.md`. Deciding on a pair ("Same work" in
`apps/web/src/components/duplicate-pair.tsx` → `POST /api/duplicates/:pairId/decision` →
`decide` in `apps/api/src/apply/applier.ts`) applies the decision here and, for two items of one
tool, drafts the tool's Duplicate link (`duplicateOf` in `packages/core/src/duplicates.ts` says
which is the duplicate); its toast is in `apps/web/src/lib/changes.tsx`. A link only this app
keeps between items of one tool is marked, and drafted into the tool, in `item-links.tsx`.

**A notification** (a sync, `SyncTrouble`, the daily check, an agent turn or Settings' Send a
test queues `notify` → `showNotification` in `apps/worker/src/notify.ts` leaves out a kind that's
off and puts the words together → the outbox in `apps/desktop/src/notifications.ts` → the shell's
long poll on `GET /api/notifications`, `apps/desktop/shell/src-tauri/src/notifications.rs`, which
shows it through Tauri's notification plugin → a click: a `sluis:open` event on the page,
`apps/web/src/lib/shell-open.ts`, which goes to `/?item=<id>` or `/?open=drafts`; PLAN.md M27,
step 8). What gets one and its words: `packages/core/src/notifications.ts` (`notificationOf`,
`notificationSettingsOf`). What it reads, and the setting: `packages/db/src/notifications.ts`.

## Finding a feature

| Feature | Start in |
|---|---|
| The domain model and every zod schema | `packages/core/src/schemas.ts` |
| Tables and indexes | `packages/db/src/schema.ts`, migrations in `packages/db/migrations/` |
| Field mapping per tool: on Settings, under Mapping, filled in by the worker | The model, a first mapping from what a tool offers (`jiraMappingFrom`, `adoMappingFrom`, `fillMapping`) and the words when a part is missing: `packages/core/src/mapping.ts`. Looking in the tools: `discover()` in each reader (`found`), `findMapping` in `packages/connectors/src/find-mapping.ts`. When: `lookForMapping` and `liveReaders` in `apps/worker/src/live.ts` (before a tool's first readers, once per change of the settings) and the full sync's start in `worker.ts`. Stored: `readMapping`, `saveJiraMapping`, `saveAdoMapping`, `saveMappingFound`, `importMapping` in `packages/db/src/settings.ts` (`app_settings` rows `mapping` and `mapping-found`; a tool's part goes in `removeConnection`). The page: `apps/web/src/components/mapping-settings.tsx`; `PUT /api/settings/mapping/jira` and `/mapping/azure-devops` in `apps/api/src/settings-routes.ts`; saving runs the full sync (`changed` in `apps/desktop/src/desktop.ts`). Used by: `liveConfig` and `writerConfig` in `packages/connectors/src/config.ts`, each tool's `map.ts`. An earlier `mapping.yaml` brought along once: `apps/worker/src/mapping-file.ts` (`MAPPING_CONFIG`, or the data folder's `mapping.yaml`); `config/mapping.example.yaml` shows the shape |
| Descriptions: Jira's ADF, Azure DevOps HTML | `packages/connectors/src/jira/adf.ts`, `azure-devops/html.ts` |
| Drafts: overlay on views, words, validation, revert | `packages/core/src/drafts/` (one file each) |
| Changing an item's type (M19) | `packages/core/src/drafts/type-change.ts` (the state that goes with it, what the tools refuse), each writer's `update`, the Type field in `apps/web/src/components/item-fields.tsx` |
| Drafts in the database | `packages/db/src/drafts.ts` (the rows: drafts, applied changes, own links, decisions), `draft-store.ts` (listing, checking, editing, reconciling), `apply-reads.ts` (what the apply path reads of the snapshot) |
| Page cursors and "that page is gone" (400) | `packages/db/src/cursor.ts`, `reads()` in `apps/api/src/app.ts` |
| `GET /api/meta` | `packages/db/src/meta.ts`, `apps/api/src/app.ts` |
| Board columns and lanes across both tools | `packages/core/src/board.ts` |
| The board's stacks: each column a tree, items on no board in the column of their status | `apps/web/src/components/board/stacks.ts` (the tree), `stack-card.tsx`, `card-parts.tsx`, `work-card.tsx` (a card heading a stack); `NO_BOARD` in `packages/core/src/board.ts`; what's above each page's cards in `packages/db/src/board.ts` (`ancestorsOf`) |
| Planning dates (M20): an item's start and end as days | `packages/core/src/dates.ts` (a moment to the day it is in a time zone and back, day arithmetic, `planSpan`, the tools' words); read in each connector's `map.ts` and written in its `writer.ts` with `startDateField`, `endDateFields` and `timeZone` from `mapping.yaml`; changed in place by `DateField` in `apps/web/src/components/item-fields.tsx`, a calendar from `components/date-picker.tsx` (shadcn's Popover and `ui/calendar.tsx`, on react-day-picker); the list's Start and End columns; `docs/notes/dates.md` |
| The Planning view's critical path, and how its days are counted | `packages/core/src/plan.ts` (`criticalPath`), `packages/db/src/plan.ts` (which items and links), `apps/web/src/lib/plan-settings.ts` and the Planning card in `components/settings-page.tsx` (calendar or working days) |
| Dragging a bar on the Planning view into a draft | `startDrag` and `dropBar` in `apps/web/src/components/plan/plan-view.tsx`, `draggedDates` in `plan-layout.ts`; the bar's old place is `was` on a tree card (`withDrafts` in `packages/db/src/graph.ts`) |
| Tags: each tool's rules, merging a draft's tags at apply, colors across boards | `packages/core/src/labels.ts`; the tags in use `packages/db/src/tags.ts` (`GET /api/tags`, the agent's `list_tags`); chips, editor and filter `apps/web/src/components/tag-chips.tsx`, `tag-editor.tsx`, `tag-filter.tsx`, `lib/tags.ts` |
| The graph's tree and each tool's hierarchy | `packages/core/src/tree.ts` |
| Exceptions (M21): items that show whatever the filters say | `Query.also` in `packages/core/src/schemas.ts`, `isException` in `query.ts`; `exceptionsOf` in `packages/db/src/query.ts`, a card's `also` and a level whose children are all exceptions in `graph.ts` (`showsAllUnder`); in the web app `lib/exceptions.ts`, `components/also-showing.tsx` (the filter bar's chip), `work-item-graph/use-exceptions.ts` (adding one from the graph or the Planning view), `loaded-tree.ts` (the "Show 37 that don't match" card) and `use-tree-pages.ts` (reading what's loaded again when they change) |
| The query line (M22): the filters as text | `packages/core/src/query-text.ts` (`parseQueryText`, `printQueryText`, the errors), `Query.where` in `schemas.ts`, `whereMatches` in `query.ts`, `whereFilter` in `packages/db/src/query.ts`; `apps/web/src/components/query-line.tsx` (the line and the condition's chip), `lib/query-names.ts`; what it takes from JQL and WIQL in `docs/notes/query-language.md` |
| The agent's queries and counts (M22, M23) | `agentQuerySchema`, `modelQuerySchema` (the query as a model writes it), `queryOfAgent` and the count's shapes in `packages/core/src/agent.ts`; `agentCount` and `agentNames` in `packages/db/src/agent-reads.ts`; `POST /internal/query` and `/internal/count` in `apps/api/src/internal.ts`; `count_work_items` in `packages/tools/src/tools.ts`; the prompt in `apps/agent/src/prompt.ts` |
| What the model is sent of each tool, and what it reads when its input is refused | The tools' own JSON Schemas: `toolParameters()` in `packages/tools/src/tools.ts`, put in the request by `withOwnToolSchemas` in `apps/agent/src/model.ts`. "Nothing" as a model writes it (`""`, `None`, `null`): `meansNothing` and `said()` in `packages/core/src/agent.ts`. The refusal in words, with the field: `apps/agent/src/refused-input.ts` (also used by `evals/agent/run.ts`) |
| Blocked, blocking and late items (`blocked = yes`, `end < a day`) | The conditions in `packages/core/src/schemas.ts` and `query-text.ts`; `blockedFilter`, `blockingFilter`, `blocksAmong` and `spanDay` in `packages/db/src/query.ts`; in memory `conditionMatches` in `packages/core/src/query.ts` with `planSpan` and `dayCompares` in `dates.ts`; one item's `blockedBy` and `blocks` in `agentItem` (`packages/db/src/agent-reads.ts`) |
| What a tool tells the model about its own query | `viewOpened` and `unlabeledFalseNote` in `packages/core/src/agent.ts`; `countView` in `packages/db/src/agent-reads.ts`; `POST /api/count` in `apps/api/src/app.ts`; `show_view`'s answer in `apps/web/src/components/agent-sidebar.tsx` (the chat), `apps/agent/src/app.ts` (MCP) and `evals/agent/run.ts`; the notes on search and count in `packages/tools/src/tools.ts` |
| The graph's dashed lines for links between cards | `POST /api/tree/links` (`readTreeLinks` in `packages/db/src/graph.ts`), `apps/web/src/components/work-item-graph/relation-lines.ts` (which and where), `relation-edge.tsx` (drawing), the toggle in `graph-toolbar.tsx` |
| The mark (the logo), and the app's icon in the title bar on Windows and Linux | `apps/web/src/components/logo-drawing.json` (the drawing, the one copy), `apps/web/src/components/logo.tsx` (draws it in the top bar), `apps/web/scripts/render-icons.mjs` (writes `public/favicon.svg`, `docs/logo.svg` and the desktop app's `icon.png` from the mark, and `public/app-icon.svg`, a copy of the desktop app's `icons/icon.svg`), `TitleBarMark` in `apps/web/src/components/window-buttons.tsx` (shows `app-icon.svg` in the title bar) |
| Report a bug: the top bar's bug, the dialog, its screenshot and GitHub's new-issue form | `apps/web/src/components/bug-report.tsx` (the button and the dialog, beside Sync now in `top-bar.tsx`), `lib/bug-report.ts` (the title, the body, the address and the technical details), `lib/screenshot.ts` (the screenshot: the shell's, or the page drawn with modern-screenshot in a browser; the boxes burnt in; the clipboard), `components/screenshot-editor.tsx` and `lib/screenshot-boxes.ts` (Hide and Mark boxes drawn on it, in the report), the shell's `screenshot` command in `apps/desktop/shell/src-tauri/src/screenshot.rs` (the web view's own snapshot, per system), `lib/recent-errors.ts` (the last errors this window met, noted by the query client's caches in `main.tsx`); `e2e/bug-report.spec.ts`, and `e2e/webkit.spec.ts` for a drag in WebKit; what GitHub takes: `docs/notes/bug-reports.md` |
| The top bar's arrows, back and forward through the trail behind | `apps/web/src/components/nav-history.tsx` (the two arrows and their keys — Alt+Left and Alt+Right, and Cmd+[ and Cmd+] on a Mac, kept out of text fields — and `useCanGoForward`, the router's history with a high-water mark, since the router answers only for back); `main.tsx` raises the mark on every entry, so an entry arriving while the bar is away — the root's not-found and error pages replace the layout — is missed by none; the bar itself in `components/top-bar.tsx` |
| Settings: the list of its sections beside the page, and the section in the address (`?section=ai`) | `SETTINGS_SECTIONS` and `SettingsPage` in `apps/web/src/components/settings-page.tsx`, the search in `apps/web/src/routes/_site/settings.tsx` |
| Settings: the connections and AI with its models (M24), the only place they come from | Shapes, checks and words: `packages/core/src/settings.ts`. Stored: `packages/db/src/settings.ts` (`app_settings`, and `app_secrets` through `secrets.ts`, which seals with the data folder's `settings.key` and `write.key`); `fromSettings` builds again after a change. The page: `apps/web/src/components/connection-settings.tsx`, `ai-settings.tsx`, `settings-fields.tsx`; `GET /api/settings`, `PUT /api/settings/jira`, `/azure-devops`, `/ai`, `DELETE /api/settings/:tool` in `apps/api/src/settings-routes.ts`; what the page asks a model server: `POST /api/settings/ai/models` (its models) and `/ai/efforts` (the effort levels a model has) there, `apps/api/src/model-list.ts` (asks `<address>/models`, and llama.cpp's `/props`), the levels a server named kept by `saveModelEfforts` in `packages/db/src/settings.ts`; on the page `apps/web/src/lib/model-server.ts` (`useModelList`, `useModelEfforts`), and `ModelField`, `EffortField` and `ScanSteps` (how a scan goes, in three steps) in `ai-settings.tsx`. The models' keys: `chat.key` and `embeddings.key` in `app_secrets`; the embeddings call that sends its key: `embeddingsCall` in `apps/worker/src/models.ts`. Who uses them: the worker's readers and model clients (`apps/worker/src/live.ts`), the api's writers (`writersFromSettings` in `apps/api/src/apply/writers.ts`, followed from `apps/desktop/src/desktop.ts`), the agent's chat model (`GET /internal/settings/model` in `apps/api/src/internal.ts`, `settingsModel` in `apps/agent/src/model.ts`), the command-line tools (`apps/desktop/src/cli/data-folder.ts`); readers and writers are built from them in `packages/connectors/src/config.ts` |
| Secrets by name, and Settings › Secrets (M28) | What a name and a reference (`${secret:name}`) are, what a secret is for (reading or changing) and the page's list: `packages/core/src/secrets.ts`. The six settings that name one: `secret` in `settings-list.ts`; which secret each uses: `secretsUsed` in `settings-layers.ts`. Listing, saving and removing one, sealed with the key its use has: `listSecrets`, `saveNamedSecret`, `removeNamedSecret` in `packages/db/src/settings.ts` (the same table the forms' tokens are in; `openSecrets` there refuses one saved for the other use). The routes, public port only: `apps/api/src/secrets-routes.ts`. The section: `apps/web/src/components/secret-settings.tsx` |
| Searching the settings (M28) | The search over the list's titles, ids and descriptions: `searchSettings` in `packages/core/src/settings-search.ts`. The field and its results on the page, and the words a section is found by: `SearchBox`, `SearchResults` and `words` in `apps/web/src/components/settings-page.tsx` |
| Settings as a file, `settings.json` (M28; built, not in use yet) | The list of settings, each declared once: `SETTINGS` in `packages/core/src/settings-list.ts`. The layers a value comes from, and what's wrong in the file: `resolveSettings` in `settings-layers.ts`. The file's JSON Schema: `settingsJsonSchema` in `settings-schema.ts`; `docs/settings.schema.json` is what it makes, held to the list by its test. The file as text, read strictly and changed a line at a time with comments kept: `packages/settings/src/file.ts`. The store that reads, watches and writes it: `openSettingsStore` in `packages/settings/src/store.ts` |
| AI on or off (Settings, under AI), and what hides with it | The switch and its check: `aiSettingsSchema`, `aiSettingsInputSchema`, `aiOn` and `AI_NEEDS_CHAT_MODEL` in `packages/core/src/settings.ts`; stored by `readAiSettings` and `saveAiSettings` in `packages/db/src/settings.ts` (row "ai", moved from "models" by migration 0024); `meta.ai` from `GET /api/meta` (`apps/api/src/app.ts`); `readAgentModel` gives the agent no model while it's off (`AI_OFF` in `apps/agent/src/model.ts`); the worker asks no model (`modelSettingsOf` in `apps/worker/src/models.ts`). In the web app `useAiOn` (`lib/queries.ts`, with what the api said last kept as `planner.ai` for a load that's still asking) leaves out the agent's sidebar (`routes/_site.tsx`), Ask the agent (`command-menu.tsx`) and the writing buttons (`new-item-dialog.tsx`, `DescriptionField` in `item-fields.tsx`) |
| Who "me" is: found from each read token, or picked under the connection | `whoAmI` in `packages/connectors/src/{jira,azure-devops}/reader.ts` (how each tool is asked: `docs/notes/who-am-i.md`); `detectMe` in `apps/worker/src/jobs.ts` (a connection's first poll, every full sync); `readMe`, `readMyIds`, `saveChosenMe`, `saveDetectedMe` in `packages/db/src/settings.ts`; `meSchema` and `myIds` in `packages/core/src/settings.ts`; `PUT /api/settings/me` in `apps/api/src/settings-routes.ts`; `MeField` ("This is me") in `apps/web/src/components/connection-settings.tsx`; used by `GET /api/meta` (`me`), `/internal/meta`, and the sync's notifications; the pick in this window while nobody is named: `apps/web/src/lib/me.ts` |
| Settings: the version (About) | `apps/web/src/components/settings-page.tsx` (`/settings`); the version, commit and build time from `apps/web/vite.config.ts` (`__SLUIS_ABOUT__`); its updates parts are `VersionWithUpdates` and `UpdateModeRow` (below) |
| Updates on the page (M27, step 9d), in the app's own window only: Restart to update, Settings' About (Check for updates beside the version, how it's going below it, Look for new versions), the command menu | `apps/web/src/lib/updates.ts` (the shell's four commands through the `invoke` Tauri puts in the window, its `sluis:update` events, checked with zod; `useUpdates`, undefined in a browser; what About says), `components/update-button.tsx` (the top bar's), `components/update-settings.tsx` (in About's list: `VersionWithUpdates`, the version with Check for updates or Restart to update beside it and the status below; `UpdateModeRow`, Look for new versions, the mode), the Updates group in `components/command-menu.tsx`; tested with a stand-in shell in `apps/web/e2e/updates.spec.ts`. The shell's side: `apps/desktop/shell/src-tauri/src/updates.rs` |
| Settings › Notifications (M27, step 8): which kinds show and a comment's first words, once for the app, and Send a test | `apps/web/src/components/notification-settings.tsx`; `apps/api/src/notification-routes.ts` (`/api/settings/notifications`, its `/test`); app_settings under "notifications" (`packages/db/src/notifications.ts`) |
| The window never scrolls, only what's in it | `apps/web/src/index.css` (`overflow` on `html` and `body`), the views' least height (`min-h-48`: `work-item-graph.tsx`, `plan-view.tsx`, `list-view.tsx`, `board-view.tsx`) and the page that scrolls when they don't fit (`routes/_site/views.$type.tsx`); `e2e/window-scroll.spec.ts` |
| What's new (M27, step 9d): once on a new version's first start, and from the command menu | `CHANGELOG.md` at the root (an entry per version, written when it's tagged), read by `apps/web/src/lib/changelog.ts`, shown by `components/whats-new.tsx` (in the layout, `routes/_site.tsx`); the version before from `GET /api/version` in `apps/desktop/src/desktop.ts` (`appVersionSchema` in `packages/core/src/version.ts`; the folder's `version.json`, kept across a reset's runs) |
| Settings: Reset, the parts I pick or a factory reset (desktop app only, M26) | The parts, their words and what each takes along: `packages/core/src/reset.ts`. The tables each part empties: `RESET_TABLES` and `resetData` in `packages/db/src/reset.ts`, with `forgetSettings` in `settings.ts` and `forgetJobSchedules` in `jobs.ts`. The routes: `GET` and `POST /api/reset` in `apps/api/src/reset-routes.ts`, registered only when `createPublicApp` gets `reset`. The restart: `startDesktop` and `startRun` in `apps/desktop/src/desktop.ts` (the next run clears what was picked before anything opens), `emptyFolder` and `forgetKeys` in `folder.ts`. The page: `apps/web/src/components/reset-settings.tsx`, `lib/reset.ts` (this window's choices, the wait for the next run), `useResetStatus` in `lib/queries.ts` |
| The job queue from the api's side | `jobsOn` in `apps/api/src/jobs.ts`: Run now, the schedules and how each run went, through the desktop's pg-boss |
| Settings: the background jobs (when they run, Run now, how each run went) | `apps/web/src/components/job-settings.tsx`, `job-icon.tsx` (each job's icon; the activity uses them too), `lib/jobs.ts` (their words); `GET /api/jobs`, `PUT /api/jobs/schedules`, `POST /api/jobs/:key/run` in `apps/api/src/job-routes.ts`, with pg-boss through `apps/api/src/jobs.ts`; the schedules (`app_settings`) and runs (`job_runs`) in `packages/db/src/jobs.ts`; the shapes and crons in `packages/core/src/jobs.ts`; the worker records runs and reads the schedules in `apps/worker/src/index.ts` |
| Chat conversations kept across windows | `packages/core/src/chat.ts`, `packages/db/src/chats.ts`, `apps/api/src/chat-routes.ts` |
| A message queued while the agent answers, and a sent one changed to start again from it | What waits and when it goes: `apps/web/src/lib/agent-queue.ts`. The list above the message box: `components/agent-queue.tsx`. The editor both use, and a sent message's pencil: `MessageEditor` and `UserMessage` in `components/agent-messages.tsx`. Kept and sent by `ChatConversation` in `components/agent-sidebar.tsx` (`deliver`, `resend`). Tests: `lib/agent-queue.test.ts`, `e2e/chat.spec.ts` |
| Attachments and images in descriptions | `apps/api/src/attachment-routes.ts`, `packages/db/src/attachments.ts`, `apps/web/src/components/item-attachments.tsx` |
| Live updates | `packages/db/src/events.ts`, `apps/api/src/events.ts`, `apps/web/src/lib/live-updates.ts` |
| Who may call (no sign-in since M27: the desktop app's own window, and the agent's token) | `apps/desktop/src/key.ts` (the key made at each start), `apps/desktop/src/web.ts` (the Host check, `/agent` passed on with the agent's token), `apps/api/src/origin.ts` (same origin), `apps/agent/src/auth.ts` (only what carries the agent's token) |
| Environment variables (how a process runs; no tool, token or model: those are Settings') | `apps/*/src/env.ts`, `packages/connectors/src/config.ts`, `packages/db/src/secrets.ts` (the two settings keys), `.env.example` |
| Traces, metrics, logs | `packages/telemetry/src/index.ts` (`ConsoleLineProcessor` writes each log line at once, so a refusal to start is seen), `apps/worker/src/telemetry.ts` |
| Looking after it: the data folder, the log, rotating tokens, lost keys, Reset, a backup | `docs/runbook.md`. There's no deployment since M27: the cluster's chart and images left the repository on 2026-12-08 (`PLAN.md` section 16) |
| The desktop app (M25, M26): everything in one process, no cluster | `apps/desktop/src/desktop.ts` (puts `createPublicApp`, `createInternalApp` and `startWorker` together on one database and one pg-boss; the writers and the applier for the public port, and who gets which key; one run at a time, which Settings' Reset ends and starts again), `database.ts` (PGlite on a folder, and what it leaves to the app: the log's size, `tidy`, `breathing`; `openFolderDatabase`, the one way to it, for the backend and the tools: a database a newer version migrated is refused, and one this version is about to migrate is copied first, M27 step 9a, tested in `database.test.ts`), `folder.ts` (the data folder, its lock, its two keys: `settings.key`, and `write.key` for the write tokens; `version.json`, the version that last opened it; `keepCopy`, the copy beside it, `data-before-0.57.0`; and what a reset clears in it), `web.ts` (the web build's files, `/agent` passed on, the Host check), `key.ts` (the key made at each start: who gets an answer, and the address that opens the app), `agent-process.ts` (the agent as a second process), `index.ts` (the start, and the stop: a signal, or standard input closing when a shell started it, `SLUIS_STOP_WITH_STDIN`; `index.test.ts` starts it that way), `writes.ts` (the changes under way on both ports, which a stop lets finish before anything closes, an apply among them, and refuses new ones during, M27 step 9c), `env.ts`, `resources.ts` (where the web build, the migrations and the agent are: in the repository, or beside the built file; and the version, from the `package.json` there); `build.mjs` (the backend as a folder plain Node runs, `dist/`); `cli/` (the tools on a data folder through `data-folder.ts`: `check` for `pnpm sync:check`, `verify` for `pnpm sync:verify` (the comparison is `apps/worker/src/counts.ts`), `record-fixtures` for `pnpm fixtures:record`, `seed-scale`; and `first-looks`, `waits`, and `run-key` for the key those two carry); what it found in `docs/notes/desktop.md` |
| The desktop app's shell (M25; Windows and Linux in M27; notifications in M27, step 8; the updater in M27, step 9): the window, and the app as a file | `apps/desktop/shell/src-tauri/src/main.rs` (what differs between the Mac, Windows and Linux is marked `cfg`; makes the run's key, starts the bundled Node on `desktop.mjs` with a pipe as its standard input, waits for its own Node, opens the window with the page's top bar as its title bar on all three systems (`TITLE_BAR` and `title_bar`, `WINDOW_BUTTONS` for the Mac's buttons, no decorations on Windows and Linux; the page's side is `apps/web/src/lib/title-bar.ts`, `components/top-bar.tsx`, `components/window-buttons.tsx` (the window's buttons on Windows and Linux, and the bare bar of the not-found and error pages), `lib/shell.ts` (the shell's invoke), the end of `index.css`, `e2e/title-bar.spec.ts`), shows why when Node ends; `stop_node`, the stop for quitting and for an update, which waits `STOP_TIMEOUT` for the backend's own; `capabilities/default.json`: what the page may ask the shell, to move and to zoom the window, updates.rs's four commands, made permissions in `build.rs`, and the notification plugin's yes or no about whether notifications are allowed, which its own script in the page asks; `capabilities/window-buttons.json`: on Windows and Linux alone, to minimize, maximize and close the window, and whether it's maximized; `for_my_browser`: a link that asks for a new window opens in my browser when it's a web address outside the app, with its tests at the end of the file), `tauri.conf.json` (what goes in the bundle: Node as `externalBin`, `apps/desktop/dist` as `backend/`, the version from the repository's `package.json`), `Entitlements.plist`, `Node.entitlements` and `Node-jit.entitlements` with `shell/sign.sh` (the store's and the cask's signatures), `shell/page/index.html` (the window when the backend didn't start), `shell/build.mjs` (`pnpm desktop:app`: backend, the pinned Node, the shell's tests, the shell, the signature; `windows`: Windows' installer, cross-compiled on Linux; `linux`: the `.deb`, `.rpm` and AppImage; in `cask`, `windows` and `linux` the shell's `updater` feature and each update's `.sig`, made with the update key, which only Tauri is handed: `UPDATES`, `signed`, and `macUpdate` for the cask's `sluis.app.tar.gz`), the updater itself: `tauri-plugin-updater` behind the `updater` feature in `src-tauri/Cargo.toml`, registered in `main.rs`, where it looks (`endpoints`) and its public key under `plugins.updater` in `tauri.conf.json` (README step 16); `src/updates.rs` (M27 step 9c): the mode in `updates.json` beside the data folder, the schedule, the state the page gets (`update_state`, and a `sluis:update` event on the window), a look, the download kept in `update/`, the restart that stops Node and puts the new version in place, and who installs: `how_it_installs` (the app, or apt and dnf for a `.deb` or `.rpm`), with its tests at the end of the file, `.github/workflows/windows.yml` and `linux.yml` (those builds on GitHub's own runners, with the update key from Actions' secrets, which `release.yml` calls for a tag), `src/container.rs` (M27 step 9e: the cask's first start on a Mac moves the store's data out of its container, with its tests), `src/notifications.rs` (M27 step 8: the long poll on `GET /api/notifications` with the run's key, each notification shown through `tauri-plugin-notification`, and a click's `sluis:open` event, with its tests), `shell/appimage-libraries.json` (the AppImage's system libraries, each with its license, held to rule 5's second list by `scripts/license-check.mjs` and to the AppImage by `build.mjs`), `icons/` (from `icons/icon.svg`, the app's own drawing, cut to Apple's grid by `apps/web/scripts/render-icons.mjs`; the other files by `cargo tauri icon`); the Rust packages' licenses: `scripts/rust-licenses.mjs` writes `src-tauri/rust-licenses.json`, `scripts/license-check.mjs` checks it |
| A version's release, and its notices (M27, step 9e) | `.github/workflows/release.yml` (a tag: Windows' and Linux's builds, then a draft release with them) and `scripts/release.mjs` (`draft` for that job; `pnpm release mac` on the Mac, the Mac's update and `latest.json`; `manifest`, `latest.json` alone; README step 18); `.github/workflows/repositories.yml` and `scripts/repositories.mjs` (sluis's apt and dnf repositories on GitHub Pages, made whole from the last three published releases and signed with the repository key, README step 17); `apps/desktop/shell/linux/` (the `.deb`'s question whether to add the apt repository: `debconf.templates`, `postinst`, `postrm`, and the key's public half, `repository.asc`, named in `tauri.conf.json` under `bundle.linux.deb`); `scripts/notices.mjs` (`THIRD-PARTY-NOTICES.txt` in every bundle, written by `shell/build.mjs`; the standard texts in `scripts/license-texts/`, the AppImage runtime's in `appimage-runtime.txt`); `LICENSE` (Apache-2.0); `CHANGELOG.md` (each version's notes); what it found in `docs/notes/updates.md`, "What 9e found" |
| The agent as the desktop app starts it | `apps/agent/src/index.ts`; `AGENT_HOST` (127.0.0.1), `API_INTERNAL_URL` and `AGENT_STOP_WITH_STDIN` in `env.ts`, the token check in `auth.ts` |
| Development: `pnpm dev` and the tools beside it | `scripts/dev.mjs` (the key, the folder `.sluis-dev`, the backend under watch and Vite), the dev proxy in `apps/web/vite.config.ts` (`proxyTargets`), the desktop's `dev` script |
| The pretend tools for sample data | `apps/api/src/apply/fake-writers.ts`, `packages/connectors/src/fake-tool.ts` |

## Tests

- Unit tests sit next to the code as `*.test.ts`. Database tests run on PGlite in memory
  (`packages/db/src/test-support.ts`).
- Connector tests replay recorded responses from `packages/connectors/fixtures/`
  (`fixtures.ts`, `test-server.ts`). `fake-tool.ts` is an in-memory Jira or Azure DevOps for the
  apply path's tests and for local development.
- End-to-end tests are `apps/web/e2e/*.spec.ts`, one file per area, against
  `apps/api/src/e2e-server.ts` (the real routes on an in-memory database with the sample data), in
  Chromium; `e2e/webkit.spec.ts` in WebKit, the desktop app's window on a Mac and Linux, for what
  it does differently (the `webkit` project in `apps/web/playwright.config.ts`).
- The agent's questions and expected outcomes are in `evals/agent/` (`cases.yaml`, and the questions the chat panel itself suggests in `suggested.yaml`).

## Shared UI

`apps/web/src/components/ui/` is shadcn/ui as its CLI installed it: don't edit those by hand.
App components are in `components/`, grouped only where a view needs several files (`board/`,
`work-item-graph/`, `plan/`). `lib/` holds everything that isn't a component: the api client
(`api.ts`), query keys (`queries.ts`), and one file per feature.
