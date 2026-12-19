# How each tool draws its work items

The graph's cards look like their own tool's (`apps/web/src/components/tool-style.tsx`).
This is where those colors and icons come from.

## Azure DevOps

Read on 2026-11-08 from the test projects on my test organization with the read token:
`GET https://dev.azure.com/{org}/{project}/_apis/wit/workitemtypes?api-version=7.1`
([reference](https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/work-item-types/list?view=azure-devops-rest-7.1)).
Each type has a `color` and an `icon.id`; each state has a `color` and a `category`.

| Type | Process | Color | Icon id | Drawn with (lucide) |
|---|---|---|---|---|
| Epic | Agile, Basic | `#E06C00` | `icon_crown` | Crown |
| Feature | Agile | `#773B93` | `icon_trophy` | Trophy |
| User Story | Agile | `#0098C7` | `icon_book` | BookOpen |
| Issue | Basic | `#339947` | `icon_clipboard_issue` | ClipboardList |
| Bug | Agile | `#CC293D` | `icon_insect` | Bug |
| Task | Agile (`icon_clipboard`), Basic (`icon_check_box`) | `#A4880A` | | ClipboardCheck |
| Test Case | both | `#004B50` | `icon_test_case` | FlaskConical |

These are newer than the colors often quoted (Epic `#FF7B00`, User Story `#009CCC`, Task
`#F2CB1D`), which the example in `example-graph-page` used. Agile's Issue (`#B4009E`,
`icon_traffic_cone`) and Test Case aren't in a backlog category, so the sync skips them unless
`mapping.yaml` gives them a kind (`packages/connectors/src/azure-devops/map.ts`). Product Backlog
Item and Requirement (Scrum and CMMI) weren't checked; there's no project on those processes.

State dots by category: Proposed `#b2b2b2`, In Progress `#007acc`, Resolved `#ff9d00`, Completed
`#339933`, Removed `#ffffff`. The app knows only the status category each state maps to (to do,
in progress, done, removed), so a Bug's Resolved shows the In Progress blue instead of orange.
In Epic, Feature and User Story, Resolved is in the In Progress category anyway.

## Jira

Jira's REST API gives each issue type an `iconUrl` (an avatar image), not a color, and
fetching those images from the browser would need the user's Jira session. So the cards use
Jira's standard issue-type icons as everyone knows them: a white symbol on a colored rounded
square.

| Type | Color | Symbol |
|---|---|---|
| Epic | `#904EE2` | lightning (Zap) |
| Story | `#63BA3C` | bookmark |
| Task | `#4BADE8` | check |
| Bug | `#E5493A` | dot |
| Subtask | `#4BADE8` | two squares (Copy) |

Statuses are lozenges in the Atlassian Design System's colors per status category: grey for To
Do (`#DFE1E6` on `#44546F`), blue for In Progress (`#CCE0FF` on `#0055CC`) and green for Done
(`#BAF3DB` on `#216E4E`), with their dark-theme counterparts.

## GitHub

Not settled: GitHub has no reader yet (PLAN.md M34), so nothing shows a GitHub item. Until its
look is read from GitHub itself, as the other two were, its place in the tables holds what lets
the code compile (`TOOL_LOOK`, `TYPE_STYLES`, `SOURCE_DOT`): Jira's flat card and icons by kind,
and a violet dot (`bg-violet-500`). Replace all three with what GitHub draws, and say here where
it was read.
