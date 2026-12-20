# Notes

What was verified about an outside API, or measured, with links to the source. One topic per
file. Add a row here when you add a note.

| Note | What it answers |
|---|---|
| **Jira, Azure DevOps and GitHub** | |
| `jira-read-api.md` | What the sync reads from Jira Cloud: tokens and scopes, search, links, boards, rate limits |
| `jira-write-api.md` | How the Jira writer makes each change, and the scope each call needs |
| `jira-links.md` | Which way a Jira link points: the docs' reading of the write fields is backwards |
| `ado-read-api.md` | What the sync reads from Azure DevOps: tokens, finding changed items, types and states, links, boards |
| `ado-write-api.md` | How the Azure DevOps writer makes each change, and what the token needs |
| `ado-reorder.md` | Reordering cards on an Azure Boards backlog |
| `comments.md` | Reading and posting comments in Jira and Azure DevOps |
| `attachments.md` | Reading and uploading files in Jira and Azure DevOps |
| `dates.md` | How Jira and Azure DevOps keep planning dates, the time zone trap in Azure DevOps, and which dates the production project uses |
| `who-am-i.md` | How the sync finds whose read token it is in each tool, for "This is me": Jira's current user, and a work item query with `@Me` in Azure DevOps, whose read token may call nothing that names its owner |
| `tool-styles.md` | How each tool draws its own cards, which ours copy |
| `tool-fields.md` | A tool's own fields for M35's catalog: which calls list a project's fields with their types and options, what they need and cost, and what a real site still has to confirm |
| `query-language.md` | What the query line takes from JQL and WIQL, where it differs, and why it's neither (M22) |
| `github-api.md` | GitHub as a third tool (M34): what an issue carries and offers, its own status, the calls for parents, links and comments, GraphQL's schema; a project's part is still to read |
| **Scale** | |
| `plan-scale.md` | The Planning view's queries and scrolling at a million items (M20) |
| `graph-scale.md` | The graph's queries at a million items (milestone 9), and every view's with exceptions and conditions (M21, M22) |
| `activity-scale.md` | The Activity page's query at 900,000 stored versions, before and after its index |
| `board-list-scale.md` | The board's and the list's queries at a million items (milestones 11 and 12) |
| `desktop.md` | The desktop app (M25, M26): sluis in one process on PGlite. pg-boss on it, what PGlite leaves to the app, what one connection costs, the measurements at 20,000 and 100,000 items, the shell, signing, what's still open |
| `updates.md` | How VS Code updates itself, what Tauri's updater does on each system, and what that means for sluis (M27, step 9) |
| `duplicates-scale.md` | History: why the first duplicate detection didn't scale. Replaced by `duplicate-scan.md` |
| **Duplicates and models** | |
| `duplicate-scan.md` | How a scan of one item works: its time budget, the search, the judge, accuracy |
| `duplicate-test-data.md` | The planted duplicates `pnpm eval:duplicates` checks against |
| `embeddings.md` | The embeddings model, its server's memory, and the first judge's budget |
| `pgvector.md` | Creating the pgvector extension: by itself on PGlite, as a superuser on a Postgres server |
| `llama-settings.md` | llama.cpp's settings and what TanStack AI sends it |
| `agent-evals.md` | What `pnpm eval:agent` asks and how it scores |
| `skills.md` | Agent Skills (`SKILL.md`) for the agent: what the format asks of a client, TanStack AI's `withSkills`, what a prototype showed in sluis's loop, three ways to build it, what an article on evolving a harness adds, and what was built |
| `memories.md` | Memories for the agent and its buttons: what Hermes Agent does (two small files always in the prompt, one tool, a full memory refuses; how it improves itself), and what sluis takes from it for M30 and M29 |
| `terminals.md` | Terminals in sluis, for M31: what ContainerSSH is and asks for, three ways to a terminal in the window, what Docker's and Kubernetes' APIs give for it, a network policy by address and not by name, a dev container on a cluster, the tokens Claude Code takes in a container, and the packages; nothing tried, this Mac has no container runtime and no cluster's address |
| **Web app** | |
| `dnd-kit.md` | Dragging on the board with @dnd-kit/react |
| `settings-json-schema.md` | What an editor does with settings.jsonc's schema, why the file has that name, and how a Mac opens it (M28) |
| `vscode-settings-editor.md` | How VS Code's settings editor sits over its file, and where it keeps secrets: what the Settings page takes from it (M28) |
| `shadcn-sidebar.md` | Two shadcn Sidebars on one page |
| `notifications.md` | Which events notify, and how the worker found and sent them through Web Push until M27 |
| **Running it** | |
| `observability.md` | Traces, metrics and logs with OpenTelemetry |
