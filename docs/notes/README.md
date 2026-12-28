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
| `tags.md` | Tags in Azure DevOps and labels in Jira: how each is read and changed, the tags' colors, and the tag filter's query at a million items (M17) |
| `dates.md` | How Jira and Azure DevOps keep planning dates, the time zone trap in Azure DevOps, and which dates the production project uses |
| `who-am-i.md` | How the sync finds whose read token it is in each tool, for "This is me": Jira's current user, and a work item query with `@Me` in Azure DevOps, whose read token may call nothing that names its owner |
| `board-links.md` | The address of a board in its own tool, for the link on the board's name |
| `tool-styles.md` | How each tool draws its own cards, which ours copy |
| `tool-fields.md` | A tool's own fields for M35's catalog: which calls list a project's fields with their types and options, what they need and cost, and what a real site still has to confirm |
| `query-language.md` | What the query line takes from JQL and WIQL, where it differs, and why it's neither (M22) |
| `github-api.md` | GitHub as a third tool (M34), which sluis reads and doesn't change yet: what an issue carries and offers, its own status, the calls for parents, links and comments, GraphQL's schema, a project's items and fields over REST, which token reads a Project, and what's still to read |
| **Scale** | |
| `plan-scale.md` | The Planning view's queries and scrolling at a million items (M20) |
| `graph-scale.md` | The graph's queries at a million items (milestone 9), and every view's with exceptions and conditions (M21, M22) |
| `activity-scale.md` | The Activity page's query at 900,000 stored versions, before and after its index |
| `board-list-scale.md` | The board's and the list's queries at a million items (milestones 11 and 12) |
| **Duplicates and models** | |
| `duplicate-scan.md` | How a scan of one item works: its time budget, the search, the judge, accuracy, and what was measured about a vector index at a million items |
| `duplicate-test-data.md` | The planted duplicates `pnpm eval:duplicates` checks against |
| `embeddings.md` | The embeddings model, one llama.cpp server for it and the chat model, what its server needs in memory, and a model the server doesn't start for embeddings. The first judge's budget, as history |
| `pgvector.md` | Creating the pgvector extension: by itself on PGlite, as a superuser on a Postgres server |
| `llama-settings.md` | llama.cpp's settings and what TanStack AI sends it |
| `agent-evals.md` | What `pnpm eval:agent` asks and how it scores |
| `skills.md` | Agent Skills (`SKILL.md`) for the agent, built in M29: what the format asks of a client, TanStack AI's `withSkills`, what a prototype showed in sluis's loop, what was asked with it and dropped (a working folder, handing a task to a harness), what an article on evolving a harness adds, and how it was built |
| `memories.md` | Memories for the agent and its buttons: what Hermes Agent does (two small files always in the prompt, one tool, a full memory refuses; how it improves itself), and what sluis takes from it for M30 and M29 |
| `mcp-servers.md` | MCP servers I add, built in M32: what the protocol asks of a client, what the packages sluis has can do, what three servers looked like to sluis's own SDK, where it meets the hard rules, and what the built app showed on the Mac |
| `terminals.md` | Terminals, built in M31: a shell in a container on a Kubernetes cluster. What was considered and dropped (ContainerSSH, Docker's own API, a shell on the machine), what Kubernetes' API gives for it, kubectl's own sign-in, a cluster behind a Cloudflare tunnel, user namespaces, a network policy by address and not by name, sluis's MCP server in a terminal, the harnesses' own settings files, and everything tried on Minikube |
| **Web app** | |
| `dnd-kit.md` | Dragging on the board with @dnd-kit/react |
| `settings-json-schema.md` | What an editor does with settings.jsonc's schema, why the file has that name, and how a Mac opens it (M28) |
| `vscode-settings-editor.md` | How VS Code's settings editor sits over its file, and where it keeps secrets: what the Settings page takes from it (M28) |
| `shadcn-sidebar.md` | Two shadcn Sidebars on one page |
| `notifications.md` | Which events notify and where each is spotted, the agent's turn going on without its page, and how the desktop app's shell shows them as the system's own (Tauri's notification plugin). Web Push until M27, as history |
| `bug-reports.md` | Report a bug: GitHub's new-issue form from an address, and how the screenshot is taken in the app's window and in a browser |
| **Running it** | |
| `desktop.md` | The desktop app, which is all sluis is since M27, from its first spike on (M25, M26): sluis in one process on PGlite, pg-boss on it, what PGlite leaves to the app, what one connection costs, the measurements at 20,000 and 100,000 items, the shell, signing, Windows and Linux, what's still open |
| `updates.md` | How VS Code updates itself, what Tauri's updater does on each system, and what that means for sluis (M27, step 9) |
| `observability.md` | Traces, metrics and logs with OpenTelemetry: what follows the standard, sending it to a collector, and the names Prometheus gives the metrics |
