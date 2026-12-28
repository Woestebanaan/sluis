# Skills for the agent: the standard, TanStack AI's package, and a prototype

**Built**: skills and `/learn` are in sluis since 0.68.0 (`PLAN.md` M29; the code is in
`docs/code-map.md`, under Skills; `packages/skills` holds the folder). How it was built, and where that
differs from what's below, is in "As built" and the sections after it.

The rest is the research before it: what the Agent Skills format (`SKILL.md`) asks of a client, what
TanStack AI ships for it, and what a prototype on the scripted model showed. Read and tried on 2026-12-11,
with `@tanstack/ai` 1.13.1. What was measured stands. Three sections hold what I asked for after reading
it: "With files" (the skills in a folder; the working folder asked for with it was dropped), "Handing a
task to another harness" (which became terminals, M31) and "On the Settings page".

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
  reach. The mapping went the same way, from a file in the folder to the settings page. A skill comes in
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

Asked after the above: the skills in a fixed folder the agent can read and write; a working folder I
choose, where the agent gets the access I give it; and something like a file explorer to give that access
per file and folder.

**What became of it.** The skills folder was built, `skills/` in the data folder, and hard rule 8 says the
agent reads and writes files there and nowhere else. The working folder and its explorer were planned as
M29's third step and dropped on 2026-12-17, before any of it was built: no setting, route or tool for them
exists. What was checked for both, and still holds for the skills folder:

- **The keys are files.** `settings.key` and `write.key` sit in the data folder beside the database
  (`apps/desktop/src/folder.ts`), and the copy kept before an update (`data-before-<version>`, beside the
  folder) holds both again. A file tool that reached them would give the agent a write token: rules 3 and 7
  at once. So the data folder apart from `skills/`, and its copies, are never read or written for the agent.
- **Where the check sits.** The agent's process is told no folder (`agent-process.ts`), and the api holds
  the settings. So the file work is the api's, behind the internal port, like every other tool's: the agent
  asks for a skill by its name, and `apps/agent` and `packages/tools` reach no folder themselves
  (`.dependency-cruiser.cjs`, the rules with `skills-folder` in their names).
- **Asking before a tool runs is in TanStack AI**: `needsApproval` on a tool, the call's state
  `approval-requested`, and the React hook's `interrupts` and `resolveInterrupts` (`@tanstack/ai` 1.13.1,
  `@tanstack/ai-react` 1.4.0). sluis doesn't use it: a write that waits is kept in the database until I
  save it ("What changed since", below).
- **What it changes in risk.** A work item's text is written by other people, and the agent reads it.
  Without files the worst such text can do is a wrong draft, which I review. With write access to
  `skills/`, text that talks the model into writing a skill changes every conversation after it. That's
  why a skill the agent writes waits for my Save unless I switched asking off, and a new one is off until
  I switch it on.
- **The Mac App Store's shape is sandboxed** (`Node.entitlements`: `app-sandbox`, `inherit`). Its data
  folder is in the container, so `skills/` works there. A folder outside the container would have needed
  the system's own folder dialog and entitlements for it.

## Handing a task to another harness (asked 2026-12-11)

Asked next: skills with which sluis hands a task to another harness, such as Qwen Code or Claude Code.
**Not built this way, and turned around on 2026-12-12**: I start a terminal in a container on a cluster and
run the harness in it, and the agent can only propose one (`PLAN.md` M31, `docs/notes/terminals.md`). What
stood in the way of a hand-over on the machine itself: a harness is a program with my rights and its own
shell, so it can read the data folder's keys, and rule 1 can't be enforced inside it; a work item's text,
which is other people's, would reach that shell; and a skill is text, which can't start anything.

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

Sources: the two programs' `--help`; <https://qwenlm.github.io/qwen-code-docs/en/users/features/headless>;
<https://agentclientprotocol.com/protocol/overview.md>;
<https://agentclientprotocol.com/protocol/v1/file-system.md>; npm's registry for the versions
and licenses.

## On the Settings page (studied 2026-12-11, after M28 was merged in)

Asked last: how skills fit the Settings page that M28 built from one list
(`packages/core/src/settings-list.ts`). **As built**: the skills are listed under **Settings**, **AI**,
**Skills**, with three settings, `ai.skills.enabled`, `ai.skills.on` and `ai.skills.askBeforeSaving`. The
rows that were proposed for the working folder, its explorer and a list of harnesses were never made. What
M28 gave it, which is why it's built this way:

- **The agent can write a skill and can't switch one on.** The switch is a line of `settings.jsonc`,
  which only the app's window writes and the agent never sees (`agent-no-settings-file`). So a new skill,
  whoever put it in the folder, is off until I switch it on.
- **`restricted` is the lock.** `ai.skills.on` and `ai.skills.askBeforeSaving` are restricted lines: one
  changed outside the app's window counts only once I said yes to it on the page ("Use it" or "Put it
  back"), and my yes is kept in the database, not in the folder.
- **The store's watch** is on the data folder but only acts on `settings.jsonc` by name
  (`packages/settings/src/store.ts`), so writes under `skills/` don't make it read again.
- **Opening a skill** is by a name from the list the api itself read, never by a path from the request,
  as Open settings.jsonc opens only the one file the store names.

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
