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
           └── apps/worker's jobs on pg-boss            read Jira, Azure DevOps and GitHub, write the snapshot

PGlite        in the data folder: snapshot tables (the jobs only), drafts and app data (api), the
              job queue, the tokens sealed with the folder's two keys, and what sluis found
              in the tools
settings.jsonc in the data folder: every setting that differs from its default, read, watched
              and written by packages/settings; written only for the app's own window.
              variables.jsonc beside it: my own variables, kept the same way
```

`pnpm dev` (`scripts/dev.mjs`) is the same backend under watch, on `.sluis-dev`, with Vite in front
on :5173 passing on the key.

Who may import what is enforced by `.dependency-cruiser.cjs` (part of `pnpm lint`):

- `packages/core` imports nothing of ours and no Node built-ins. Everyone imports it.
- `apps/web` imports only `packages/core`.
- `apps/agent` and `packages/tools` never reach `packages/db` or `packages/connectors`, nor `packages/settings`,
  where `settings.jsonc`'s store is.
- `apps/worker` and `apps/api/src/internal.ts` never reach `packages/settings` either: the jobs and
  the agent's port are handed the settings' values to read, and only the public port gets the store.
- The writers (`packages/connectors/src/*/writer.ts`) are imported only from `apps/api/src/apply/`.
- `packages/skills`, the skills folder (`PLAN.md` M29), is out of reach of the agent, its tools, the jobs and
  the agent's port, as the memories' store is: they ask the api for a skill by its name.
- `packages/mcp-servers`, which starts and calls the MCP servers I added (`PLAN.md` M32), is
  imported only from `apps/api/src/mcp-servers/`, whose routes are on the public port alone.
  `apps/agent`, `packages/tools`, `apps/worker` and `apps/api/src/internal.ts` reach neither:
  the agent's port is handed the tools that are on, a call and a hold's release as functions.
- `apps/api/src/internal.ts` never reaches `apps/api/src/apply/` or the connectors.
- `apps/worker` never reaches `apps/api/src/apply/` or a writer: nothing writes in the background,
  also where the jobs run in the api's process (the desktop app).
- `apps/desktop` imports `apps/api/src/apply/` only from `desktop.ts`, where the public port is put
  together; it reaches none of the agent's code, and nothing imports it.

`knip.json` (also part of `pnpm lint`) fails on a file, an export or a dependency nothing uses. An
export kept for a later step says so with `@public`.

## What happens when

**A sync** (`apps/worker`). `worker.ts` registers the jobs on the queue it's handed (`startWorker`, which the desktop app calls); `jobs.ts` runs them. Which tools there
are to read comes from the settings when the job starts (`live.ts`, from the values the desktop app
hands it), and so does the mapping: a tool whose fields weren't found yet is looked in first, and what
was found counts until I choose another. A job asks a reader
(`packages/connectors/src/{jira,azure-devops,github}/reader.ts`, mapped by `map.ts`) for items, and
`packages/db/src/sync.ts` writes them, each under the connection that read it: the only writer of
`work_items`, `relations` and `work_item_versions`. After a sync: `placements` (where cards sit on boards), `reconcile`
(`packages/core/src/drafts/reconcile.ts`, open drafts against the new snapshot), embeddings when
duplicate detection is on, and notifications (`notify.ts`).

**A view loads** (`apps/web` → `POST /api/...` in `apps/api/src/app.ts`). Each view has a paged
reader in `packages/db` and its shapes in `packages/core`:

| View | Web | Route | Database | Shapes |
|---|---|---|---|---|
| Graph | `components/work-item-graph/` (`work-item-graph.tsx`; what's open, shared with Planning: `useOpenTree` in `use-open-tree.ts`, which owns which cards are open, the first look, reading a card's children and more of a level, going to an item the filters leave out with Undo, and a level opened or closed, as far as `MAX_LOADED` allows: `openWithinLimit` in `loaded-tree.ts`) | `/api/tree/*` | `graph.ts` | `tree.ts`, `tree-pages.ts` |
| Board | `components/board/` | `/api/board`, `/api/board/pages`, `/api/board/reveal` (Go to the selected item: `revealOnBoard`) | `board.ts` | `board.ts`, `board-pages.ts` |
| List | `components/list/` (`list-view.tsx`, `use-list.ts`, `list-cells.tsx`) | `/api/list`, `/api/list/pages`, `/api/list/reveal` (Go to the selected item: `revealInList`) | `list.ts` | `list-pages.ts` |
| Planning | `components/plan/` (`plan-view.tsx`, `plan-switches.tsx`, `time-scale.ts`, `plan-layout.ts`), with the graph's `use-open-tree.ts` (`useOpenTree`, what's open in both), `use-tree-pages.ts` and `loaded-tree.ts` | `/api/tree/*` with `spans`, `/api/plan/critical-path` | `graph.ts`, `plan.ts` | `tree-pages.ts`, `plan.ts`, `dates.ts` |
| Details | `components/item-details.tsx` and `item-*.tsx` | `/api/items/:id` | `items.ts` | `schemas.ts` |
| Activity | `components/activity-*.tsx`; the search is the activity page's (`activity-page.tsx`, with the box Settings has too, `search-box.tsx`), the job icons `job-icon.tsx` | `/api/activity` (`search`: `activityMatch` in `activity.ts`) | `activity.ts` (which job stored a version and who changed it: `work_item_versions.synced_by`, `changed_by`, written by `upsertSyncedItems` in `sync.ts`) | `history.ts`, `jobs.ts` |
| Terminals | `components/terminals/` | `/api/terminals/*`, in `apps/api/src/terminals` | `terminals.ts`, `terminal-proposals.ts`, `cluster-networks.ts` | `terminal.ts`, `terminals.ts`, `terminal-proposal.ts`, `task-file.ts`. All of it: "Terminals: the page and the api", under "Finding a feature" |
| The start page, and the keyboard shortcuts | `/`: `components/start-page.tsx` (what's to set up by how far I am, and the line of places to go). The island behind it: `components/island-background.tsx` owns the canvas, `lib/island-background.ts` draws it (both shaders), `lib/theme.ts` says which theme, and its fades are in `index.css`. The shortcuts, the pages' and every other: what one is, what's refused and when it's pressed in `packages/core/src/shortcuts.ts`; the settings `shortcuts.*`; `components/shortcut-settings.tsx` and `shortcut-control.tsx`; `lib/shortcuts.ts` listens for all of them, once, in the top bar, and what each does is where `useShortcut` is called: `components/command-menu.tsx`, `nav-history.tsx`, `filter-bar.tsx` and `resizable-sidebar.tsx`, and `useSendKeys` for save or send | `/api/settings`, `/api/secrets`, `/api/meta` | | |
| Command menu | `components/command-menu.tsx` (its commands and their groups; Open settings.jsonc is one, and started nowhere else but from a row's gear: `api.openSettingsFile`, `POST /api/settings/open`, `apps/desktop/src/open-file.ts`); which show for what's typed, and with nothing typed only Go to and Create: `matchingCommands` in `lib/command-search.ts` | `/api/views/resolve` | `views.ts`, `query.ts` | `views.ts`, `query.ts` |

A view is its URL (`packages/core/src/view-url.ts`, `apps/web/src/lib/view-spec.ts`). Filters are a
`Query` (`packages/core/src/query.ts` fills in defaults, `packages/db/src/query.ts` runs it): the
flat fields the filter bar's fields edit, `where` for conditions with or and not, and `also`
for exceptions. Every view's filters become SQL in one place, `filtersOf` in
`packages/db/src/query.ts`, and are checked in memory for drafted items by `matchesQuery`. Every
view starts from `viewFiltersOf` there, the query compiled with what its filters look up once (the
graph's `viewOf` in `graph.ts`, `board.ts`, `list.ts` and `runQuery`); `selectItems` is the items
with their assignee's and sprint's names, and `loadRelations` and `loadRelationsBetween` their links
(`loadLinks`).

**I change something** (`apps/web/src/lib/changes.tsx` is the one place every change goes
through). An edit in the details becomes a draft first (`lib/item-drafts.ts`,
`packages/core/src/drafts/field-edit.ts`, `POST /api/items/:id/draft`). Apply, a drag on the
board and a direct edit go to `apps/api/src/apply/routes.ts`, then `apply/applier.ts`, which
checks for a conflict, calls the tool's writer, records the change and re-syncs the item. Nothing
else reaches a writer.

**The agent drafts** (`apps/web/src/components/agent-sidebar.tsx`, with `agent-messages.tsx`, `agent-steps.tsx`, `agent-queue.tsx`, `lib/agent-examples.ts`, `lib/agent-commands.ts` (`/clear`), `lib/agent-queue.ts` and `lib/agent-conversations.ts` → `POST /agent/chat` in
`apps/agent/src/app.ts`). The model calls tools from `packages/tools/src` (`tools.ts` puts the list together, `agentTools`;
each kind of tool has its file, such as `item-tools.ts`), which call the
api's internal port (`packages/tools/src/internal-api.ts` → `apps/api/src/internal.ts` →
`packages/db/src/agent-reads.ts` and `draft-store.ts`). A draft it proposes waits like any other
until I apply it. What else it proposes shows whole under its answer as a card: a change to a memory
(`memory-change.tsx`), a skill (`skills/skill-change.tsx`), a change to the settings
(`settings-proposal.tsx`) and a terminal (`terminals/terminal-proposal.tsx`). `proposalIdsOf` in
`agent-steps.tsx` finds them among the agent's calls, by a table of the tools that propose,
`agent-messages.tsx` places them, and the frame the four cards share is
`apps/web/src/components/proposal-card.tsx` (`ProposalFrame`, `ProposalBlock`, `ProposalButtons`,
`Decided`, `ProposalCard`). The system prompt is `apps/agent/src/prompt.ts`; what the agent sees and sends
is typed in `packages/core/src/agent.ts`. How many model calls a question gets follows from the
model's context, which its server says (`apps/agent/src/context.ts`, llama.cpp's `/props`): the
call after which one more round wouldn't fit answers without tools (`apps/agent/src/last-step.ts`,
with the room and the cut of a result in `packages/core/src/model-context.ts`), and at most
`MAX_ITERATIONS` in `app.ts`. One count for a turn (`roomOf` in `last-step.ts`) sets both that and how
long the next result may be (core's `nextResultChars`), and the last call is told which of the two ended
it, with what the servers' tools take (`outOfRoomNote`). Before that, older tool results are cleared from what the model is
sent, unless the setting `ai.chat.compaction` is off (`apps/agent/src/compaction.ts`: TanStack
AI's compaction middleware with sluis's own `clearOldestResults`, from core's `compactAt`; the
setting reaches the agent with its model, `readAgentModel`), and a request llama.cpp refuses as
too long is cleared and sent again (the adapter learns llama.cpp's words for it in `model.ts`).
Compaction's own stream events stay in the agent (`withoutCompactionEvents`), which logs a line
with the counts instead (`clearedLine`). An earlier question's server results go back as a
hundredth of the context (`earlierResultChars` in `model-context.ts`, `earlier-results.ts`).
The context the server says shows under the chat model's name on Settings › AI (`ModelContext`
in `apps/web/src/components/ai-controls.tsx`), from the effort levels' question
(`modelEfforts` in `apps/api/src/model-list.ts`), and the MCP servers' tools are measured against
a sixteenth of it (`mcpToolsBudget`; `useChatContext` in `apps/web/src/lib/model-server.ts`).

**A field's agent is pressed** (M30). At a field I write, the title or the description
(`TitleField` and `DescriptionField` in `apps/web/src/components/item-fields.tsx`, and the same
two in `new-item-dialog.tsx`): `suggestTitle` or `improveDescription` in `lib/agent-writing.ts` →
`POST /agent/chat/title` or `/agent/chat/description` in `apps/agent/src/app.ts`, which reads the
field's memory from the api (`GET /internal/memories/:field`) and makes one model call
(`apps/agent/src/writing.ts`). The text comes back and opens where the field is edited. At a
field I choose or set (`useFieldPressAt` in `components/field-suggestion.tsx`): `suggestField` →
`POST /agent/field` → `pressField` in `apps/agent/src/field.ts`, which asks the api what the
press starts from (`POST /internal/field-agents/:field/press` → `readFieldPress` in
`packages/db/src/field-presses.ts`), lets the model read with `fieldAgentTools` (and the servers'
tools that are on, with the chat's compaction and last step, and 20 seconds a call:
`pressTimeoutMs`), asks for its
answer in a form (`modelFieldAnswerSchema` in `packages/core/src/field-suggestions.ts`), and has
a value checked (`…/check` → `checkFieldValue`). The answer shows under the field; Use goes the
way an edit of mine goes (`POST /api/items/:id/draft`), and nothing before it drafts.

**A field's agent asks** (M30). A press that answers with a question calls `askFieldQuestion`
(`lib/ask-agent.tsx`); the sidebar starts a conversation with it (`startQuestion` in
`agent-sidebar.tsx`, the opening message from `lib/field-question.ts`). What I answer goes to
`POST /agent/chat` with the question in its metadata; `apps/agent/src/notes.ts` writes the note
in front of it, and the chat route adds `FIELD_QUESTION_PROMPT` and `suggestFieldTool`
(`packages/tools/src/field-tools.ts`), which has the value checked on the same internal route as a
press. The tool's answer comes back in the conversation; the sidebar hands it on
(`handedIn`, `useHandToField`), and the field it's for shows it (`useHandedSuggestion`). The
title's and the description's agents ask only with May ask first on: their route then answers
`{ question }`, which goes to the sidebar the same way from the details, and is answered under
the field in the New item dialog (`WrittenQuestion`).

**A field's agent runs at many items** (M30), when I ask the chat to. The chat route makes a
`fieldAgentRunner` on the turn's model (`apps/agent/src/field-runs.ts`) and hands it to
`agentTools`; the model calls `run_field_agent` (`packages/tools/src/field-tools.ts`), which presses
the field's agent at each item in turn: the title's and the description's through
`POST /internal/field-agents/:field/text` and `writing.ts`, any other through `…/press`,
`field.ts` and `…/check`, as their buttons do. Each value is drafted through
`POST /internal/drafts` as the agent's, in the turn's batch (a draft item's through
`PATCH /internal/drafts/:id`). After each item the tool sends a custom event; the sidebar keeps
it (`lib/field-run-progress.ts`) and the step shows it (`agent-steps.tsx`).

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

**The scan of every open item** (Run now on "Scan every open item" under Settings, Background jobs
→ `POST /api/jobs/scanAll/run` → `duplicates.scan-all`): its steps in
`apps/worker/src/scan-all.ts` (`scanAllStep` scans, `runScanAllStep` keeps the one run in
`job_runs` and sends the next step), wired in `worker.ts` (`scanOne`, shared with
`duplicates.scan-item`, and `ahead`, which waits while one of those runs); the open items and the
count it ends with in `packages/db/src/duplicate-store.ts` (`readOpenItemIds`,
`countItemsWithPossibleDuplicates`); how far it got is `noteJobRun` in `packages/db/src/jobs.ts`. Every scan records when it looked at
an item (`recordItemScan`, `item_scans`), and `GET /api/items/:id/duplicates/scan` gives the newer
of that and the item's own scan job (`latestScan` in `apps/api/src/jobs.ts`).
Stop is `POST /api/jobs/scanAll/stop` → `stopJob` in `apps/api/src/jobs.ts`, which cancels its
steps; the row's Stop button is `StopNow` in `job-settings.tsx`.

**A notification** (a sync, `SyncTrouble`, the daily check, an agent turn or Settings' Send a
test queues `notify` → `showNotification` in `apps/worker/src/notify.ts` leaves out a kind that's
off and puts the words together → the outbox in `apps/desktop/src/notifications.ts` → the shell's
long poll on `GET /api/notifications`, `apps/desktop/shell/src-tauri/src/notifications.rs`, which
shows it through Tauri's notification plugin → a click: a `sluis:open` event on the page,
`apps/web/src/lib/shell-open.ts`, which `apps/web/src/main.tsx` follows as a link would: to the
list with the item selected, to the activity, or, for a terminal that rang or ended while no
window was in front of it (`tell` in `apps/api/src/terminals/life.ts`, M31), to
`/terminals?terminal=<id>`; PLAN.md M27, step 8). What gets one and its words: `packages/core/src/notifications.ts` (`notificationOf`,
`notificationSettingsOf`). What it reads, and the setting: `packages/db/src/notifications.ts`.

## Finding a feature

| Feature | Start in |
|---|---|
| The domain model and every zod schema | `packages/core/src/schemas.ts` |
| Tables and indexes | `packages/db/src/schema.ts`, migrations in `packages/db/migrations/` |
| Field mapping per tool: on Settings, under Mapping, found by the worker | The model and the words when a part is missing: `packages/core/src/mapping.ts`. Each part is a setting (`mapping.jira.*`, `mapping.azureDevOps.*`, `mapping.github.*`, in `settings-list.ts`); the mapping the readers take is made from them by `mappingOf`, and what a tool offers becomes the layer under the file in `foundSettings` (the first field of each kind, the usual kinds), both in `packages/core/src/settings-values.ts`. Looking in the tools: `discover()` in each reader (`found`), `findMapping` in `packages/connectors/src/find-mapping.ts`. When: `lookForMapping` and `liveReaders` in `apps/worker/src/live.ts` (before a tool's first readers, once per change of the settings) and the full sync's start in `worker.ts`. Kept: `saveMappingFound`, `readMappingFound`, `readFoundSettings`, `forgetFound` in `packages/db/src/settings.ts` (`app_settings` row `mapping-found`). A change runs the full sync (`apps/api/src/settings-follow.ts`). Used by: `liveConfig` and `writerConfig` in `packages/connectors/src/config.ts`, each tool's `map.ts`. |
| A project's own fields, beyond sluis's twelve (M35; built so far: the catalog and the values) | The shape, `ToolField` and its kinds, a field's key (`toolFieldKey`) and a value in words: `packages/core/src/tool-fields.ts`, carried as `fields` in core's `ToolCatalog` (`sync.ts`); an item's values, `WorkItem.fields` and `ToolFieldValue` in `schemas.ts`. **The values**: a reader's lookup of a project's fields (`OwnFields`, `ownFieldValues` in `packages/connectors/src/own-fields.ts`), handed over by `liveReaders` in `apps/worker/src/live.ts` and `createWriters` in `apps/api/src/apply/writers.ts`; turned by kind in each `map.ts` (`jiraFieldValue`, `adoFieldValue`); stored in `work_items.fields` (migration 0043) by `upsertSyncedItems`, which also gives a version read again its values; the stored item the pretend tools start from carries them (`readStoredItem`); the activity's words for them, `itemChanges` in `packages/core/src/history.ts` with `readToolFieldLabels`. **The catalog**: Read in each reader's `readCatalog()`: Jira's create screens by type (`readFields` in `packages/connectors/src/jira/reader.ts`, turned into fields by `jira/fields.ts`), Azure DevOps' organization list joined with each type's fields and allowed values (`readFields` in `azure-devops/reader.ts`, `azure-devops/fields.ts`, leaving out `ADO_READ_FIELDS` from `map.ts`); a project that fails is left out of the list, with its error. Each reader's `discover()` has a line for them, which `findMapping` leaves out (`mappingOnly`). Kept: table `tool_fields` (migration 0042), `saveToolFields` and `readToolFields` in `packages/db/src/sync.ts`, saved with the types by `saveSprintsAndTypes` at the full sync, emptied with the synced items by Reset. In recordings, a custom field's name and every value offered get stand-ins: `scrubFieldMeta` in `packages/connectors/src/scrub.ts`. Which calls, and what they cost: `docs/notes/tool-fields.md` |
| An id and its connection (M40): `jira:work/SHOP-14`, and the short form of before, read for good | `packages/core/src/ids.ts`: how an id is made (`toolId`) and read (`idParts`, `externalIdOf`, `connectionOfId`), the short form brought to the one of now (`idNow`), what I typed as an id (`typedItemId`), the connections of what's read (`idConnectionsOf`) and an id as an example (`exampleItemId`, `ITEM_ID_EXAMPLES`). Whether a tool's ids say a connection: `id.ofConnection` in its description. The short form is read in a query (`queryWithIdsNow` in `query.ts`, run by `compileQuery`), a draft as it's saved (`opWithIdsNow` in `drafts/apply.ts`, in `packages/db/src/draft-store.ts`), a view's address (`parseViewSearch` in `apps/web/src/lib/view-spec.ts`, `useFocusId` in `lib/details.tsx`) and an item asked for by id (`apps/api/src/app.ts`, `drafts-routes.ts`, `internal.ts`). The readers and writers write their connection into the ids they make (`jiraId`, `adoId` in each tool's `map.ts`; `ToolReader.connection`, `ToolWriter.connection`). In the database: the `connection` columns and keys in `packages/db/src/schema.ts`, written by `sync.ts`, which stores and settles by connection; migration `0047_connection_in_ids.sql`, with `connection-ids-migration.test.ts` running it over a database as it was before. Each project's connection in `GET /api/meta` (`packages/db/src/meta.ts`) |
| A tool among the tools: what each does its own way (M34 and M40; built so far: GitHub as a third, connected, read, and changed with the writer's first part; each tool's description in one place) | **Each tool's description**, as data: `packages/core/src/tools/` (`tool.ts`: `ToolDescription` and `ParentRule`; `jira.ts`, `azure-devops.ts`, `github.ts`; `index.ts`: `TOOLS`, and `byTool` for one thing of each by the tool's name). It holds the name and place, how an id starts, shows and is typed, the words (an item, a state, a sprint, a label, the end date, a link to an address, what a description reaches the tool as, what connecting takes), what a parent is held to, whether sprints nest, the links, the most labels on an item, what a delete is, and why a description takes no image. Read from it under the names the code had: how an id starts (`SOURCE_PREFIX`, `systemOfItemId`) in `packages/core/src/schemas.ts`, beside the tools themselves (`sourceSchema`), a tool's slot by name (`SOURCE_SLOT`) and the tools the app offers (`OFFERED_SOURCES`); the words and the order (`SOURCE_LABELS`, `STATE_WORD`, `SPRINT_WORD`, `WEB_LINK_TYPE`, `SOURCE_ORDER`), how an id is written (`displayId`, `displayIdOf`) and whose a sprint is (`sprintIsFor`, `sprintGroup`) in `board.ts`; what each holds a parent to (`PARENT_RULES`, `toolHasFeatures`, `checkMove`) in `tree.ts`; labels' words and rules in `labels.ts`; what a delete does in `drafts/inverse.ts`. Not in a description: the mapping's part by tool in `mapping.ts`, and a connection's token settings (`TOKEN_SETTINGS` in `settings-values.ts`), until connections go by name. **Each layer's one list of tools**, for what a description can't hold: the readers (`LIVE_READER` in `packages/connectors/src/readers.ts`), the writers (`LIVE_WRITER` in `apps/api/src/apply/writers.ts`), the card's look, icons and dot's color (`TOOL_STYLES` in `apps/web/src/components/tool-style.tsx`, with `TOOL_LOOK` and `SOURCE_DOT` read from it), and ids in natural order in SQL (`ID_KEYS` in `packages/db/src/list.ts`). The order in SQL, which three indexes hold (migration 0044): `packages/db/src/tool-order.ts`, used by `card-order.ts`, `list.ts` and the graph's top level (`graph.ts`: `topLevelPage`). A person's account by tool: `accountIn` in `packages/db/src/apply-reads.ts`. A mapping's part that can stand in until it's found: `STAND_IN` in `config.ts`. The pretend tool's ways by tool: `WAYS` in `packages/connectors/src/fake-tool.ts` (Jira and Azure DevOps only: `PretendSystem`). In the app: a field's name as the tool has it (`apps/web/src/lib/tools.ts`); the tools in the order Settings lists them and whether none is connected (`TOOLS_IN_SETTINGS`, `nothingConnected` in `apps/web/src/lib/tools-in-settings.ts`, for `connection-settings.tsx`, `mapping-settings.tsx`, `status-banners.tsx` and the start page); whether a board of a tool is read (`BOARD_READ` in `components/start-page.tsx`); which keeps its order with a board (`ORDERED_ON_A_BOARD` in `board/board-view.tsx`). **The tools in use** (M40, part 2): which they are, whether a tool is worth naming beside an item, and the words and sentences that follow them (`toolsInUse`, `tellsToolsApart`, `toolsInWords`, `toolsToSpeakOf`, `linkTypesInWords`, `sprintHeading` in `packages/core/src/tools-in-use.ts`; `labelsHeading` in `labels.ts`); the api says them in `GET /api/meta` and `/internal/meta` (`tools`), the app reads them with `useToolsInUse`, `useTellsToolsApart` and `useSprintHeading` (`apps/web/src/lib/tools-in-use.ts`) and `useLabelsHeading` (`lib/tags.ts`), and the agent's prompt is built from them (`rulesFor` in `apps/agent/src/prompt.ts`). `eslint.config.mjs` refuses a choice between two answers on one tool's name, as `? :` or as an `if` with an `else` (`eitherOrOnATool`) |
| GitHub Projects (M34, the first version; built so far: the reader, its connection in Settings, and the writer's first part, untried on GitHub) | The writer: `packages/connectors/src/github/writer.ts` (an issue's fields in one edit, Status as the Project item's field, the parent as a sub-issue, a comment, a new issue under a parent; what it refuses, in words), built in `apps/api/src/apply/writers.ts` from `writerConfig` (`packages/connectors/src/config.ts`), with `readProjectItem`, `projectPath` and `statusField` of the reader (`GithubReader`) to read with; an issue's parent is read in `map.ts` (`parentOfUrl`). The connection: `connections.github.projects`, `.readToken`, `.writeToken` and `.me` and `mapping.github.*` in `packages/core/src/settings-list.ts`, a Project's name and address in `settings.ts` (`githubConnectionSchema`), what they make in `settings-values.ts` (`connectedTools`, `mappingOf`, `TOKEN_SETTINGS`, and `hasTokenSetting`), with the token in `packages/db/src/settings.ts` (`readToolAccess`), then `packages/connectors/src/config.ts` (`liveConfig`) and `readers.ts` (`createReaders`); the look for what a Project offers in `find-mapping.ts`. On the page: `apps/web/src/components/connection-settings.tsx`, `mapping-settings.tsx` and `mapping-controls.tsx` (`StatusesControl`); why its items can't be changed without a write token: `apps/web/src/lib/editing.ts` (`NOT_WRITABLE`) and `apps/api/src/apply/applier.ts` (`NO_WRITER`). The reader: `packages/connectors/src/github/reader.ts` (a Project's items whole or what changed, one issue, the catalog with a board for each Project, the counts, `discover`, `whoAmI`; REST and GET alone) and `map.ts` (an item into a work item: the kind, the state from Status and open or closed, a person, a comment). The readers' client pages with GitHub's `Link` header and waits out its limits (`packages/connectors/src/http.ts`: `getPage`, `limitWait`); the fixtures keep that one header (`fixtures.ts`) and `fixtures/github.json` is my Project's answers with everything real replaced. In core: GitHub's part of the mapping and what a Status option's name means (`mapping.ts`: `statusCategoryByName`), a Project's board (`sync.ts`: `GithubBoardConfig`) and a rank a read didn't see (`SyncedItem.rankUnread`, kept by `packages/db/src/sync.ts`). A card's column from its Status option: `packages/connectors/src/placements.ts`, and a drafted card's in `packages/core/src/drafts/ghosts.ts`. What the API answers: `docs/notes/github-api.md` |
| Descriptions: Jira's ADF, Azure DevOps HTML | `packages/connectors/src/jira/adf.ts`, `azure-devops/html.ts` |
| Drafts: overlay on views, words, validation, revert | `packages/core/src/drafts/` (one file each) |
| Changing an item's type (M19) | `packages/core/src/drafts/type-change.ts` (the state that goes with it, what the tools refuse), each writer's `update`, the Type field in `apps/web/src/components/item-fields.tsx` |
| Drafts in the database | `packages/db/src/drafts.ts` (the rows: drafts, applied changes, own links, decisions), `draft-store.ts` (listing, checking, editing, reconciling), `apply-reads.ts` (what the apply path reads of the snapshot) |
| Page cursors and "that page is gone" (400) | `packages/db/src/cursor.ts` (`readCursor`, which every view reads a page's cursor with); answered through the table in `apps/api/src/errors.ts` |
| What the public port answers when a route throws: a refusal in words by its class, or a 500 | `answerErrors` and its table in `apps/api/src/errors.ts`; the agent's port has its own in `internal.ts`. A route's input: `apps/api/src/input.ts` (`jsonBody`, `fieldOf`, `registerOpenFile`). What the api's tests are handed: `apps/api/src/test-support.ts` |
| `GET /api/meta` | `packages/db/src/meta.ts`, `apps/api/src/app.ts` |
| Board columns and lanes across the tools | `packages/core/src/board.ts` |
| Small things said or made the same way everywhere | "a, b and c": `listWords` in `packages/core/src/words.ts`, with a long list cut short (`listUpTo`) and what anything thrown says (`errorText`), for the web app and the backend alike. One thing at a time, for a store that reads and writes a file: `turns` in `packages/core/src/turns.ts`. An item's id as it's written, from the id alone: `displayIdOf` in `board.ts`. The days before a token or a secret "runs out soon": `RUNS_OUT_SOON_DAYS` in `dates.ts` (used by `agent-settings.ts`, `expiringTokens` in `sync.ts` and the web's `lib/secret-rows.ts`). A person by id, with the email when the id is one: `personById` in `sync.ts`. A read asked once and kept: `once` in `packages/connectors/src/http.ts`. What each view is called and drawn with: `VIEWS` in `apps/web/src/lib/view-spec.ts`. In the web app's `lib/`: a count as it's written, 12,345 (`numberText` in `format.ts`); what this browser remembers, read back by its shape (`rememberedAs` in `remembered.ts`); `focus` in a page's address, the item whose details are open beside it (`focusSearch` in `details.tsx`, for the five routes that aren't a view); a message the page keeps in a conversation and the model never gets (`activityMessage`, `activityOf` in `activity-message.ts`, for `look-back.ts`, `memory-talk.ts` and `field-question.ts`); the agent asked as the api is, and the agents that write a title or a description as one function (`askAgent`, `writes` in `agent-writing.ts`). In `components/`: a link in a line of text (`HINT_LINK`, `AGENT_LINK` in `link-style.ts`) and a note above a section's parts on Settings (`Note` in `settings-part.tsx`) |
| The board's stacks: each column a tree, items on no board in the column of their status | `apps/web/src/components/board/stacks.ts` (the tree), `stack-card.tsx`, `card-parts.tsx`, `work-card.tsx` (a card heading a stack); `NO_BOARD` in `packages/core/src/board.ts`; what's above each page's cards in `packages/db/src/board.ts` (`ancestorsOf`) |
| Planning dates (M20): an item's start and end as days | `packages/core/src/dates.ts` (a moment to the day it is in a time zone and back, day arithmetic, `DAY_MS` and `daysUntil`, `planSpan`, the tools' words); read in each connector's `map.ts` and written in its `writer.ts` with `startDateField`, `endDateFields` and `timeZone` from the mapping (the settings `mapping.jira.startDateField`, `mapping.azureDevOps.startDateField`, `.endDateFields` and `.timeZone`); changed in place by `DateField` in `apps/web/src/components/item-fields.tsx`, a calendar from `components/date-picker.tsx` (shadcn's Popover and `ui/calendar.tsx`, on react-day-picker); the list's Start and End columns; `docs/notes/dates.md` |
| The Planning view's critical path, and how its days are counted | `packages/core/src/plan.ts` (`criticalPath`), `packages/db/src/plan.ts` (which items and links), `apps/web/src/lib/plan-settings.ts` and the Planning card in `components/settings-page.tsx` (calendar or working days) |
| Dragging a bar on the Planning view into a draft | `startDrag` and `dropBar` in `apps/web/src/components/plan/plan-view.tsx`, `draggedDates` in `plan-layout.ts`; the bar's old place is `was` on a tree card (`withDrafts` in `packages/db/src/graph.ts`) |
| The filter bar: Filter and its fields with Drafts and Possible duplicates (Show, Only, Hide; the modes in `apps/web/src/lib/view-spec.ts`), a chip for each field that's filtering, Query beside Filter | `apps/web/src/components/filter-bar.tsx` (the bar, the F key, which chip is open, the line in the chips' place, clearing with Escape or Query, the chips of those two rows), `filter-fields.tsx` (`useFilterFields`: the seven fields, their choices and what a tick changes in the query; `FilterMenu`, which also finds a choice of any field and ends with the two rows, each a `ModeRow`; `FieldChip`); the query's `duplicates` in SQL is `duplicatesFilter` in `packages/db/src/query.ts`, its ids read once a request by `possibleDuplicateIds` and handed to every query as `FilterIds.duplicates`, for an item a draft changed `factsAmong`; `query-line.tsx` (the field, its Show and its ? with the warning); the Planning view's own switches are in its chart's toolbar (`plan/plan-switches.tsx`) |
| A view's own tools on the filter bar's line: the list's Group by and Columns (grouped, collapse and expand all groups), the board's Lanes and Options, the chart's and the graph's toolbar, Go to the selected item last; what each view's are set to is remembered per view (`rememberTools`, `rememberedTools` in `apps/web/src/lib/view-spec.ts`) | `apps/web/src/components/view-tools.tsx` (`ViewToolsContext`: the place, held by `routes/_site/views.$type.tsx` and drawn by `filter-bar.tsx`; `ViewTools`: a view draws into it; `ViewCount`, `ViewOptions`, `OptionSwitch`; `ToolButton`: a tool that is an icon; `GoToSelected`: Go to the selected item, the same button in every view); how many pages one Go to may ask for on the board and the list, and how long a page it asks for: `GOAL_PAGES` and `pageToReach` in `apps/web/src/lib/go-to.ts`; each view's tools are in its own file (`list/list-view.tsx`, `board/board-view.tsx`, `plan/plan-view.tsx` with `plan-switches.tsx`, `work-item-graph/graph-toolbar.tsx`) |
| Tags: each tool's rules, merging a draft's tags at apply, colors across boards | `packages/core/src/labels.ts`; the tags in use `packages/db/src/tags.ts` (`GET /api/tags`, the agent's `list_tags`); chips and editor `apps/web/src/components/tag-chips.tsx`, `tag-editor.tsx`, `lib/tags.ts`; the filter is the Tags field of `filter-fields.tsx` |
| The graph's tree and each tool's hierarchy | `packages/core/src/tree.ts` |
| Exceptions (M21): items that show whatever the filters say | `Query.also` in `packages/core/src/schemas.ts`, `isException` in `query.ts`; `exceptionsOf` in `packages/db/src/query.ts`, a card's `also` and a level whose children are all exceptions in `graph.ts` (`showsAllUnder`); in the web app `lib/exceptions.ts`, `components/also-showing.tsx` (the filter bar's chip), `work-item-graph/use-exceptions.ts` (adding one from the graph or the Planning view), `loaded-tree.ts` (the "Show 37 that don't match" card) and `use-tree-pages.ts` (reading what's loaded again when they change) |
| The query line (M22): the filters as text | `packages/core/src/query-text.ts` (`parseQueryText`, `printQueryText`, the errors), `Query.where` in `schemas.ts`, `whereMatches` in `query.ts`, `whereFilter` in `packages/db/src/query.ts`; `apps/web/src/components/query-line.tsx` (the line and the condition's chip), `lib/query-names.ts`; what it takes from JQL and WIQL in `docs/notes/query-language.md` |
| The agent's queries and counts (M22, M23) | `agentQuerySchema`, `modelQuerySchema` (the query as a model writes it), `queryOfAgent` and the count's shapes in `packages/core/src/agent.ts`; `agentCount` and `agentNames` in `packages/db/src/agent-reads.ts`; `POST /internal/query` and `/internal/count` in `apps/api/src/internal.ts`; `count_work_items` in `packages/tools/src/item-tools.ts`; the prompt in `apps/agent/src/prompt.ts` |
| What the model is sent of each tool, and what it reads when its input is refused | The tools' own JSON Schemas: `toolParameters()` in `packages/tools/src/tools.ts`, put in the request by `withOwnToolSchemas` in `apps/agent/src/model.ts`. "Nothing" as a model writes it (`""`, `None`, `null`): `meansNothing` and `said()` in `packages/core/src/agent.ts`. The refusal in words, with the field: `apps/agent/src/refused-input.ts` (also used by `evals/agent/run.ts`) |
| Blocked, blocking and late items (`blocked = yes`, `end < a day`) | The conditions in `packages/core/src/schemas.ts` and `query-text.ts`; `blockedFilter`, `blockingFilter`, `factsAmong` and `spanDay` in `packages/db/src/query.ts`; in memory `conditionMatches` in `packages/core/src/query.ts` with `planSpan` and `dayCompares` in `dates.ts`; one item's `blockedBy` and `blocks` in `agentItem` (`packages/db/src/agent-reads.ts`) |
| What a tool tells the model about its own query | `viewOpened` and `unlabeledFalseNote` in `packages/core/src/agent.ts`; `countView` in `packages/db/src/agent-reads.ts`; `POST /api/count` in `apps/api/src/app.ts`; `show_view`'s answer in `apps/web/src/components/agent-sidebar.tsx` (the chat), `apps/agent/src/app.ts` (MCP) and `evals/agent/run.ts`; the notes on search and count in `packages/tools/src/item-tools.ts` |
| The graph's dashed lines for links between cards | `POST /api/tree/links` (`readTreeLinks` in `packages/db/src/graph.ts`), `apps/web/src/components/work-item-graph/relation-lines.ts` (which and where), `relation-edge.tsx` (drawing), the toggle in `graph-toolbar.tsx` |
| The app's icon (the logo), in the top bar, the browser's tab and the title bar on Windows and Linux | `apps/desktop/shell/src-tauri/icons/icon.svg` (the drawing, the one copy), `apps/web/scripts/render-icons.mjs` (writes from it the Mac's `icon.png`, `public/app-icon.svg` as a copy, `public/favicon.svg` and `docs/logo.svg`), `apps/web/src/components/logo.tsx` (shows `app-icon.svg` in the top bar in a browser), `TitleBarMark` in `apps/web/src/components/window-buttons.tsx` (shows it in the title bar) |
| Report a bug: the top bar's bug, the dialog, its screenshot and GitHub's new-issue form | `apps/web/src/components/bug-report.tsx` (the button with its dot while a report is kept, and the dialog, beside Sync now in `top-bar.tsx`), `lib/bug-report.ts` (the title, the body, the address and the technical details), `lib/screenshot.ts` (the screenshot: the shell's, or the page drawn with modern-screenshot in a browser; the boxes burnt in; the clipboard), `components/screenshot-editor.tsx` and `lib/screenshot-boxes.ts` (Hide and Mark boxes drawn on it, in the report), the shell's `screenshot` command in `apps/desktop/shell/src-tauri/src/screenshot.rs` (the web view's own snapshot, per system), `lib/recent-errors.ts` (the last errors this window met, noted by the query client's caches in `main.tsx`); `e2e/bug-report.spec.ts`, and `e2e/webkit.spec.ts` for a drag in WebKit; what GitHub takes: `docs/notes/bug-reports.md` |
| The top bar's arrows, back and forward through the trail behind | `apps/web/src/components/nav-history.tsx` (the two arrows, what their shortcuts do, kept out of text fields, and `useCanGoForward`, the router's history with a high-water mark, since the router answers only for back); `main.tsx` raises the mark on every entry, so an entry arriving while the bar is away — the root's not-found and error pages replace the layout — is missed by none; the bar itself in `components/top-bar.tsx` |
| Settings: the settings as one list to scroll, the menu beside it that follows the list and lists a section's parts, what isn't a setting under a line in that menu (Secrets, About, Reset), the section and the setting in the address (`?section=ai&setting=ai.chat.model`), a part of a section there too (`?section=ai&part=skills`), and what sits above the list. Skills and MCP servers are under AI (2026-12-18), each a part of it with a heading, drawn by `components/ai-settings.tsx` | `SettingsPage` in `apps/web/src/components/settings-page.tsx` (`usePlaces` for what's in view and bringing a place there, `MenuLink`, the mark on Secrets, the search across the page with the Changed filter at its end, in a row that stays at the top of the scroll (`BAR`, `topEdge`), and `ChangedSettings`, the lines that wait for my yes with `WaitingSettings` in `components/waiting-settings.tsx`, what differs in one by `valueChanges` in `lib/value-changes.ts`, what's wrong in the file with `FileProblems`); the sections' names, which of them are the list, the places' ids, and which section a setting is in (`sectionOf`, core's own; `partSearch` for a part's address): `apps/web/src/lib/settings-sections.ts`; a part of a section: `components/settings-part.tsx`; the address in `apps/web/src/routes/_site/settings.tsx` |
| Settings: a setting as a row that saves by itself (M28) | `SettingRow`, its gear (`RowMenu`: Reset setting, Copy setting ID, Copy as JSON, Show in settings.jsonc) and the controls that follow from what a setting is (a switch, a choice, a text, a list, a time) in `apps/web/src/components/setting-row.tsx`; a setting that names a secret, as a window on Secrets where the token is added or replaced: `components/secret-slot.tsx`; how to get a tool's token, step by step at its row: `components/token-help.tsx`; which settings get an editor of their own: `setting.tsx` (`me-control.tsx`, `mapping-controls.tsx`, `ai-controls.tsx`); what a row is made from, pure and tested: `apps/web/src/lib/setting-rows.ts` (`settingOf`, `controlOf`, `valueWords`, `changedBySection`, `changedCount`, `jsonLineOf`, `titleParts`, `waitingSettings`, `putBack`); which line of the file a setting is on: `lineNumbers` in `packages/settings/src/store.ts`; the hooks: `useSettings`, `useSetting`, `useChangeSettings`, and `useConfirmSettings` and `useRenameSettingLines`, both made by `useChangeLines`, in `lib/queries.ts`; the calls in `lib/api.ts`. The sections: `connection-settings.tsx`, `mapping-settings.tsx`, `ai-settings.tsx`, `notification-settings.tsx`, `job-settings.tsx`, `secret-settings.tsx`. Browser tests: `apps/web/e2e/settings.spec.ts`, `secrets.spec.ts` |
| Settings: the connections and AI with its models (M24), the only place they come from | Each is a setting, a line of `settings.jsonc` (below). The shapes the services take, made from the lines: `connectedTools`, `unfinishedConnections`, `aiSettingsOf`, `tokenSecretOf`, `modelKeySecretOf` in `packages/core/src/settings-values.ts`; the older shapes and words in `packages/core/src/settings.ts`. Opening the tokens and keys the settings name: `readToolAccess`, `readModelAccess`, `readAgentModel` in `packages/db/src/settings.ts` (`app_secrets` through `secrets.ts`, which seals with the data folder's `settings.key` and `write.key`); `fromSettings` builds again after a change. What the page asks a model server: `POST /api/settings/ai/models` (its models) and `/ai/efforts` (the effort levels a model has) in `apps/api/src/settings-routes.ts`, `apps/api/src/model-list.ts` (asks `<address>/models`, and llama.cpp's `/props`), the levels a server named kept by `saveModelEfforts` in `packages/db/src/settings.ts`; on the page `apps/web/src/lib/model-server.ts` (`useModelList`, `useModelEfforts`). The embeddings call that sends its key: `embeddingsCall` in `apps/worker/src/models.ts`. Who uses them: the worker's readers and model clients (`apps/worker/src/live.ts`), the api's writers (`writersFromSettings` in `apps/api/src/apply/writers.ts`), the agent's chat model (`GET /internal/settings/model` in `apps/api/src/internal.ts`, `settingsModel` in `apps/agent/src/model.ts`), the command-line tools (`apps/desktop/src/cli/data-folder.ts`, which reads the folder's settings once); readers and writers are built from them in `packages/connectors/src/config.ts` |
| Variables, `${variable:name}`, and Settings › Variables (M38) | What a reference is, filling one in, sluis's own names and what they're made from, the checks on mine and the page's list: `packages/core/src/variables.ts`. Where a line is filled in before its check, kept as it's written, and held for my yes: `readLine` and `resolveSettings` in `settings-layers.ts`. `variables.jsonc`: `packages/settings/src/variables-store.ts`, opened by the settings' store (`store.ts`: `variables`, `valuesFor`, `state().written`); this computer's address, name and user: `machine.ts` there. The chat model's context, asked of its server and kept (`sluis.chatContext`): `apps/api/src/chat-context.ts`, and `readModelContext` in `packages/db/src/settings.ts`. The routes, public port only: `apps/api/src/variables-routes.ts`. What refuses to start without a value: `variablesMissing`, in `terminals/life.ts` and `packages/mcp-servers/src/pool.ts`. The section: `apps/web/src/components/variable-settings.tsx`; what each is now, under a setting: `variables-now.tsx`. The Qwen Code kind that names the chat model's: `kindOfTemplate` in core's `terminals.ts` |
| Secrets by name, and Settings › Secrets (M28) | What a name and a reference (`${secret:name}`) are, what a secret is for (reading or changing), the day it runs out and the page's list: `packages/core/src/secrets.ts`. The six settings that name one: `secret` in `settings-list.ts`; which secret each uses: `secretsUsed` in `settings-layers.ts`. Listing, saving and removing one, sealed with the key its use has, and its day: `listSecrets`, `saveNamedSecret`, `saveSecretDay`, `removeNamedSecret` in `packages/db/src/settings.ts` (`openSecrets` there refuses one saved for the other use). Which tokens run out soon, for the banner and the daily check: `tokenDatesOf` and `tokenExpiryOf` in `packages/core/src/settings-values.ts`. The routes, public port only: `apps/api/src/secrets-routes.ts`. The section, a table with New secret in a dialog: `apps/web/src/components/secret-settings.tsx`; how near a secret's day is and which secrets want looking at, for the table and the mark in the page's menu: `apps/web/src/lib/secret-rows.ts` |
| Terminals: clusters, the settings and the shapes (M31) | `apps/api/src/terminals`, `packages/clusters/src`, `packages/core/src/terminals.ts`, `apps/web/src/components/terminals`. Part by part in "Terminals: the page and the api" and "Terminals: clusters, the settings and the shapes", below the table |
| A terminal's screen, read by the agent once for each yes (M33) | The tool's input, the read's and the answer's shapes, blanking out (`blankSecrets`), the lines it gets (`screenForAgent`) and the frame (`framedScreen`): `packages/core/src/terminal-reads.ts`. The tool `read_terminal` (`readTerminalTool`) in `packages/tools/src/terminal-tools.ts`, with the client's `askTerminalRead`, `waitTerminalRead` and `cancelTerminalRead` in `internal-api.ts`; its prompt line in `terminalsPart`, `apps/agent/src/prompt.ts`. The agent's port: `POST /internal/terminal-reads` and `…/:id/wait`, `…/:id/cancel` in `apps/api/src/internal.ts`, handed `terminalReads` as functions. The reads, in memory: `apps/api/src/terminals/reads.ts`, made in `apps/desktop/src/desktop.ts` (and `e2e-server.ts`) for both ports; the screen's lines with the secrets blanked out: `readScreen` in `life.ts`, from `lines()` in `screen.ts` and `session.ts`; my answer: `GET /api/terminals/reads`, `POST …/reads/:id/allow` and `…/decline` in `routes.ts`. The page: the card `apps/web/src/components/terminals/terminal-read.tsx`, placed for each `read_terminal` call in `agent-messages.tsx`, with its step in `agent-steps.tsx` and `useTerminalReads` in `lib/queries.ts`. The eval runner reads `given.screen` (`evals/agent/run.ts`) |
| A terminal's memory and processors (M31) | The limit a start sends, and why the cluster ended one: `packages/clusters/src/terminal.ts` (`resourcesOf`, `endedBecause`). The guard in the container, which ends the command that uses the most close to the limit: `packages/clusters/src/memory-guard.ts`, told to the page by `took` in `apps/api/src/terminals/life.ts`. What a cluster gives one terminal: `limits` in `terminal.ts`, `limitScale` in `packages/core/src/terminals.ts`, and the sliders, `apps/web/src/components/terminals/limit-slider.tsx` |
| What a kind of terminal needs that its network won't let through (M33) | From the settings alone: `packages/core/src/kind-addresses.ts` (`kindAddresses`, `kindAddressChecks`). Said in `apps/web/src/components/terminals/new-terminal-dialog.tsx`, for the network and the cluster chosen, and read by the agent with the settings (`agent-settings.ts` in core). Whether a cluster holds a terminal to its network: `testNetwork` in `packages/clusters/src/terminal.ts` and `apps/api/src/terminals/life.ts`, kept by `packages/db/src/cluster-networks.ts` |
| External MCP servers (M32) | `packages/mcp-servers`, `apps/api/src/mcp-servers`, `packages/core/src/mcp-servers.ts`, `apps/web/src/components/mcp-servers`. Part by part in "External MCP servers", below the table |
| Skills (M29, 2026-12-17) | **What one is**: the name, the settings' shape, the catalog for the prompt with its share of the context (`skillsPrompt`, `skillsThatFit`), the note of one I named (`withSkillNote`), and a change the agent proposes (`resolveSkillProposal`, `applySkillOp`): `packages/core/src/skills.ts`. **The folder**: `packages/skills/src/store.ts` (`openSkillsStore`; whole writes, links that leave the folder refused) over a `SKILL.md`'s text in `file.ts`; opened by `apps/desktop/src/desktop.ts`, which hands it to both ports and takes it away at Reset's part Skills. **What's kept beside it**: `packages/db/src/skills.ts` (changes that wait, and how often each was loaded), tables `skill_changes` and `skill_loads`. **For the agent**: `GET /internal/skills`, `…/:name` and `…/:name/proposals` in `apps/api/src/internal.ts`; the tools `load_skill` and `propose_skill` in `packages/tools/src/skill-tools.ts` (`skillsGiven`: the instructions a conversation has already; `asksInstructions`: whether a call asked for instructions, which compaction leaves, or for another file of the skill, which it clears); the prompt's part through `apps/agent/src/prompt.ts`; one I named, `namedSkillsOf` in `apps/agent/src/notes.ts`; kept by compaction in `compaction.ts`. **On the page**: `/api/skills…` in `apps/api/src/skills-routes.ts`; the list with its switches, `apps/web/src/components/skills/skill-settings.tsx`, a part of AI on the Settings page since 2026-12-18 (`components/ai-settings.tsx`), what the agent wrote as a card there and in the conversation, `skill-change.tsx` (placed under the answer by `proposalIdsOf` in `agent-steps.tsx`, in the frame of `components/proposal-card.tsx`); the list at a `/` in the message box, `command-offers.tsx` with `lib/agent-commands.ts`; the count on Settings in `nav-menu.tsx`. Browser tests: `apps/web/e2e/skills.spec.ts`, with the scripted model's lines in `apps/agent/test/fake-llm.ts` ("Write a skill NAME: … Steps: …"). Evals: the cases `skill-…` in `evals/agent/cases.yaml`, and `--no-skills` |
| Learning from a conversation (M29, 2026-12-17; `/learn` alone since 2026-12-18) | **What's given and told**: `packages/core/src/look-back.ts` (`conversationSaid`: my messages, the agent's answers and its calls, never a result's text, and of a failed call only which kind of failure, `failureOf`; `lookBackPrompt`, `lookBackMessage`; the budgets). **The conversation, with what was proposed before**: `packages/db/src/look-backs.ts` (`readLookBack`); the route `/internal/look-backs/:threadId` in `apps/api/src/internal.ts`. **The look back**: `apps/agent/src/look-back.ts` (`lookBack`), `POST /agent/learn` in `app.ts`; its tools in `packages/tools/src/look-back-tools.ts`. **On the page**: `/learn` in `lib/agent-commands.ts` and `agent-sidebar.tsx` (`lookBackAt` in `lib/agent-writing.ts`); what it came to, kept as an activity message (`lib/look-back.ts`) and drawn by `components/look-back.tsx`, which also has `ChangeFrom`, the conversation a proposal at Memories or Skills is from (opened through `lib/ask-agent.tsx`). Browser tests: `apps/web/e2e/learning.spec.ts`, with the scripted model's "Next time, …" in `apps/agent/test/fake-llm.ts`. Evals: `pnpm eval:learning`, `evals/agent/learning.ts` and `learning.yaml`; with `--then`, the question asked afterwards as cases of `pnpm eval:agent` (`casesAfter` in `learning-checks.ts`) |
| A field's agent and its memory (M30, M35) | `packages/core/src/field-agents.ts`, `apps/agent/src/field.ts`, `apps/web/src/components/memories-page.tsx`. Part by part in "A field's agent and its memory", below the table |
| General knowledge, and `memories.jsonc` (M30) | `packages/memories/src/store.ts`, `packages/core/src/knowledge.ts`. Part by part in "General knowledge, and `memories.jsonc`", below the table |
| Searching the settings (M28) | The search over the list's titles, ids and descriptions: `searchSettings` in `packages/core/src/settings-search.ts`. The field, which the Activity page has too: `SearchBox` in `apps/web/src/components/search-box.tsx`. Its results on the page, and the words a section is found by: `SearchResults` and `words` in `apps/web/src/components/settings-page.tsx` |
| The agent reads sluis's own settings (M33) | What it reads, from plain facts: `agentSettingsReading` in `packages/core/src/agent-settings.ts` (a section's settings with their values, where each is from, restricted or not, a line that waits and what's wrong, and what sluis last found in words; without a section, what's wrong in each), with `settingPlace` for `show_setting`. The route: `GET /internal/settings` in `apps/api/src/internal.ts`, gathered by `apps/api/src/agent-settings.ts` (the settings' state handed in by `apps/desktop/src/desktop.ts` as `settingsStateForAgent`, never the store; `listSyncStates`, `listSecrets`, `readJobRuns`, `readClusterNetworks`, `listTerminals` from `packages/db`). The tools: `read_settings` (`readSettingsTool`) and the client tool `show_setting` in `packages/tools/src/settings-tools.ts`, the chat's only; the prompt's part `SETTINGS_PART` in `apps/agent/src/prompt.ts`; the page's half of `show_setting` and its steps in `apps/web/src/components/agent-sidebar.tsx` and `agent-steps.tsx`; the scripted model's "Check the settings" in `apps/agent/test/fake-llm.ts`. **A change it proposes**: what may be proposed and the check (`agentMayPropose`, `checkSettingsProposal`, `settingsProposalView`) in the same core file; kept in `settings_proposals` by `packages/db/src/settings-proposals.ts` from `POST /internal/settings/proposals`; read, applied (through the same checks as `PATCH /api/settings`) and declined in `apps/api/src/settings-routes.ts`; the tool `propose_settings` in `packages/tools/src/settings-tools.ts`; the card in `apps/web/src/components/settings-proposal.tsx` (its frame: `proposal-card.tsx`), placed under the answer by `proposalIdsOf` (`agent-steps.tsx`) in `agent-messages.tsx` |
| Settings as a file, `settings.jsonc` (M28) | `packages/core/src/settings-list.ts`, `packages/settings/src/store.ts`. Part by part in "Settings as a file, `settings.jsonc`", below the table |
| AI on or off (Settings, under AI), and what hides with it | No setting of its own: on while the chat model has its address and its name. `aiSettingsOf` in `packages/core/src/settings-values.ts` makes the model from the two, `aiOn` in `settings.ts` says whether there is one; `meta.ai` from `GET /api/meta` (`apps/api/src/app.ts`); `readAgentModel` gives the agent no model while there's none (`AI_OFF` in `apps/agent/src/model.ts`); the worker uses the models while AI is on, since `aiSettingsOf` gives no embeddings model without a chat model (`modelSettingsOf` in `apps/worker/src/models.ts`). The line the switch there was (`ai.enabled`) left in a file: `GONE_SETTINGS` in `settings-list.ts`, passed over by `resolveSettings` and taken out by the store's `change`. On the page: the badge on Chat model in `ai-settings.tsx`. In the web app `useAiOn` (`lib/queries.ts`, with what the api said last kept as `planner.ai` for a load that's still asking) leaves out the agent's sidebar (`routes/_site.tsx`), Ask the agent (`command-menu.tsx`) and the writing buttons (`new-item-dialog.tsx`, `DescriptionField` in `item-fields.tsx`). While it's off nothing of AI is there (`CLAUDE.md`, hard rule 10; `PLAN.md` M39): the api answers `AI_IS_OFF` (core's `settings.ts`) on `AI_ROUTES` (`apps/api/src/app.ts`), the agent's port on all but `/internal/settings/model` (`internal.ts`), the embeddings job's Run now (`job-routes.ts`), and a terminal's MCP servers and proposals (`terminals/life.ts`); the agent's `/agent/mcp` answers `MCP_AI_OFF`; the web leaves out Memories (`nav-menu.tsx`, `memories-page.tsx`, `command-menu.tsx`), the settings for a model (core's `isAiOnlySetting` and `isAiOnlyPart` in `settings-list.ts`, used by `ai-settings.tsx`, `settings-page.tsx`, `command-menu.tsx`, `shortcut-settings.tsx`, `notification-settings.tsx`), the embeddings job (`job-settings.tsx`), New terminal's MCP row (`terminals/new-terminal-dialog.tsx`) and the judge's words (`item-details.tsx`, `duplicate-scan.tsx`, `duplicate-pair.tsx`), and `useMemories`, `useSkills`, `useMcpServers`, `useTerminalReads` and `useTerminalProposal` don't ask |
| Who "me" is: found from each read token, or picked under the connection | `whoAmI` in `packages/connectors/src/{jira,azure-devops,github}/reader.ts` (how each tool is asked: `docs/notes/who-am-i.md`); `detectMe` in `apps/worker/src/jobs.ts` (a connection's first poll, every full sync); kept by `saveDetectedMe` in `packages/db/src/settings.ts` (`me-found`), which is the layer under the settings `connections.jira.me`, `connections.azureDevOps.me` and `connections.github.me`; `myIdsOf` in `packages/core/src/settings-values.ts`; a chosen one must be someone the sync has seen (`isKnownPerson`, checked in `apps/api/src/settings-routes.ts`); used by `GET /api/meta` (`me`), `/internal/meta`, and the sync's notifications; the pick in this window while nobody is named: `apps/web/src/lib/me.ts` |
| Settings: the version (About) | `apps/web/src/components/settings-page.tsx` (`/settings`); the version, commit and build time from `apps/web/vite.config.ts` (`__SLUIS_ABOUT__`); its updates parts are `VersionWithUpdates` and `UpdateModeRow` (below) |
| Updates on the page (M27, step 9d), in the app's own window only: Restart to update, Settings' About (Check for updates beside the version, how it's going below it, Look for new versions), the command menu | `apps/web/src/lib/updates.ts` (the shell's four commands through the `invoke` Tauri puts in the window, its `sluis:update` events, checked with zod; `useUpdates`, undefined in a browser; what About says), `components/update-button.tsx` (the top bar's), `components/update-settings.tsx` (in About's list: `VersionWithUpdates`, the version with Check for updates or Restart to update beside it and the status below; `UpdateModeRow`, Look for new versions, the mode), the Updates group in `components/command-menu.tsx`; tested with a stand-in shell in `apps/web/e2e/updates.spec.ts`. The shell's side: `apps/desktop/shell/src-tauri/src/updates.rs` |
| Settings › Notifications (M27, step 8): which kinds show and a comment's first words, once for the app, and Send a test | The settings `notifications.*`, read by `notificationSettingsOf` in `packages/core/src/settings-values.ts` and by `showNotification` in `apps/worker/src/notify.ts`; `apps/web/src/components/notification-settings.tsx`; Send a test: `POST /api/settings/notifications/test` in `apps/api/src/notification-routes.ts` |
| The window never scrolls, only what's in it | `apps/web/src/index.css` (`overflow` on `html` and `body`), the views' least height (`min-h-48`: `work-item-graph.tsx`, `plan-view.tsx`, `list-view.tsx`, `board-view.tsx`) and the page that scrolls when they don't fit (`routes/_site/views.$type.tsx`); `e2e/window-scroll.spec.ts` |
| What's new (M27, step 9d): once on a new version's first start, and from the command menu | `CHANGELOG.md` at the root (an entry per version, written when it's tagged), read by `apps/web/src/lib/changelog.ts`, shown by `components/whats-new.tsx` (in the layout, `routes/_site.tsx`); the version before from `GET /api/version` in `apps/desktop/src/desktop.ts` (`appVersionSchema` in `packages/core/src/version.ts`; the folder's `version.json`, kept across a reset's runs) |
| Settings: About's Reset, a dialog with the parts I pick or a factory reset (desktop app only, M26; a part for each kind of data and each file since M37) | The parts, their words and where each is kept: `packages/core/src/reset.ts`. The tables each part empties: `RESET_TABLES` and `resetData` in `packages/db/src/reset.ts`, with `forgetSettings` in `settings.ts` (every secret with Secrets; what's kept under settings.jsonc with it). settings.jsonc put aside: `putSettingsFileAside` in `packages/settings/src/store.ts`, called in `startRun`. The routes: `GET` and `POST /api/reset` in `apps/api/src/reset-routes.ts`, registered only when `createPublicApp` gets `reset`. The restart: `startDesktop` and `startRun` in `apps/desktop/src/desktop.ts` (the next run clears what was picked before anything opens), `emptyFolder` and `forgetKeys` (new keys, with Secrets) in `folder.ts`. The page: `apps/web/src/components/reset-settings.tsx`, `lib/reset.ts` (this window's choices, the wait for the next run), `useResetStatus` in `lib/queries.ts` |
| The job queue from the api's side | `jobsOn` in `apps/api/src/jobs.ts`: Run now, the schedules and how each run went, through the desktop's pg-boss |
| Settings: the background jobs (when they run, Run now, how each run went) | `apps/web/src/components/job-settings.tsx`, `job-icon.tsx` (each job's icon; the activity uses them too), `lib/jobs.ts` (their words); `GET /api/jobs`, `POST /api/jobs/:key/run` in `apps/api/src/job-routes.ts`, with pg-boss through `apps/api/src/jobs.ts`; when each runs is a setting (`jobs.syncChanges.*`, `jobs.fullSync.*`, `jobs.dailyCheck.*`), made into the schedules by `jobSchedulesOf` in `packages/core/src/settings-values.ts` and put in pg-boss by `apps/api/src/settings-follow.ts`; the runs (`job_runs`) in `packages/db/src/jobs.ts`; the shapes and crons in `packages/core/src/jobs.ts`; the worker reads the schedules in `apps/worker/src/worker.ts` and records each run in `recorded.ts`, which writes a failed one in the log too. The embeddings job is also run when its model changes (`followSettings`), and Settings, AI says under the embeddings model how it's doing: `embeddingsState` in `apps/web/src/lib/jobs.ts`, `EmbeddingsDoing` in `ai-settings.tsx` |
| Chat conversations kept across windows | `packages/core/src/chat.ts`, `packages/db/src/chats.ts`, `apps/api/src/chat-routes.ts` |
| A message queued while the agent answers, and a sent one changed to start again from it | What waits and when it goes: `apps/web/src/lib/agent-queue.ts`. The list above the message box: `components/agent-queue.tsx`. The editor both use, and a sent message's pencil: `MessageEditor` and `UserMessage` in `components/agent-messages.tsx`. Kept and sent by `ChatConversation` in `components/agent-sidebar.tsx` (`deliver`, `resend`). Tests: `lib/agent-queue.test.ts`, `e2e/chat.spec.ts` |
| Attachments and images in descriptions | `apps/api/src/attachment-routes.ts`, `packages/db/src/attachments.ts`, `apps/web/src/components/item-attachments.tsx` |
| Live updates | `packages/db/src/events.ts`, `apps/api/src/events.ts` (the hub, and `tellPages`, which a route announces with), `apps/web/src/lib/live-updates.ts` |
| Who may call (no sign-in since M27: the desktop app's own window, and the agent's token) | `apps/desktop/src/key.ts` (the key made at each start), `apps/desktop/src/web.ts` (the Host check, `/agent` passed on with the agent's token), `apps/api/src/origin.ts` (same origin), `apps/agent/src/auth.ts` (only what carries the agent's token) |
| Environment variables (how a process runs; no tool, token or model: those are Settings') | `apps/*/src/env.ts`, `packages/connectors/src/config.ts`, `packages/db/src/secrets.ts` (the two settings keys), `.env.example` |
| Traces, metrics, logs | `packages/telemetry/src/index.ts` (`ConsoleLineProcessor` writes each log line at once, so a refusal to start is seen), `apps/worker/src/telemetry.ts`. The agent's: `apps/agent/src/tracing.ts` (`toolCallMiddleware` around the model's calls; the tracer and the meter are OpenTelemetry's own, asked for by `agentTracer` and `agentMeter` under the service's name, `AGENT_SERVICE`) |
| Looking after it: the data folder, the log, rotating tokens, lost keys, Reset, a backup | `docs/runbook.md`. There's no deployment since M27: the cluster's chart and images left the repository on 2026-12-08 (`PLAN.md` section 16) |
| The desktop app (M25, M26): everything in one process, no cluster | `apps/desktop/src/desktop.ts`. File by file in "The desktop app: everything in one process", below the table |
| The desktop app's shell (M25, M27): the window, and the app as a file | `apps/desktop/shell/src-tauri/src/main.rs`, `apps/desktop/shell/build.mjs`. Part by part in "The desktop app's shell", below the table |
| A version's release, and its notices (M27, step 9e) | `.github/workflows/release.yml` (a tag: Windows' and Linux's builds, then a draft release with them) and `scripts/release.mjs` (`draft` for that job; `pnpm release mac` on the Mac, the Mac's update, its disk image and `latest.json`; `manifest`, `latest.json` alone; README step 18); `.github/workflows/repositories.yml` and `scripts/repositories.mjs` (sluis's apt and dnf repositories on GitHub Pages, made whole from the last three published releases and signed with the repository key, README step 17); `apps/desktop/shell/linux/` (the `.deb`'s question whether to add the apt repository: `debconf.templates`, `postinst`, `postrm`, and the key's public half, `repository.asc`, named in `tauri.conf.json` under `bundle.linux.deb`); `scripts/notices.mjs` (`THIRD-PARTY-NOTICES.txt` in every bundle, written by `shell/build.mjs`; the standard texts in `scripts/license-texts/`, the AppImage runtime's in `appimage-runtime.txt`); `LICENSE` (Apache-2.0); `CHANGELOG.md` (each version's notes); what it found in `docs/notes/updates.md`, "What 9e found" |
| The agent as the desktop app starts it | `apps/agent/src/index.ts`; `API_INTERNAL_URL` and `AGENT_STOP_WITH_STDIN` in `env.ts` (it listens on 127.0.0.1 alone), the token check in `auth.ts` |
| Development: `pnpm dev` and the tools beside it | `scripts/dev.mjs` (the key, the folder `.sluis-dev`, the backend under watch and Vite), the dev proxy in `apps/web/vite.config.ts` (`proxyTargets`), the desktop's `dev` script |
| The pretend tools for sample data | `apps/api/src/apply/fake-writers.ts`, `packages/connectors/src/fake-tool.ts` |

The features with the most parts have a part of their own here, in the table's order.

### Terminals: the page and the api

`PLAN.md` M31; what's still to try in the built app is in its section 19. The page's files are in
`apps/web/src`. The clusters, the settings and the shapes are the next part.

- **The page**, `components/terminals/terminals-page.tsx`: the list, where the selected row and a
  row the pointer or the focus is on show Stop while it runs and Remove behind a yes otherwise
  (`RowButton`, the one `RemoveDialog` on the page); the selected one in the address (`?terminal=`);
  its bar with Show the task and Files; the lines on how it started or ended. `?new`, `?for=<item>`
  and `?proposal=<id>` open New terminal. The list is `useTerminals` in `lib/queries.ts`, read again
  on `terminals.changed` (`lib/live-updates.ts`).
- **Files**, beside the terminal, `files-panel.tsx`: what changed or all of it as a tree
  (`lib/file-tree.ts`), each file marked, a tick for each file and folder, an arrow that downloads
  one, and Download and Update originals for the ticked ones, with Update originals' yes in
  `home-dialog.tsx`.
- **The terminal itself**, `terminal-screen.tsx`: xterm.js on the stream's events, what's typed and
  the window's size as posts, the stream asked for again when it's over, refused or silent.
- **New terminal**, `new-terminal-dialog.tsx`:
  - the task: a work item searched for with `ItemSearch` from `parent-search.tsx` or none, with
    Show, and Context, my own words (`words` on a start);
  - the kind by its name, with Pod settings, a button to Settings › Terminals, where its image,
    command and config files are, and the cluster;
  - the folders whose copies go in, each looked at first, with Copy them too for its `.git`'s
    sign-ins;
  - its environment: the kind's texts and the secrets by name, each with Leave out, and Add for a
    secret for this start alone;
  - the network for this start, the kind's to start with, with its list and the warning when nothing
    is listed (`NOTHING_LISTED_WARNING` in core), and only the internet on a cluster known not to
    hold it (`networkChoosable`);
  - the MCP servers' trees of tools for this start, `mcp-tree.tsx`. Settings and the files' panel
    take only its `stateOf` and `PARTLY`, for a checkbox that's partly on.
- **The agent's proposal**: its card in the chat panel, `terminal-proposal.tsx` (Start… and Don't
  start; its frame is `components/proposal-card.tsx`), placed under the answer by `proposalIdsOf`
  in `agent-steps.tsx` and read with `useTerminalProposal`. The tool is `propose_terminal` in
  `packages/tools/src/terminal-tools.ts`, given while terminals are on and never on the MCP
  endpoint; the prompt's part is in
  `apps/agent/src/prompt.ts`. The agent's port keeps a proposal, `POST /internal/terminal-proposals`
  in `apps/api/src/internal.ts`, with the kinds at `GET /internal/terminal-kinds`.
- **The ways in**: the menu's button with its count (`TerminalsItem` in `nav-menu.tsx`), Terminals
  and New terminal in `command-menu.tsx`, and Open a terminal in `item-actions.tsx`, a button of its
  own beside the group of actions. All only while terminals are on (`useTerminalsOn` in
  `lib/queries.ts`).
- **Settings › Terminals**: the section `components/terminals/terminal-settings.tsx`, and the
  controls of its settings in `terminal-controls.tsx`, with `useTerminalClusters` in
  `lib/queries.ts`:
  - kubectl's file, as `KUBECONFIG` writes it;
  - the contexts, with the look before one is switched on and Make it ready;
  - the Mac's Local Network link under one on the local network that doesn't answer
    (`LocalNetworkHint`, `mayBeOnLocalNetwork` in core);
  - whether one switched on holds a terminal to its network, with Test again, tested after a
    switch-on (`NetworkLine`), and a pod's list not to be chosen where none does (`useUnheld`);
  - the pods (a kind of terminal each, and `kind` in the code) with their secrets by name and their
    config files, `KindFiles`, with Add a file from `CONFIG_FILE_TEMPLATES` and the line beside
    Setup when its setup writes over one, from `configFilesOverwritten`;
  - the hours an ended one stays.
- **The api**, `apps/api/src/terminals`: public port only, and the only folder that imports
  `packages/clusters` (hard rule 9, `.dependency-cruiser.cjs`). It's made in
  `apps/desktop/src/desktop.ts`, which lets a start under way finish (`writes.ts`) and names the
  data folder and the copies beside it as never to be copied.
  - `routes.ts`, a terminal: `GET` and `POST /api/terminals`, `POST …/:id/stop`, `DELETE …/:id`
    (`?forget=true`: the list alone), `POST …/:id/seen`, `GET …/:id/task`,
    `GET /api/terminals/task?item=`, `POST /api/terminals/folder`,
    `GET /api/terminals/proposals/:id` and `POST …/proposals/:id/decline`.
  - `routes.ts`, its files: `GET …/:id/files`, `…/files/one?path=`, `POST …/files/ticked` (a
    download's list, kept for 10 minutes), `GET …/files/archive?which=changed|ticked|all` (streamed
    by `download`), and `POST …/files/home/look` and `…/files/home` (Update originals).
  - `routes.ts`, its screen: the stream `GET …/:id/stream`, with `POST …/:id/input`, `…/size` and
    `…/looking`.
  - `routes.ts`, the clusters: `GET /api/terminals/clusters` (`clusters-view.ts`, with what's known
    of each enabled one's network), `POST /api/terminals/clusters/look`, and
    `POST /api/terminals/clusters/network`, the test container (`testNetwork` in `life.ts` and
    `packages/clusters/src/terminal.ts`). What it and each start find is kept in `cluster_networks`
    (`packages/db/src/cluster-networks.ts`); a list is refused at a start where it isn't held
    (`networkChoosable` in core).
  - `life.ts`: a start in its order (the task's file from the item, the proposal and my words, or
    `noTaskFile`; the network chosen for it or the kind's, kept in its `profile`), bringing one up
    (the names in its network looked up in the container and let through, `letNamesThrough`; the
    kind's config files written before the setup), holding its stream, hearing its bell and its end,
    the look at the cluster when sluis starts, Stop and Remove.
  - `folders.ts`: a folder of mine read for a copy (`.gitignore` with `ignore`, what's refused, the
    sign-ins in `.git/config`, the limits) and the archive that carries it in, with the list of what
    went in.
  - `files.ts`: the marks against that list, and a download's archive written again from the
    container's.
  - `home.ts`: Update originals, the only write in a folder of mine (hard rule 9): where a file goes
    home, what's there now against what went in, and the write from the container's tar, beside each
    file and then over it.
  - `mcp.ts`: sluis's MCP server in a terminal. The relay takes an opening from the container's
    hold, checks its token and switch, and posts each line to the agent's `/agent/mcp` with the
    tools ticked for it (`agentMcp`; the header `MCP_TOOLS_HEADER` in `packages/core/src/agent.ts`,
    which `apps/agent/src/mcp.ts` narrows its tools to). The token, one for every terminal, is made
    in `life.ts` from the settings key. The drafts' label from the terminal's name is
    `mcpDraftsSummary` in `packages/core/src/agent.ts`, read in `apps/agent/src/app.ts`.
  - `session.ts`: one stream for many windows.
  - `screen.ts`: the screen the backend keeps (`@xterm/headless`; `screen-writer.js` with its types
    beside it).
- **The database**: `terminals` (`packages/db/src/terminals.ts`; a start's secrets are opened by
  `readTerminalSecrets` in `settings.ts`) and `terminal_proposals` (`terminal-proposals.ts`).
- **The shapes**: `packages/core/src/terminal.ts`, `terminals.ts`, `terminal-proposal.ts` and
  `task-file.ts`.

### Terminals: clusters, the settings and the shapes

`PLAN.md` M31. What was tried on Minikube: `docs/notes/terminals.md`.

- **The settings**, in `settings-list.ts`: `terminals.clusters.kubeconfig`, `.contexts`, which have
  terminals on while one is there (`terminalsOn`), `terminals.pods` and
  `terminals.removeAfterHours`.
- **What they hold**, `packages/core/src/terminals.ts`:
  - kubectl's files as text, a context enabled by name and address, a cluster's row and a look's
    answer;
  - a kind of terminal, `terminalProfileSchema`: its secrets by name, and its config files with
    their path's rules and the secrets they name (`secretsInFiles`, filled in at a start by
    `fillFileSecrets`);
  - `secretWrittenOut`, which `PATCH /api/settings` in `apps/api/src/settings-routes.ts` uses to
    refuse a saved secret's value in a config file or in its environment;
  - its network and `networkOf`, the names in its list (`networkNameOf`, `networkEntryProblem`,
    `networkNames`) and what they reach once looked up (`namesReach`), an address
    (`networkAddressOf`), and the private ranges;
  - its MCP servers with their tools on, `terminalMcpSchema`, and each server's tools in groups with
    their sizes, `TERMINAL_MCP_TOOLS`;
  - the templates Add a pod starts from: Qwen Code's, with the Qwen team's image and
    `QWEN_CODE_MODEL_STEP`, its setup that asks the server for its model, run against a server in
    `packages/clusters/src/qwen-model-step.test.ts`;
  - the kubectl that makes a namespace ready, with its YAML inside the first command, for a Mac's
    and Linux's shell or PowerShell (`makeReadyCommands`).
- **The task's file** a terminal started on an item gets, capped, my words before it
  (`wordsTaskFile`), and the file with no task (`noTaskFile`): `packages/core/src/task-file.ts`.
- **A terminal as the list has it**, its states, what a start asks for, sluis's first lines on its
  screen and how its end reads: `packages/core/src/terminal.ts`.
- **The cluster's side**, all of it in `packages/clusters/src`:
  - `kubeconfig.ts`: kubectl's files read and merged by hand, a context described without its
    sign-in, and its sign-in for one call.
  - `client.ts`: a call over HTTPS and a stream over a WebSocket, with what a failure means.
  - `terminal.ts`: a terminal as a Job with its Secret and NetworkPolicy, sluis's lines, start,
    look, attach, progress and its watch, a config file written at its path (`writeConfigFile`), the
    copies in and the files' list, checksums and downloads out, Stop, remove and the network's
    check, a name looked up in the container (`lookUp`) and the second NetworkPolicy for what it
    found (`allow`, `namesPolicyOf`), and sluis's MCP servers in it: the file, the hold and a
    session. `terminalsOn` there is all of it for one cluster.
  - `mcp.ts`: the scripts of those three in the container, `/sluis/mcp` among them.
  - `tar.ts`: tar written and read by hand.
  - `namespace-yaml.ts`: the namespace's YAML, which the clusters' list carries to the page.
  - `clusters.ts`: the one entry the api uses, which holds a context to the address it was enabled
    with.
  - `pretend.ts`: the pretend cluster for sample data and the browser tests.
  - `fixtures/minikube.json` and `replay.ts`: for its tests, what Minikube answered.

### External MCP servers

`PLAN.md` M32: servers I add under Settings › AI › MCP servers, whose tools the chat's and the
fields' agents may call, and a terminal's program too.

- **The settings** `ai.mcp.servers` and `ai.mcp.tools` in `settings-list.ts`, both restricted, with
  their checks in `packages/core/src/mcp-servers.ts`:
  - a server's line as other clients write it (a command with `args` and `env`, or a `url` with
    `headers`, and sluis's own `container` form);
  - a key only as `${secret:name}` in `env`, `headers` or the address, and never in `args`
    (`holdsKey`);
  - the secrets a line names (`secretsOfMcpServers`, which Secrets lists through the setting's
    `secretsIn`);
  - a tool's name for the model (`agentToolNameOf`), why one can't be switched on (`mcpToolProblem`,
    with `SLUIS_TOOL_NAMES`, which packages/tools' test holds to its tools), and its size
    (`mcpToolSize`);
  - the page's shapes (`mcpServersViewSchema`);
  - a pasted config read for Add: `packages/core/src/mcp-paste.ts`.
- **The package**, `packages/mcp-servers`: `ServerPool` in `pool.ts` starts a server by its command
  (the SDK's stdio transport, in its own folder, its error output kept in `error-lines.ts` with its
  secrets hidden) or reaches one at an address, lists its tools, makes a call with a time limit,
  follows a change of the settings, and stops it after a while. The `PATH` a command is looked for
  on and started with: `startPath` and `USUAL_FOLDERS` in `pool.ts`. One turn holds a server at a
  time (`hold.ts`). Its tests run `test/scripted-server.mjs` and a server over HTTP made in the
  test, never a real one.
- **The api's part**, `apps/api/src/mcp-servers`, made in `apps/desktop/src/desktop.ts` and the e2e
  api, and followed by `settings-follow.ts` (`follows: "mcp"`):
  - `apps/api/src/mcp-servers/servers.ts`: the pool for a run, the page's view, a look, switching
    tools with what I saw, after asking the chat model's server whether it takes them in
    `model-check.ts`, Add, Change and Remove, and `mcpServersFolderOf`
    (`<data folder>-mcp-servers`).
  - `routes.ts`: `/api/mcp-servers`, public port alone.
  - A server's folder is emptied by `remove` and `emptyFolder` in `servers.ts`
    (`DELETE /api/mcp-servers/:name/folder`).
- **The page**, in `apps/web/src/components/mcp-servers`:
  - `apps/web/src/components/mcp-servers/mcp-settings.tsx`: the two settings' controls, the warning,
    the calls.
  - `add-mcp-servers.tsx`: Add and Change.
  - `try-mcp-tool.tsx`: Try it, one call of a tool I choose (`POST /api/mcp-servers/:name/try` →
    `tryTool` in `servers.ts`, with core's `mcpInputFields`, `mcpExampleInput` and
    `mcpResultPlain`). What a failure says of a screen or a proxy the server was started without is
    core's `mcpEnvironmentHint`, added by the pool and the api.
  - Browser tests: `apps/web/e2e/mcp-servers.spec.ts`.
- **sluis's own server in the list**: the first row of the servers' table, built in, with its tools
  in their groups and a tick on each, and the row of its setting that says which are off.
  - The page: `apps/web/src/components/mcp-servers/sluis-server.tsx` (`SluisServerRows`,
    `SluisToolsControl`), drawn first by `McpServersControl` in `mcp-settings.tsx`, switched by
    `useSwitchSluisTools` in `lib/queries.ts`.
  - The setting `ai.mcp.sluisToolsOff` (restricted) in `settings-list.ts`, its check
    `sluisToolsOffSchema` in core's `mcp-servers.ts`, and the tools that are on, `sluisToolsOn` in
    core's `terminals.ts`.
  - The agent's MCP endpoint leaves the others out at each message: `allowed` in
    `apps/agent/src/app.ts`, which asks `GET /internal/sluis-mcp-tools` (`apps/api/src/internal.ts`,
    the client's `sluisToolsOff`). A terminal's start that ticks one is refused in
    `apps/api/src/terminals/life.ts`.
  - Browser tests: `apps/web/e2e/mcp-servers.spec.ts` and `terminals.spec.ts`.
- **For the agents**:
  - The api hands `servers.ts`'s `agentTools`, `agentCall` and `release` to
    `apps/api/src/internal.ts` (`/internal/mcp-tools`, `/internal/mcp-calls`,
    `/internal/mcp-holds/release`).
  - A result is framed by core's `mcpResultText` and cut at the length the call says (`maxChars`: a
    tenth of the model's context, or the room that's left, `nextResultChars` in
    `packages/core/src/model-context.ts`, sent by `roomOf` in `apps/agent/src/last-step.ts`).
  - The agent's client is in `packages/tools/src/internal-api.ts` and the tools in
    `packages/tools/src/mcp-tools.ts` (`mcpServerTools`). They're made at each turn in
    `apps/agent/src/app.ts` and at each press in `field.ts`, after sluis's own, their schemas sent
    as their servers wrote them (`keepServerToolSchemas` in `model.ts`), with the prompt's part
    `SERVER_TOOLS` in `prompt.ts` while one is on.
  - A call's step in the chat's panel: `serverStep` in `apps/web/src/components/agent-steps.tsx`,
    reading the answer back with core's `readMcpAnswer`. The fake model's "Echo … with <server>"
    calls a server's echo (`apps/agent/test/fake-llm.ts`).
  - A result from an earlier question goes back shortened: `apps/agent/src/earlier-results.ts` with
    core's `mcpResultShortened`.
- **The database**, `packages/db/src/mcp-calls.ts`: each call's row in `mcp_calls` (cleared after 30
  days when a call is written), what I saw of each tool that's on (`mcp-tools-seen` in
  `app_settings`) and the last look at each server (`mcp-looks`). A server's secrets are opened for
  reading only by `readMcpServerSecrets` in `settings.ts`.
- **In a terminal**:
  - A start's `mcp` by any server's name in `packages/core/src/terminals.ts` (`terminalMcpSchema`,
    `isSluisServer`, `mcpToolNamesOn`).
  - A server as a container gets it: `terminalFormOf` and `secretsOfTerminalForm` in core's
    `mcp-servers.ts`, with `isThisMachine`.
  - `servers.ts`'s `terminalLine` and `reach`, handed to the terminals' part as `servers`
    (`TerminalServers` in `apps/api/src/terminals/life.ts`, which checks a start and opens the way
    at each session, `openServer`).
  - The passage to one at an address: `packages/mcp-servers/src/passage.ts`. The relay's
    `passThrough` in `apps/api/src/terminals/mcp.ts` leaves out the tools I didn't tick, both ways.
  - One that has a command is started in the container by `mcpServe` and the script `SERVE` in
    packages/clusters' `terminal.ts` and `mcp.ts`, played in memory by `pretend.ts`
    (`mcp-tools <server>`, `mcp-call`).
  - New terminal's tree: `apps/web/src/components/terminals/mcp-tree.tsx` (`sluisTree`, without the
    tools of sluis's own I switched off, and `addedTree`) and `new-terminal-dialog.tsx`
    (`AddedServerWords`). Browser test in `apps/web/e2e/terminals.spec.ts`.

### A field's agent and its memory

`PLAN.md` M30, and M35 for an agent per place. A field of a work item can have an agent of its own:
a button at the field that writes it or suggests its value, from a task and what I told it to keep
in mind. Where the memories are kept, `memories.jsonc` in the data folder, is the next part.

- **What a field's agent is**, `packages/core/src/field-agents.ts`:
  - the fields, their kind, and the task each starts with;
  - the New item dialog's own (`newTitle`, `newDescription`, `newParent`: `NEW_ITEM_AGENTS`, with
    `writes` and `place` on each agent);
  - a field's agent at each place and the one a press there uses (`agentAt`, `placesOf`,
    `agentServing`; `fieldAgentPressAt` in `packages/core/src/memories.ts`, which the press route
    calls with the subject's place: an unsaved `newItem` is the New item dialog);
  - the rules four of them start with (`rules` on each, `startingEntries`, `keptEntries`,
    `ownEntries`: a list left out is theirs), and the sizes;
  - what's said to the model (`fieldMemoryPrompt`, with the rules of the memories it follows:
    `followedRules`, `rulesKept`, `pressedMemory`);
  - the rules for a change (`changeFieldMemory`, `followsProblem`, `readsLikeToken`).
- **The routes**, which change a memory as me: `apps/api/src/memories-routes.ts`. The agent's one
  read is `GET /internal/memories/:field` in `internal.ts`, with its client's `fieldAgent` in
  `packages/tools/src/internal-api.ts`.
- **The switch for all of them**, `ai.memories.enabled` ("Field agents"):
  `packages/core/src/settings-list.ts`, shown under AI in `ai-settings.tsx`, and told to the page
  and to the agent as `agentsOn` beside the memories.
- **The title's and the description's buttons**:
  - The model call, on the memory as its prompt: `writingPrompt` in `apps/agent/src/app.ts`, and
    `apps/agent/src/writing.ts`. What the two buttons sent before they had a memory, recorded:
    `apps/agent/test/fixtures/writing-requests.json`.
  - The New item dialog's two routes, `/agent/chat/new-title` and `/agent/chat/new-description`
    (`writeDescription`), beside the others in `apps/agent/src/app.ts` and `writing.ts`: all four
    writing routes are made by `writingRoute` in `app.ts`, and what each says when the api doesn't
    answer is `API_AWAY` in `model.ts`. The
    request's shape and text (`newDescriptionRequestSchema`, `newDescriptionText`) in
    `packages/core/src/writing.ts`.
  - On the page: `useFieldAgentOn` in `apps/web/src/lib/queries.ts` (a button shows while AI, field
    agents and the field's memory are on), `lib/agent-writing.ts`, the buttons in
    `components/new-item-dialog.tsx` and `DescriptionField` in `components/item-fields.tsx`.
- **The Memories page** (`/memories`), where a memory is changed by hand:
  `apps/web/src/components/memories-page.tsx`.
  - The menu, one entry per field with an agent, and `AddFieldAgent`; beside it `KnownSide` or a
    field's `FieldPage`, with a section for each place: `FieldSide`, `NoAgentSide` (a field without
    an agent, with the task proposed for it to add), or `SharedPlace` with Give it its own agent.
    The sentences are changed in place in `Sentences`. The page's Follows is there too.
  - Its route is `routes/_site/memories.tsx`; it's in the menu on the left under Terminals
    (`MemoriesItem` in `nav-menu.tsx`, with its count) and in the command menu's Go to.
  - Browser tests: `apps/web/e2e/memories.spec.ts`.
- **`remember`**, the chat agent's tool that proposes a change to a memory:
  - What it can ask for, the change as it's kept and as the page reads it, its words, and the rules
    for making it at my click (`resolveMemoryProposal`, `applyMemoryOp`):
    `packages/core/src/memory-changes.ts`.
  - The table `memory_changes` and its store, `packages/db/src/memory-changes.ts`
    (`proposeMemoryChange`, `saveMemoryChange`, `dropMemoryChange`, `listMemoryChangesToSee`,
    `markMemoryChangesSeen`), which writes the memory through core's `MemoriesAccess` first and the
    row after.
  - The agent's port only proposes: `GET /internal/memories` and
    `POST /internal/memories/:field/proposals` in `internal.ts`, and its client's `memories` and
    `proposeMemoryChange`.
  - My click is the public port's: `POST /api/memories/changes/:id/save`, `…/drop` and
    `/api/memories/changes/seen` in `memories-routes.ts`.
  - The tool: `rememberDef` and `rememberTool` in `packages/tools/src/memory-tools.ts`, among `agentTools`
    and not among `serverTools`, so the MCP endpoint has none. The prompt's part "Memories" is in
    `apps/agent/src/prompt.ts`.
  - On the page: the change shown whole with Save and Don't save,
    `apps/web/src/components/memory-change.tsx` (its frame: `proposal-card.tsx`), under the agent's
    answer (`proposalIdsOf` in `agent-steps.tsx`, `agent-messages.tsx`) and on top of its memory on
    Memories (`FromTheAgent` in `memories-page.tsx`).
  - The setting `ai.memories.askBeforeSaving` ("Ask before saving a memory", restricted) in
    `settings-list.ts`, shown under AI.
  - Its eval cases are `memory-…` in `evals/agent/cases.yaml`, with the check in `score.ts` that no
    other case proposes a change to a memory.
- **A conversation about a memory**, which the + and the balloon at a field and Talk about it start:
  - What it carries and the one-line note the model reads (`memoryTalkOf`, `memoryTalkNote`):
    `packages/core/src/memory-talk.ts`. The note is taken off a question again by
    `splitQuestionNotes` in `chat.ts`.
  - The agent's process writes it in front of each question from the question's metadata:
    `apps/agent/src/notes.ts` (with the note on what's on screen). The prompt's sentence on it is in
    `prompt.ts`.
  - On the page: the opening words as a message the model never gets (`openingMessage`, `talkOf`),
    `apps/web/src/lib/memory-talk.ts`; the line and the words themselves, with the +'s Save,
    `components/memory-talk.tsx`; the icons and the button at a field (`MemoryButton`),
    `components/field-agent.tsx`, placed in `Field`, `TitleField` and `DescriptionField` of
    `item-fields.tsx` and fed by `useFieldAgent` in `lib/queries.ts`.
  - The click on its way to the sidebar: `talkAbout` in `lib/ask-agent.tsx`, taken by `startTalk` in
    `agent-sidebar.tsx`, where each question gets the memory as it is then (`messageContent` in
    `lib/agent-queue.ts`). The stored conversation's name is `conversationTitle` in
    `lib/agent-conversations.ts`. Talk about it is in `memories-page.tsx`.
  - Its eval cases are `talk-…` (`given.about` in `score.ts`, the note added in `run.ts`), and the
    scripted model's lines for it are in `apps/agent/test/fake-llm.ts`.
- **The agent's button at a field I choose or set** (Type to Parent):
  - What a field takes for an item (`fieldTakes`), the form of the model's answer
    (`modelFieldAnswerSchema`), the value it stands for as a draft would set it (`suggestionOf`),
    and what's said to the model (`fieldPressPrompt`, `fieldPressMessage`, `fieldRetryMessage`):
    `packages/core/src/field-suggestions.ts`.
  - The item as drafted and what its field takes, and the check of a value by the check a field edit
    of mine gets (`fieldEditProblem` in `draft-store.ts`), which drafts nothing:
    `packages/db/src/field-presses.ts`.
  - The agent's port hands those over, `POST /internal/field-agents/:field/press` and `…/check` in
    `internal.ts`, with the client's `fieldPress` and `checkFieldValue`. The five reads it may use:
    `fieldAgentTools` in `packages/tools/src/item-tools.ts`.
  - The press itself, `POST /agent/field` in `apps/agent/src/app.ts`: the reading, the answer in its
    form, one answer sent back, and the count of model calls, `apps/agent/src/field.ts`. llama.cpp
    gets the form in a call without tools: `llamaAdapter` in `model.ts`.
  - How many calls: `ai.memories.fieldAgentCalls` in `settings-list.ts`, shown under AI
    (`FIELD_AGENT_CALLS` in `field-agents.ts`; left to sluis, `fieldAgentCalls` there, more while an
    MCP server's tool is on, worked out in `internal.ts`).
  - On the page: the button, and the answer under the field with Use, Not this and For next time
    (`useFieldPress`), `apps/web/src/components/field-suggestion.tsx`, placed in `Field` of
    `item-fields.tsx` and at Parent in `item-hierarchy.tsx`. The call is `suggestField` in
    `lib/agent-writing.ts`.
  - Browser tests: `apps/web/e2e/field-agents.spec.ts`, on the scripted model's `fieldPressReply`.
- **The buttons in their other places**:
  - The title's in the details: `TitleField` in `item-fields.tsx`, whose `TextField` opens with an
    offered text (`offer`). The description's and Parent's: `components/new-item-dialog.tsx`.
  - A press at an item that isn't in a tool yet: the request names an item by its id or carries an
    unsaved one (`fieldPressSubjectSchema`, `unsavedItemSchema`), and what was asked and answered
    before (`asked`), in `field-suggestions.ts`. `pressed` in `field-presses.ts` reads a draft item
    from its create draft and builds an unsaved one from what the dialog sent (`draftItemDetailOf`
    in `items.ts`), and checks a value as that draft with the value in it (`newItemProblem` in
    `draft-store.ts`).
  - On the page, one hook for any place (`useFieldPressAt`, `PressPlace`, and the agent's place,
    whose agent `useAgentServing` in `lib/queries.ts` picks), with the details (`useFieldPress`) and
    the dialog as places, and the field a question is answered in (`AnswerField`), all in
    `field-suggestion.tsx`.
- **Asking in the sidebar**:
  - What a question's conversation carries (`fieldQuestionSchema`), the one-line note the model
    reads (`fieldQuestionNote`), that conversation's part of the prompt (`FIELD_QUESTION_PROMPT`),
    and what the chat agent hands a field (`suggestFieldInputSchema`, `fieldSuggestionSchema`,
    `fieldValueFromText`): `packages/core/src/field-question.ts`.
  - The tool, `suggestFieldDef` and `suggestFieldTool` in `packages/tools/src/field-tools.ts`: it checks a
    value through `checkFieldValue`, cleans a text as the writing buttons do, drafts nothing, and is
    in neither `agentTools` nor `serverTools`.
  - The chat route gives a turn the tool and the prompt's part only when my last message carries a
    field's question (`fieldQuestionOf` in `apps/agent/src/notes.ts`, which also writes the note;
    `apps/agent/src/app.ts`).
  - On the page: the fields' way to the sidebar and back, `askFieldQuestion`, `useHandToField` and
    `useHandedSuggestion` in `apps/web/src/lib/ask-agent.tsx`; the opening message and what was
    handed over, read from the conversation (`questionOpening`, `fieldQuestionIn`, `handedIn`),
    `lib/field-question.ts`; the line and the opening words, `components/field-question.tsx`;
    `startQuestion` and the hand-over in `agent-sidebar.tsx`; the step, `suggest_field` in
    `agent-steps.tsx`; a question sent from a field and a handed value shown at it, `sidebar` on
    `PressPlace` in `field-suggestion.tsx`; the title's and the description's, `useWrittenQuestion`
    in `item-fields.tsx`.
- **May ask first**, for the two fields I write:
  - The sentence after the task (`fieldMemoryPrompt` with `mayAsk`, `WRITTEN_QUESTION` in
    `field-agents.ts`), an answer read as a question (`writtenQuestion`) and the requests' `asked`
    in `packages/core/src/writing.ts`; `apps/agent/src/writing.ts` and the two routes in `app.ts`.
  - The switch in a memory's form, `memories-page.tsx`; the question answered under the field in the
    dialog, `WrittenQuestion` in `field-suggestion.tsx` and `new-item-dialog.tsx`.
  - Browser tests: `apps/web/e2e/field-questions.spec.ts`. Eval cases: `asked-…` in
    `evals/agent/cases.yaml` (`given.asked` and `suggestion` in `score.ts`, run as the chat route
    runs one in `run.ts`), and `asking` in `field-memories.yaml`, run by
    `pnpm eval:memories -- --ask`.
- **A field's agent at many items, from the chat** (`run_field_agent`):
  - How many items a run takes, what it answers, the reason each draft gets and the progress event
    (`fieldRunSchema`, `fieldRunReason`, `FIELD_RUN_PROGRESS`): `packages/core/src/field-runs.ts`.
  - The tool, which loops, drafts each value as the agent's and says what came of it
    (`runFieldAgentDef`, `runFieldAgentTool`, `FieldAgentRunner`), in `packages/tools/src/field-tools.ts`,
    among `agentTools` and not among `serverTools`.
  - The presses, each its button's, on the turn's model (`fieldAgentRunner`):
    `apps/agent/src/field-runs.ts`, made in the chat route in `app.ts`.
  - The title's and the description's text: `POST /internal/field-agents/:field/text` in
    `internal.ts` (`readWrittenFieldText` in `field-presses.ts`, the client's `fieldText`).
  - On the page: the progress, `apps/web/src/lib/field-run-progress.ts`, taken from the chat's
    stream in `agent-sidebar.tsx` (`onCustomEvent`); the step, `run_field_agent` in
    `agent-steps.tsx`.
  - Eval cases: `run-…` in `evals/agent/cases.yaml`, and the scripted model's line for it ("Run the
    title agent at …") in `apps/agent/test/fake-llm.ts`.

### General knowledge, and `memories.jsonc`

`PLAN.md` M30.

- **The file**:
  - Its shape, read into the memories with what's wrong in it by memory (`readMemoriesValue`), the
    value written for a memory, the words a new file starts with and its JSON schema:
    `packages/core/src/memories-file.ts`.
  - The memories as one value and the way anything gets to them (`StoredMemories`, `MemoriesAccess`,
    `MemoriesFileError`): `packages/core/src/memories.ts`.
  - The store that reads, watches and writes the file: `packages/memories/src/store.ts`
    (`openMemoriesStore`, and `memoriesInMemory` for a test), the text with its comments kept in
    `file.ts`, and a change to one memory put through it in `memories.ts` (`saveFieldMemory`,
    `saveKnowledge`, `removeFieldMemory`).
  - Opened and followed by the desktop app in `apps/desktop/src/desktop.ts`, which hands it to both
    ports and takes the file away at Reset's part Memories.
  - Opening it in an editor: `POST /api/memories/open` in `apps/api/src/memories-routes.ts`, "Open
    memories.jsonc" in `apps/web/src/components/command-menu.tsx` and `MemoriesFile` in
    `ai-settings.tsx` (Settings, under AI, Memories); a mistake in it is shown with its line on the
    Memories page, `FileProblems` in `memories-page.tsx`.
  - The dependency rules that keep the agent, its tools, the jobs and the agent's port away from the
    store: `agent-no-memories-file`, `jobs-no-memories-file` and `internal-port-no-memories-store`
    in `.dependency-cruiser.cjs`.
- **What the agent knows**:
  - The list, its sizes, the rules for a change and the two parts of the chat's prompt
    (`knowledgePrompt`, `fieldRulesPrompt`): `packages/core/src/knowledge.ts`.
  - In the prompt at each turn: `memoriesPart` in `apps/agent/src/prompt.ts`, fed by
    `api.memories()` in the chat route (`apps/agent/src/app.ts`); the prompt's part "Memories" says
    when the agent adds to it by itself.
  - `remember` with `knowledge` in the field's place: `memorySaid` and `rememberTool` in
    `packages/tools/src/memory-tools.ts`, the ops in `packages/core/src/memory-changes.ts`.
  - The routes: `GET` and `PATCH /api/memories/knowledge` in `memories-routes.ts`, and `knowledge`
    in what `GET /internal/memories` answers (`internal.ts`).
  - On the page: `KnownSide` in `memories-page.tsx`; a conversation about it, `knowledgeTalkOf` in
    `packages/core/src/memory-talk.ts`, `knowledgeOpening` in `apps/web/src/lib/memory-talk.ts` and
    `Known` in `components/memory-talk.tsx`.
  - Browser tests: `apps/web/e2e/memories.spec.ts`. The scripted model's lines for it ("Know from
    now on: …") are in `apps/agent/test/fake-llm.ts`.

### Settings as a file, `settings.jsonc`

`PLAN.md` M28, and M36 for where each setting is shown.

- **The list of settings**, each declared once: `OWN_SETTINGS` in
  `packages/core/src/settings-list.ts` for what is no connection's, and a connection's as its
  tool's pattern, below. The list as a whole is made for the connections there are
  (`settingsFor`), and is `SETTINGS_TO_START` for a new sluis.
- **A connection's settings, by its name** (M40): `packages/core/src/connection-settings.ts`.
  Each tool's lines once, as a pattern (`CONNECTION_LINES`, `MAPPING_LINES`), made into
  `connections.<name>.<line>` and `mapping.<name>.<line>`; which connections a file's lines
  have, and what's wrong with one (`connectionRefsIn`); the one read for each tool
  (`connectionOfEachTool`); the connections in use among the values (`connectionsNamedIn`,
  `settingsOf`); a connection's lines typed by its tool (`connectionLines`, `mappingLines`).
  Reading the layers with them: `readSettings` in `settings-values.ts`. The store
  keeps the list and the connections of the file it read (`state().list`,
  `state().connections`) and refuses a connection changing
  tool, and keeps one under its tool's own name whose last line is emptied. The page lists the
  ones that are set up, each unfolding to its rows (`components/connection-settings.tsx`), and
  has a part of Mapping for each (`mapping-settings.tsx`), with the rows its list has
  (`lib/setting-rows.ts`, `listOf`, `configuredConnections`, `isOfNoConnection`,
  `connectionSettings`, `everyLineOf`).
- **Adding a connection** (M40): `apps/web/src/components/add-connection.tsx`: New connection,
  the last row of Connections' list, with a button for each tool, and `useAddConnection`, which the start page's "Connect …" uses too. The name it gets,
  `nameForConnection` in `connection-settings.ts`; there too what a name of my own may be
  (`isConnectionName`), and `noSettingWords`, which says why a line the api is sent is no
  setting's.
- **The connections handed past the settings** (M40): `ToolAccess.connections` in
  `packages/core/src/settings.ts` (`Connected`, `ConnectionAccess`), made by `connectedOf`
  in `settings-values.ts` and given each one's own token by `readToolAccess` in
  `packages/db/src/settings.ts`. What can be read and written of them, and why not:
  `packages/connectors/src/config.ts` (`liveConfig`, `writerConfig`, `ReadyConnection`,
  `placeOf`). A reader for each: `createReaders` in `packages/connectors/src/readers.ts`. A
  writer for each, kept by the connection's name: `createWriters` in
  `apps/api/src/apply/writers.ts`. For tests, connections under their tools' own names:
  `packages/connectors/src/test-access.ts`.
- **Several connections of one tool** (M40): which are read and in what order, `connectedOf`
  in `settings-values.ts` and `byConnectionOrder` in `ids.ts`. Each one's own mapping and
  what was found in it: `mappingOf`, `MappingFound` and `foundIn` (core), `saveMappingFound`,
  `saveDetectedMe`, `forgetFound` and `storedItemsOf` in `packages/db/src/settings.ts`. Two to
  one site: `sameSiteTwice` (core), refused by `sitesTwice` in
  `apps/api/src/settings-routes.ts`, where the guard on a connection's organization is too.
  A person's accounts by connection: `person_accounts` in `packages/db/src/schema.ts`
  (migration `0048_person_accounts.sql`, `person-accounts-migration.test.ts`), written by
  `upsertPeople` in `sync.ts` and read by `readPeopleAccounts` and `accountIn` in
  `apply-reads.ts`. An item's own
  connection: `source.connection`, `connectionOfItem`, `projectIn` and `projectOfItem` in
  `ids.ts`, filled by `rowToItem` in `packages/db/src/items.ts`. The writer an apply takes:
  `writerFor` in `apps/api/src/apply/applier.ts`, with `readItemConnection` and
  `readProjectConnection` in `packages/db/src/apply-reads.ts`
  (`apply/applier-connections.test.ts`). A new item's connection: `target.connection`,
  filled by `saveDrafts` in `packages/db/src/draft-store.ts` and checked in
  `packages/core/src/drafts/validate.ts`. A short id among the connections: `idsNow` and
  `typedItemIds` in `ids.ts`, `idsNowIn` and `itemIdNow` in `packages/db/src/ids.ts`. A
  GitHub issue two connections read: `keptBy` in `upsertSyncedItems`
  (`packages/db/src/sync.ts`). What stays within one connection, a parent, a tool's own link
  and an order: `acrossConnections` in `ids.ts`, asked by `opProblem`
  (`drafts/apply.ts`), `checkMove` (`tree.ts`), the agent's link (`relationOf` in
  `packages/tools/src/item-tools.ts`) and the page's (`components/item-links.tsx`). The
  connections in `GET /api/meta`: `connectionsOfMeta` in `settings-values.ts`. On the page:
  `canWrite`, `typesOf`, `statesOf`, `assignablePeople` and `sprintsFor` in
  `apps/web/src/lib/editing.ts`, a new item's project in `lib/new-item.ts`
  (`projectChoices`, `targetWith`), and what a connection is called where its tool has more
  than one (`connectionTitleOf`, `whoseItem`). The notifications by connection:
  `apps/worker/src/notify.ts`. A project's Feature level by its connection: `ProjectPlace`
  and `HierarchyOptions` in `packages/core/src/tree.ts`. A sprint's group by its connection,
  for the planning chart's strips and the filter: `sprintGroup` and `sprintGroupKeyOf` in
  `packages/core/src/board.ts`. The filter's Connection: `connections` in the query (`packages/core/src/schemas.ts`,
  `query.ts`), the field `connection` of the query line (`query-text.ts`), the column in
  `packages/db/src/query.ts`, the choice in `apps/web/src/components/filter-fields.tsx`.
  Duplicates across connections: `pairScope` in
  `packages/core/src/candidates.ts`, `nearestByMeaning` in
  `packages/db/src/duplicate-store.ts`.
- **Where each is shown**, read from its id: `SETTING_SECTIONS`, `SETTING_PARTS` (each part's
  title), `settingSection`, `settingPart` and `settingPlaceWords` there, which the page
  (`apps/web/src/lib/settings-sections.ts`, `partsOf`; `components/settings-part.tsx`), the command
  menu and a new file's headings use.
- **An id a setting had before**: `was`, and `EARLIER_SETTING_IDS` and `settingIdNow` in
  `connection-settings.ts`. Renaming them in
  the file: `RenamedLines` in `components/settings-page.tsx`, `POST /api/settings/rename`, the
  store's `rename`, and `renameSettingLines` in `packages/settings/src/file.ts`.
- **The layers a value comes from**, what's wrong in the file, and the restricted lines that wait
  for my yes (`held`): `resolveSettings` in `settings-layers.ts`. What I said yes to is kept by
  `confirmedSettings` in `packages/db/src/settings.ts`.
- **The file's JSON Schema**: `settingsJsonSchema` in `settings-schema.ts`;
  `docs/settings.schema.json` is what it makes, held to the list by its test.
- **The shapes the services take**, made from the lines, and what the page gets and sends:
  `packages/core/src/settings-values.ts`.
- **The file as text**, read strictly and changed a line at a time with comments kept:
  `packages/settings/src/file.ts`.
- **Where a setting is written in the file** (M40, choice 3): a connection's inside the one list
  `"connections"`, under its name, and its mapping's under `"mapping"` there; every other on a
  line of its own. `settingFilePath` and `SETTINGS_FILE_SHAPE` in
  `packages/core/src/settings-file-shape.ts`, which the file's reader and writer are handed
  (`Nesting`, `entriesOf`, `withNested`, `withoutNested` in `file.ts`). A connection's line
  still written apart: the store says it (`moved`), and `nestSettingLines` moves it, on Rename
  them or with the first change of a connection made in the app.
- **The store** that reads, watches and writes it, says yes to what the window writes and holds what
  changed elsewhere: `openSettingsStore` in `packages/settings/src/store.ts`, opened by
  `apps/desktop/src/desktop.ts` (the file's name, a new file and the rename of a `settings.json`
  from before: `SETTINGS_FILE`, `NEW_SETTINGS_FILE` and `EARLIER_SETTINGS_FILE` there). How the file
  is followed and written whole is `packages/settings/src/followed-file.ts` (`follow`, `writeWhole`,
  `keepSchema`), which `variables-store.ts` uses for `variables.jsonc` too.
- **A new file** is filled in, every setting a comment with its default and what it does:
  `newSettingsFile` and `waitingLines` in `packages/core/src/settings-new-file.ts`, with
  `docs/settings.new.jsonc` what it makes, held to the list by its test. Taking the "//" off a line
  where it waits and putting it back on a reset: `waitingAt`, `withLine` and `withoutLine` in
  `file.ts`.
- **The window's routes**: `GET` and `PATCH /api/settings`, `POST /api/settings/confirm` and `/open`
  in `apps/api/src/settings-routes.ts` (`apps/desktop/src/open-file.ts` opens the file, on a Mac
  without an app for `.jsonc` in the one it opens a `.json` file with).
- **What follows a change** (the writers, a read, the schedules, `settings.changed`):
  `followSettings` in `apps/api/src/settings-follow.ts`.
- **In tests**: `testSettings` in `packages/db/src/test-support.ts`; the browser tests' api has a
  real file (`apps/api/src/e2e-server.ts`, `/__test/settings-file`).

### The desktop app: everything in one process

`PLAN.md` M25 and M26. What the spike found: `docs/notes/desktop.md`. All of it is in
`apps/desktop`; the files below are in its `src`.

- `desktop.ts` puts `createPublicApp`, `createInternalApp` and `startWorker` together on one
  database and one pg-boss: the writers and the applier for the public port, and who gets which key;
  `settings.jsonc`'s store, opened once per run and handed to the public port alone, the jobs and
  the agent's port getting its values to read; one run at a time, which Settings' Reset ends and
  starts again.
- `database.ts`: PGlite on a folder, and what it leaves to the app (the log's size, `tidy`,
  `breathing`). `openFolderDatabase` is the one way to it, for the backend and the tools: a database
  a newer version migrated is refused, and one this version is about to migrate is copied first (M27
  step 9a, tested in `database.test.ts`).
- `folder.ts`: the data folder, its lock, its two keys (`settings.key`, and `write.key` for the
  write tokens); `version.json`, the version that last opened it; `keepCopy`, the copy beside it
  (`data-before-0.57.0`); and what a reset clears in it.
- `web.ts`: the web build's files, `/agent` passed on, the Host check.
- `key.ts`: the key made at each start: who gets an answer, and the address that opens the app.
- `agent-process.ts`: the agent as a second process.
- `index.ts`: the start, and the stop: a signal, or standard input closing when a shell started it
  (`SLUIS_STOP_WITH_STDIN`; `index.test.ts` starts it that way).
- `writes.ts`: the changes under way on both ports, which a stop lets finish before anything closes,
  an apply among them, and refuses new ones during (M27 step 9c).
- `env.ts`, and `resources.ts`: where the web build, the migrations and the agent are (in the
  repository, or beside the built file), and the version, from the `package.json` there.
- `build.mjs`, beside `src`: the backend as a folder plain Node runs, `dist/`.
- `cli/`: the tools on a data folder, through `data-folder.ts`: `check` for `pnpm sync:check`,
  `verify` for `pnpm sync:verify` (the comparison is `apps/worker/src/counts.ts`), `record-fixtures`
  for `pnpm fixtures:record`, `seed-scale`; and
  `first-looks`, `waits`, and `run-key` for the key those two carry.

### The desktop app's shell

The window, and the app as a file: `apps/desktop/shell`, in Rust on Tauri. `PLAN.md` M25; Windows
and Linux in M27, notifications in M27 step 8, the updater in M27 step 9. A path below that starts
with `shell/` is in `apps/desktop`; the others are in `apps/desktop/shell/src-tauri`.

- **The start and the window**, `apps/desktop/shell/src-tauri/src/main.rs` (what differs between the
  Mac, Windows and Linux is marked `cfg`):
  - It makes the run's key, starts the bundled Node on `desktop.mjs` with a pipe as its standard
    input, waits for its own Node, and shows why when Node ends.
  - It opens the window with the page's top bar as its title bar on all three systems (`TITLE_BAR`
    and `title_bar`, `WINDOW_BUTTONS` for the Mac's buttons, no decorations on Windows and Linux).
    The page's side: `apps/web/src/lib/title-bar.ts`, `components/top-bar.tsx`,
    `components/window-buttons.tsx` (the window's buttons on Windows and Linux, and the bare bar of
    the not-found and error pages), `lib/shell.ts` (the shell's invoke), the end of `index.css`, and
    `e2e/title-bar.spec.ts`.
  - `stop_node`: the stop for quitting and for an update, which waits `STOP_TIMEOUT` for the
    backend's own.
  - `for_my_browser`: a link that asks for a new window opens in my browser when it's a web address
    outside the app, with its tests at the end of the file.
- **What the page may ask the shell**:
  - `capabilities/default.json`: to move and to zoom the window, updates.rs's four commands, the
    screenshot, `pick_folder` and `open_local_network_settings`, made permissions in `build.rs`, and
    the notification plugin's yes or no about whether notifications are allowed, which its own
    script in the page asks.
  - `capabilities/window-buttons.json`: on Windows and Linux alone, to minimize, maximize and close
    the window, and whether it's maximized.
- **What goes in the bundle**, `tauri.conf.json`: Node as `externalBin`, `apps/desktop/dist` as
  `backend/`, the version from the repository's `package.json`. `shell/page/index.html` is the
  window when the backend didn't start.
- **Signing on a Mac**: `Entitlements.plist`, `Node.entitlements` and `Node-jit.entitlements` with
  `shell/sign.sh` (the store's and the cask's signatures).
- **The build**, `shell/build.mjs`: `pnpm desktop:app` (backend, the pinned Node, the shell's tests,
  the shell, the signature); `windows`, Windows' installer, cross-compiled on Linux; `linux`, the
  `.deb`, `.rpm` and AppImage. In `cask`, `windows` and `linux` it builds the shell's `updater`
  feature and each update's `.sig`, made with the update key, which only Tauri is handed: `UPDATES`,
  `signed`, and `macUpdate` for the cask's `sluis.app.tar.gz`. `shell/disk-image.mjs`, for
  `cask --dmg`: the Developer ID found in the Keychain, Apple's notarizing, and the `.dmg` (README
  step 15). `shell/disk-image-window.mjs` has how its window looks when it's opened (its size, the
  icons' places, the `.DS_Store` that says so), and `shell/draw-disk-image.mjs` draws the picture
  behind them, `disk-image.png`: run it by hand after a change to either. `.github/workflows/windows.yml` and
  `linux.yml` run those builds on GitHub's own runners, with the update key from Actions' secrets,
  and `release.yml` calls them for a tag.
- **The updater**: `tauri-plugin-updater` behind the `updater` feature in `src-tauri/Cargo.toml`,
  registered in `main.rs`; where it looks (`endpoints`) and its public key are under
  `plugins.updater` in `tauri.conf.json` (README step 16). `src/updates.rs` (M27 step 9c): the mode
  in `updates.json` beside the data folder, the schedule, the state the page gets (`update_state`,
  and a `sluis:update` event on the window), a look, the download kept in `update/`, the restart
  that stops Node and puts the new version in place, and who installs: `how_it_installs` (the app,
  or apt and dnf for a `.deb` or `.rpm`), with its tests at the end of the file.
- **The other Rust files**:
  - `src/container.rs` (M27 step 9e): the cask's first start on a Mac moves the store's data out of
    its container, with its tests.
  - `src/notifications.rs` (M27 step 8): the long poll on `GET /api/notifications` with the run's
    key, each notification shown through `tauri-plugin-notification`, and a click's `sluis:open`
    event, with its tests.
  - `src/folders.rs` (M31): `pick_folder`, the system's dialog for a folder to copy into a terminal,
    through `tauri-plugin-dialog`, whose own commands the page isn't granted.
  - `src/system_settings.rs` (M31): `open_local_network_settings`, the Mac's System Settings at
    Local Network, an address the shell holds, for the link under a cluster that doesn't answer.
  - `src/downloads.rs` (M31): the window's `on_download` in `main.rs` saves a terminal's files from
    Files in Downloads, and nothing else, and a notification says where, with its tests.
- **Licenses and icons**:
  - `shell/appimage-libraries.json`: the AppImage's system libraries, each with its license, held to
    rule 5's second list by `scripts/license-check.mjs` and to the AppImage by `build.mjs`.
  - The Rust packages' licenses: `scripts/rust-licenses.mjs` writes `src-tauri/rust-licenses.json`,
    and `scripts/license-check.mjs` checks it.
  - `icons/`: from `icons/icon.svg`, the app's own drawing, cut to Apple's grid by
    `apps/web/scripts/render-icons.mjs`; the other files by `cargo tauri icon`.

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
- The agent's questions and expected outcomes are in `evals/agent/` (`cases.yaml`, and the questions the chat panel itself suggests in `suggested.yaml`). What the four evals that ask the chat model share is `evals/agent/setup.ts`: the model the environment names (`chatModel`), a path as it was typed (`fromHere`), the cases to keep (`onlyThese`), the sample data in a database in memory (`sampleData`) and the api's agent port in the same process (`apiOn`).
- A browser for them (M32, `given.browser` or `--browser`): `evals/agent/browser.ts` plays back Playwright MCP 0.0.87's tools (`browser/tools.json`) and its answers on six pages made up for the evals (`browser/pages/`, recorded in `browser/pages.json`), with its `browser_find` ported; `run.ts` hands it to the internal port as the api's MCP part, and `score.ts` checks a page read in part (`pageRead`), no server's tool for work items (`noServerCalls`) and what calls send (`callsLack`).
- What a field's agent answers at a field I choose or set (`pnpm eval:fields`, M30): `evals/agent/fields.ts` presses the cases in `fields.yaml` on the sample data, through the agent's own code and the api's agent port, and `field-checks.ts` says whether a press met its case.
- Whether a field's memory changes what its agent writes (`pnpm eval:memories`, M30): `evals/agent/field-memories.ts` on the descriptions and memories in `field-memories.yaml`, with the checks on a text in `writing-checks.ts` (was the memory followed, does the field's task still hold, which language it reads as). With `--ask` it runs the cases under `asking` there: May ask first, which should ask with nothing to go on and write with enough.
- What the chat agent does in a conversation about a field's memory (`talk-…`) or one a field's agent started with a question (`asked-…`) is among the agent's cases in `cases.yaml`: `given.about` and `given.asked` in `score.ts`, run with the note the chat route writes in `run.ts`.

## The product page

`apps/website` (`PLAN.md` section 15, "The product page"), no part of the app: `src/product-page.tsx`
has its sections and words, `get-sluis.tsx` its foot, with the steps to install it on each system, `guides.tsx` the twelve guides (its second page, `guides.html`),
`parts.tsx` what the two share, `views.tsx` the four views, `tabs.tsx` the row of tabs over them and in Get sluis, `clip.tsx` a recording, `island.tsx` the
start page's island in the icon's colours, and `scripts/record.mjs` makes `public/clips` from the
web app on the browser tests' servers. Its `README.md` says how. `.github/workflows/repositories.yml`
puts it on GitHub Pages, beside the apt and dnf repositories.

## Shared UI

`apps/web/src/components/ui/` is shadcn/ui as its CLI installed it: don't edit those by hand.
Its Code Block (`code-block.tsx`) came from the `radix-nova` style, since the `new-york` style
has none, with its hook `hooks/use-highlighted-code.ts` and `lib/highlighter.tsx` (Shiki; its
list of languages is the one part to change, as its comment says). The app shows code through
`components/code.tsx`: kubectl in Settings › Terminals, a terminal's task's file, the bug
report's technical details, and fenced code in `markdown.tsx`. App components are in `components/`, grouped only where a view or a part of Settings needs several files (`board/`,
`list/`, `work-item-graph/`, `plan/`, `terminals/`, `mcp-servers/`, `skills/`). `lib/` holds everything that isn't a component: the api client
(`api.ts`), query keys and the hooks that read (`queries.ts`; a read several hooks share is written once there, as `META` and `MEMORIES`), and one file per feature.
