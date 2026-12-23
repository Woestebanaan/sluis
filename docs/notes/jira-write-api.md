# Writing to Jira Cloud

Checked 2026-11-07 against Atlassian's OpenAPI specs. On 2026-11-08 the write token's scopes and the account's
permissions were checked against the `SCRUM` project without changing anything (see "Checked against the real site"
below). Since then changes have been saved through the deployed app (PLAN.md, M4), and the first real link showed that
`issueLink`'s fields read the other way from the reference: see `jira-links.md`. The README's step 11 has the steps;
this is the detail behind them.

Sources:

- Platform API: <https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json>
- Agile API: <https://developer.atlassian.com/cloud/jira/software/swagger.v3.json>
- Tokens: <https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/>

## The token

- Scoped, like the read token, because both use the Jira Address (`JIRA_BASE_URL` then, now a field on the Settings page), and the gateway address
  (`https://api.atlassian.com/ex/jira/<cloudId>`) only takes scoped tokens.
- The api reads with it too: the issue right before a change (the conflict check) and right after (the re-sync),
  and the transitions a status change can use. So it needs read scopes as well as write ones.
- A token can't do more than its account. The project permissions below are the account's, not the token's.

## Scopes and permissions per call

Scopes from `x-atlassian-oauth2-scopes` (platform, the "Current" classic scope) and `security` (agile).
Permissions from each operation's description.

| Call | Used for | Scope | Project permissions |
|---|---|---|---|
| `GET /rest/api/3/serverInfo` | The site's address, for links | none | none |
| `GET /rest/api/3/issue/{key}` | Before and after every change | `read:jira-work` | Browse projects |
| `GET /rest/api/3/issue/{key}/transitions` | Finding the transition to a status | `read:jira-work` | Browse projects |
| `PUT /rest/api/3/issue/{key}` | Title, description, assignee, priority, labels, points, sprint, parent | `write:jira-work` | Browse projects, Edit issues (Assign issues for the assignee) |
| `POST /rest/api/3/issue/{key}/transitions` | Status, and moving a card | `write:jira-work` | Browse projects, Transition issues |
| `POST /rest/api/3/issue` | Create | `write:jira-work` | Browse projects, Create issues |
| `DELETE /rest/api/3/issue/{key}` | Delete. Permanent | `write:jira-work` | Browse projects, Delete issues |
| `POST /rest/api/3/issueLink` | Add a link | `write:jira-work` | Browse projects, Link issues on the "from (outward)" issue's project |
| `DELETE /rest/api/3/issueLink/{id}` | Remove a link | `write:jira-work` | Browse projects, Link issues |
| `POST /rest/api/3/issue/{key}/remotelink` | A link to an Azure DevOps item | `write:jira-work` | Browse projects, Link issues |
| `DELETE /rest/api/3/issue/{key}/remotelink/{id}` | Removing one | `write:jira-work` | Browse projects, Edit issues, Link issues |
| `PUT /rest/agile/1.0/issue/rank` | Reordering a card | `write:issue:jira-software` | Schedule issues ("To rank issues user has to have schedule issue permission") |

`read:jira-user` isn't listed by any of these, but the issue read after a change carries the assignee, and the read
token needed it for people's emails, so it's in the README's list too. Whether a scoped token can mix the classic
`write:jira-work` with the granular `write:issue:jira-software` is untested for writing; the read token mixes the
same two kinds and works.

## How each change is written

- **Fields**: one `PUT /issue/{key}` with `fields`: `summary`, `description` (ADF, from Markdown by
  `markdownToAdf` in `jira/adf.ts`), `assignee: { accountId }` or `null`, `priority: { name }`, `labels`, the
  story points field, the sprint field (the sprint's number, or `null`), and `parent: { key }` or `null`.
- **Priority** goes by name. Our 1 to 4 become Highest, High, Medium, Low, unless the mapping (the setting
  `mapping.jira.priorities`) names another for that number. A site with its own scheme answers with Jira's reason.
- **Assignee** needs the person's Jira account id, which the sync stores. Someone the sync has only seen in Azure
  DevOps can't be assigned in Jira, and the app says so before sending anything.
- **Status**: Jira has no "set status". `GET .../transitions` lists what the workflow allows from here; the writer
  runs the one whose `to.name` matches. If none does: "Jira's workflow has no transition from X to Y".
- **Moving a card**: the board's column lists status ids. The writer runs the first transition whose `to.id` is
  one of them, in the column's order. Jira stores no column on an issue.
- **Rank**: `PUT /rest/agile/1.0/issue/rank` with `issues: [key]` and `rankBeforeIssue` or `rankAfterIssue`, plus
  `rankCustomFieldId` from `jira.rankField`. It can answer 207 with a per-issue status; the writer treats any entry
  that isn't 200 as a failure, with its `errors`.
- **Create**: `POST /issue` with `project: { key }`, `issuetype: { name }` and the fields above. A status other than
  the first is a transition after the create.
- **Delete**: `DELETE /issue/{key}`, never `deleteSubtasks=true`: Jira then refuses an issue with subtasks, and
  says so, rather than deleting more than was asked.
- **Links**: see `jira-links.md`.
- **Writes aren't retried** the way reads are. A create that timed out may still have happened, so retrying could
  make two. Only 429, which means Jira didn't do it, is retried after `Retry-After`.

## Changing the type

Checked 2026-11-18 against Atlassian's spec and issue tracker (M19); not tried against a real site, since Jira is
off for now.

- **The request**: `PUT /rest/api/3/issue/{key}` with `fields: { issuetype: { name } }`, the same edit and
  scope (`write:jira-work`) and permissions (Browse projects, Edit issues) as the other fields. The writer sends
  the type on its own first, then the other fields and the status as in any edit, on the issue as it is with its
  new type, so the transition comes from the new type's workflow. When a later part fails, the error says the
  type changed. Giving the type by name, as a create does, rather than by id, is untried for an edit.
- **What Jira refuses**: JRACLOUD-68207 (<https://jira.atlassian.com/browse/JRACLOUD-68207>, fixed in August
  2022): "The REST API fails if one of the source and target issue type is subtask, but the other one is not"
  and "if the workflow of the target issue type does not have the current status of the issue". The app checks
  the second from the types' statuses the sync read before it stores a draft (`typeChangeProblem`), and says to
  apply a status the new type has first or use Jira's Move. The first it leaves to Jira (the sync files
  subtasks under the kind `task`), whose words come with the same advice. The same report says an edit skips
  the field configuration and the move screen: fields the new type requires aren't asked for.
- **The bulk move API**: `POST /rest/api/3/bulk/issues/move`
  (<https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-bulk-operations/>) changes the
  type within the project too, mapping statuses (`targetStatus`) and required fields, and handles subtasks. Not
  used: it queues a task to poll (`GET /rest/api/3/bulk/queue/{taskId}`), needs the global Bulk change
  permission and Move issues in the project, and Atlassian calls it "an early version of the API" without "full
  feature parity with the Bulk Move UI experience".

## Checked against the real site

2026-11-08, with the write token, on `SCRUM`. Nothing was changed: the write calls went to `SCRUM-0`, which can't
exist.

- The token signs in as the same account as the read token, and can search, read an issue and list its transitions.
- `mypermissions` says the account has Browse projects, Edit, Transition, Create, Delete, Link, Schedule and Assign
  issues.
- `customfield_10019`, the default `rankField`, is Rank on this site.
- The gateway checks a token's scopes before Jira looks at the request. Without the scope it answers **401**
  `{"code":401,"message":"Unauthorized; scope does not match"}`, which is what the read token got on the same `PUT`.
  With the write token:
  - `PUT /rest/api/3/issue/SCRUM-0`: **404** "Issue does not exist", so `write:jira-work` is there.
  - `PUT /rest/agile/1.0/issue/rank` for `SCRUM-0`: **400** "Issue does not exist", so `write:issue:jira-software`
    covers ranking, and mixing it with the classic scopes works for writes too.

## Still to verify against a real site

- That setting the sprint field to a number through `PUT /issue` works on a team-managed project. Atlassian's
  agile API has `POST /rest/agile/1.0/sprint/{id}/issue` for this too, which would need `write:sprint:jira-software`.
- Which error a disallowed transition gives. The spec only says 400 "if the user does not have permission to
  transition the issue" or the request is invalid; the writer checks the transition list first, so that case
  normally doesn't reach Jira.
