# Who the read token belongs to

For "This is me" under each connection on the settings page (PLAN.md, M24): the sync asks each
tool whose read token it reads with, so the app knows who "me" is without being told. Looked up on
2026-11-27. Nothing here was tried against a real Jira site or Azure DevOps organization: the
tests script the tools' answers, and the page lets me pick someone when a tool doesn't say.

## Jira

`GET /rest/api/3/myself` ("Get current user") answers with the user the email and token belong to,
in the same shape as an issue's assignee: `accountId`, `displayName`, and `emailAddress` when the
account's privacy settings show it. The reader gives that to the same mapping an assignee goes
through, so the person's id is the one their issues carry: the email in lower case, or
`jira-account:<accountId>` when the email is hidden.

- Reference: <https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-myself/>. The
  page didn't come through when fetched for this note (it draws itself in the browser), so the
  fields above are as the API is known and as the sync's own user schema reads them
  (`packages/connectors/src/jira/map.ts`), not re-read from the page that day. Which scope a
  scoped token needs for it wasn't confirmed either; a token that reads issues with their
  assignees already reads users.

## Azure DevOps

A read token for the sync has Work Items (Read) and Project and Team (Read). Nothing those scopes
may call names the token's owner:

- **Profiles, Get** (`GET https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1`)
  does, but needs the scope `vso.profile`, which the read token doesn't have.
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/profile/profiles/get?view=azure-devops-rest-7.1>
- **`_apis/connectionData`**, which tools use to check a token and which carries an
  `authenticatedUser`, wasn't found in the REST reference, so the sync doesn't lean on it.

What the read token may do is query work items, and WIQL has the macro `@Me`: "Use this variable to
automatically search for the current user's alias in a field that contains user aliases."
<https://learn.microsoft.com/en-us/azure/devops/boards/queries/wiql-syntax?view=azure-devops>
(Query By Wiql: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/wiql/query-by-wiql?view=azure-devops-rest-7.1>, scope `vso.work`.)

So the reader asks, per connected project and with `$top=1`:

```
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me
ORDER BY [System.ChangedDate] DESC
```

then reads that one item and takes the person in `System.AssignedTo`, through the same mapping an
assignee goes through. With nothing assigned it asks the same for `System.CreatedBy`, then
`System.ChangedBy`. With no item of mine in the connected projects, it can't tell.

- The page says `@Me` is "the user who runs the query". It doesn't say in so many words that a
  query sent over REST with a personal access token runs as the token's owner. That's the
  assumption here, and the thing to see on the real organization: after a full sync, **This is
  me** under Azure DevOps should name me.
- Seen 2026-11-29: it does resolve. Production's sync and the desktop spike's, each with the
  read token, found an owner, and the same one. Whether that's me is for me to see on the page.

## What the sync does with it

`detectMe` (`apps/worker/src/jobs.ts`) asks at a connection's first poll and at every full sync,
stores the person (so they have a name before any of their work is read) and keeps their id in
the settings as `detected` for that tool. Whom I pick on the page is kept beside it as `chosen`
and wins. A tool that refuses, or answers something else, is "didn't say": never a failed sync.
