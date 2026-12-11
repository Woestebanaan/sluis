# Skills for the agent: the standard, TanStack AI's package, and a prototype

How sluis's agent could take Agent Skills (`SKILL.md`): what the format asks of a client, what
TanStack AI ships for it, and what a prototype on the scripted model showed. Read and tried on
2026-12-11, with `@tanstack/ai` 1.13.1. Nothing of this is built: it's the research for a
decision.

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
