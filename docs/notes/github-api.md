# GitHub's API, for GitHub Projects as a third tool

The spike of PLAN.md M34 (issue #7). **Built from it**: reading a Project, which is in the code and
not in a release yet (`packages/connectors/src/github/reader.ts`; `docs/code-map.md`, "GitHub Projects,
read"). Nothing changes GitHub from the app. What an issue is and offers was read on
2026-12-13, and a project's items and fields over REST on 2026-12-19, on a public Project of
GitHub's own, because I had no Project yet. I have one since that evening ("A Project of my own"), the
connection was tried against it end to end, and what's still to read is in the last section. No issue was changed for any of this. One thing was written
to GitHub, at my word: that Project was made and 94 open issues were added to it.

How it was read: `gh api` with my own login, against an organization of mine (three
repositories with 442 issues, the largest 348) and my personal account (four issues). The
login's scopes were `repo` and `read:org`. `gh project list` refuses without `read:project` and
names the scope; it was added on 2026-12-19 with `gh auth refresh -s read:project`.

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

What GitHub holds a parent to, read on 2026-12-24 in its docs
([Adding sub-issues](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/adding-sub-issues),
from the page's source in `github/docs`): "You can add up to 100 sub-issues per parent issue and
create up to eight levels of nested sub-issues", and a sub-issue can be an issue of another
repository. Nothing there ties a parent to an issue's type. That's GitHub's line in
`PARENT_RULES` (`packages/core/src/tree.ts`). "Eight levels" is read as eight levels of
sub-issues under the top issue, the wider of the two readings, so the app refuses nothing GitHub
would take; whether GitHub counts the top issue as one of the eight isn't tried.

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

Read in GitHub's reference on 2026-12-19, for the first version of M34. What the calls answer
is the next part; where the two differ, that one is right. The pages give `X-GitHub-Api-Version: 2026-03-10` as the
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

- **An item's place in the project.** No call sets it or names it, so changing a rank is
  GraphQL's alone (`updateProjectV2ItemPosition`). Reading it isn't: the list comes in order
  (below).
- **"Changed since"** for a project's items, or a word on whether `updated_at` moves when only a
  field's value changes. Both have an answer below: the list's `q` takes `updated:>=<day>`.
- **Which tokens each call takes.** Read on 2026-12-20, below ("Which token reads a Project").

The reference lists `parent_issue_url` on an issue. The list has no such key, on 2026-12-13
and again on 2026-12-19.

Links block issues one way in REST: `POST` and `DELETE` exist for `…/dependencies/blocked_by`
only, and `…/dependencies/blocking` is read only.

## A project over REST, as it answers

Tried on 2026-12-19, with `read:project` added to the login. Neither my personal account nor
the organization read above has a Project: none owned, none linked to a repository, open or
closed. So the shape was read from a public Project of GitHub's own, its roadmap
(`orgs/github/projectsV2/4247`: 680 items, 17 fields, every item an issue of one repository).
Reading only, and nothing of its text is kept here. What it couldn't show is at the end.

- **Any login with `read:project` reads a public Project**, also of an organization it isn't
  in. `x-accepted-oauth-scopes` is empty on these calls, so the header doesn't name the scope a
  token lacks, as it does elsewhere.
- **The items' list brings each issue whole.** `content` is the issue as
  `GET /repos/…/issues` gives it (`title`, `body`, `state`, `state_reason`, `labels`,
  `assignees`, `milestone`, `type`, `status`, the two summaries, `comments` as a count,
  `html_url`, `updated_at`), and `repository` beside them: the whole repository object, 81 keys
  and about 5 KB, in every item again. So a Project's issues need no read of their own. Not in
  it: the comments' text, the parent and the links.
- **`fields` holds the fields asked for**, with `fields[]=<id>` once for each, and the title
  alone when none is asked. An entry is `{ id, name, data_type, value }`, and an item has one
  for every field asked: `value` is `null` where the item has none.

  | `data_type` | `value`, as seen |
  |---|---|
  | `title` | `{ raw, html }` |
  | `single_select` | `{ id, name: { raw, html }, description: { raw, html }, color }`; `id` is the option's, eight hex digits, as the fields' list has it |
  | `date` | a string |
  | `labels` | the labels, as an issue has them |
  | `repository` | the repository object |
  | `linked_pull_requests` | the pull requests, whole |
  | `assignees` | `[]` on every item; not seen filled |
  | `milestone`, `reviewers`, `issue_type`, `parent_issue`, `sub_issues_progress` | `null` on every item; not seen filled |

  Not seen at all: a text, a number and an iteration.
- **In the fields' list an option's `name` and `description` are `{ raw, html }` too**, not the
  strings the reference reads as. A field's own `id` is a number and its `name` a string.
- **Paging**: 100 a page, the next page in `Link` as `after=<cursor>`, and only `rel="next"`.
- **The list comes in the Project's own order.** The 680 items came exactly as GraphQL gives
  them with `orderBy: { field: POSITION }`, through all seven pages. So an item's place in the
  list is its rank, and reading the order needs no GraphQL. Changing it still does.
- **"Changed since" exists, by the day**: `q=updated:>=2026-12-10` gave the 5 items changed
  since that day, and `updated:>@today-7d` works as well. It goes by the item's own
  `updated_at`, not the issue's: for `>=2026-08-21` it gave 288, which is the count by the
  items' times, where the issues' times give 235. It takes no time of day:
  `updated:>=2026-12-15T20:00:00Z` gave nothing, without an error. A word the filter doesn't
  know gives nothing too, and no error either, so a mistyped filter reads as "nothing changed".
  GitHub's page on filtering has `updated:` with `@today` and its offsets, and dates as
  `YYYY-MM-DD`. It says when an issue counts as updated (made, reopened, edited, commented on,
  labeled, assigned, given a milestone, moved) and nothing of a field's change, which the
  count above says is in it as well.
- **An item's `updated_at` moves with its issue, and by itself.** Every one of the 680 is later
  than its issue's: 260 by under a minute, where the issue changed and the item followed, and
  418 by more than a day, where the item changed and the issue didn't, as a field's change
  would do. Read off what was there, not shown by a change of my own: nothing was written.
- **What it costs**: the 680 items with one field took 7 requests and 7.9 seconds. A page of
  100 is 1.1 MB with the title alone and 1.8 MB with all 17 fields, most of it descriptions and
  the repository in every item. The same 100 over GraphQL, ids only, cost 1 point and 1.1
  seconds.
- **One item**, `GET …/items/{id}`, has the same shape. **Views** can't be listed
  (`GET …/views` is 404); only one view's items can be asked for.
- `q=is:archived` gave items whose `archived_at` is `null`, so it isn't the way to ask for
  archived items. The plain list had none archived.

On the organization read before, with the scope: `Issue.projectItems` is 0 on every issue, so
"none", not "hidden". And the issues' list has no `parent_issue_url`, nor any other key that
says an issue has a parent (36 keys, read again).

## A Project of my own

Made on 2026-12-19 at my word ("Yes you can do it"), with `gh` and the `project` scope added to
the login for it: one Project in my organization, private, and the 94 open issues of two
repositories added to it, one a second, none refused. Then read back over REST.

- **A new Project has 11 fields over REST**: Title, Assignees, Status, Labels, Linked pull
  requests, Milestone, Repository, Type, Reviewers, Parent issue and Sub-issues progress.
  Status has Todo, In Progress and Done, with the same option ids every new Project gets
  (`f75ad846`, `47fc9ee4`, `98236657`): **an option's id says nothing without its Project**.
- **Its own workflows are all on from the start**: Item added to project, Item closed, Pull
  request merged, Pull request linked to issue, Auto-close issue, and Auto-add sub-issues to
  project. So every added issue had Status Todo a second or two later, with nobody setting it.
  And "Auto-close issue" is what the plan's choice 9 leans on: by its name it closes an issue
  whose Status becomes Done. Not tried.
- **An item's `updated_at` moves when only a field changes, and the issue's doesn't.** Each
  item's `updated_at` is 1 to 3 seconds after its `created_at`, which is the workflow setting
  Status; no issue's own `updated_at` moved when it was added.
- **The list is in the order the issues were added**, the last one last.
- The count `gh project view` gives ran one behind for a moment after the last add; the list
  had all 94.
- 94 items with every field are 1.6 MB.

- **One issue of a Project** is found with the filter: `q=repo:owner/name #5` gave that issue
  alone. It's a search for the words, so it may bring one that mentions it too; the reader
  picks the exact one. `number:5` gives nothing, and `repo:` wants the owner with the name.
- **An issue's comments**, `GET /repos/{owner}/{repo}/issues/{n}/comments`, 100 a page: each
  has `id`, `body`, `user`, `created_at`, `updated_at` and `html_url`.
- **My own account shows no name and no email** (`GET /user`), so the token's owner is known
  by a login alone and can't be matched by email with the same person in Jira or Azure DevOps.
- **sluis's reader on it** (2026-12-19, reading only, the login's token in the process's
  environment and nowhere else): 94 issues and 35 comments in 20 requests and 3.4 seconds (the
  owner, the fields, one page of items, 16 issues' comments and one person), and 2 requests
  for a read of what changed when nothing did.

**Still not seen**, since my issues have none: a draft and a pull request among the items; an
archived item; a text, a number and an iteration's value; a filled assignees, type, milestone,
parent and sub-issues field; a personal account's Project, and which tokens read one (the
plan's choice 7); what a fine-grained token gets; and an issue closing when its Status becomes
Done.

## The connection, tried end to end

On 2026-12-19, with the reader wired to the settings (PLAN.md M34, Reading):

- **On my own Project, reading only, in memory.** A test of the moment, not kept, ran the path
  the app takes: the Project's address as a line of the settings (kept as its owner and
  number), the token saved as the secret `github.read` in a database in memory, the worker's
  readers built from those, then the first sync of changes, the look, a full sync, the board's
  placements and a second sync of changes. 94 issues, 8 of them bugs by their label and 86
  tasks (all 94 are tasks since 2026-12-25: a label says nothing), 35 comments on 16 issues, one board of three columns with all 94 cards placed, the
  token's owner found as me. Requests: 20 for the first read (3.4 s), 6 for the look, 23 for
  the full sync, 5 for a read with nothing new. That last one is 5 and not 2 because the
  sync's cursor overlaps by a minute: the issues that changed within the minute before the
  newest change come back each time (24 here, all added to the Project in one go), and the
  ones with comments have those asked again. Seen by counting the requests' paths: one for
  the fields, one for the items with `q=updated:>=<day>`, three for an issue's comments.
  Every request was a GET; the script refused anything else.
- **The token** was the `gh` login's, a classic one with `repo`, `read:org` and `project`,
  handed over in the process's environment and never written anywhere. Which of those a read
  needs at the least wasn't tried: the README's step 21 names `read:project`, with `repo` for
  a private repository and `read:org` for an organization's Project, as GitHub's pages have
  it, and says what was tried.
- **In a browser, on the recorded Project.** The app's backend on an empty folder, with the
  recorded answers standing in for api.github.com behind a flag that isn't kept: the Project's
  address pasted under Connections, a stand-in token saved, the first read starting by itself,
  and the issues in the list, the board and the graph. It found one fault, fixed with a test:
  a draft for a GitHub issue was refused as "There's no item", because the drafts' check knew
  only Jira's and Azure DevOps's ids by how they start.

## Which token reads a Project

Read in GitHub's pages on 2026-12-20, not tried:

- **A fine-grained token can't read a personal account's Project**: "Using fine-grained personal
  access token to access Projects owned by a user account" is among the gaps in
  [Managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).
  For an organization's, every `/orgs/{org}/projectsV2/…` call the reader makes is listed under the
  organization permission Projects, read
  ([permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)).
- **A classic token needs `read:project`**, "read only access to user and organization projects"
  ([scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)).
  `GET /orgs/{org}/issue-types`, which the reader asks too, needs `read:org`
  ([issue types](https://docs.github.com/en/rest/orgs/issue-types)): seen on 2026-12-25, a token that
  reads the Project gets a 404 "Not Found" there, and one with `read:org` the list, whose
  `X-Accepted-OAuth-Scopes` says `admin:org, read:org, write:org`. Private repositories need
  `repo`, which can write as well; there's no smaller scope.
- An organization can refuse classic tokens (403), and one with SAML single sign-on wants the token
  authorized for it.
- The settings page links to `github.com/settings/tokens/new` with `description` and `scopes` in the
  address. GitHub documents such an address for fine-grained tokens only, so the steps name the boxes
  to tick as well.

## Limits and scopes

- Every REST answer has `x-ratelimit-limit` (5,000), `-remaining`, `-used`, `-reset` and
  `-resource` (`core`). Search and GraphQL each have their own.
- Every answer also has `x-oauth-scopes` (what the token has) and `x-accepted-oauth-scopes`
  (what the call takes), so `discover()` can say which scope a token lacks.
- A list asked again with `If-None-Match` and its `ETag` answers 304. **Whether a 304 counts
  against the limit isn't settled here**: the counts `GET /rate_limit` gave didn't follow the
  requests made, so they can't tell. GitHub's docs say it doesn't count.

## The calls a change makes

Read on 2026-12-25 in GitHub's own description of its REST API
([`github/rest-api-description`](https://github.com/github/rest-api-description), the file
`descriptions/api.github.com/api.github.com.json`, version 1.1.4), for the writer
(`packages/connectors/src/github/writer.ts`). **None of these was sent to GitHub yet**: the
writer's tests answer them from a pretend GitHub, so what follows is what the description says
and not what was seen.

| Change | Call | Body |
|---|---|---|
| Title, description, labels, assignees, type | `PATCH /repos/{owner}/{repo}/issues/{n}` | `title`, `body`, `labels` and `assignees` (each the whole list: it replaces what's there, `[]` clears), `type` (the type's name, `null` for none) |
| Status | `PATCH /orgs/{org}/projectsV2/{number}/items/{item_id}`, or `/users/{username}/…` | `{ "fields": [{ "id": <the field's id>, "value": <the option's id> }] }`; `value: null` clears it. 200, or 422 |
| Parent | `POST /repos/{owner}/{repo}/issues/{parent's n}/sub_issues` | `{ "sub_issue_id": <the issue's id, not its number>, "replace_parent": true }`. 201 |
| No parent | `DELETE /repos/{owner}/{repo}/issues/{parent's n}/sub_issue` | `{ "sub_issue_id": <the issue's id> }` |
| Comment | `POST /repos/{owner}/{repo}/issues/{n}/comments` | `{ "body" }`, Markdown. 201, the comment |
| New issue | `POST /repos/{owner}/{repo}/issues` | `title`, and `body`, `labels`, `assignees`, `type`, `parent_issue_id` (the parent's id, not its number). 201, the issue |
| Into the Project | `POST …/projectsV2/{number}/items` | `{ "type": "Issue", "id": <the issue's id> }`. 201, the item |
| One item, read back | `GET …/projectsV2/{number}/items/{item_id}?fields[]=<id>` | The item as the list has it |

What the description says beside the shapes:

- **A type is dropped without a word** when the token's account can't set one: "Only users with
  push access can set the type for issues. If the type is provided but the user doesn't have
  permission, it is silently dropped." The same is said of labels and assignees. So the writer
  reads the issue back after a change, and the app shows what GitHub kept.
- **A parent's owner**: "The sub-issue must belong to the same repository owner as the parent
  issue". Another repository of that owner is fine. The writer refuses another owner's before
  it sends anything.
- **`parent_issue_url`** on an issue is "URL to get the parent issue of this issue, if it is a
  sub-issue", a string or null, with no example. That reads two ways: the parent's own address
  (`…/repos/acme/shop/issues/12`) or the call that answers with it (`…/issues/15/parent`). The
  reader takes both: the first names the parent with no request, the second costs one request
  for each sub-issue. My issues have no parent, and the key is left out of them altogether, in
  the issues' list and in a Project's items. **Whether a sub-issue in a Project's item carries
  it is the first thing to see**: if it doesn't, a parent set from the app won't show after the
  next read, and the reader has to ask another way (`sub_issues_summary` says which issues have
  sub-issues, and `GET …/issues/{n}/sub_issues` lists them).
- **Assignees** go in one edit of the issue as the whole list, the new first one and then the
  others, where the plan had GitHub's add and remove (`POST` and `DELETE …/assignees`): one
  call can't land half, and add puts a name at the end, where it wouldn't show as the first.
  Whether GitHub keeps the order it's sent is not seen.
- **Which token**: the description doesn't list a classic token's scopes. GitHub's docs give
  `project` for changing a Project and `repo` (or `public_repo`) for changing issues; the
  token's help on the settings page says those. Not tried.
- **Not there in REST**: a card's place in its column (GraphQL's
  `updateProjectV2ItemPosition`), a delete, and an upload. The writer refuses each in words.

## Not seen, because my issues have none

An issue with a type, with a parent or sub-issues, with a blocked-by or a relates-to link, with
more than one assignee, or closed as a duplicate. For their shapes, a few issues of mine need
them first, made by me on GitHub.

## Still to read, on a Project of my own

What the public Project couldn't show is listed where that read ends. Beside it:

- A project through GraphQL with its field values, and the points for 100 items read that way.
  Not needed for the first version, which reads over REST alone.
- How the project's Status field and the issue's own status relate.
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
- [Filtering projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/filtering-projects)
  (read 2026-12-19): the `q` of a project's items takes these words
- The rest is what the API answered on 2026-12-13 and 2026-12-19.
