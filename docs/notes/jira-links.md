# Jira link direction

Checked 2026-11-07 against Atlassian's docs, then with a real link on 2026-11-08, which showed the docs' reading of
the write fields is backwards (see "What a real link showed"). The writer still checks every link it makes, so a wrong
guess can't leave a reversed link behind.

## What we store

A relation `{ from: A, to: B, type: "blocks" }` means "A blocks B". For `duplicates`, "A duplicates B"; for
`clones`, "A clones B". `relates` has no direction and stores sorted ends.

## Reading: settled by the docs

The issue linking model (<https://developer.atlassian.com/cloud/jira/platform/issue-linking-model/>) says that when
an issue's `issuelinks` entry has `inwardIssue`, it's labelled with the link type's `inward` text, and with
`outwardIssue`, the `outward` text. So on A, `outwardIssue: B` with type Blocks (outward "blocks") reads "A blocks B".
`jira/map.ts` does this, and `docs/notes/jira-read-api.md` covers it.

## Writing: what the docs say, and why that isn't enough

`POST /rest/api/3/issueLink` takes `type`, `inwardIssue` and `outwardIssue`. Its reference says a comment goes on
"the from (outward) issue" and that *Link issues* is needed "on the project containing the from (outward) issue". By
that reading, A blocks B is sent as `outwardIssue: A, inwardIssue: B`.

Other sources disagree. A third-party tutorial sends `inwardIssue: A, outwardIssue: B` for "A blocks B", and an issue
against Atlassian's own MCP server reports its create-link tool producing the opposite relationship from what was asked.
Atlassian's linking model page asks readers not to give the field names any meaning of their own.

## What a real link showed

On 2026-11-08, on the `SCRUM` project, "SCRUM-4 blocks SCRUM-1" made in the app was sent as
`outwardIssue: SCRUM-4, inwardIssue: SCRUM-1`, type Blocks, from the reference's wording. Jira stored
"SCRUM-1 blocks SCRUM-4": its own history on SCRUM-1 says "This work item blocks SCRUM-4", and on SCRUM-4 "is blocked
by SCRUM-1". The writer read it back, found it reversed, deleted it in the same second and showed the error below. So
the `inwardIssue` is the one the link type's outward text belongs to ("blocks"), the way the third-party tutorial had
it. The reading rules above held: the read-back and Jira's history agree.

"relates" links made the same afternoon stayed, since they have no direction.

## What the writer does

- It sends `inwardIssue: from, outwardIssue: to`. That's one constant, `FROM_IS_OUTWARD` in
  `packages/connectors/src/jira/writer.ts`, now `false` after the real link above. Its test's pretend Jira follows the
  rule Jira showed, not the writer's own assumption.
- Jira answers 201 with no body. The writer reads the `from` issue back, which it does anyway to store the result,
  and looks for the link it made, by the reading rules above.
- Found the right way round: done, with the link's id kept for removing it later.
- Found the other way round: it deletes that link at once and reports "Jira stored the link the other way round",
  pointing here. Then `FROM_IS_OUTWARD` should be flipped, and this note updated.
- `relates` has no direction, so it can't come out wrong.

## To confirm

Once the switched writer is deployed: on an issue's page in the app, add "blocks" to another issue. It should work
without an error, and Jira's own page for the first issue should show "blocks" with the other one.

A link to an Azure DevOps item is a remote link (`POST /rest/api/3/issue/{key}/remotelink`), which has no direction.
