# Reading from Azure DevOps Services

Checked 2026-11-06 against Microsoft's REST reference for API version 7.1, then against a real
organization with dummy data in two new projects: one on the **Basic** process and one on **Agile**.
"Confirmed" below means it was seen there. See "What the real projects can't confirm" for what's still
only from the docs.

Sources:

- WIQL: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1>
- Batch: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/get-work-items-batch?view=azure-devops-rest-7.1>
- Boards: <https://learn.microsoft.com/en-us/rest/api/azure/devops/work/boards/get?view=azure-devops-rest-7.1>
- Iterations: <https://learn.microsoft.com/en-us/rest/api/azure/devops/work/iterations/list?view=azure-devops-rest-7.1>
- Type categories: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-type-categories/list?view=azure-devops-rest-7.1>
- Type states: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-type-states/list?view=azure-devops-rest-7.1>
- Link types: <https://learn.microsoft.com/en-us/azure/devops/boards/queries/link-type-reference?view=azure-devops>
- PATs: <https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops>

## PATs

- Basic auth with an empty username and the PAT as the password.
- Everything the sync reads needs `vso.work`, which the UI calls **Work Items: Read**. `sync:check`
  lists teams too, which is why the plan also asks for **Project and Team: Read**.
- Pick one organization. Microsoft is retiring global PATs. The page contradicts itself on the date:
  January 27, 2027 in one place and December 1, 2026 in another.
- In an Entra-backed organization a PAT goes inactive if not used for 90 days.
- Microsoft's advice is to prefer Entra tokens for "long-term credentials for production applications",
  and PATs for tools that can't use them. The plan uses PATs. For one person's tool that's reasonable,
  but it's the thing to revisit if PATs get restricted further.

## Finding changed items

- `POST /{project}/_apis/wit/wiql?timePrecision=true`. Without `timePrecision`, dates compare by day.
- **The plan's query orders by changed date. This one walks by id instead:**
  `[System.Id] > N ... ORDER BY [System.Id]` with `$top=20000`, repeated until a short page. WIQL
  refuses more than 20,000 results, and walking by id is what gets past that. It means pages aren't in
  changed-date order, so the sync job moves its cursor only after a whole read has finished.
- The response's `asOf` is when the query ran. The cursor never passes the first query's `asOf`: an
  item that changes after it was read, but before a later item with a newer date is read, would
  otherwise fall behind the cursor and be missed until the nightly sync.

## Reading items

- `POST /{project}/_apis/wit/workitemsbatch`, 200 ids at most, with `$expand: "relations"`. The docs
  don't say `$expand` and `fields` can't be combined; PLAN.md does, and nothing here needs both.
- `errorPolicy: "omit"`, so an item deleted since the query doesn't fail the whole batch. Confirmed: a
  missing id comes back as `null` in `value`, in its place. Without it, the whole batch answers 404.
- It returns every field. `raw` keeps them all, which is also how placements read a board's own fields.
- `multilineFieldsFormat` is a top-level key on the work item. Confirmed values: `html` and `markdown`,
  in lowercase.
- Azure DevOps removes things that look like tags when it saves Markdown: `<not a tag>` was gone from
  the raw response. HTML descriptions can still hold literal text like `<tag>` after conversion, so
  **milestone 3 must render Markdown with raw HTML off.**
- Bugs keep their text in `Microsoft.VSTS.TCM.ReproSteps`, and that's what their form shows. Their
  `System.Description` is hidden and can still hold something, for instance after changing a story to a
  bug. So Repro Steps wins. Confirmed on a bug with both. The writer writes a bug's description there too
  (`docs/notes/ado-write-api.md`).
- `storyPointsField` can be a list, because the field follows the process: `Effort` on Basic and
  `StoryPoints` on Agile. Each item uses the first one it has. Confirmed across both projects.

## Types and states

- The categories we sync: `Microsoft.EpicCategory`, `FeatureCategory`, `RequirementCategory`,
  `TaskCategory`, `BugCategory`. Everything else (test cases, test plans, code reviews, feedback) is
  left out, unless the mapping names it (the setting `mapping.azureDevOps.kinds`). WIQL still returns those, so they're
  counted as `ignored`, not as errors.
- **A type can be in two categories.** Confirmed: Basic lists `Issue` under both Requirement and Bug. It
  counts as a story, whatever order the response is in. Basic has no Feature or Bug type.
- **Asking for the states of a type that doesn't exist answers 200 with an empty list**, not 404.
  Confirmed. A mapping whose kinds have `{ Bug: bug }` names such a type on Basic, so a type with no states
  is left out. Otherwise it would show up in `/api/meta` as a type nothing can be set to.
- State categories: `Proposed`, `InProgress`, `Resolved`, `Completed`, `Removed`. Basic only has the
  first two and `Completed`: To Do, Doing, Done.
- A state not in the cached list reloads the process once, because someone may have just added it.

## Links

| Reference name | Name | Meaning on item A with target B |
|---|---|---|
| `System.LinkTypes.Dependency-Forward` | Successor | B completes after A, so **A blocks B** |
| `System.LinkTypes.Dependency-Reverse` | Predecessor | B completes before A, so **B blocks A** |
| `System.LinkTypes.Duplicate-Forward` | Duplicate | **B duplicates A** |
| `System.LinkTypes.Duplicate-Reverse` | Duplicate Of | **A duplicates B** |
| `Microsoft.VSTS.Common.TestedBy-Forward` | Tested By | **B tests A** |
| `Microsoft.VSTS.Common.TestedBy-Reverse` | Tests | **A tests B** |
| `System.LinkTypes.Hierarchy-Reverse` | Parent | B is A's parent |
| `System.LinkTypes.Hierarchy-Forward` | Child | Ignored; the child reports its parent |

`System.LinkTypes.Remote.*` point at another organization, whose ids would collide with ours, so
they're skipped. So are the test-case link types. Any other work item link becomes `relates`.

## Boards and iterations

- `GET /{project}/{team}/_apis/work/boards/{name}`. The name is the backlog level, such as `Stories`.
- `columnType` (`incoming`, `inProgress`, `outgoing`) gives the column's category.
- `fields.columnField.referenceName` and friends name the per-board fields on each work item. An item
  that's never been on the board has no value there, which is how membership works.
- Backlog names follow the process: `Issues` and `Epics` on Basic. `sync:check` lists them.
- **The column field isn't membership on its own.** A board shows only the types its columns map states for
  (`stateMappings`: one backlog level), but an item of another type can carry a value in the board's column field,
  for example a User Story turned into a Task, which keeps it. On the production board (2026-11-26) a Task in state
  New showed in the Refinement column, which only a stored column can do (an item on no board goes to the first
  column of its status): most likely such a value. Since then an item whose type the board's columns don't map isn't
  on the board (`placements.ts`), as in Azure DevOps. Not confirmed against the item's history in the tool.
- Confirmed: the default lane's row has `name: null`, and an item in it has no lane field at all.
  `isSplit` can be missing rather than false. Since v0.20.0 the app doesn't read swimlanes at all.
- An iteration's `id` is a GUID, while a work item only has `System.IterationPath` and a numeric
  `System.IterationId`. The path is what they share, so sprint ids are `ado:<path>`.

- Sprint `state` is the tool's own vocabulary: `past`, `current`, `future` here, and `closed`, `active`,
  `future` from Jira. Milestone 3 has to treat them as the same thing if it filters on them.

## Seen for real

- **A bad PAT on a real organization answers 401 with an empty body.** Older reports describe a 203 or a
  redirect to a sign-in page, so `http.ts` treats those as a rejected token too and never follows the
  redirect, but that isn't what happened here.
- A made-up organization answers 404 with an HTML page.
- Removing remaining work is done by the tool: a task moved to Done lost its `RemainingWork` of 0.
- **Only the item being edited gets a new revision.** Adding a child to #1 from the child's side put the
  link in #1's relations, but #1 stayed at rev 3 with the same changed date; its history files the link
  under the existing revision. So a poll sees a link through the edited end only, which is enough: that
  end's report updates the stored link. It also means a draft's `baseRevision` check won't notice a link
  added from the other end. The apply path re-reads both ends of a link it adds or removes.
- `asOf` looks like `2026-11-06T10:42:39.53Z`.
- The changed-date filter is exact to the millisecond: it matched the database at six cut-offs.
- Agile fills in **Assigned To** by itself: a Feature or User Story moved to Active or Resolved got
  assigned to whoever moved it. So an item can gain an assignee, and a new revision, without anyone
  choosing that. Bugs and tasks didn't do this.
- A new Agile project comes with iterations `Iteration 1` to `3`, without dates. They show up as sprints
  with `future` as their state.
- A bug isn't on the Stories board unless the team chooses to manage bugs with requirements, so it has
  no column value and no placement. A User Story in `Removed` isn't on a board either.
- A project that's renamed renames its default team too, from `MyFirstProject Team` to `sluis Team`. A
  team name in the mapping (`mapping.azureDevOps.boards`) goes stale that way, and `sync:check` reports it.

## A production organization, 2026-11-11

The first real organization, read only: one project on a custom inherited process, 12 teams, about 1,250
synced items, read in 25 seconds. Everything the sync needs worked. What was new:

- **Custom backlog levels outside every category.** The process has 20 types. Three of them, `Project`, `Risk`
  and `Impediment`, are portfolio levels ranked above Epic (Feature 3, Epic 4, Impediment 5, Risk 6, Project 7
  in `/{team}/_apis/work/backlogs`), but they're in none of the categories `workitemtypecategories` lists. A type's
  category decides its kind, so they weren't synced until the mapping's kinds (`mapping.azureDevOps.kinds`) named them as epics.
  Requirement and Feature categories held 10 and 4 custom types, which the categories picked up by themselves.
- **States removed from the process.** 17 Epics were in states the Epic type no longer lists. Microsoft:
  "Work items in the hidden/removed state become invalid but retain their state value", and "You must update the
  state value before making any changes to affected work items".
  <https://learn.microsoft.com/en-us/azure/devops/organizations/settings/work/customize-process-workflow#hide-or-remove-a-custom-state>
  The reader used to skip such an item. Now it reloads the process once per type and state, in case the state was
  just added, and then reads the item as in progress, with the state's own name in `source.state`. Editing one
  (once there's a write token) has to change its state first, or Azure DevOps refuses the change.
- **A team whose boards can't be read.** Listing one team's boards answers 500, `TF400497: The backlog iteration
  path that you specified is no longer valid`: its backlog iteration was deleted. Only that team fails, and only
  `sync:check` lists every team's boards. It warns about such a team instead of failing, unless the mapping
  reads one of its boards.
- **Boards without iterations.** Several teams' Stories boards have 0 iterations, which the reader handles.

## What the real projects can't confirm

These are still only from the docs and the hand-written fixtures:

- Scrum's Product Backlog Item and `BacklogPriority`, and CMMI's `Size` and Requirement
- Split columns (the done half). The boards weren't customized. (Lanes no longer matter: the app doesn't read them.)
- `ArtifactLink`
- More than 20,000 results, which needs that many items

## Leaving out work items finished long ago, 2026-11-09

`SYNC_DONE_DAYS` (90 by default) keeps old finished work out of the sync. WIQL has no state
category, so the reader names the project's own finished states, those of the Completed and Removed
categories (and Resolved when the mapping counts it as done, `mapping.azureDevOps.resolvedStatus`), from the types' states it already
reads: `AND ([System.State] NOT IN ('Done', 'Closed', …) OR [Microsoft.VSTS.Common.StateChangeDate] >= @Today - 90)`.
That goes on full reads, polls and the per-type counts.

- `Microsoft.VSTS.Common.StateChangeDate` is set on every state change, in every process:
  <https://learn.microsoft.com/en-us/azure/devops/boards/queries/query-by-date-or-current-iteration>.
  `@Today - N` is a WIQL macro, counted in the organization's time zone.
- Checked on `sluis` (Basic) and `sluis-agile` (Agile) with the read PAT: accepted on both. The finished
  states came out as Done, Closed, Removed (and the test types' Inactive, Completed, which the reader
  never asks for). A 90-day window returns everything (40 and 45), a 0-day one exactly the open items
  (38 and 40), the same as `[System.State] NOT IN (…)` alone.
