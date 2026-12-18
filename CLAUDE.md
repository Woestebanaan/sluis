# Work Planner

A personal tool that shows Jira and Azure DevOps work items together as a graph, a list and a
board, finds duplicates between the two tools and within one, and lets an AI agent draft changes
that I review and apply. It's a desktop app, and only that (decided 2026-12-08), for macOS, Linux
and Windows: the backend runs in one process on a database in a folder, inside a Tauri shell
(`PLAN.md` M25 on). The Kubernetes cluster it ran in before is retired (`PLAN.md` M27): its chart,
images, the sign-in in front of it, Postgres server, Web Push, installed web app and phone version are gone
from this repository, and no new work goes into them. A cluster has one role since (`PLAN.md` M31,
decided 2026-12-13): a terminal's container runs on a Kubernetes cluster I enabled, and nothing of
sluis runs there.

The full plan is in `PLAN.md`. Work through it milestone by milestone.

## Where to look

Read what the task needs, not everything: `PLAN.md` is long.

- `docs/code-map.md`: which file holds each feature, and the path a request takes. Start here.
- `PLAN.md`: what each part should do. The code's comments point at it by section and milestone
  number; find the heading with `grep -n '^##' PLAN.md` and read that part.
- `docs/notes/<topic>.md`: what was verified about an outside API, or measured.
- `docs/progress-log.md`: what changed and why, by date. Search it; don't read it through.
- `docs/refactor-backlog.md`: known slow or tangled spots that are still open.
- `README.md`: setting it up and running it, step by step, and `docs/runbook.md` for when it breaks.

## Hard rules

These are not up for interpretation. If a task seems to need breaking one, stop and ask.

1. **Only a human changes Jira or Azure DevOps, and only through an explicit action in the app's
   own window**: saving an edit, dragging a card, creating an item, or clicking Apply. Nothing
   writes in the background, on a schedule, or because the agent asked. A program in a terminal
   is not sluis. A secret I added for its container is in that program's hands, and it does what
   the secret allows without asking me: with a token that changes Jira or Azure DevOps, it
   changes them. Adding one is my own act in the app's own window, and sluis adds none by
   itself. Nor is an MCP server I added (rule 3).
2. **Write code lives in exactly one place**: `packages/connectors/src/*/writer.ts`. Only
   `apps/api/src/apply` imports the writers, and they're reached only from the apply routes on
   the public port, which answers only the app's own window: what carries the key made at each
   start. The desktop app gets its writers from that same apply path. The worker's jobs never
   reach it and are never handed the key that opens a write token, though they run in the api's
   process.
3. **Agents draft and never change an item.** No agent changes a work item directly, in Jira,
   Azure DevOps or this app: not the chat agent, not a field's agent, not the duplicate judge,
   not what calls the MCP endpoint, and not one added later (decided 2026-12-12). The most any
   of them may do is make a draft, which changes nothing until I apply it (rule 1).
   `apps/agent` and `packages/tools` must never import a writer, hold a Jira or Azure DevOps
   token, or call a route that applies changes. There is no apply tool, and none may be added.
   The dependency rules in `.dependency-cruiser.cjs` enforce this; keep them passing and never
   loosen them.
   An MCP server I added on the settings page is not sluis (decided 2026-12-14; `PLAN.md` M32,
   built). A tool of it that I switched on does what that server does when an agent
   calls it, without asking me: with a server that changes Jira or Azure DevOps, or a browser
   signed in to them, it changes them. Adding a server and switching a tool on are my own acts
   in the app's own window, and what they let an agent do is mine to answer for. sluis adds no
   server and switches on no tool by itself.
4. **Synced data is never edited in place.** Snapshot tables (`work_items`, `relations`,
   `work_item_versions`) are written only by the worker's sync jobs and by the re-sync that runs
   after an apply. Every change starts as a row in `drafts`. One exception: a reset I start from
   Settings in the app's own window may empty them, whole and never a row at a time
   (`packages/db/src/reset.ts`, `PLAN.md` M26).
5. **Open source only.** Every dependency, direct or transitive, must use an OSI-approved license
   (MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, 0BSD, ISC, PostgreSQL, MPL-2.0, Unlicense,
   BlueOak-1.0.0, Python-2.0, Unicode-3.0, Zlib, Apache-2.0 WITH LLVM-exception). Run
   `pnpm license:check` after adding one.
   The desktop app's shell is Rust: after a change to its `Cargo.toml` or `Cargo.lock`, run
   `pnpm license:rust` first, which lists its packages for the check.
   **A second list, for Linux's AppImage alone** (decided 2026-12-09): the system libraries
   Tauri's AppImage build copies in unchanged from the build machine (GTK, WebKitGTK and what
   they load) may also be under LGPL-2.0-or-later, LGPL-2.1-only, LGPL-2.1-or-later,
   LGPL-3.0-or-later, GPL-2.0-or-later, GPL-3.0-or-later WITH GCC-exception-3.1, AFL-2.1, IJG,
   libpng-2.0, libtiff, bzip2-1.0.6, curl, OLDAP-2.8, BSD-Attribution-HPND-disclaimer, blessing,
   Beerware, BSD-3-Clause WITH PCRE2-exception, public domain, or MIT's Kerberos license. Each
   package is recorded by hand with its library's license in
   `apps/desktop/shell/appimage-libraries.json`; the Linux build fails on one that isn't, and
   `pnpm license:check` holds the record to the two lists. npm's and Rust's packages keep the
   first list only, and nothing else ships these libraries: the `.deb`, the `.rpm`, the Mac's
   app and Windows' installer use the system's.
   Some transitive packages are data, not code, under licenses like CC-BY-4.0 or CC0-1.0 (for
   example browser support tables). List each such case in `license-exceptions.json` with a
   reason, and ask me before adding one. Do not use shadcn.io components (proprietary Pro
   license) or any registry component whose license you cannot confirm.
6. **No Next.js.** The frontend is React with Vite and the TanStack libraries, styled with
   shadcn/ui.
7. **No secrets in the repository, tests or logs.** Tokens come from the Settings page. A token
   saved there is kept encrypted in the database, with a key that is not in the database, and is
   never sent back to the browser. Tests use recorded fixtures, never real tokens. A cluster's
   sign-in isn't saved in sluis: it reads it from kubectl's own files, which are
   `~/.kube/config` unless the settings page names others, each time it calls the cluster, for a
   context I enabled on the settings page, keeps no copy of it and never writes those files. A
   secret I added for a terminal is sent to the cluster that runs its container, and nowhere
   else: not to the browser, not to the log, not into the task's file, nor to the agent: a
   screen it reads has their values blanked out first (decided 2026-12-18; `PLAN.md` M33). A
   secret I named for an
   MCP server goes into that server's environment or to its address, and nowhere else.
8. **The agent reads and writes files only in its skills folder** (decided 2026-12-11; `PLAN.md`
   M29, built). Its skills folder is `skills/` in the data folder. Until 2026-12-18 this rule
   also said "and where I gave it access on the settings page": the working folder that was
   for was dropped on 2026-12-17, and there's nowhere else. Never the rest of the data folder:
   the database, the keys, `settings.jsonc` and the copies kept beside the folder. It runs no
   command, and it can't change what it may reach. sluis starts the MCP servers I added on the
   settings page, each by the command its line of the settings says, never one a model wrote,
   and the agent calls the tools of them that I switched on. What such a tool reads, writes or
   runs is that server's, and isn't bound by this rule (decided 2026-12-14; `PLAN.md` M32,
   built). It may propose a terminal (rule 9); it starts none and types in none. It reads a
   terminal's screen only after it asks and I allow that one read in the app's own window, each
   time again: the lines sluis keeps of that screen, with the values of the secrets that went
   into it blanked out. Of a terminal it reads, unasked, only how it stands and how it ended,
   as the list shows it, and never its files (decided 2026-12-18; `PLAN.md` M33).
9. **A terminal is a shell in a short-lived container on a Kubernetes cluster I enabled on the
   settings page, and only I start one, in the app's own window** (decided 2026-12-13; `PLAN.md`
   M31, being built). Terminals are off until I switch them on on the settings page, and while
   they're off none can be started or proposed. An agent may propose one; nothing starts before
   my click, with the task, the profile, the files and the secrets shown. Never a shell on the
   machine itself: a cluster on this machine is a cluster like any other. Nothing of mine is
   mounted into a container, and sluis edits no file in one: files go in as copies when it
   starts and come out as downloads when I ask, or back into the folders they were copied from
   when I click Update originals in the app's own window and say yes to each file and where it
   goes (decided 2026-12-15). Nothing else writes in my folders, and no agent, tool, job or MCP
   endpoint reaches that write; it never writes into a `.git` or through a link, and deletes
   nothing of mine. A container gets the task, the copies, and the
   secrets I added for it: any secret sluis holds, added by my own act in the app's own window,
   to its profile on the settings page or to that one start. One I didn't add, it doesn't get.
   A container also gets the MCP servers I ticked for that start, each passed through sluis with
   only the tools I ticked: one that has a command is started in the container by sluis, and one
   at an address is reached by sluis. Never a server on the machine itself.
   Never the data folder or a copy of it, its keys, the run's key, or the cluster's own sign-in.
   The code that talks to a cluster lives in one place, `packages/clusters`, and only the
   terminals' part of the api uses it: it starts, stops, removes and copies on my click on the
   public port, and by itself only watches the terminals I started. The agent, its tools, the
   worker's jobs and the agent's port never reach it. A screen I allowed the agent to read is
   handed to the agent's port by the api, as the settings' values are. The dependency rules in
   `.dependency-cruiser.cjs` enforce this; keep them passing and never loosen them.

## Commands

```bash
pnpm install
pnpm dev                 # the desktop app's backend under watch on .sluis-dev, with Vite in front (PLAN.md, "Local development")
pnpm desktop             # the desktop app's backend: one process on a database in a folder, no Postgres (README step 14)
pnpm desktop:app         # the desktop app, built and signed on a Mac: the backend and Node inside a Tauri shell; `windows` and `linux`: Windows' installer and Linux's packages, on Linux (README step 15)
pnpm release             # a version's release, from the Mac: `mac vX.Y.Z` adds the Mac's update and writes latest.json into the draft the tag made (README step 18)
pnpm typecheck           # tsc --noEmit in every package
pnpm lint                # eslint + dependency-cruiser + knip (unused files, exports and dependencies)
pnpm test                # vitest in every package
pnpm test:e2e            # Playwright against the web app with fixture data
pnpm license:check       # fails on any dependency outside the allowed licenses, npm's and the shell's Rust packages
pnpm license:rust        # lists the shell's Rust packages with their licenses, after Cargo.lock changed (needs cargo)
pnpm eval:agent          # runs evals/agent against LLM_BASE_URL and prints the pass rate
pnpm db:generate         # drizzle-kit: create a migration from schema changes; sluis applies it when it starts
pnpm sync:check          # try every read against the real tools, and print the mapping's values (pnpm dev's folder; stop it first)
pnpm sync:verify         # compare counts per project and type with the tools (the same)
pnpm fixtures:record     # record scrubbed real responses into packages/connectors/fixtures/recorded
```

Before you say a task is done, run `pnpm typecheck && pnpm lint && pnpm test`.

## Layout

```
packages/core        domain model, query format, view specs, drafts logic, duplicate matching. Pure TypeScript: no I/O, no clock, no env.
packages/db          Drizzle schema, migrations, typed queries (on PGlite: the app's folder, and in memory for the tests)
packages/connectors  Jira and Azure DevOps: readers (sync) and writers (apply), field mapping
packages/tools       agent tool definitions (TanStack AI toolDefinition + zod). Read and propose only.
packages/settings    settings.jsonc in the data folder (PLAN.md M28): the store that reads, watches and writes it. No secret is in that file. Never imported by the agent, the worker's jobs or the agent's port: only the app's own window changes a setting.
packages/memories    memories.jsonc in the data folder (PLAN.md M30): the store that reads, watches and writes it: what the agent knows and the fields' memories. No token is in that file. Never imported by the agent, its tools, the worker's jobs or the agent's port: they read memories through the api.
packages/skills      the skills folder, skills/ in the data folder (PLAN.md M29): the store that reads and writes a skill's SKILL.md. Never imported by the agent, its tools, the worker's jobs or the agent's port: they ask the api for a skill by its name.
packages/clusters    Kubernetes clusters for terminals (PLAN.md M31): kubectl's files read by hand, the client, a terminal as a Job, the namespace's file, and a pretend cluster for sample data. Imported only by apps/api/src/terminals (hard rule 9).
packages/mcp-servers the MCP servers I added (PLAN.md M32): starts one by its command or reaches one at its address, lists its tools, calls one. Imported only by apps/api/src/mcp-servers.
packages/telemetry   OpenTelemetry setup shared by the api, the agent and the worker
apps/web             Vite + React + TanStack Router/Query/Table/Form/Virtual + TanStack AI React + shadcn/ui
apps/api             Hono. Public port: queries, drafts, apply. Internal port: read and propose for the agent. Run by apps/desktop.
apps/agent           Hono + TanStack AI. Chat endpoint and MCP endpoint. A process of its own, which apps/desktop starts.
apps/worker          pg-boss jobs: sync, placements, embeddings, duplicate scans, draft reconcile, notifications. Run by apps/desktop.
apps/desktop         the desktop app (PLAN.md M25, M26): the api, the jobs and the web build in one process on PGlite, and the command-line tools on its data folder. Applies through the api's apply path; no agent code.
apps/desktop/shell   the app around it: a Tauri shell in Rust that starts the bundled Node on that backend and opens one window. Holds no token, calls no tool.
evals/agent          agent evaluation questions and expected outcomes, and the duplicate scan's eval
reference/           the earlier prototype (unified-board). Port from it; don't import it.
docs/notes           findings about external APIs and measurements, recorded as you verify them
docs/code-map.md     where each feature lives; keep it current when files move
docs/progress-log.md what changed, by date
```

## Conventions

- TypeScript strict mode, ES modules, Node 22.
- Validate with zod at every boundary: HTTP input, connector responses, LLM output, env vars.
- `packages/core` takes everything as arguments (including the current time) so it stays testable.
- Name things the way the interface talks to me: "draft", "apply", "work item", not internal jargon.
- Error messages say what went wrong and what to do next, in plain words.
- Every source file starts with a comment that says what it owns and where its plan is. Keep it
  true when the file changes.
- Unit tests sit next to the code (`*.test.ts`). Connector tests use recorded responses in
  `packages/connectors/fixtures`.
- Keep components in `apps/web/src/components/ui` as installed by the shadcn CLI; put app
  components in `apps/web/src/components`.

## How to work

- `PLAN.md` says what each part should do. Section 19 lists the milestones, the boxes still
  open and the budgets they set; keep within those.
- At the end of a piece of work: run all checks, update `PLAN.md` where what it describes
  changed (and tick a box you closed), add a short entry at the bottom of
  `docs/progress-log.md`, then stop and summarize what changed so I can review it before you
  continue.
- When an external API detail is marked "verify" or you're unsure, check the official docs, then
  write what you found in `docs/notes/<topic>.md` with the link.
- Ask before changing the architecture, the hard rules, or the data model in a way that breaks
  existing data.
- Pin exact versions for every dependency. Prefer the latest stable release, and check its license
  before adding it.
- All work goes on `main`, committed as it's done, and is pushed only when I ask. There are no
  other branches: `desktop` was merged into `main` and deleted on 2026-12-08.
