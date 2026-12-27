# The query line's language

Written 2026-11-23 for M22 (PLAN.md section 19): what the query line takes from Jira's JQL and
Azure DevOps's WIQL, where it differs, and why it isn't either of them. The parser and printer are
`packages/core/src/query-text.ts`; the grammar is in that file's comment and in the line's help.

## What the two languages say

Sources, read 2026-11-23:

- WIQL syntax: <https://learn.microsoft.com/en-us/azure/devops/boards/queries/wiql-syntax?view=azure-devops>
- Azure DevOps link and attachment fields (for Parent): <https://learn.microsoft.com/en-us/azure/devops/boards/queries/linking-attachments?view=azure-devops>
- JQL operators: <https://support.atlassian.com/jira-software-cloud/docs/jql-operators/>
- JQL keywords: <https://support.atlassian.com/jira-software-cloud/docs/jql-keywords/>
- JQL fields: <https://support.atlassian.com/jira-software-cloud/docs/jql-fields/>
- JQL's order of operations: <https://support.atlassian.com/jira/kb/jira-cloud-jql-order-of-operations/>
- "Not in" and "!=" missing issues: <https://support.atlassian.com/jira/kb/why-my-jql-search-with-not-in-or-not-equals-operators-has-issues-missing/>

Microsoft's pages were read in full. Atlassian's pages only gave their navigation to this
machine's fetcher (they're drawn by script), so the JQL points below come from a web search's
reading of those pages, not from the pages themselves: check them in a browser before leaning on
one.

**WIQL.**

- Comparison: "The `=`, `<>`, `>`, `<`, `>=`, and `<=` operators work as expected." There's no `!=`.
- "You can use the terms `AND` and `OR` in the typical Boolean sense", and "control the order in
  which logical operators are evaluated by enclosing them within parentheses". The page doesn't say
  which of `AND` and `OR` binds first.
- `IN ('A', 'B')`, `NOT IN`, `CONTAINS`, `CONTAINS WORDS`, `UNDER`, `EVER`. "You can negate the
  `contains`, `under`, and `in` operators by using `not`. You can't negate the `ever` operator."
- Empty: `[System.CreatedBy] = ''`; "Is Empty" and "Is Not Empty" exist for plain-text fields.
- Strings in single or double quotes. "WIQL syntax isn't case-sensitive."
- Macros: `@Me`, `@Today` (with `@Today - 7`), `@CurrentIteration`, `@Project`.
- A parent: the field **Parent** (`System.Parent`, an integer). "You can add the Parent field as a
  column or specify it within a query clause by specifying the parent work item ID." A tree of
  parents and children is a query over `workitemLinks` with `MODE (Recursive)`.

**JQL** (from the search's reading, see above).

- `=`, `!=`, `>`, `>=`, `<`, `<=`, `IN`, `NOT IN`, `~` and `!~` for text, `IS` and `IS NOT` with
  `EMPTY`.
- Strongest first: brackets, comparisons, `NOT`, `AND`, `OR`.
- `!=` and `NOT IN` don't find items whose field is empty: `component != fred` finds only items
  that have another component. Atlassian's fix is `assignee not in (…) or assignee is EMPTY`.
- `NOT` goes before one clause or a group in brackets.
- `parent` takes `=`, `!=`, `IN` and `NOT IN`: `parent = TEST-1234`.

## What the query line takes

The shape both share, in lower case, over this app's fields for both tools:

| | Query line | JQL | WIQL |
|---|---|---|---|
| Equal, not equal | `=`, `!=` | the same | `=`, `<>` |
| Any of, none of | `in (a, b)`, `not in (a, b)` | the same | the same |
| No value | `is empty`, `is not empty` | the same | `= ''`, "Is Empty" for text |
| Words in the text | `text ~ "words"`, `text !~ "words"` | the same | `CONTAINS WORDS` |
| And, or, not, brackets | `not` before `and` before `or` | the same | the page doesn't give an order |
| Me | `assignee = me` | `currentUser()` | `@Me` |
| An item's children | `parent = SHOP-1`, `parent in (…)` | the same | `[System.Parent] = 1` |
| Quotes | `"…"` or `'…'`, needed for a value with spaces | the same | the same |
| Case | words and fields in any case | the same | the same |

Fields: `tool`, `connection`, `project`, `kind`, `status`, `assignee`, `sprint`, `tag`, `text`, `updated`,
`start`, `end`, `id`, `parent`, `drafted`, `planned`, `blocked`, `blocking`. It also reads `label`,
`labels` and `tags` for `tag`, `key`, `issue` and `issuekey` for `id`, `source` for `tool`, and
`startDate`, `endDate`, `due` and `dueDate` for `start` and `end`, since people (and the agent's
model) write them from habit. `connection` is this app's own (PLAN.md M40): one site,
organization or account of a tool, by its name or by what it's called; neither JQL nor WIQL
has it, since each speaks of one site.

## Where it differs, on purpose

- **`!=` and `not in` find items without a value too.** `assignee != Sanne` shows unassigned items.
  JQL leaves them out and Atlassian keeps an article on the surprise; here a draft's values are
  checked in memory with the same rule as the database (`whereMatches` in `packages/core`,
  `whereFilter` in `packages/db`), and "not Sanne's" is what the words say.
- **Its own fields and values.** `kind` and `status` are this app's (epic to bug; todo, in
  progress, done, removed), the same for both tools. A tool's own field or state name isn't a
  field here. People and sprints go by the names the filter bar shows; an id works too.
- **No functions, no `order by`, no history** (`WAS`, `CHANGED`, `EVER`), no WIQL link queries. A
  view sorts and groups by its own settings.
- **`also`** at the end names the exceptions (M21): `also SHOP-14, children of #1207`. Neither
  language has a word for it: exceptions aren't conditions, they stay when the conditions change.
- **`updated`** takes `>=` and `<` with a day (`2026-11-01`, read as that day's start in UTC) or a
  full time with its offset.
- **`start` and `end`** (2026-12-05) take `<`, `<=`, `=`, `!=`, `>=` and `>` with a day, and
  `is empty`. They are the first and the last day of the item's bar on the plan chart: its own
  dates, or its sprint's when it has none, so `end < 2026-12-05` finds what the chart marks late,
  an item its sprint plans included. An item without that day matches no comparison, and its `not`
  does. This is the app's own: not checked against how JQL or WIQL write a due date.
- **`blocked` and `blocking`** (2026-12-05) take `= yes` or `= no`. `blocked`: an item that isn't
  done blocks it, which is what the details' "Blocked by 1 open item" counts. `blocking`: it isn't
  done and blocks an item that isn't done. They go by the links the tools and this app hold (a
  link between the tools is this app's own), and a link that's only drafted doesn't count. Also
  the app's own: JQL's and WIQL's ways of asking about links weren't read for it.

## What it isn't

Not JQL or WIQL themselves: a query from Jira's or Azure DevOps's own search box won't paste in
unless it happens to use only what's above. Not SQL: weighed and dropped for M22, since the
dropdowns couldn't read it back, drafts are overlaid in memory and need the filter as a structure,
and it could read every table.

The text isn't stored. A view's address holds the query as a structure (`Query`: the flat fields
the dropdowns edit, `where` for the rest, `also`), and the text is read from and written to that:
what a dropdown can show is put in its flat field, so the line and the dropdowns stay in step.

## For the agent

The agent's tools take the flat fields and `also` as before, and `where` as this text
(`agentQuerySchema`), since its model fills in a flat schema field by field and the query's own
`where` is a tree. The api reads the text with every person and sprint it knows
(`POST /internal/query`, `POST /internal/count`), and an error goes back to the model in words.
How that went in the evals is in `docs/notes/agent-evals.md`: asked some 30 questions three times
each, three times over on 2026-11-24, the model wrote 215 `where` texts. Two were refused and
came right on the next call; none found the wrong items. What it got wrong was beside the
language (`also` used as a filter, `unlabeled: false`, no date to count "the last 7 days" from).
The tools' descriptions and the prompt now say those, and the tools answer with what the filters
did (how many items a view holds, a note when that's every item), so the model can tell.

The two refused texts changed the reader. `assignee = "unassigned"` in quotes is the word, as it
is bare (and `nobody`, `none`), unless someone is called exactly that. And a second word where a
`)` should be, `(tag = tech debt)`, gets the message it gets outside brackets: put a value with
spaces in quotes.

Inside quotes a backslash keeps a quote or a backslash (`"say \"hi\""`); before anything else
it's itself, so a sprint's id reads as it's listed: `sprint = "ado:Phoenix\Sprint 12"`.
