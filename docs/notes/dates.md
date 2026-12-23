# Dates in Jira and Azure DevOps

How each tool keeps planning dates, and what the production Azure DevOps project holds. Looked at on
2026-11-19 with the read token only (the fields of each type, WIQL counts, a batch read of the values).
The Jira part is from Atlassian's docs and not yet tried against a site: Jira is off.

- Azure DevOps date fields and macros: <https://learn.microsoft.com/en-us/azure/devops/boards/queries/query-by-date-or-current-iteration>
- Jira's fields in the REST API: <https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/>

## Azure DevOps: every date is a moment in UTC

There is no date-only field type. A date picked on the form is stored as **midnight where the person
is, in UTC**: 19 November picked in Amsterdam is `2026-11-18T23:00:00Z` (`T22:00:00Z` in summer). Of
the 60 newest Target Dates, 54 end in `T22:00:00Z` or `T23:00:00Z`; the other 6 have other times
(a script, Excel, someone elsewhere).

So the first ten characters give the day before. Read a planning date as the calendar day it is in the
organization's time zone (Europe/Amsterdam here), and write it back as that day's midnight there, in UTC,
which is what the form does.

Planning fields, under `Microsoft.VSTS.Scheduling`, by type in the production project (an Agile process
with its own types):

| Field | On | Set on (of 5,775 items) | Not finished |
|---|---|---|---|
| `StartDate` | Epic, Feature, User Story, Task, most custom types | 630 | 129 |
| `TargetDate` | Epic, Feature, User Story, most custom types | 1,021 | 144 |
| `DueDate` | Issue, Impediment | 29 | 0 |
| `FinishDate` | Task, User Story, Test Plan | 2 (Test Plans) | 2 |

A field being on a type doesn't put it on that type's form. Tasks have no Target Date, and almost none
have dates: they're planned by their sprint.

Iterations have `attributes.startDate` and `finishDate`, set once per project; they can be missing
(`ado-read-api.md`). The sync already stores them as the sprint's start and end.

The batch read asks with `$expand=relations`, which returns every field, so `work_items.raw` already
holds these dates for every Azure DevOps item in the snapshot.

## Jira: dates and moments are different things

- `duedate` is a system field: a plain `2026-11-19`, no time zone.
- A start date is a custom field ("Start date", which the timeline uses with the due date); its id
  differs per site, so it belongs in the mapping (the setting `mapping.jira.startDateField`). Premium's Plans add "Target start" and "Target end".
- Custom fields are a Date Picker (a day) or a Date Time Picker (a moment).
- Sprints carry `startDate`, `endDate` and `completeDate`; releases `startDate` and `releaseDate` (days).
- Moments come with the token owner's offset (`jira-read-api.md`).
- The reader asks for a fixed list of fields without `duedate`, so Jira rows' `raw` doesn't have it.

## Dependencies

Azure DevOps' Predecessor and Successor links and Jira's Blocks are read as `blocks` relations
("from blocks to": from finishes first). Counted in the production project on 2026-11-19 (WIQL over
`WorkItemLinks`, `Dependency-Forward`, then the linked items' fields):

| | Links |
|---|---|
| Blocking links, all with both ends in the project | 1,201 (1,588 items) |
| Both ends with a date of their own | 120 |
| At least one end with a date | 541 |
| Both ends dated, or in an iteration below the project's own | 1,063 |
| Both ends not finished | 156 |
| Both dated and not finished | 11 |

So the critical path has little to work with from the items' own dates among open work, and a lot
once an item counts by its sprint: which needs the iterations to have dates.

## Sprints' days

An iteration's `startDate` and `finishDate` come as midnight UTC of the day meant
(`2026-11-02T00:00:00Z`), and a Jira sprint starts and ends during the day, so a sprint's first and
last day are its UTC days (`sprintDay` in `packages/db/src/query.ts`). Not seen for real yet: an
iteration whose dates were set by someone far from UTC.

## Writing

Azure DevOps gets a day as its midnight in the mapping's time zone, in UTC, as its form stores it
(`midnightInTimeZone` in `packages/core/src/dates.ts`): what `dayInTimeZone` reads back as the same
day, in winter and summer. Seen in the real Azure DevOps project on 2026-11-23: a date changed
from the app lands on the right day there. A date goes to the field it's read
from, else the first of the mapping's fields the item's type has; clearing an end removes every end
field that holds a value, or the next read would fall back to another one.
