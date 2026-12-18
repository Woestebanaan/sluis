# Skills for the agent: the standard, TanStack AI's package, and a prototype

How sluis's agent could take Agent Skills (`SKILL.md`): what the format asks of a client, what
TanStack AI ships for it, and what a prototype on the scripted model showed. Read and tried on
2026-12-11, with `@tanstack/ai` 1.13.1. Nothing of this is built: it's the research for a
decision.

The last three sections hold what I asked for after reading it: "With files" replaces where
the skills are kept (a folder, not the database) and adds files for the agent, "Handing a task
to another harness" asks whether a skill can start Qwen Code or Claude Code, and "On the
Settings page" says where all of it goes on the page M28 built. What was measured stands.

## What a skill is

Sources: <https://agentskills.io/specification>, <https://agentskills.io/integrate-skills>,
<https://agentskills.io/what-are-skills>. The format is Anthropic's, released as an open standard.

- **A folder with a `SKILL.md`**: YAML frontmatter, then Markdown instructions with no set form.
  Beside it, by convention, `scripts/` (code to run), `references/` (more to read) and `assets/`
  (templates, data); any other file is allowed.
- **Frontmatter.** `name` (required, 1 to 64 characters, `a-z`, `0-9` and hyphens, none at
  either end and no two in a row, and "must match the parent directory name") and `description`
  (required, 1 to 1,024 characters, "what the skill does and when to use it"). Optional:
  `license`, `compatibility` (up to 500 characters), `metadata` (text to text) and
  `allowed-tools`, which is marked experimental.
- **Three stages, so a library costs little until it's used.** The names and descriptions of
  all skills are there from the start ("~50-100 tokens per skill"); the body comes when a skill
  is activated ("< 5000 tokens recommended", "under 500 lines"); the other files when the
  instructions name them.
- **What a client does**: find the skills, read the frontmatter leniently (a name that doesn't
  fit: warn and load; no description or no readable YAML: skip, and say so), put the catalog in
  the system prompt or in a tool's description, and let the model activate one. A model that
  can't read files needs a tool for it ("required when the model can't read files directly").
  The guide also names activation by the person, "a slash command or mention syntax
  (`/skill-name` or `$skill-name`) that the harness intercepts", says to leave the catalog and
  the tool out when there are no skills, to keep a loaded skill out of whatever trims the
  conversation, and not to give the same skill twice.
- **It leaves open** where the folders live ("does not mandate"; `.agents/skills/` is a
  convention of clients that work in a project folder, which sluis isn't) and whether scripts
  run at all: nothing says a client must run them, or how.

## What TanStack AI has

Sources: `docs/skills/agent-skills.md`, `skill-sources.md` and `writing-adapters.md`, and
`docs/tools/provider-skills.md`, in <https://github.com/TanStack/ai/tree/main/docs>; the package's
own source, `@tanstack/ai-skills` 1.0.7 on npm (`src/middleware.ts`, `src/tools/load-skill.ts`).

- **`@tanstack/ai-skills`**, MIT, 1.0.0 since 2026-10-22 and 1.0.7 since 2026-12-08. It depends
  on `@tanstack/ai` ^1.12.0 only, which sluis has since the update of 2026-12-11, and brings one
  package. Its optional peer `vitest ^4.1.10` is for its test suite: with sluis's vitest 5.1.0
  pnpm says "unmet peer vitest".
- **`withSkills(sources, options)`** is a `chat()` middleware: it adds the catalog to the system
  prompt and a `load_skill` tool whose `name` takes only the names there are. The tool returns
  `{ skill, content, resources, scripts }`: the body without its frontmatter, and what else the
  skill has. With no skills it adds nothing.
- **Where skills come from** is a `SkillSource`: `list()` (name and description of each) and
  `load(name)` (the raw `SKILL.md`), and optionally resources and scripts. Built in:
  `inlineSkill`, `skillDirectory` (a folder, from `/node`), `staticSkills` (in the build). A store
  of one's own is those two methods, and `@tanstack/ai-skills/testing` checks it.
- **Scripts are listed and never run** ("it does not run them. Your app runs code through a tool
  that you supply"). `allowed-tools` is read and not enforced.
- **Options**: `maxCatalogTokens` (4,000, counted as four characters a token; over it the call
  throws unless `onLimitExceeded` trims), `catalogPlacement` (`system` or `tool-description`),
  `renderCatalog` or `instructionTemplate` for one's own wording, `requireApproval`. Models that
  aren't Anthropic's get the catalog as a Markdown list.
- **The parts are exported too**: `parseSkill`, `validateSkill`, `renderCatalog`,
  `createLoadSkillTool`, `createResourceTool`. The frontmatter is read by a parser of its own, no
  YAML package.
- **"Provider skills"** are something else: skills Anthropic or OpenAI run in their own sandbox,
  by id. Not for a model on llama.cpp.
- **Also something else**: the "Agent skills awaiting approval" `pnpm install` prints. Those are
  `SKILL.md` files TanStack's packages carry for coding agents that work on this repository.

## Tried in sluis's agent

A copy of `HEAD` in the scratchpad with the package added, and sluis's own loop (the adapter with
`withOwnToolSchemas`, `agentTools`, `answerOnLastStep`, `refusedInputInWords`, as
`evals/agent/run.ts` runs it) on the scripted model, with three made-up skills.

| Asked | Found |
|---|---|
| What it adds to every request | 712 characters to the system prompt and 371 for the tool, beside 9,019 and 30,868: about 270 tokens on about 10,000, 3% |
| Where the catalog lands | At the end of the system message, after "Today is …": system prompts are joined with a newline, and `withSkills` adds its own last |
| How `load_skill` goes out | As the adapter writes it, `strict: true` with the names as an enum. The agent's own tools keep their own schemas |
| What loading costs | One of the turn's six model calls |
| A name that isn't a skill | Refused by the enum, and said in sluis's words by `refusedInputInWords` |
| The same skill twice in one turn | The second answer is "(already loaded earlier in this conversation …)" |
| The same skill in the next turn | **The whole body again**, while the first copy is still in the history: what's loaded is remembered for one `chat()` call, and sluis makes one a question |
| `withSkills` after `answerOnLastStep` | **The last model call gets `load_skill` back** (1 tool, where it should have none). Before it: none. Order matters |
| The panel | Every run's stream gains a `CUSTOM` event `skills:state` with the catalog; the step reads "load_skill", the name of a tool the panel doesn't know |

**Not tried: the real model.** Whether Qwen on llama.cpp loads a skill when it should, and leaves
it when it shouldn't, is the question that decides whether this is worth having, and only
`pnpm eval:agent` with cases for it can answer it.

## What it means for sluis

What sluis already is decides most of it:

- **The agent's process is given the internal port and its token, and nothing else**
  (`apps/desktop/src/agent-process.ts`): not the data folder. So skills reach it the way the
  catalog and the chat model do, through the api: a `SkillSource` over `InternalApi`, two calls.
  `skillDirectory` in the agent would need the folder handed to it.
- **Settings is where things are set.** A Skills section there, the skills kept in the database
  (a table of their own, an additive migration): they're then in the copy made before a
  migration and in Reset, and it works in the Mac App Store's shape, where a folder is hard to
  reach. `mapping.yaml` went the same way, from the folder to the settings page. A skill comes in
  by choosing its `SKILL.md` or folder, is checked with `parseSkill` and `validateSkill`, and is
  shown in full before it's turned on.
- **A skill is text with the system prompt's standing.** It adds no tool, so hard rule 3 holds
  as it is: no scripts run, no execution tool, `allowed-tools` ignored, and the Skills section
  should say so of a skill that has scripts. The worst a bad skill can do is make the agent draft
  the wrong thing, which I review, or write a link that carries text out if I click it.
- **The cached prefix.** The catalog is sorted by name and the same on every request, so it only
  changes the prefix when a skill does.
- **The six model calls.** Loading takes one. A skill I name myself, `/user-story` in the
  message box, needs none if it travels the way the note on what's on screen does: in the
  question's metadata, written in front of the question the same way on every request.
- **The context, 64k.** A loaded skill stays in the conversation to its end; a model that loads
  it again each turn adds a copy each time, as found above.

Three ways to build it:

| | How | For | Against |
|---|---|---|---|
| A | `withSkills` as it is, before `answerOnLastStep` | A few lines in `app.ts` and `run.ts`; enough to put the question to the real model | The catalog after the date; a body again every turn; the order to keep right |
| B | The package's parts, wired sluis's way: the catalog written by `prompt.ts` before the date, `createLoadSkillTool` in the tool list with what's already loaded read from the conversation | No middleware, so no order to get wrong; the last step drops it with the other tools; one copy a conversation; the format's rules stay the package's | Some tens of lines of our own |
| C | All of it our own | No dependency | The parser and the format's rules to keep up ourselves |

B is the one to build, and A the one to measure with first: the eval cases come before
the Settings page, because they say whether the model uses skills at all.

Still to decide: whether the Improve button and the title suggestion (`writing.ts`) take a skill
too, whether `/agent/mcp` offers the skills to other clients, and how many skills the catalog may
hold before it's cut.

## With files (asked 2026-12-11)

Asked after the above: the skills in a fixed folder the agent can read and write; a working
folder I choose, where the agent gets the access I give it; and something like a file explorer
to give it, per file and folder, to read or to read and write. Nothing is built. This is what
was checked for it and what was proposed; what was decided of it is at the section's end.

What the code says:

- **Rule 3's body is about Jira and Azure DevOps only**: no writer, no token of theirs, no route
  that applies. A file tool breaks none of it, and no rule in `.dependency-cruiser.cjs` has to
  be loosened. Its first sentence, "The agent drafts and never writes", says more than its body,
  and so do `PLAN.md`'s principles 3 and 4 and the comments of the dependency rules: those are
  what would be reworded.
- **The keys are files.** `settings.key` and `write.key` sit in the data folder beside the
  database (`apps/desktop/src/folder.ts`), and the copy kept before an update
  (`data-before-<version>`, beside the folder) holds both again. A file tool that reached them
  would give the agent a write token: rules 3 and 7 at once. So whatever I choose, the data
  folder apart from `skills/`, and its copies, are never read or written, and a path is checked
  after its links are followed.
- **Where the check sits.** The agent's process is told no folder (`agent-process.ts`), and the
  api holds the settings. So the file work goes behind the internal port, like every other
  tool's: the tools in `packages/tools` call it, and the api checks each path against what
  Settings allows and does the reading and writing. `apps/agent` and `packages/tools` then
  still import no `node:fs`, which a new dependency rule can hold. The skills come over the same
  routes: a `SkillSource` of two calls, as above.
- **A setting is a line of `settings.jsonc`, declared once in a list** (`PLAN.md` M28, merged
  into this branch on 2026-12-11; before it this said `app_settings`): the working folder and
  its access need no table and no migration. "On the Settings page" below has where they go.
- **The shell has no folder dialog**: Tauri, the updater and notifications
  (`src-tauri/Cargo.toml`). An explorer the public port serves can choose the folder too, and
  works under `pnpm dev` and Playwright.
- **Asking before a tool runs is in TanStack AI**: `needsApproval` on a tool, the call's state
  `approval-requested`, and the React hook's `interrupts` and `resolveInterrupts`
  (`@tanstack/ai` 1.13.1, `@tanstack/ai-react` 1.4.0). The panel doesn't draw it, and it isn't
  tried with turns that outlive their page (`turns.ts`).
- **Six model calls a question** (`MAX_ITERATIONS`) is little for files: list, read, read,
  write is four.
- **`/agent/mcp` offers "the same tools"** (`PLAN.md` section 14), so file tools reach other MCP
  clients unless they're left out there.
- **The Mac App Store's shape is sandboxed** (`Node.entitlements`: `app-sandbox`, `inherit`).
  Its data folder is in the container, so `skills/` works there. A working folder outside the
  container needs the system's own folder dialog and entitlements for it, and whether the
  backend, a child process, can then read it has to be tried on a Mac. The cask's shape, Linux
  and Windows have no sandbox.

What it changes in risk. A work item's text is written by other people, and the agent reads
it. So far the worst such text can do is a wrong draft, which I review. With write access to
`skills/`, text that talks the model into writing a skill changes every conversation after it.
With read access to files, it can put a file's content into a draft, or into a link. Rule 1
still stands between any draft and the tools. And what the agent reads goes to whichever chat
model Settings names: on this machine today, not by necessity.

The shape proposed:

- **Skills**: `<data folder>/skills/<name>/SKILL.md`, fixed. It's in the copy made before an
  update. A factory reset removes by name (`emptyFolder`), so it stays unless it's named there.
  A Skills section in Settings lists what's in it, turns one off, and says where the folder is.
- **Files**: a Files section in Settings with the working folder and the explorer: a tree, each
  row one of no access, read, or read and write, which what's under it inherits unless it's set
  there.
- **Tools**: list, read, search and write, with paths under two names (`skills/…` and
  `files/…`), never a path of the disk. Text only, with a cap on what one read returns: the
  context is 64k.
- **Writing**: a write shows in the panel and waits for my click, unless the folder is set to
  be written without asking. That keeps "I review what the agent changes" for files, and a
  skill made by a work item's text out.
- **No command runs.** A skill's scripts stay files to read.
- **Rules**: rule 3's first sentence becomes "The agent drafts and never writes to Jira or
  Azure DevOps", its body unchanged. A rule 8: the agent reads and writes files only in its
  skills folder and where I gave it access on the settings page, in the app's own window; never
  the rest of the data folder; it runs no command; and the agent can't change what it may
  reach.

Decided 2026-12-11, my yes to all three: the two rules' wording, now in `CLAUDE.md`; a write
asks first unless I switch that off; and the plan, `PLAN.md` M29. Still mine to confirm there:
whether `/agent/mcp` gets the file tools (proposed: no), how many model calls a question
gets, and whether the working folder waits for the Mac App Store's shape to be tried.

## Handing a task to another harness (asked 2026-12-11)

Asked next: skills with which sluis hands a task to another harness, such as Qwen Code or
Claude Code. It can work. Nothing is built.

What was checked, on the machine sluis is developed on:

- **Both run without a person**, and both are installed here: `claude` 2.1.346 and `qwen`
  0.29.9 (their `--help`). Claude Code: `claude -p "<task>" --output-format json`, with
  `--permission-mode` (`plan`, `acceptEdits`, `manual`, …), `--tools`, `--allowedTools`,
  `--disallowedTools`, `--add-dir`, `--mcp-config`, `--strict-mcp-config`, `--max-budget-usd`.
  Qwen Code: `qwen "<task>" -o json`, with `--approval-mode` (`plan`: analyze only, no file
  changed and no command run; `default`; `auto-edit`; `yolo`), `--sandbox` (docker, podman,
  `sandbox-exec`), `--exclude-tools`, `--add-dir`, `--max-session-turns`, and
  `--auth-type openai` with `--openai-base-url` and `-m`, so it can use the model Settings
  names. Its headless page: <https://qwenlm.github.io/qwen-code-docs/en/users/features/headless>.
- **Tried once**: `qwen "Reply with the single word OK." -o json --approval-mode plan
  --max-session-turns 2` in an empty folder, started with `PATH` and `HOME` and nothing else of
  the environment, the way `agent-process.ts` starts the agent. Exit 0 after 24 s; four JSON
  entries (`system`, two `assistant`, `result`), the last with `result: "OK"`, `is_error`,
  `num_turns`, `duration_ms`, `usage` and `permission_denials`. Claude Code was not run.
- **One protocol for both exists**, the Agent Client Protocol (JSON-RPC over the harness's
  standard input and output, <https://agentclientprotocol.com/protocol/overview.md>): the
  harness asks its client before a tool runs (`session/request_permission`) and can ask the
  client to read and write files (`fs/read_text_file`, `fs/write_text_file`, when the client
  says it offers them). Qwen Code speaks it (`--acp`); Claude Code through an adapter,
  `@zed-industries/claude-agent-acp`. A harness's own shell doesn't go through the client's
  file methods, so they're no boundary. `@agentclientprotocol/sdk` 2.15.0 is Apache-2.0.
- **Licenses.** `@anthropic-ai/claude-code` and `@anthropic-ai/claude-agent-sdk` are "SEE
  LICENSE IN README.md" on npm: not open source, so by rule 5 neither can be a dependency of
  sluis, nor the adapter that brings the SDK. A program I installed myself that sluis starts
  is not a dependency. `@qwen-code/sdk` is Apache-2.0; npm names no license for the `qwen`
  package itself.

What it means:

- **A skill can't start anything.** It's text. Handing a task over takes a tool, and a narrow
  one: a harness from a list in Settings (its name, its program, the mode it runs in, the
  folder), never a command line the model writes. The skill then says when to hand over and
  how to write the task.
- **A harness is a program with my rights, and its own shell.** What the explorer allows binds
  sluis's file tools, not a harness: what it may do is set by its own mode and sandbox, which
  sluis passes. It can read the data folder's keys unless its sandbox keeps it out.
- **Rule 1 can't be enforced inside it.** A harness that finds a signed-in `az`, a token in a
  file or a git remote can change Azure DevOps or Jira because sluis's agent asked, which is
  what rule 1 forbids. sluis sees only what the harness reports. It holds as far as the
  harness's mode holds and no such sign-in is within its reach.
- **A work item's text reaches a shell.** The task is written from what the agent read, and
  that text is other people's. So a hand-over shows me the task, the harness, the folder and
  the mode, and starts on my click in the app's window, every time; read-only (`plan`) unless
  I chose otherwise for that harness.
- **Not the agent's process, and not a turn.** The agent's process has a token that reads and
  drafts and nothing else, and a turn nobody watches stops after 10 minutes (`turns.ts`); a
  harness works for minutes or longer. So the api's side starts it after my click, as a run of
  its own with a state, an end and a result the conversation and a notification can show:
  a table for the runs, an additive migration.
- **Its way back in is `/agent/mcp`.** Handed the agent's own port and token, which read and
  draft, a harness answers with drafts I review. Never the run's key (`sluis_key`), which
  opens the public port and with it Apply.
- **Not in the Mac App Store's shape**: a child of a sandboxed app is sandboxed too, away from
  the harness's own sign-in and from my repositories. Untried, like the working folder there.

Decided 2026-12-11: this waits until skills and files are in, as a milestone of its own
(`PLAN.md` M29, "Not in M29"). Mine to decide then: whether sluis may start a program at all,
and with it a sentence for rule 1 and a rule 9; whether a non-open program I installed may be
called; and which modes a harness may run in.

Planned since 2026-12-12 as `PLAN.md` M31, turned around: I start a terminal in a container
on a remote and run the harness in it, and the agent can only propose one
(`docs/notes/terminals.md`).

Sources: the two programs' `--help`; <https://qwenlm.github.io/qwen-code-docs/en/users/features/headless>;
<https://agentclientprotocol.com/protocol/overview.md>;
<https://agentclientprotocol.com/protocol/v1/file-system.md>; npm's registry for the versions
and licenses.

## On the Settings page (studied 2026-12-11, after M28 was merged in)

Asked last: how skills fit the new Settings page. Main's M28 (sluis 0.59.0) changed what the
sections above assumed: every setting that isn't a secret is a line of `settings.jsonc` in the
data folder, declared once in `packages/core/src/settings-list.ts`, and the page's rows, the
file's schema, the search and the reset all come from that list. What isn't a setting, Secrets,
has a section of its own under a line in the page's menu. Nothing is built.

The page already has a place for each part:

| What | Where on the page | How, in M28's terms |
|---|---|---|
| The skills themselves | **Skills**, a section of its own under the menu's line, beside Secrets | Not settings: folders in `<data folder>/skills/`. A table as Secrets has: name, description, what it holds besides `SKILL.md` (scripts, which never run), whether it passes the format's check, who changed it last (me or the agent) and when, whether it's on with a way to its switch, and Open, Show folder and Remove. `SETTINGS_SECTIONS` gets `"skills"`; `LIST_SECTIONS` doesn't |
| A skill on or off | A row under **AI**, a part "Skills" beside "Chat model" and "Duplicate detection" | `ai.skills.on`, `restricted`: the names that are on, with a control of its own that lists the skills found in the folder with a switch each, as `JiraBoardsControl` lists a tool's boards for `mapping.jira.boards`. Decided 2026-12-12 ("skills should be toggled on and off from within the settings (when the skill is loaded)"); before that this note had a list of the ones that are off, written from the Skills table. And `ai.skills.enabled`, a switch for skills at all |
| The working folder | A row under **AI**, a part "Files" | `ai.files.folder`, a text, `restricted`. A text field by itself; a control of its own (`OWN_CONTROLS` in `setting.tsx`) adds Choose |
| The explorer | The same part, one row with a control of its own | `ai.files.access`, `restricted`: one object, a path under the folder to `"read"` or `"write"`, the nearest one above a file counting. An object is one setting where it's one thing, as the kinds and the boards are. The control is the tree; the file keeps what I set, readable and comparable |
| A write asks first | A row in the same part | `ai.files.askBeforeWriting`, a switch, on by default, `restricted` |
| Harnesses, if they come | A part "Harnesses" under AI | `ai.harnesses`, `restricted`: a name to its program and mode |

What M28 already gives it:

- **The agent can write a skill and can't switch one on.** The switch is a line of
  `settings.jsonc`, which only the app's window writes and the agent never sees
  (`agent-no-settings-file`). So a new skill, whoever put it in the folder, is off until I
  switch it on.
- **`restricted` is the lock the access needs.** A restricted line counts only as I said yes to
  it in the app's window, and my yes is kept in the database, not in the folder
  (`settings-confirmed`). So a line that widens what the agent may reach, written by an editor,
  a copied file or a harness sluis started, is held until I say yes on the page ("Use it" or
  "Put it back"). Today the word means "decides where a token is sent or what an Apply writes"
  (22 settings); it would also mean "or what the agent may read and write".
- **Nothing to follow.** The agent's port is handed the settings' values to read
  (`values()` in `apps/api/src/internal.ts`), so the file routes there read the access at each
  call and a change counts from the next one. No new `SettingEffect`.
- **The row's gear, the search, the schema and Changed** come with the declaration: Reset
  setting, Copy as JSON, Show in settings.jsonc, a result in the search and in the command
  menu, and the line documented in `settings.schema.json`.
- **A reset of AI** takes the section's lines (`settingsResetBy`), so the access goes with it;
  a factory reset removes by name (`emptyFolder`), so `skills/` stays unless it's named there.
- **A mark in the menu.** Secrets carries how many want looking at (`secretsToMind`). Skills
  can carry the same for a skill the agent wrote or changed since I looked, and one that
  doesn't pass the check: the place where what the agent wrote into its own instructions is
  seen.
- **The store's watch** is on the data folder but only acts on `settings.jsonc` by name
  (`packages/settings/src/store.ts`), so writes under `skills/` don't make it read again.

What it asks for that isn't there:

- **Routes.** On the public port: the skills (list, remove, open) and the tree of a folder for
  the explorer. On the internal port: the skills' list and one skill's text, and the file
  tools' list, read, search and write. `internal.ts` may not reach `packages/settings`
  (`internal-port-no-settings-store`), and needn't.
- **Opening a skill** goes the way Open settings.jsonc does (`apps/desktop/src/open-file.ts`),
  which today opens only the one file the store names "so nothing a request sends decides what
  is opened". A skill is opened by a name from the list the api itself read, never by a path
  from the request.
- **The data folder is closed for one more reason**: `settings.jsonc` is in it, and M28's rule
  is that nothing the agent calls can change it or see it (`agent-no-settings-file`). So
  `ai.files.folder` is refused in the route when it is the data folder, holds it or is inside
  it, apart from `skills/` (what a value's own check can't say is checked in the route, as M28
  does for "AI on needs a chat model").
- **A path is this machine's.** The file is meant to be copied to another machine; a folder's
  path there doesn't exist. The row says so instead of failing: "This folder isn't on this
  computer."

The milestone is M29 (`PLAN.md`): M28 is the settings file.

## What changed since (2026-12-17)

Checked when M29 was brought up to date. The sections above are as they were written.

- **Compaction clears a loaded skill.** Since M32 the oldest tool results are cleared as a question
  nears the context, whichever tool they're from (`clearOldestResults` in
  `apps/agent/src/compaction.ts`), and a skill comes in as a tool's result. The format's guide says
  to keep it out of that. Earlier questions' results are shortened for MCP servers alone, so a skill
  stays whole there.
- **No fixed context, and no six calls.** The numbers above for 64,000 tokens follow the model's
  context now (core's `model-context.ts`), and a question gets as many calls as that leaves room for.
- **The package**: `@tanstack/ai-skills` 1.0.8 (2026-12-16, MIT) asks for `@tanstack/ai` ^1.15.0;
  sluis has 1.13.1, which 1.0.7 takes.
- **A write that waits** has a pattern in sluis since M30: a change of `remember` is kept in the
  database until I save it (`packages/db/src/memory-changes.ts`). It needs no turn that waits, which
  `needsApproval` does.
- **Conversations are in the database** (`chat_threads`), so the api can hand one to a look back.
- **kubectl's files hold a cluster's sign-in** (M31), and the terminals' copies already keep them
  and the data folder out (`apps/api/src/terminals/life.ts`).
- **The shell has a folder dialog** now, for a terminal's copy (`pick_folder` in `folders.rs`).

## As built (2026-12-17)

What differs from what's above, and why. The code is in `docs/code-map.md`, under Skills.

- **The tool that writes is `propose_skill`**, not a name with "write" in it: the test on the tools' names
  (`packages/tools/src/tools.test.ts`) refuses one that sounds like it changes something, and this one
  proposes.
- **A name is the folder's.** The format wants `name` in the frontmatter the same as the folder; a skill
  from elsewhere where it differs, or that has none, works under its folder's name.
- **A description with a colon in it** isn't YAML, and is common in skills found elsewhere. Read once more
  with that one line as plain text, as the format's guide advises.
- **The rest of the frontmatter is kept** when the agent changes a skill (`license`, `metadata`,
  `allowed-tools`); sluis does nothing with it.
- **`load_skill` gives a skill once a conversation.** Asked again it answers that it's there already,
  unless the file changed since.
- **Not measured yet** on a model: whether it loads the right one, and does better with it. The cases are
  in `evals/agent/cases.yaml` (`skill-…`), with `--no-skills` for the same questions without.

## Learning from a conversation, as built (2026-12-17)

- **It runs in the agent's process**, as a chat turn does: `POST /agent/learn` for `/learn`, and a timer for
  by itself. The api gives the conversation already turned into lines (`conversationSaid`), so what a tool
  answered never leaves the api's process: the agent couldn't hand it to the model by mistake.
- **"Gives way"** is counted in that process (`model-use.ts`): a question, a press of a field's agent and a
  writing button each hold the model while they run, and a look back by itself stops the moment one begins.
  A duplicate scan is the api's; the agent asks about one every five seconds while it looks back.
- **Its tools are the chat's own**, said for a look back: `remember` for sentences alone (no task, switch or
  whole memory), `load_skill` without counting as a use, and `propose_skill`. At most three proposals,
  counted by the tool, not the model.
- **What it came to is kept in the conversation**, as an activity message TanStack AI never sends to the
  model, so the next question goes on as if `/learn` hadn't been typed.
- **Not measured yet.** The cases are in `evals/agent/learning.yaml`, run with `pnpm eval:learning`.

## After a review (2026-12-18)

Asked: "Can you study the plan? And review m29", then "What do you think about the self improvement /
learning? Would it work?", and of the answer: "Yes simplify it". What was found by reading the code,
and what changed. Nothing here was measured on a model.

- **Looking back by itself is taken out; `/learn` stays.** What spoke against it: a question takes
  three to eight tool calls (`docs/notes/desktop.md`), so "five calls in a conversation" was nearly
  every conversation; four conversations with nothing to keep, three runs each, can't show that it
  rarely proposes something unwanted (twelve runs without one still allow one in five, by the rule
  of three); nothing checked that what it kept helped; and it was most of the step's parts: the
  timer, who's at the model, which conversation is due, how far each was read, two columns.
- **The sections above describe it as built on 2026-12-17**: "by itself", "gives way" and
  `model-use.ts` are history. Migration 0037 went with it, unreleased.
- **A file of a skill stayed in the context for good.** Compaction left every answer of
  `load_skill`, also another file of a skill and each piece after a cut, each up to a tenth of the
  context, and `load_skill` answered "you have this already" to a second ask. Now only the
  instructions stay; a file is cleared like any result and given again.
- **A hidden file could be read**: the list left out names that start with a dot, the read didn't,
  so `.git/config` of a cloned skill was one call away.
- **`find` without `replace` took the passage out**: the tool filled in an empty `replace`, so core's
  "Give replace too" never spoke.
- **A look back wasn't told why a call failed**, only that it did, which is too little to tell a
  call written wrong from a server that was off. It's told one of four kinds now, picked by the
  shape of sluis's own answer; a server's or an item's words still never reach it.
- **A "Don't save" wasn't known in the next conversation.** It's told the last ten from anywhere now.
- **The evals measure less than they seem to.** In all four conversations with something to keep I
  state the rule, which the chat's prompt already tells the agent to propose then. And a pass
  means a proposal names a word. `--then` asks a question afterwards, without and with what was
  kept; two cases have one.
- **Open**: the agent can propose a change to a skill that's off, which it can't read.

## "Don't Train the Model, Evolve the Harness" (read 2026-12-17)

Asked to read before building: <https://huggingface.co/spaces/joelniklaus/harness-optimization>, by
Joel Niklaus. An open model (DeepSeek V4 Pro) was left as it is, and a loop rewrote only the code
around it, the harness, on Harvey's Legal Agent Benchmark: Claude Opus 4.8 read the runs so far and
proposed one change at a time, and a script kept it only when it scored at least a point better on
24 tasks, three runs each.

| Found | Number |
|---|---|
| Criteria passed on 100 tasks never tuned on | 63.4% to 80.1% |
| Tasks passed whole, the same 100 | 0% to 5.0% |
| The largest single step: the answer's file put where the judge looks, by code after the run | 72.8% to 79.2% on the 24 |
| Of the six best harnesses, changed by code rather than by the prompt | 5 |
| The same harness on a smaller model of the same family | +14.4 points |
| On a model of another family | +0.4: repairing broken tool calls helped, the tuned instructions cost it tasks it could do |
| Three general harnesses with the same model | 45.4%, 23.2% and 3.5%, all under the benchmark's own 63.4% |

What its author says limits it: 24 tasks show only the failures those have, one run of a task can
fall from 80% to 0%, the loop tried 14 changes of code and only 4 of instructions, and the last
misses looked like the model's own. A bug kept a worse harness once, because its score was compared
with one computed by an older formula.

What it means for skills and the look back:

- A skill is an instruction in the prompt: the kind that helped early, and that didn't carry over
  to another model. So it's measured on the model in use, with and without, and again after a
  change of model.
- What goes wrong every time belongs in code. The fixes of 2026-12-17 (a call that had no room, a
  page that took two calls) were of that kind.
- Compare like with like: the same questions, the same context, three runs, and a margin above what
  two runs of the same thing differ.
- The proposer there was much stronger than the model it worked for. sluis's look back asks the same
  local model, with no score to keep or drop a change by: I'm the one who decides, or nobody when
  asking is switched off.
