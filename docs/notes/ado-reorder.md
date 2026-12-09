# Reordering Azure DevOps work items

Checked 2026-11-07 against Microsoft's reference, and run against the real `sluis-agile` board on 2026-11-08 (see
"What real reorders showed").

Source: <https://learn.microsoft.com/en-us/rest/api/azure/devops/work/workitemsorder/reorder-backlog-work-items?view=azure-devops-rest-7.1>

## The call

```http
PATCH https://dev.azure.com/{organization}/{project}/{team}/_apis/work/workitemsorder?api-version=7.1
Content-Type: application/json

{ "ids": [1207], "previousId": 1215, "nextId": 1211 }
```

- **api-version 7.1** exists, as do 5.1 to 7.2. The body is a `ReorderOperation`. The plain `application/json`
  content type, not `json-patch+json` like work item updates.
- Scope: `vso.work_write` (Work Items: Read & write), the same as every other write.
- Answer: `{ count, value: [{ id, order }] }`, the new order value per item.
- It's per **team**, which is why a rank needs a board: the writer takes the project and team from the board the card
  is on, and refuses with "reordering works on a board" without one.

## The fields, in Microsoft's words

| Field | Description |
|---|---|
| `ids` | IDs of the work items to be reordered |
| `previousId` | ID of the work item that should be before the reordered items. Can use 0 to specify the beginning of the list |
| `nextId` | ID of the work item that should be after the reordered items. Can use 0 to specify the end of the list |
| `parentId` | Parent ID for all of the work items involved in this operation. Can use 0 to indicate the items don't have a parent |
| `iterationPath` | Only used when we reorder from the Iteration Backlog |

## How a rank draft maps to it

A rank draft says `beforeId` ("goes before this one") and/or `afterId` ("goes after this one"). So
`previousId = afterId` and `nextId = beforeId`.

- A drop between two cards sends both neighbors. On a board, cards in a column follow backlog order, so any position
  between those two in the backlog is right for the column, even with items from other columns in between.
- A drop at the top or bottom of a column only has one neighbor. The other becomes 0, which per the docs means the start
  or end of the whole list. The column shows it right, but its backlog position moves to the very top or bottom.
  That's the price of not reading the whole backlog to find the true neighbor. Worth checking whether that bothers.
- `parentId` is left out. The docs don't say it's required, and a board column mixes items with different parents.
- `iterationPath` is left out: the board is the product backlog, not an iteration backlog.

## What real reorders showed

On 2026-11-08, I reordered cards in the Active column of the `sluis-agile` board from the app, and reported that
it worked. The work items' history, read afterwards with the read-only token:

- Each reorder changed `Microsoft.VSTS.Common.StackRank` and nothing else, for example #43 from 2000 to 1891 and #44
  from 3000 to 1934, and **raised the revision by one**. So the writer's read-back stores the new rank straight away.
- #42, #43 and #44 all have a parent (#37), and leaving out `parentId` was fine.
- Whether a drop at the very top or bottom of a column moves the item to the start or end of the whole backlog wasn't
  checked on its own. Nothing looked wrong on the board, so it stays as described above until it bothers.
