# GitHub's API, for GitHub Projects as a third tool

The spike of PLAN.md M34 (issue #7). **Half done**: what an issue is and offers was read on
2026-12-13; everything about a project waits for a login that may read projects. What the
reference says of a project over REST was added on 2026-12-19, read and not tried. Nothing here
was written to GitHub, and no mutation was called.

How it was read: `gh api` with my own login, against an organization of mine (three
repositories with 442 issues, the largest 348) and my personal account (four issues). The
login's scopes were `repo` and `read:org`. `gh project list` refuses without `read:project` and
names the scope, so the second half starts with `gh auth refresh -s read:project`.

## An issue, as the list gives it

`GET /repos/{owner}/{repo}/issues?state=all&per_page=100&sort=updated&since=…` gives 100 a
page, the next page as a cursor in the `Link` header (`after=…`). Pull requests come in the
same list with a `pull_request` key (the docs); the page read had none.

Beside the fields it always had (`number`, `title`, `body`, `state`, `labels`, `assignees`,
`comments` as a count, `created_at`, `updated_at`, `html_url`, `node_id`), an issue now carries:

| Field | What it holds | Seen |
|---|---|---|
| `type` | The issue type | `null` on every issue of both owners |
| `status` | `{ id, name, category }`: the issue's own status (below) | On some; `null` on older ones |
| `state_reason` | `completed`, `not_planned`, or `null` | 73 completed, 2 not planned, 25 open of 100 |
| `sub_issues_summary` | `{ total, completed, percent_completed }` | All zero |
| `issue_dependencies_summary` | `{ blocked_by, total_blocked_by, blocking, total_blocking }` | All zero |
| `issue_field_values` | The new issue fields' values | Empty everywhere |

The two summaries say which issues need a read of their sub-issues or their blocked-by links.
Nothing in the list says whether an issue has a parent, or a relates-to link.

## Parent, sub-issues and links

Each answered for an issue that has none:

- `GET …/issues/{n}/sub_issues`: 200, `[]`.
- `GET …/issues/{n}/parent`: 404, "No parent issue found". So a 404 here is an answer, not a
  failure.
- `GET …/issues/{n}/dependencies/blocked_by` and `…/dependencies/blocking`: 200.
- `GET …/issues/{n}/relates_to`: 200, `[]`. **The relates-to endpoint exists and answers**, which
  the issue had as not confirmed. Writing one is unseen.

GraphQL has all of them on `Issue` in one read: `parent`, `subIssues`, `blockedBy`, `blocking`,
`relatesTo`, `duplicateOf`, `issueType`, `status`, `issueFieldValues`, `projectItems`.

## Comments

`GET /repos/{owner}/{repo}/issues/comments?sort=updated&since=…` lists a whole repository's
comments, 100 a page, each with the `issue_url` it belongs to. The repository of 348 issues has
its comments in 5 pages. 81 of 100 issues there have at least one comment, so reading them an
issue at a time would be about 280 requests for the same.

## Issue types

`GET /orgs/{org}/issue-types` gives the organization's: Task, Bug and Feature. **A personal
account's repository has the same three** (GraphQL's `repository.issueTypes`), so types aren't
an organization's alone, as the plan's choice 10 took them to be. What is true on my data: no
issue of either owner has a type. An issue without a type is the usual case, not the exception.

Search counts by type: `search/issues?q=repo:… is:issue type:Bug` and `no:type` answer with a
`total_count`. Search has a limit of its own, 30 requests a minute.

## A status on the issue itself

What the issue called "issue status, in public preview" is on both owners already. An issue has
a status of its own, apart from any project:

- REST: `status: { id, name, category }` on the issue.
- GraphQL: `Issue.status`, a `PlanningStatus { id, name, category { key, name, state,
  stateReason } }`; the list of them is `planningStatuses` on a repository, an organization or
  a user.
- Set with the mutation `setIssueStatus(issueId, statusId, duplicateIssueId)`. Not called.

Both owners have the same seven:

| Status | Category | Issue state | Reason |
|---|---|---|---|
| Backlog | `backlog` | open | |
| Todo | `planned` | open | |
| In progress | `started` | open | |
| In review | `started` | open | |
| Done | `completed` | closed | completed |
| Not planned | `not_planned` | closed | not planned |
| Duplicate | `duplicate` | closed | duplicate |

Seen: an open issue with Backlog, closed ones with Done, and closed ones from before with no
status at all.

What it may mean for the plan, once its tie to a project's Status field is read:

- A status brings its category, so each column's category needs no guess under Mapping.
- A status brings open or closed with it, so a card moved to Done may be one write, where
  choice 9 has two.
- The status is the issue's, so "an issue in two projects has two states" may fall away.

## What GraphQL's schema says

Reading the schema needs no project scope. A query may use `__Type.fields` at most twice.

- `ProjectV2Item`: `id`, `fullDatabaseId`, `type`, `content`, `fieldValues`,
  `fieldValueByName`, `isArchived`, `createdAt`, `updatedAt`, `creator`, `project`.
- `ProjectV2.items(first, after, orderBy, archivedStates, query)`. The only order is
  `POSITION`: there is none by when an item changed. `query` is unread yet.
- An iteration field's configuration: `iterations`, `completedIterations`, `duration`,
  `startDay`. An iteration: `id`, `title`, `startDate`, `duration`. No state: finished ones are
  the second list.
- Mutations that exist, none called:
  - a project's items: `addProjectV2ItemById`, `updateProjectV2ItemFieldValue`,
    `clearProjectV2ItemFieldValue`, `updateProjectV2ItemPosition(projectId, itemId, afterId)`,
    `archiveProjectV2Item`, `deleteProjectV2Item`;
  - parents: `addSubIssue`, `removeSubIssue`, `reprioritizeSubIssue`;
  - links: `addBlockedBy`, `removeBlockedBy`, `addRelatesTo`, `removeRelatesTo`;
  - closing: `closeIssue(issueId, stateReason, duplicateIssueId)` with the reasons `COMPLETED`,
    `NOT_PLANNED` and `DUPLICATE`, `reopenIssue`, `unmarkIssueAsDuplicate`;
  - `updateIssueIssueType`, `setIssueStatus`, `deleteIssue`.

A rank can go only after another item (`afterId`), never before one.

## A project over REST, as the reference has it

Read in GitHub's reference on 2026-12-19, for the first version of M34. **Not tried**: the
login here still lacks `read:project`. The pages give `X-GitHub-Api-Version: 2026-03-10` as the
current version. `{owner}` below is `orgs/{org}` or `users/{username}`: every call exists for
both.

- **Items**: `GET /{owner}/projectsV2/{project_number}/items`, with `q` (the project's own
  filter words), `fields` (field ids; "If not specified, the title field will be returned"),
  `per_page` (at most 100, 30 unasked) and `before` and `after` (cursors from the `Link`
  header). One item: `GET …/items/{item_id}`. A view's items: `GET …/views/{view_number}/items`.
- **An item**: `id`, `node_id`, `content_type` (`Issue`, `PullRequest`, `DraftIssue`),
  `content`, `fields`, `creator`, `created_at`, `updated_at`, `archived_at`. The list's schema
  doesn't say what a value in `fields` looks like, nor how much of the issue `content` holds;
  the answer to adding an item shows the issue whole.
- **A field's value changed**: `PATCH …/items/{item_id}` with
  `{"fields": [{"id": 123, "value": …}]}`. Text, a number and a date go in as they are; a
  single select takes its option's id and an iteration its iteration's id; `null` clears it.
  This is the call issue #7 had as not confirmed.
- **An issue added to a project**: `POST …/items` with `"type": "Issue"` and either the issue's
  `id` or its `owner`, `repo` and `number`. **An item removed**: `DELETE …/items/{item_id}`.
- **Fields**: `GET /{owner}/projectsV2/{project_number}/fields`, and one by its id. A field has
  `id`, `name`, `data_type` (`title`, `text`, `number`, `date`, `single_select`, `iteration`,
  `assignees`, `labels`, `milestone`, `repository`, `issue_type`, `parent_issue`,
  `sub_issues_progress`, `linked_pull_requests`, `reviewers`), `options` (a single select's:
  `id`, `name`, `description`, `color`) and `configuration` (an iteration field's:
  `start_day`, `duration`, and `iterations` with `id`, `title`, `start_date`, `duration`,
  `completed`).
- **Projects**: `GET /{owner}/projectsV2` and `GET /{owner}/projectsV2/{project_number}`.

What the pages don't have:

- **An item's place in the project.** No call sets it or names it, so a rank is GraphQL's alone
  (`updateProjectV2ItemPosition`).
- **"Changed since"** for a project's items, or a word on whether `updated_at` moves when only a
  field's value changes.
- **Which tokens each call takes.** The box that says so wasn't in the pages as they were read
  here, so whether a fine-grained token reads a personal account's project over REST is still
  open (the plan's choice 7).

One thing to look at again: the reference lists `parent_issue_url` on an issue, where the list
read on 2026-12-13 showed nothing that says an issue has a parent.

Links block issues one way in REST: `POST` and `DELETE` exist for `…/dependencies/blocked_by`
only, and `…/dependencies/blocking` is read only.

## Limits and scopes

- Every REST answer has `x-ratelimit-limit` (5,000), `-remaining`, `-used`, `-reset` and
  `-resource` (`core`). Search and GraphQL each have their own.
- Every answer also has `x-oauth-scopes` (what the token has) and `x-accepted-oauth-scopes`
  (what the call takes), so `discover()` can say which scope a token lacks.
- A list asked again with `If-None-Match` and its `ETag` answers 304. **Whether a 304 counts
  against the limit isn't settled here**: the counts `GET /rate_limit` gave didn't follow the
  requests made, so they can't tell. GitHub's docs say it doesn't count.

## Not seen, because my issues have none

An issue with a type, with a parent or sub-issues, with a blocked-by or a relates-to link, with
more than one assignee, or closed as a duplicate. For their shapes, a few issues of mine need
them first, made by me on GitHub.

## Still to read, with `read:project`

- A project of each owner: its fields, its items with their field values, through REST and
  through GraphQL, with the requests, points and time per 100 items.
- Whether an item's `updatedAt` moves when only a project field changes.
- What `items(query: …)` takes, and whether it can ask for what changed.
- The order the items come in, and what a rank is built from.
- How the project's Status field and the issue's own status relate, and what the project's
  workflows do when an issue closes.
- An issue's project items (`Issue.projectItems` answered 0 without the scope, which may mean
  none or hidden).
- Whether an image in a private repository's description shows in the app.

## Sources

- [REST: issues](https://docs.github.com/en/rest/issues/issues),
  [sub-issues](https://docs.github.com/en/rest/issues/sub-issues),
  [issue dependencies](https://docs.github.com/en/rest/issues/issue-dependencies),
  [comments](https://docs.github.com/en/rest/issues/comments),
  [issue types](https://docs.github.com/en/rest/orgs/issue-types)
- [Rate limits for the REST API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)
- [Using the API to manage Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects)
- REST: [a project's items](https://docs.github.com/en/rest/projects/items),
  [fields](https://docs.github.com/en/rest/projects/fields),
  [projects](https://docs.github.com/en/rest/projects/projects) (read 2026-12-19)
- The rest is what the API answered on 2026-12-13.
