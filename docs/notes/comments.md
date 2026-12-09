# Comments: an item's discussion in both tools

Checked 2026-11-13, for the Discussion category in the details (PLAN.md section 15).

## Azure DevOps

Comments have their own API, still a preview in 7.1: `api-version=7.1-preview.4`.

- **Read:** `GET {org}/{project}/_apis/wit/workItems/{id}/comments?$top=200&order=asc&api-version=7.1-preview.4`,
  paged with `continuationToken` (the response has `continuationToken` and `nextPage` while there's more). A comment has
  `text`, `format` (`markdown` or `html`), `createdBy` and `modifiedBy` (IdentityRef: `displayName`, `uniqueName`, `id`),
  `createdDate`, `modifiedDate`, `isDeleted` and `version`. `$expand=renderedText` adds HTML for a Markdown comment.
  Scope: `vso.work`, which the read token already has.
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/comments/get-comments?view=azure-devops-rest-7.1>
- **The id's name:** the reference's definition calls it `id`, its own examples `commentId`. The reader takes either.
- **Which items:** a work item's `System.CommentCount` says how many comments it has. The reader asks only for items with
  one or more, keeps an empty discussion for items with none, and leaves the stored comments alone when the field is
  missing (as in the hand-written fixtures). Adding a comment raises the item's revision, so a poll reads the item, and
  its comments, again.
- **Add:** `POST {org}/{project}/_apis/wit/workItems/{id}/comments?format=html&api-version=7.1-preview.4` with
  `{ "text": "<p>…</p>" }`. `format` is required and takes `markdown` or `html`; the app sends HTML made from my
  Markdown, the way the description is written, which is also how Azure DevOps' own editor stores comments. It answers
  200 with the comment. Scope: `vso.work_write`, which the write token has.
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/comments/add-work-item-comment?view=azure-devops-rest-7.1>

## Jira Cloud

From the v3 OpenAPI spec (`https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json`), since the
reference page is too long to read in one go:
<https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-comments/>

- **Read with the issue:** `comment` in the search's or issue's `fields` brings the issue's comments along, as a page
  (`comments`, `startAt`, `maxResults`, `total`). When `total` is more than came along, the reader reads the rest from
  `GET /rest/api/3/issue/{key}/comment?startAt=…&maxResults=100&orderBy=created` (default and page size 100).
  A comment has `id`, `author` (`accountId`, `displayName`, `emailAddress` when visible), `body` (ADF), `created` and
  `updated`. Scope: `read:jira-work`.
- **Add:** `POST /rest/api/3/issue/{key}/comment` with `{ "body": <ADF document> }`; 201 with the comment. 413 when the
  issue has reached its comment limit. Scope: `write:jira-work`. The app turns my Markdown into ADF as it does for a
  description.

## What isn't done

Editing and deleting comments, reactions, mentions that notify someone, and comments with restricted visibility (Jira's
`visibility`) aren't supported: the app shows a comment as Markdown and posts a new one as everyone can see it.
