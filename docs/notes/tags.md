# Tags and labels

Checked 2026-11-15 against Microsoft's and Atlassian's documentation, for M17 (PLAN.md section 19),
and built the same day. Each point says where it comes from. Tried against the production
organization on 2026-11-23: removing a tag from the app (it works), and the card rules' shape
(below, "Tag colors"). The rest wasn't tried against a real organization yet.

## Azure DevOps

Sources:

- Tags in Azure Boards: <https://learn.microsoft.com/en-us/azure/devops/boards/queries/add-tags-to-work-items?view=azure-devops>
- Work Items - Update: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-items/update?view=azure-devops-rest-7.1>
- Tags - List: <https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/tags/list?view=azure-devops-rest-7.1>
- Card rule settings - Get: <https://learn.microsoft.com/en-us/rest/api/azure/devops/work/cardrulesettings/get?view=azure-devops-rest-7.1>
- The rules' shape (TFS 2017, the last page that shows it): <https://learn.microsoft.com/en-us/previous-versions/azure/devops/integrate/previous-apis/work/card-rules?view=tfs-2017>

**What a tag may be.** "Tags should be 400 characters or less and not contain separators such as a `,` (comma),
`;` (semicolon), or other formatting character." A tag starting with `@` can't be used in a query (the query
editor reads it as a macro), so Microsoft recommends against it. At most 100 tags on one item (`TF401243: Failed to
save work item because too many new tags were added to the work item.`). The docs say tags are case sensitive.
Tags belong to the project, not a team.

**Writing.** `System.Tags` is one string, tags separated by `"; "`. Microsoft's own examples differ by op:

- "Add a tag": `{ "op": "add", "path": "/fields/System.Tags", "value": "Tag1; Tag2" }` on an item tagged `Tag0`
  gives `"Tag0; Tag1; Tag2"`. **`add` appends.**
- "Update a tag": `{ "op": "replace", … "value": "Tag1; Tag2" }` gives `"Tag1; Tag2"`. **`replace` sets the list.**
- There is no op that removes one tag. Removing means a `replace` with the tags that stay.

The writer sends `add` for every field, `System.Tags` included (`docs/notes/ado-write-api.md`, "Fields"), so by
these examples a draft that removes a tag, or clears them all (`add` with `""`), leaves the item's tags as they
were, and the next sync shows them again. **Not confirmed against a real organization, and `validateOnly=true` can't
confirm it**: Microsoft's "Validate only update" sample answers with the item unchanged (the old title, the same `rev`),
not as it would become, so only a real save shows it. The fix doesn't depend on it: `replace` sets the list whichever
way `add` behaves. **What the writer sends since 2026-11-15:** `replace` for an item that has tags, `add` for one that
has none (JSON Patch's `replace` needs the field to be there), `remove` to clear them, nothing when an untagged item
stays untagged.

**The project's tags.** `GET /{project}/_apis/wit/tags?api-version=7.1` (scope `vso.work`, so the read token
reaches it) lists every tag defined in the project: `id`, `name`, `lastUpdated`, `url`. No counts, and it keeps tags
nobody uses any more, because the web UI can't delete a tag. The documented sample wraps the list in
`{ "count", "value" }`; confirm with a recorded response before relying on the shape.

**Tag colors.** Colors are set per board (Board settings, Tag colors) and "only appear on the board that you
configure". `GET /{project}/{team}/_apis/work/boards/{board}/cardrulesettings?api-version=7.1` (scope `vso.work`)
returns `{ rules, url, _links }`; the current reference leaves `rules` untyped. The TFS 2017 page shows it as two
ordered lists, `fill` (card rules, at most 10) and `tagStyle` (tag colors, at most 20), each rule with `name` (for a
tag style, the tag), `isEnabled` and `settings`: `{ "background-color": "#FBFD52", "color": "#000000" }`. Confirm the
shape with a recorded response. Different boards can color the same tag differently; sluis gives a tag the color
most boards give it (decided 2026-11-15, PLAN.md M17). The reader takes `isEnabled` as a boolean or the string
`"true"`, as the TFS sample has it, keeps only `#rgb` and `#rrggbb` colors, and reads a board without its colors
when the card rules can't be read.

**Seen on 2026-11-23** in the production project (read token, shapes only): the answer is as the TFS 2017 page has it,
but `isEnabled` is the string `"True"`, with a capital. The reader accepted only `true` and `"true"`, so every tag
color counted as switched off and no tag had a color; it now compares without regard to case. A board with no rules
answers `"rules": {}`, one with only card rules has `fill` and no `tagStyle`, and the colors are `#rrggbb`. One
team's Stories board answers 500 (it has no such board), which the reader already reads as no colors. Of 12 teams,
two boards have tag colors (12 and 1). `sync.full` reads them, so colors follow a change in Azure DevOps the next
night. The fixture scrubber gives a tag color's name the same alias as the tag on items, and replaces card
fill rules' names and filters.

**Seen in use on 2026-11-24:** some colored tags were hard to read, dark chips with dark text. The chip drew the
board's fill and its `color` as they came, and black text when there was none. A first fix chose black or white
text by contrast; white on a dark fill could be read but was heavy, and lighter chips were asked for. So a chip is
now light in the board color's hue (`tagChipColors` in `packages/core/src/labels.ts`): a pale fill (lightness 89 to
95%, a darker board color a little deeper, so navy and sky blue still differ), an edge of the same hue, and text of
the same hue darkened until it reaches a contrast of 4.5 to 1 on the fill (WCAG 2, level AA, for small text). On a
dark page it's a deep fill with light text. The board's text color isn't used any more, and the stored colors
aren't changed: the dots in the tag filter and the tag editor still show the board's own color. What the
production boards hold wasn't looked at. On a graph card two long tags lay over each other, because a chip kept
its width while its slot shrank; on one line a chip now shrinks with its slot and ends in "…", with the whole tag
on hover.

## Jira

Sources:

- Labels: <https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-labels/>
- Labels can't contain spaces (Atlassian's own error, in a knowledge-base article):
  <https://support.atlassian.com/automation/kb/automation-for-jira-fails-to-copy-components-list-to-label-with-error/>

**What a label may be.** No spaces ("The label … can't contain spaces"). The length limit (255) is from third-party
listings, not Atlassian's pages; confirm it when Jira is on again.

**Writing.** The writer sets `labels` to the whole list. Jira's edit also takes
`"update": { "labels": [{ "add": "x" }, { "remove": "y" }] }`, which changes only those labels.

**The site's labels.** `GET /rest/api/3/label?startAt=&maxResults=` (scopes `read:jira-work`, `read:label:jira`)
pages through every label on the site as strings: `{ values, total, isLast, startAt, maxResults }`. Parameter names
are case sensitive. Jira has no label colors.

## Measured at a million items

2026-11-15, on the million generated items of `docs/notes/graph-scale.md` (the generator, run then as `pnpm db:seed:scale --items 1000000
--boards --raw-bytes 2000 --drafts 50`: half the items have two tags, 800 names per project, 32,000 tag rows over 40
projects), PostgreSQL 17 on the dev machine with production's memory settings, warm caches. Median of three after
a warm-up, over HTTP to the api, JSON included, as in `board-list-scale.md`.

| Request | No tag filter | One tag (about 2,100 items) | Two tags, all of them | No tags (494,887 items) |
|---|---|---|---|---|
| The list's first page | 25 ms | 7 ms | 4 ms | 294 ms |
| The list by title | 24 ms | 8 ms | 4 ms | 296 ms |
| The board's first look | 67 ms | 55 to 63 ms | 6 ms | 383 ms |
| The graph's top level | 19 ms | 16 to 17 ms | 130 ms | 528 ms |

Every one within M9's, M11's and M12's budgets (a first look under a second). A tag uses the GIN index
(`work_items_labels_idx`); "No tags" is half the table and reads it like an unfiltered view does, plus the
check. Rebuilding the `tags` table takes about 1.05 s, in the worker after a sync; reading it 14 to 22 ms.
`GET /api/tags` answers in 20 ms but with 413 KB at that size: it returns at most 5,000 tags (`TAGS_LIMIT`), most
used first, and the web app reads it again after each sync. The production project has one project and far
fewer tags; if a big organization comes, give the picker its own search route instead.
