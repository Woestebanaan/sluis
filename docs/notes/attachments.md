# Attachments: an item's files in both tools

Checked 2026-11-13, for the Attachments category in the details (PLAN.md section 15).

## Azure DevOps

A file is uploaded to the organization's attachment store first, then linked to the work item as a relation.

- **Read:** a work item's files are its relations with `rel: "AttachedFile"`, which the reader already asks for
  (`$expand: "relations"`), so no extra request. The relation's `url` is
  `https://dev.azure.com/{org}/_apis/wit/attachments/{guid}` (sometimes with the project's id before `_apis`), and its
  `attributes` hold `name`, `resourceSize` (bytes), `resourceCreatedDate`, `authorizedDate`, `id` (the relation's own
  number) and `comment`. There's no author. The reader stores `ado:{id}/{guid}` as the file's id, and a link with
  `?fileName={name}`, so the file keeps its name when it opens. Opening it needs a browser signed in to Azure DevOps.
  An `AttachedFile` relation isn't a link between items, so it never shows among the links.
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update?view=azure-devops-rest-7.1> (example
  "Add an attachment", and its response)
- **Upload:** `POST {org}/{project}/_apis/wit/attachments?fileName={name}&api-version=7.1`, the file's bytes as the
  body with `content-type: application/octet-stream`. It answers with `{ id, url }`; the URL carries `?fileName=`.
  Accounts with a limit above 130 MB need a chunked upload (`uploadType=chunked`); this app never sends that much.
  Scope: `vso.work_write`, which the write token has.
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/attachments/create?view=azure-devops-rest-7.1>
- **Link:** `PATCH {org}/_apis/wit/workitems/{id}?api-version=7.1` with
  `[{ "op": "add", "path": "/relations/-", "value": { "rel": "AttachedFile", "url": "<the upload's url>" } }]`. Unlike
  the app's other patches, this one has no `test` of `/rev`: a file doesn't depend on what the item looks like, so
  someone's change in between isn't a conflict. An upload that never gets linked is never seen by anyone.
- **Limits:** 60 MB per file and 100 files per work item on Azure DevOps Services; a bigger file is refused at upload
  with an error message.
  <https://learn.microsoft.com/en-us/azure/devops/organizations/settings/work/object-limits?view=azure-devops>

## Jira Cloud

- **Read with the issue:** `attachment` in the search's or issue's `fields` brings the issue's files along, all of them,
  as an array of `Attachment`: `id` (string), `filename`, `author` (`UserDetails`), `created`, `size` (bytes),
  `mimeType`, `content` (the URL that gives the file, for someone signed in to Jira) and `thumbnail`. An issue read
  without the field keeps the files stored here, as comments do. Scope: `read:jira-work`.
  <https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/>
- **Add:** `POST /rest/api/3/issue/{key}/attachments` as `multipart/form-data`, the file in the field named `file`, with
  the header `X-Atlassian-Token: no-check` (without it Jira blocks the request as cross-site). It answers with an array
  of the attachments it made. The person behind the write token needs the project's "Create attachments" permission,
  and attachments have to be turned on for the site. Scope: `write:jira-work`.
  <https://support.atlassian.com/jira/kb/how-to-add-an-attachment-to-a-jira-cloud-issue-using-rest-api/>
- **Limits:** the site's own maximum attachment size, set by its admin.

## In this app

- A file I add is stored in the api's database first (`attachment_files`, `POST /api/attachments`), then named by a
  draft: an `add-attachment` change for an item in its tool, applied in the same request like a comment, or the
  `attachments` of a new item's create draft, sent one at a time after Apply creates the item. A file the tool doesn't
  take waits as a failed `add-attachment` draft on the item, with the tool's words. The api deletes its copy once the
  tool has the file; files no waiting draft names are cleared away a day after they were added.
- **25 MB at most**, below Azure DevOps' 60: the postgres driver sends `bytea` as hex text, so a file is in the api's
  memory three or four times over on its way in and out of Postgres, and the api runs in 512 MiB. Bigger files go to
  the tool directly.
- A stored file is given back (`GET /api/attachments/:id`) with `X-Content-Type-Options: nosniff` and a sandboxing
  `Content-Security-Policy`, inline only for images, PDFs, plain text, audio and video; anything else, HTML and SVG
  included, downloads.

## Images in a description

Checked 2026-11-13.

- **Azure DevOps** shows an image in a description as `<img src>` pointing at its attachment store. An image pasted into
  its own editor goes there the same way: uploaded first (the same `POST {org}/{project}/_apis/wit/attachments` as a file),
  then named by the HTML, without an `AttachedFile` relation. The writer's `uploadImage` does that, and `markdownToHtml`
  writes an image as `<img>` only when its address is this organization's attachment store
  (`https://dev.azure.com/{org}/[{project}/]_apis/wit/attachments/{guid}`, or `{org}.visualstudio.com`); any other image
  stays a link, so nothing from another site loads when someone opens the item. The reader already turns such an `<img>`
  into `![alt](url)`, so an image read from Azure DevOps and saved again here stays an image (it became a link before).
  <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/attachments/create?view=azure-devops-rest-7.1>
- **Jira** shows an image in a description as a `media` node whose `id` is "the Media Services ID", with a `collection`;
  the node has no URL, and only types `file` and `link`. The page doesn't say where that id comes from, and the REST
  attachment answers (above) don't carry one, so this app has no way yet to put an image in a Jira description. It says to
  add the image as a file instead. Images read from Jira still show as `[attachment]`.
  <https://developer.atlassian.com/cloud/jira/platform/apis/document/nodes/media/>

In this app: an image pasted or dropped into a description (the details, New item, the phone's Edit) is stored like a file
(`POST /api/attachments`) and goes into the Markdown at the cursor as `![name](/api/attachments/att_…)`, which the
description shows from here. A waiting draft's description keeps its images from being cleared away. Apply sends each to
Azure DevOps' store first, points the description at it, writes the change, and then deletes this app's copy. An image
stored but the change failed after it was sent sits unseen in Azure DevOps' store; the draft keeps its own copy to try
again. Shown in sluis after Apply, the image loads from Azure DevOps, so it needs a browser signed in there (Safari
blocks that cookie from another site, so on the iPhone it may not show).

## What isn't done

Removing or renaming a file in a tool, a file's comment, thumbnails, and files on the phone's item page aren't supported.
Images in a Jira description and in comments aren't either. The agent sees no files and can't propose one.
