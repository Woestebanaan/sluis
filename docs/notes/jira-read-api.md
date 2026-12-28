# Reading from Jira Cloud

Checked 2026-11-06 against Atlassian's OpenAPI specs and support docs, then against a real site: a new
team-managed project with Jira's 4 starter issues, using a scoped token through the gateway.
"Seen for real" at the bottom says what that confirmed, and what those 4 issues can't.

Sources:

- Platform API: <https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json>
- Agile API: <https://developer.atlassian.com/cloud/jira/software/swagger.v3.json>
- Tokens: <https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/>
- JQL dates: <https://support.atlassian.com/jira-software-cloud/docs/jql-fields/>
- Rate limits: <https://developer.atlassian.com/cloud/jira/platform/rate-limiting/>

## Tokens

- A scoped token has to call `https://api.atlassian.com/ex/jira/{cloudId}` with Basic auth. Classic
  tokens use the site URL.
- Tokens last 1 to 365 days.
- Only a scoped token can be read-only. A classic token can do anything its owner can.
- Community threads report 401 "scope does not match" on `/rest/agile/1.0/*` with scopes that look
  right, with no confirmed cause:
  <https://community.developer.atlassian.com/t/oauth-2-0-3lo-granular-jira-software-scopes-present-in-token-but-rest-agile-1-0-returns-401-scope-does-not-match/100456>.
  Those are about OAuth apps rather than API tokens, but it's why reading boards is kept separate from
  reading items: a failed board read reports an error and leaves the item sync alone.

## Scopes per call

From `x-atlassian-oauth2-scopes` (platform) and `security` (agile) in the specs.

| Call | Used for | Classic | Granular |
|---|---|---|---|
| `POST /rest/api/3/search/jql` | Items, counts | `read:jira-work` | `read:issue-details:jira`, `read:field.default-value:jira`, `read:field.option:jira`, `read:field:jira`, `read:group:jira` |
| `GET /rest/api/3/issue/{key}` | the re-read after an apply | `read:jira-work` | `read:issue-meta:jira`, `read:issue-security-level:jira`, `read:issue.vote:jira`, `read:issue.changelog:jira`, `read:avatar:jira`, `read:issue:jira`, `read:status:jira`, `read:user:jira`, `read:field-configuration:jira` |
| `GET /rest/api/3/project/{key}` | Hierarchy level per type | `read:jira-work` | `read:issue-type:jira`, `read:project:jira`, `read:project.property:jira`, `read:user:jira`, `read:application-role:jira`, `read:avatar:jira`, `read:group:jira`, `read:issue-type-hierarchy:jira`, `read:project-category:jira`, `read:project-version:jira`, `read:project.component:jira` |
| `GET /rest/api/3/project/{key}/statuses` | Workflow states | `read:jira-work` | `read:issue-status:jira`, `read:issue-type:jira`, `read:status:jira` |
| `GET /rest/api/3/field` | `sync:check` only | `read:jira-work` | `read:field:jira`, `read:avatar:jira`, `read:project-category:jira`, `read:project:jira`, `read:field-configuration:jira` |
| `GET /rest/api/3/serverInfo` | The site's address | none | none |
| `GET /rest/agile/1.0/board?projectKeyOrId=` | `sync:check` only | none listed | `read:board-scope:jira-software`, `read:project:jira` |
| `GET /rest/agile/1.0/board/{id}` | Board type, project | none listed | `read:board-scope:jira-software`, `read:issue-details:jira` |
| `GET /rest/agile/1.0/board/{id}/configuration` | Columns | none listed | `read:board-scope.admin:jira-software`, `read:project:jira` |
| `GET /rest/agile/1.0/board/{id}/sprint` | Sprints | none listed | `read:sprint:jira-software` |

The agile API lists no classic scope at all, so the README's list combines classic scopes for the
platform calls with granular ones for the boards. `read:jira-user` isn't required by any of these
calls; it's in the list because people's emails on issues are the point, and the docs don't say which
scope controls them. Whether the token dialog lets you mix the two kinds is untested.

If it doesn't, here's the granular-only list, everything from the table above:

```
read:application-role:jira read:avatar:jira read:board-scope.admin:jira-software
read:board-scope:jira-software read:field-configuration:jira read:field.default-value:jira
read:field.option:jira read:field:jira read:group:jira read:issue-details:jira read:issue-meta:jira
read:issue-security-level:jira read:issue-status:jira read:issue-type-hierarchy:jira
read:issue-type:jira read:issue.changelog:jira read:issue.vote:jira read:issue:jira
read:project-category:jira read:project-version:jira read:project.component:jira
read:project.property:jira read:project:jira read:sprint:jira-software read:status:jira read:user:jira
```

## JQL dates are in the token owner's time zone

Atlassian: "the search results will be relative to your configured time zone". PLAN.md's
`updated >= "<cursor>"` would be off by the owner's UTC offset if the cursor were written in UTC, and
`GET /myself` can hide the time zone ("depending on the user's privacy settings").

So the reader asks with a relative time, which the same page documents: `updated >= "-125m"`. A
number without quotes means milliseconds since the epoch, so the quotes matter. The only clock
involved is the difference between now and the cursor, and the 1-minute overlap covers skew.
Confirmed: with issues updated 16 minutes ago, `-17m` found all 4 and `-14m` found none.

## Search

- `POST /rest/api/3/search/jql`. Follow `nextPageToken` until it's absent. Pages can be shorter than
  `maxResults`, so that isn't a signal for the end.
- The JQL has to be bounded. `project = "X"` is.
- **`project = "X"` also matches a project's name, while `/project/{key}` only takes its key.** A
  project named `sluis` with the key `SCRUM` passes a search and fails everything else. Items would be
  stored under `SCRUM` while the jobs look under `sluis`, so `readItems` stops with an error when the
  two differ, and `sync:check` names the key.
- "Recent updates might not be immediately visible": search is eventually consistent. The overlap
  helps. `reconcileIssues` exists if read-after-write ever matters.
- `POST /rest/api/3/search/approximate-count` is an estimate, so `sync:verify` counts by paging instead.
- `emailAddress` and `displayName` depend on each person's privacy settings. A hidden email gives an id
  like `jira-account:<accountId>`, and that person isn't joined with Azure DevOps.

## Links

The spec says of `outwardIssue`: "use the `outward` field of the issue link type to label the link".
So on A, `outwardIssue: B` with type Blocks reads "A blocks B", and `inwardIssue: B` reads "A is
blocked by B". That's what `map.ts` does. Writing a link, and how the writer checks its direction, is in
`docs/notes/jira-links.md`.

## Boards

- Columns list status ids only, so `readCatalog` also reads the projects' statuses to get a category.
- Sprints: scrum boards have them, and so can the `simple` boards of team-managed projects (confirmed:
  an active and a future one). Kanban boards don't. A board with sprints switched off is expected to
  answer 400, which the reader takes as none; that case comes from the docs, not from a real board.
- **Known simplification:** an issue counts as on a board when it's in the board's project and its
  status has a column. A board whose filter narrows things further (a component, a label) will show
  more cards here than in Jira. The accurate source, `GET /board/{id}/issue`, is marked deprecated in
  the spec and pages at 50, too heavy to run every 2 minutes.
- Jira's REST API doesn't expose swimlanes. The app doesn't read any tool's swimlanes (since v0.20.0).

## Rate limits

429 with `Retry-After` (seconds). 503 can carry it too. Atlassian recommends treating it as the minimum
wait, with exponential backoff and jitter, which is what `http.ts` does. API token traffic is under
burst limits, not the points-based quota.

## Seen for real

- **A scoped token works through the gateway**, for the platform and agile APIs alike, including board
  configuration and sprints, the part community threads made doubtful.
- Asking for something outside its scopes answers 401 with
  `{"code":401,"message":"Unauthorized; scope does not match"}`, seen on `/rest/api/3/priority/search`.
  `http.ts` turns that into "missing a scope".
- A wrong cloud id answers 404 with `{"status":404,"error":"Not Found","message":"No message available"}`,
  not a 401, so a 404 on everything points at `JIRA_BASE_URL` first (now the Address on the Settings page).
- `serverInfo` gives the site's address through the gateway, so issue links open on the site.
- Timestamps come as `2026-11-06T12:33:29.714+0100`, in the token owner's time zone. Stored as UTC.
- Team-managed boards are `type: simple`. Status ids in the columns match those on the issues.
- A team-managed project's issue types are Epic (1), Story (0), Task (0) and Subtask (-1). Jira's **Task
  is at the same level as Story**, so by the plan's hierarchy rule it comes through as kind `story`, while
  its type still reads Task. `{ Task: task }` in the mapping's kinds (the setting `mapping.jira.kinds`) changes that.
- `priority` can be null on an issue, even with the field there.
- A title changed in Jira reached the snapshot through a cron poll as a new version, with the old one
  closed. A deleted issue stays out of search results, so polls don't notice; the full sync marked it
  removed and took it off the board, and its history stayed.

### What those 4 issues can't confirm

They have no description, parent, links, assignee, priority or story points, so these are still only
from the specs and the hand-written fixtures:

- Converting a real description from ADF to Markdown
- `parent`, and the direction of issue links. `SCRUM-4` is a Subtask but comes back with `parent: null`,
  also with `fields=*all`. That's correct: Jira's own screen shows no parent either. So a Subtask can
  exist without one, and no real issue with a parent has been read yet.
- People: `emailAddress` on a real assignee, and joining them with Azure DevOps by email
- Story points, and the remaining estimate
- Between-tools duplicates, which need Jira items that repeat Azure DevOps ones

## Leaving out issues finished long ago, 2026-11-09

`SYNC_DONE_DAYS` (90 by default) keeps old finished work out of the sync, so a project with a long
history doesn't have to be read, stored or compared. The JQL is
`project = "X" AND (statusCategory != Done OR statusCategoryChangedDate >= "-90d")`, for full reads,
polls (before `AND updated >= …`) and the counts `pnpm sync:verify` compares.

- `statusCategory` is the status's category, so it holds for any workflow; `statusCategoryChangedDate`
  is when the issue got into it. Both are searchable fields:
  <https://support.atlassian.com/jira-software-cloud/docs/jql-fields/>.
- Checked on `SCRUM` with the read token: the clause is accepted, `-90d` returns all 7 issues and
  `-0d` leaves out the one that's done (6 of 7). The issue's `statuscategorychangedate` field is a
  full timestamp, such as `2026-11-08T23:02:15.705+0100`.
- A relative `-90d` is counted from now, so it can't be shifted by the token owner's time zone, like
  `updated >= "-Nm"` for polls.
