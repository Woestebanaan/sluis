# Writing to Azure DevOps

Checked 2026-11-07 against Microsoft's reference. On 2026-11-08 the write token was checked against the `sluis` and
`sluis-agile` projects with `validateOnly=true`, which saves nothing (see "Checked against the real organization"
below). Since then changes have been saved through the deployed app (PLAN.md, M4). Reordering has its own note,
`ado-reorder.md`.

Sources:

- Update: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update?view=azure-devops-rest-7.1>
- Delete: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/delete?view=azure-devops-rest-7.1>
- Scopes: <https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/oauth?view=azure-devops#scopes>
- Deleting and its permissions: <https://learn.microsoft.com/en-us/azure/devops/boards/backlogs/remove-delete-work-items?view=azure-devops>

## The token

**Work Items: Read & write** (`vso.work_write`) covers every call: reading an item, its type's fields and states,
updating, creating, deleting and reordering. "Grants the ability to read, create, and update work items and queries,
update board metadata". PLAN.md also listed *Project and Team: Read*, but the api lists no projects or teams, so the
README leaves it out.

The account needs **Basic** access and to be a **Contributor**. Deleting needs "Delete and restore work items", which
Contributors have by default. "Users with Stakeholder access can view the Recycle Bin contents but can't restore or
permanently delete items regardless of permissions granted".

## How each change is written

- **Every change to an existing item** is one `PATCH /_apis/wit/workitems/{id}?api-version=7.1` with
  `application/json-patch+json`, starting with `{ "op": "test", "path": "/rev", "value": <rev> }`. If someone changed
  the item between the app's read and its write, the test fails and nothing is written. Azure DevOps answers **412**
  with `VS403351: Test Operation for path /rev failed, value 3 was not equal to test value 2.` (seen 2026-11-08). The
  writer treats a 400, 409 or 412 that mentions the revision as a conflict, and the app shows the conflict dialog;
  anything else shows as a plain failure with Azure DevOps' message.
- **Fields** are `add` operations on `/fields/<name>`, which also works for a field that's empty now:
  `System.Title`, `System.State`, `System.AssignedTo` (the person's unique name, usually their email; `""` to clear,
  as Microsoft's "Reset an identity field" example does), `Microsoft.VSTS.Common.Priority`, `System.IterationPath` (the
  project's own name for no sprint), `System.Tags` (`"a; b"`) and the story points field. Except tags: by
  Microsoft's examples `add` on `System.Tags` appends, so since 2026-11-15 an item that has tags gets `replace` and
  clearing them `remove` (`tags.md`).
- **Story points** go to the first field of the setting `mapping.azureDevOps.storyPointsField` that the item has, or else its type
  has, read from `/{project}/_apis/wit/workitemtypes/{type}/fields`. Clearing removes the field.
- **Descriptions**: a bug's text goes to Repro Steps, which is what its form shows and what the reader reads first
  (`ado-read-api.md`). Others go to `System.Description`. Markdown is written as HTML, with raw HTML shown as text and
  only web and mail links kept. A field someone switched to Markdown gets Markdown, plus
  `/multilineFieldsFormat/<field>: Markdown`. **That last operation is from the field format's documentation, not
  tried.**
- **Parent**: remove the `System.LinkTypes.Hierarchy-Reverse` relation by its index, then add the new one, in the
  same patch.
- **Moving a card**: the board's own column field (`WEF_..._Kanban.Column`) and the state that column stands for,
  in one patch. A split column also gets its done field set to false, so the card starts in Doing. A move doesn't
  touch the card's swimlane (since v0.20.0 the app has none).
- **Create**: `POST /{project}/_apis/wit/workitems/${type}?api-version=7.1` with the fields and a parent relation. A
  state other than the type's first is a second patch afterwards, so a process that refuses a new item in that state
  still gets the item, and the app says the state couldn't be set.
- **Links**: `add /relations/-` on the link's `from` end, with the link type the reader maps back to the same relation:
  blocks is `Dependency-Forward`, duplicates `Duplicate-Reverse`, tests `TestedBy-Reverse`, relates `Related`.
  Azure DevOps adds the other end itself. A link to a Jira issue is a `Hyperlink` with a comment. Removing goes by the
  relation's index in the item's own list.
- **Delete**: `DELETE /{project}/_apis/wit/workitems/{id}?api-version=7.1`, never with `destroy=true`. The item goes
  to the Recycle Bin and can be restored there.
- **Writes aren't retried** the way reads are, because a create that timed out may still have happened. Only 429,
  where Azure DevOps did nothing, is retried after `Retry-After`.

## Changing the type

Checked 2026-11-18 against Microsoft's docs (M19); not yet tried against a real organization.

- Sources: the Update reference's "Change work item type" example
  (<https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update?view=azure-devops-rest-7.1>), and
  "Move work items and change the work item type"
  (<https://learn.microsoft.com/en-us/azure/devops/boards/backlogs/move-change-type?view=azure-devops>).
- **The request**: the example patches `add /fields/System.WorkItemType` with the new type's name and
  `add /fields/System.State` with a state of it, in one patch ("API Availability: Team Services only (not TFS)").
  The writer sends the same after its revision test. The state is the drafted one, or else the one the item has,
  which the app checked the new type has (`typeChangeProblem`). Sending it even when it doesn't change keeps the
  item from being reset: in the web form "the system automatically resets the State and Reason fields to the
  default initial values" of the new type. Whether the API resets them too when no state is sent wasn't tried.
- **Permissions**: the same as editing ("Edit work items in this node"), which Contributors have; changing the
  type needs at least Stakeholder access. Moving to another project is another permission, which the app
  doesn't use.
- **Not allowed**: "You can't change type or move work items whose work item types support test management or
  that belong to the Hidden Types Category": test cases, shared steps and parameters, code reviews, feedback.
  The types the app offers come from the Epic, Feature, Requirement, Task and Bug categories and the mapping's kinds
  (`loadMeta` in `azure-devops/reader.ts`), so none of those is offered as a new type; changing an item of one
  of them is refused by Azure DevOps, and its words show in the draft.
- **The description and points**: the form shows the fields the new type has. The writer writes a drafted
  description and points to the new type's own fields (a bug's text is in Repro Steps, other types' in
  Description). When the draft doesn't change the description and the two types keep it in different fields,
  the text goes along into the new type's field, so Azure DevOps' form shows what the app showed. The old
  field's value isn't removed.

Still to see on a real item: that the state and the board column follow; whether a former bug still returns
its Repro Steps (the reader reads Repro Steps first, so after a later edit of its Description in Azure DevOps
the app would show the old text); and what Azure DevOps says when a type or state doesn't fit.

## Checked against the real organization

2026-11-08, with the write token, on `sluis` (#1) and `sluis-agile` (#35). Each item's revision was the same before
and after.

- The token signs in as the same account as the read token, and can query, read items and read a type's fields.
- `PATCH .../workitems/{id}?validateOnly=true` with a revision test and the item's own title: **200**. So the token has
  write scope and the account may edit items in those projects.
- The same patch with an old revision: **412**, `VS403351` (above).
- The read token on the same patch: **401** with an empty body. A token without write scope fails like that, not with
  a message.

## Still to verify against a real organization

- Writing a Markdown field.
- Whether a new work item can be created straight into a non-initial state (the writer doesn't try).
- Moving a card on a board with split columns: the test projects' boards have none.
