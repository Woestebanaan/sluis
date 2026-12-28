# Memories: what Hermes Agent does, and what sluis takes from it

Read on 2026-12-12 for `PLAN.md` M30 ("make another milestone for memories (similar to
hermes-agent)"). Hermes Agent is Nous Research's agent (`NousResearch/hermes-agent` on GitHub,
"The agent that grows with you"). Its documentation moved: `hermes-agent.nousresearch.com`
answers with a redirect to `hermesagent.com`, which the repository names as its homepage.

**Built**: a field's agents and the memories are in sluis since 0.62.0 (`PLAN.md` M30; `packages/memories`
holds the store, and `docs/code-map.md` has the rest under "A field's agent and its memory" and "General
knowledge"). The first sections are what was read before it; the ones marked built, from "`remember`" on,
are how it went.

## What Hermes Agent does

From <https://hermesagent.com/docs/user-guide/features/memory>:

- **Two files** in `~/.hermes/memories/`: `MEMORY.md`, the agent's own notes (facts about the
  environment, conventions, lessons), at most 2,200 characters, and `USER.md`, a profile of the
  person (preferences, how they like to be answered), at most 1,375. Entries are separated by
  `§`. Each named profile of the agent has its own.
- **Always in the prompt, and frozen**: both are read when a session starts and written into
  the system prompt, with how full each is ("67% — 1,474/2,200 chars"). A write during the
  session is saved at once and shows in the prompt only from the next session, which "preserves
  the LLM's prefix cache".
- **One tool**, with `add`, `patch` and `remove`, and a target (`memory` or `user`). There's no
  read: the memory is in the prompt already. An entry is chosen by a piece of its text that
  occurs once. A full file refuses the write and drops nothing: the agent has to shorten or
  remove entries first. The same entry twice is not added.
- **What to save**: preferences, facts about the environment, corrections, conventions,
  finished work, and what the person asks to be remembered. Not what's obvious, easily found
  again, or only of this session.
- **It saves by itself**: after a turn a review in the background may save a memory or change
  a skill, and a line in the chat says so. Asking first is a setting, `write_approval`, off by
  default.
- **Entries are checked** before they're taken, "since they're injected into the system
  prompt": what looks like an instruction to the model, a way to carry credentials out, or
  characters that don't show.
- **Earlier conversations** are a different thing: every session is kept in SQLite with a
  full-text index, and a tool searches them when asked. Nothing of that is in the prompt.
- **Memory services from outside** can stand in: Honcho, Hindsight, Supermemory, Mem0,
  OpenViking, Holographic.

From its pages on scheduled tasks and skills (read in part, the rest summarized): a job on a
schedule runs in a session of its own and hands its result to the chat or a file; and the agent
writes a skill for a way of working it found, freely unless `skills.write_approval` is on.

## How Hermes Agent improves itself (read 2026-12-17)

Asked: "I do wonder how Hermes agent claims to be self improving". Read in its repository
(<https://github.com/NousResearch/hermes-agent>, `main` on that day), the code and not only the
pages. The model learns nothing: what changes is text that goes into later prompts.

- **The look back** (`agent/background_review.py`): after a turn, in the background, a copy of
  the agent rereads the conversation and may write to the memories and the skills, with only the
  tools for those. It's due after 10 of the person's messages for memories (`memory.nudge_interval`)
  and 15 rounds of tool calls for skills (`skills.creation_nudge_interval`; `cli-config.yaml.example`).
  What it writes is kept without asking unless `write_approval` is on, which it isn't as it comes.
- **What it's told to look for**: a correction of style or of steps, a technique that worked after
  others didn't, a skill that was wrong or missed a step, with changing a skill before adding one.
  It's pushed to act ("most sessions produce at least one skill update").
- **What it's told not to keep**: failures of the environment, one-time tasks, approaches that never
  worked, and that a tool doesn't work, since such sentences "harden into refusals the agent cites
  against itself for months after the actual problem was fixed".
- **The curator** (`agent/curator.py`, its page): every 7 days while idle, skills the agent made and
  nobody used for 14 days are marked stale, and after 30 days moved to an archive, never deleted.
  Merging skills that overlap is off as it comes.
- **Small models**: its memory page says models "roughly under 30B parameters" often say they saved
  something without calling the tool.
- **Whether it helps isn't checked.** Nothing in the loop compares a skill with the one before it,
  and no figures were found. A separate project,
  <https://github.com/NousResearch/hermes-agent-self-evolution>, does compare, with DSPy and GEPA, on
  held-out examples, and counts a run as improved only when the gain is significant; of its five
  phases the first, skills, is built.

What sluis takes from it is step 2 of `PLAN.md` M29: the look back, which proposes and keeps nothing
before my click.

## What sluis takes from it

M30 went through several shapes on 2026-12-12; this is the last, "An agent for every
field, and its memory" (`PLAN.md`).

| Hermes Agent | sluis (M30) |
|---|---|
| Two memories for everything | A memory a field of a work item, defined by me: its task, and what it should keep in mind |
| Small and of a fixed size, always in the prompt | The same: a task of at most 2,000 characters and entries of 1,000 together, in that field's prompt each time its button is pressed |
| Frozen for a session | Read at each press; a press is a run of its own |
| One tool: add, patch, remove | `remember`, the chat agent's: show a field's memory, add, change or remove an entry, change its task |
| The agent keeps its memory up itself | The chat agent changes a field's memory when I say so or correct a suggestion |
| A full memory refuses, nothing is dropped | The same |
| Saves by itself; asking first is a setting that's off | Asking first is a setting that's on; a work item's text is other people's |
| Entries scanned for patterns | A size, no characters that don't show, nothing that reads like a token. The click is what's relied on while asking is on |
| Files in the home folder | A table in the database, as Secrets are: they're made and changed in a dialog and on a page like Secrets', and no hard rule changes |
| Session search, scheduled jobs, outside services | Not in M30 |

Why a memory a field: today's two agent buttons are each one model call on a prompt fixed in
the code (`apps/agent/src/writing.ts`). What's always in the prompt is the only thing that
reaches such a button, and a memory for everything would be mostly about something else.

## On the Settings page (studied 2026-12-12)

Three answers were written that day to where memories go.

**A memory as a setting**, a line of `settings.jsonc` with a row on the page, saved only by
the window. Dropped: "memories should be separated from the settings because the settings
should be off limits for the agent. But the memories could be improved by the agent itself".

**Files in `memories/` beside the skills**, with a section under the menu's line. It asked for
words in hard rule 8, which closes the data folder apart from `skills/`.

**A table in the database, which M30 has**, after "all the memories should also be visible and
configurable via a special settings page (similar to the secrets)". Secrets are the page to be
like, and they're rows in the database (`app_secrets`) behind routes of their own. What the
page gives for that:

- **A section under the menu's line** is where what isn't a setting goes
  (`SETTINGS_SECTIONS` without `LIST_SECTIONS`, `apps/web/src/lib/settings-sections.ts`), each
  showing on its own. Memories is one more, beside Secrets and, with M29, Skills.
- **A table with rows that open a form**, and New beside the title, as
  `components/secret-settings.tsx` has; its data from routes of its own
  (`apps/api/src/secrets-routes.ts`, `useSecrets`). This is the one place a memory is changed
  by hand: at a field, the + and the settings button start a conversation about the memory in
  the agent's sidebar instead of opening a dialog (decided 2026-12-12).
- **The icon for that button**: asked as a chat balloon pointed at the agent, in place of a
  settings icon. lucide-react 1.69.0 has no balloon that points sideways and no thought
  balloon: its `MessageSquare` and `MessageCircle` families (and `BotMessageSquare`, a bot
  inside one) are speech balloons with the tail below, `Bubbles` is soap, and there's
  `Brain` and `Cloud`. Two drawings of our own were tried in the prototype, a balloon with
  its tail to the left and a cloud with two dots trailing to the agent's icon, both small at
  the 12 pixels a field's buttons have. Settled after seeing them: the icon the agent's
  sidebar has for Earlier conversations (`MessageSquareMore`,
  `agent-sidebar.tsx`), and that button gets a book (`Book`; `BookOpen` is taken by Azure
  DevOps' User Story and `Bookmark` by Jira's Story, `tool-style.tsx`). No drawing of our
  own.
- **A mark in the menu** for what wants looking at, as `secretsToMind` gives Secrets
  (`lib/secret-rows.ts`): here, what the agent changed since I looked.
- **The switches are settings**, rows under AI made from the list: `ai.memories.enabled`,
  `ai.memories.askBeforeSaving`, which is `restricted`, and how many model calls a press may
  take.
- **Who reads a memory**: a field's agent runs in the agent's process, which asks the api's
  internal port, as it asks for its model before each answer (`deps.model()` in
  `apps/agent/src/app.ts`). It gets no database and no file.

What was checked in the details, for the buttons:

- **The fields**: an item has twelve to change (`editableFieldsSchema`,
  `packages/core/src/schemas.ts`): title, description, type, state, assignee, priority, sprint,
  labels, points, parent, start date and end date. The details lay them out in
  `FieldsInPlace` and two components of their own, `TitleField` and `DescriptionField`
  (`apps/web/src/components/item-fields.tsx`); each change goes into my draft for the item.
  Two of the twelve hold text I write, the title and the description; the other ten are
  chosen from a list or set to a value. M30 is for all twelve, in those two kinds. For an
  hour on 2026-12-12 it was the text fields only, with the comment box in Discussion
  (`item-discussion.tsx`) as a third; that was taken back the same day, and the comment box
  is out again.
- **Today's two buttons** call `POST /agent/chat/title` and `POST /agent/chat/description`
  (`apps/web/src/lib/agent-writing.ts`), and the description's version opens in the field's own
  editor, to keep or drop. In the agent's process each is one `chat()` call
  (`write` in `apps/agent/src/writing.ts`): the prompt as the one system prompt (398
  characters for a title, 1,312 for a description as it's sent; 1,314 in the source, where two
  backticks are escaped), the description as the one message,
  `chatModelOptions("low")`, no tools, not streamed; then `cleanTitle` or `cleanDescription`.
  That request is what M30's proof compares: made from a memory that holds the same prompt
  as its task, it has to be the same.
- **A question from elsewhere reaches the sidebar** already (`lib/ask-agent.tsx`, for the
  command menu's "Ask the agent"), and the sidebar can start a conversation (`startNew` in
  `agent-sidebar.tsx`). A conversation that opens with the agent's words is new, and M30 leans
  on it three times: the +, the settings button, and a field's agent that has a question.
- **What a conversation is about** can travel the way what's on screen does: in the question's
  metadata, which the agent's process writes in front of the question (`notes.ts`,
  `withQuestionNotes`; `screen.ts` and `withScreenNotes` until the conversation was built). So the chat agent knows which field's memory it's talking about and what
  it holds, without a tool call.

## Does a memory change what's written? (measured 2026-12-12)

`pnpm eval:memories` (`evals/agent/field-memories.ts`) writes titles and descriptions for six
made-up descriptions (four English, two Dutch; a feature, a bug report, one with acceptance
criteria in a sentence, a one-liner), each without a memory and with the memories in
`field-memories.yaml`, through the agent's own call (`apps/agent/src/writing.ts`) and the prompt
`fieldMemoryPrompt` makes. A check says of each text whether the memory was followed and whether
the field's task still holds (`writing-checks.ts`). The model was the cluster's chat model as it
is now, `qwen4-35b-a3b` (the examples elsewhere still name `qwen3.8-27b`), at the least
thinking, as the buttons ask for it. A title takes about 1 s, a description 3.5 s.

The memories tried, each as I'd type it. For the title: "Titles are in Dutch, whatever language
the description is in"; "A title starts with the area it's about in square brackets, like
[Checkout] or [API]"; "A title has at most 5 words" (the task allows ten); "When the description
is about something that's broken, the title starts with "Bug: ". No other title does"; and the
first two together. For the description: "Descriptions are in Dutch. Translate one that's
written in another language" (the task keeps the language); "Acceptance criteria are a
checklist: each one on a line of its own that starts with "- [ ]""; "A description ends with a
heading "## Open questions": under it what the description leaves open, or "None."" (the task
adds nothing, and gives a short description no heading); a bug report's three headings, "Others
don't"; and the checklist with the open questions.

**With the sentence M30 first had between the task and the entries** ("Keep this in mind too.
Where it differs from the above, this counts:"), titles five times each, descriptions three:

- Titles followed their memory 124 times of 127. The three: six words where five were asked,
  twice, and one bug without "Bug: ".
- Descriptions followed theirs 34 times of 42, and all eight misses were one memory: the
  closing "## Open questions" was written 4 times of 12 (2 of 12 in a second try), and never
  for the two short descriptions. Where the entry and the task pull apart hardest ("don't add
  information, questions or a title"; "a short description needs none"), the task won.
  The other entries that differ from the task were followed: Dutch 12 of 12, five words 28 of 30.

**Two other sentences were tried** on that memory, three runs each: "The person who uses this
added the rules below. Follow every one of them, every time, also where it differs from what is
said above:" and "Rules the person added later. They go before anything above, and each one
holds for every answer unless it says when it does not:". Both wrote the section 12 times of
12. On the other nine memories, three runs each, the first was followed 107 times of 107 and
the second 105 of 108, so the first is the sentence now (`KEEP_IN_MIND` in
`packages/core/src/field-agents.ts`). It's said only when a memory keeps something in mind, so
the request without one is unchanged.

**With that sentence**, the same runs again:

| | Followed | The task still holds |
|---|---|---|
| Title, no memory | | 27 of 27 |
| Title, in Dutch | 20 of 20 | 20 of 20 |
| Title, area in brackets | 30 of 30 | 22 of 25 |
| Title, at most 5 words | 27 of 30 | 23 of 23 |
| Title, "Bug: " for what's broken, no other | 30 of 30 | 26 of 27 |
| Title, in Dutch with the area | 19 of 19 | 16 of 19 |
| Description, no memory | | 18 of 18 |
| Description, in Dutch | 12 of 12 | 12 of 12 |
| Description, criteria as a checklist | 6 of 6 | 6 of 6 |
| Description, ends with open questions | 12 of 12 | 11 of 12 |
| Description, a bug report's headings, no other | 9 of 9 | 9 of 9 |
| Description, checklist and open questions | 3 of 3 | 3 of 3 |

In all, titles 126 of 129 and descriptions 42 of 42.

- **What wasn't followed**: three titles of six or seven words where five were asked. Nothing
  else.
- **A memory that counts for some descriptions and not for others is kept apart**: "Bug: " was
  on every title about something broken and on no other (30 of 30), and the bug report's
  headings the same (9 of 9).
- **What the task asks still holds, with one thing to know.** Every miss on a title is the ten
  words: 7 titles of 114 went over with a memory, none of 27 without (one of 28 in the run
  before), and six of the seven have the area in brackets in front. The model puts the area before a title of the usual
  length and doesn't shorten the rest. Nothing else of the title's task was lost (one line, a
  capital, no full stop, no id, no Markdown, the language).
- **A description lost no fact** with or without a memory: every id, link and number of the
  description was in all 60 texts. The one miss is the length check on the one-line
  description, which the memory's own section made four times as long.
- **Where the check can't tell** (19 short titles, such as "Add per-API-key rate limit", whose
  language it can't name) the title is counted as neither and left out of that number's "of",
  which is why those differ in the table. Read by eye they're in the language asked.
- **Twice in about 420 titles with a memory the model gave no title** ("The model didn't come
  up with a title"), and never in 60 without one, over all the runs here. Not looked into; the button says so and can
  be pressed again.

Small numbers: three to five texts a case at temperature 1 show that a memory is followed, not
how often to the percent. The cases are few and mine; a memory I write later may still lose to
the task, and the eval is there to try it (`--only <id>`, with the case added to the file).

## `remember`: where the click is held (built 2026-12-12)

The plan named TanStack AI's `needsApproval` for the click a change of the agent's waits for.
Built, the click is held by the api instead, the way Apply is for a draft. What was weighed:

- **With `needsApproval`** the tool call is held in the agent's process (its state is
  `approval-requested`), the panel shows it, and my yes goes back to the agent with a later
  request, by the call's id, which then runs the tool (`executeToolCalls` in `@tanstack/ai`
  1.13.1 takes the approvals and runs what was approved). The tool would save through the agent's port, so that port needs a route
  that saves a memory, and whatever holds the agent's token can call it without me. The yes
  also lives in one conversation of one window: it's gone when the panel is cleared or sluis
  restarts, and Settings › Memories couldn't show what waits.
- **Held by the api**, the agent's port has one route for this, which proposes
  (`POST /internal/memories/:field/proposals`), and the public port, which answers only the
  app's own window, has the ones that decide (`POST /api/memories/changes/:id/save`,
  `…/drop`). A proposal is a row of `memory_changes` with the change as it was shown. So the
  same change can be decided in its conversation or on the Memories page, in any window and
  after a restart, and the menu's mark is a count of rows.

What follows from keeping the change as shown:

- **A rule is named by its id and the words it had**, not by its number: the model says
  "number 2" from what `remember` showed it, the api turns that into the entry's id at once, and
  at my click the entry must still be there with those words. If I changed or removed it
  meanwhile, Save answers "What Title's agent keeps in mind changed since this was proposed, so
  it no longer fits. Ask the agent again." and nothing else is touched in its place.
- **It's tried when it's proposed**, on the memory as it is then, with the memory's own rules
  (nothing twice, no token, the sizes): what can't be kept goes back to the model in words and
  no row is kept. It's tried again at my click.
- **Asked twice, it waits once**, and at most 20 wait at a time: a model that repeats a call,
  or an item's text that got it to propose over and over, fills nothing.
- **With asking off** (`ai.memories.askBeforeSaving`, a restricted setting, so a line in
  `settings.jsonc` written by anything but the app's window can't switch it off) the same route
  saves as it comes in, as the agent's, and the row is kept as saved and not seen. Those show
  above the table on Memories until I press Seen.

The MCP endpoint has no `remember` (the plan): `serverTools`, which it offers, is the tools
about work items, and `rememberTool` is added only for the chat.

## A conversation about a memory: where its first words live (built 2026-12-12)

The plan asks for a conversation that opens with the agent's words, written by the page from
the memory without a model call, and for the chat agent to be told what the memory holds "as
it's told what's on screen". Two things had to be settled: where the opening words are kept,
and what the model reads.

**The opening is a message the chat never sends to the model.** TanStack AI has a role for
that: a `UIMessage` with `role: "activity"` and a part `{ type: "activity", activityType,
content }`, AG-UI's activity message, "Frontend-only AG-UI activity. Never converted into
ModelMessage input." (`ActivityPart` in `@tanstack/ai` 1.13.1, `types.d.ts`, whose comment
points at <https://docs.ag-ui.com/concepts/messages>). Checked in the installed packages' code
and by running it, not only read:

- the chat client leaves activity messages out of what it sends (`messagesForSend` in
  `@tanstack/ai-client`'s `chat-client.js`: `messages.filter((message) => message.role !==
  "activity" || …)`, the exception being its own sandbox approvals);
- on the agent's side `convertMessagesToModelMessages` skips them too (`if (role ===
  "activity") continue`), which `apps/agent/src/app.test.ts` holds: a request with one on the
  wire reaches the model as system, user, assistant, user;
- in the browser tests the scripted model says which messages it was sent, and after the
  opening and one question that is "system, user" (`apps/web/e2e/memories.spec.ts`).

So the opening is `{ role: "activity", parts: [{ type: "activity", activityType:
"sluis.memory", content: { field, memory } }] }`, the first message of a new conversation
(`openingMessage` in `apps/web/src/lib/memory-talk.ts`). `memory` is what it held then: on or
off, the task, the rules in order; null for a field without one. It's stored with the
conversation like any message (`chat_threads` keeps messages as the page sends them, and its
schema already allowed the role), so a conversation opened again from Earlier conversations
shows the words it opened with, not what the memory holds today. An assistant message was the
other way: it would have gone to the model as its own first turn, in front of any question.
Chat templates that want user and assistant to alternate, starting with the user, refuse
that (not tried here on the model in use), and the page's words would have been said to the
model as its own.

**What the model reads is a note per question**, in front of the one on what's on screen
(`memoryTalkNote` in `packages/core/src/memory-talk.ts`, written by `withQuestionNotes` in
`apps/agent/src/notes.ts` from the question's metadata):

```
[About Title's agent (field title): it is switched on. Its task starts: "You write titles for work items in Jira and Azure DevOps. The person sends…" It keeps in mind: 1. "Titles are in Dutch." 2. "No ids in a title."]
```

and for a field without one, `[About giving Priority an agent (field priority): it has none
yet. The task proposed for it: "…"]`. One line, the texts quoted as JSON so a rule with a
quote or a line break can't end it. The task is its first 200 characters: `remember` with
action show has all of it, and a task of 1,300 characters with every question would be most
of what's sent. The numbers are the ones `remember` takes as `entry`.

- **The note says what the memory holds when the question is sent**, not when the
  conversation opened: after I saved a change, "the second one" is the second one of what's
  there now, which is what `remember` counts from too. The page takes it from the memories it
  already reads (`useMemories`), which every save and every proposal refreshes.
- **Each question keeps its note** in its metadata, as with the screen, so what the model is
  sent for an earlier question never changes and llama.cpp's cached prefix still matches.
- **The page's snapshot is checked by the agent's process** (`memoryTalkSchema`: a field
  sluis has, the memory's own sizes, nothing else); what isn't in that shape is left out. It
  comes from the app's own window, as the screen note does, and it's what I can read in the
  conversation anyway.

**The +'s Save is mine, not a proposal.** The +'s conversation opens with the task proposed
for the field "already as a change to save". That card saves with `PATCH /api/memories/:field`,
the route the Memories page uses, as me: nothing waits in `memory_changes` because I clicked a
+, and "nothing is there until it's saved" holds. The card shows Save only while the api says
the field has no memory: after any save, its own or one the agent proposed, it says the field
has an agent now, since saving the proposed task then would replace the task that's there.

**It waits for the agent to be free.** A conversation about a memory is a new conversation,
and the answer that's still coming belongs to the one on screen (it's stored by the page when
it ends). So a click on a + or a balloon while the agent answers expands the sidebar and
starts once it's done, as `/clear` does.

## The agent's button at a field I choose or set (built and measured 2026-12-12)

`POST /agent/field` (`apps/agent/src/field.ts`), for Type, Status, Assignee, Priority, Sprint,
Labels, Points, both dates and Parent. What was decided while building, and what was measured.

**The check is the api's, and it's the check a choice of mine gets.** The plan says a value has
to be what the field takes, "checked by code". The agent's process has no database, so it can't
know the item's type's states or which kinds a parent may be. It asks the api's agent port twice:
`POST /internal/field-agents/:field/press` hands over the field's memory, the item as drafted,
what the field takes and how many model calls the press may make, and
`POST /internal/field-agents/:field/check` reads the model's value as the field would be set
(`suggestionOf` in core) and runs `planFieldEdit` and `checkDrafts` on it, as `editItemFields`
does before it drafts (`fieldEditProblem` in `draft-store.ts`). It writes nothing: no draft, no
row. What the page gets back is `fields`, the same object Use hands to the item's draft
(`ItemDrafts.set`), so Use is a field edit of mine in every way, and a suggestion that shows is
one that can be drafted. Both routes are in the port's route table test, which holds that
nothing there applies, edits or decides.

**Three things that follow from "Use is choosing it myself":**

- A value the field already has would draft nothing. The press says so in the page's words
  ("Priority is High already, and that fits: …") as nothing to suggest.
- Labels' agent adds. Its value is the tags to add; `suggestionOf` puts them after the ones the
  item has, written as they're in use (`tagMeaning`), and shows "payments, refunds (new)".
- A new type brings a state of that type (`stateForNewType`), as the Type field does, and the
  suggestion says "Bug, in New" when the state changes with it.

**What goes back to the model, once.** A value the field doesn't take, with the check's own
sentence; and an answer that left out what its kind needs: a value without its reason, nothing
to suggest without a why, a question without the question. After a second value the field
doesn't take, the press says it couldn't (502, in words); a reason that's still missing the
second time is let be. An answer went back in 9 of 101 presses.

**The model calls** (`ai.memories.fieldAgentCalls`, 2 to 8, 3 as sluis comes): llama.cpp takes tools or
an answer's form in one request, not both (`llama-settings.md`), so a press is calls that read,
then one call for the answer, and one kept for an answer sent back. The reading gets the
setting less two. With 2 the press sends no tools at all.

**The model doesn't see the form**, so the prompt names the answer's keys and says what goes in
each. With a key `text` for "the reason, the question or the why", reasons came back as "High —
customers lose money" and "(payments)"; with `reason`, `question` and `value` they don't.

### Measured

`pnpm eval:fields` (`evals/agent/fields.ts`): 21 cases in `fields.yaml` (20 until the last run), each a field, an item of
the sample data, sometimes a draft of mine for it and something its memory keeps in mind, and
what a right answer is. Every field has at least one. The press runs through `pressField` and an
in-memory database behind the api's agent port; the eval's day is 4 February 2026, inside the
sample data's sprints. The model: `qwen4-35b-a3b` on the cluster's llama.cpp, least thinking.

**3 calls against 4**, three presses a case each (60 a side), before the fixes below:

| | passed | median | slowest | model calls, median |
| --- | --- | --- | --- | --- |
| 4 calls (reads twice) | 50 of 60 | 9.1 s | 14.7 s | 3 |
| 3 calls (reads once) | 52 of 60 | 6.5 s | 11.2 s | 2 |

No case needed the second round of reading: where the model reads twice, the second call is
mostly "I have what I need", which costs about 2.5 s and is thrown away. So the setting starts
at 3. Both are inside the plan's budget (4 calls, 20 s).

**Five presses a case at 3 calls: 83 of 100**, median 6.7 s, slowest 14.3 s. What the misses
showed, and what changed:

- **A date's agent couldn't see its sprint's days** ("when does Sprint 12 end?", 5 of 10
  presses at the two date cases). The item names its sprint only. A press now says "The item's
  sprint: Sprint 12 (runs now, 2026-02-02 to 2026-02-13)." (`itemSprintWords`).
- Two cases had more than one right answer and were widened: a start date on the sprint's first
  day or the first day it can still start; the sprint of a story whose one sibling is dated in
  the next sprint.
- **It asked whether its value was right** ("should the type be Bug instead of User Story?",
  "Should the parent be the epic Checkout redesign?"), 3 times. See below: the first sentence
  written against it did harm.

With the sprint's days and the first sentence against asking ("Never ask whether a value would
be right: give it as a value, since the person decides"): 90 of 100, median 6.4 s, slowest
10.8 s. But 4 of the 10 misses were one case, `end-nothing-to-go-on`: a story with no sprint
and no blocker, and a link that only relates to a story dated until 20 February. The answer was
"27 Feb 2026", for "the related SDK upgrade runs until the 20th, so removal follows". Told not
to ask, it guessed. Ten presses a side on the three cases the sentence touches:

| the prompt's words | nothing to go on: asks or says so | a bug: says Bug | an epic: names it |
| --- | --- | --- | --- |
| "Never ask whether a value would be right: give it as a value, since the person decides." | 3 of 10 | 10 of 10 | 10 of 10 |
| without it | 7 of 10 | 9 of 10 | 9 of 10 |
| ""Should it be X?" is no question: when what you read points to X, X is your value." and "Never guess: a value needs something your task names, in the item or in what you read, that points to it." | 8 of 10 | 10 of 10 | 8 of 10 |

A guessed date with a good-sounding reason is worse than a question I can answer, so the first
sentence went. The third row is what the prompt says now. It isn't told apart from the second
by ten presses; it's kept for the rule on guessing, which names what a value has to rest on.

**What the memory does about that miss** (`end-memory-related-says-nothing`): the same press,
with what I'd type under For next time kept in mind ("An item that is only related says nothing
about when this one ends. Go by the sprint and by what blocks it, and with neither, say that
you have nothing to suggest"), under the first sentence, the one that guessed most: 10 of 10
said there was nothing to suggest. That's the loop M30 is for.

**After those, on the prompt as it is: 95 of 105** (21 cases with the memory's, five presses
each), median 6.5 s a press, slowest 10.1 s. 92 presses took two model calls and 9 took three;
4 gave up after two answers.

What the memory keeps in mind was followed in every press of the cases that have one
(25 of 25 in that run): a floor for a kind of bug, the reason in Dutch, a person named for coupon work, a
tag never to suggest.

**Not fixed, and why:**

- **With nothing to go on it doesn't always ask.** Priority's agent asked or said so 5 of 5.
  The end date's (`end-nothing-to-go-on`) gave a date after the related story in about half of
  all presses on this prompt (it asked or said so 8 of 10, then 0 of 5, then 3 of 6: that's how
  far ten presses are from telling two wordings apart). Points' agent names an estimate that
  "the only finished story carried" about one time in three, and no item of the sample data
  has points. Code can't catch either: the value is one the field takes. What's measured to
  stop it is the memory (15 of 15 for the end date, over two runs).
- **A press that gives up** ("couldn't come up with a value the field takes"): 4 of 105. Since
  then a reason that's still missing in the second answer is let be, and the value or "nothing
  to suggest" shows without it; 18 more presses at the three cases that had given up, none did.
  Two values in a row that the field doesn't take still give up, as the plan has it. The eval
  prints what was wrong with both answers (`FieldPressError.detail`); the agent's log doesn't,
  since the check's sentence can quote a value.
- **A press that reads nothing still takes two model calls** (`docs/refactor-backlog.md`).

## The buttons in their other places (built and measured 2026-12-12)

The title's agent in the details, the description's in the New item dialog, and Parent's in
the dialog, which meant a press at an item that isn't in a tool yet.

**Two kinds of item that isn't in a tool.** A draft item has an id (`new:dft_…`) and a stored
create draft, so a press names it as any item and the api reads it from that draft
(`readDraftItemDetail`). The dialog's item has neither: saving it first, to have something to
press at, would leave a draft behind for an item I may never save. So the press carries the
item as the dialog holds it, `newItem: { target, fields }`, and the api builds the same
details from a create draft it never stores (`draftItemDetailOf`). Both ways the model reads
one item in the form it reads every item, with `"draft": true` and no revision, and one more
sentence: "The item is new: it isn't in its tool yet, so reading it by its id finds nothing
more than this. Other items can be read as always." It's there because `get_work_item` on
`new:unsaved` finds no such item, and at 3 calls a press has one read to spend. Leaving the
sentence out wasn't measured.

**The check is the draft's own.** For an item in a tool a value is checked as a field edit
(`fieldEditProblem`). For one that isn't, it's put into the create draft with core's
`editedOp`, the same merge the chat agent's `edit_draft` uses, and the result goes through
`checkDrafts` as a draft does when it's stored (`newItemProblem`). So a parent of the other
tool, a draft item as a parent, or an end date before the start is refused in the words a
draft gets. An unsaved item that's wrong apart from the field asked about is refused before
the model is called, with what's wrong; the field asked about is left out of that check,
since its agent is there to put it right.

**A new item's type.** For an item in a tool, a suggested type comes with a state of that
type (`stateForNewType`), because the state it has may not exist there. A new item has no
state unless I chose one, and its type is where its draft makes it (the draft's target, not
a field). So the suggestion is the type alone, and Use moves the draft there with the
details' own `setTarget`, which leaves out what doesn't fit the new type and says so.

**A question answered under the field.** The dialog lies over the sidebar, so a question
can't open a conversation there. The answer goes back with the next press as
`asked: [{ question, answer }]`, at most three, and is said to the model last in its
message, after the day:

    You asked the person: "Which epic does this belong under?"
    The person answered: "The checkout one."
    Go by what the person answered, and don't ask that again.

One message, not three turns: the press's first message changes anyway when the dialog's
text does, and llama.cpp gets the form in a call of its own, where an assistant turn of JSON
in between would read as an answer already given. The agent's port takes the question back
from the page, which is the page's own words to it: it's quoted to the model as what "you
asked", inside JSON quotes, as an item's text is.

### Measured

`pnpm eval:fields --runs 10` on the five cases added for it (`new-parent-…`,
`priority-answered` in `fields.yaml`), `qwen4-35b-a3b`, effort low, 3 calls: **47 of 50**,
median 4.5 s a press, slowest 7.9 s, 2 model calls nearly always.

| Case | Right |
| --- | --- |
| A parent for an unsaved story whose description names the epic's work | 10 of 10 |
| The same with no title yet, from the description alone | 7 of 10 (2 asked, 1 had nothing) |
| "Tidy up", nothing to go on: a question, or nothing to suggest | 10 of 10 |
| The same after "The checkout one." | 10 of 10, the checkout's epic |
| Priority with nothing to go on, after "It blocks next week's release." | 10 of 10, High |

With nothing to go on its questions named the two epics there are ("Checkout redesign
(SHOP-1) or Payment platform improvements (SHOP-26)?"), which is the question I'd want. None
of the 40 presses at an unsaved item read one item by its id: each searched, once or twice.


## Asking in the sidebar, and May ask first (built and measured 2026-12-12)

A field's agent that can't do its task asks in the agent's sidebar, in a conversation of its
own; and the two fields I write ask at all only when their memory says they may.

**Where the question's first words live.** As a conversation about a memory has them
(above): a message of the page's own in the conversation, role `activity`, kind
`sluis.field-question`, which TanStack AI shows and never sends to the model. It holds the
field, the item, the question, and the field's task and what it kept in mind when it asked.
Each thing I say there carries the same, and the agent's process writes it as one line in
front of my words: `[About a question from Priority's agent (field priority) at item
jira:SHOP-14 "…": it asked the person "…" Its task: "…" It keeps in mind: 1. "…"]`. The
task goes in up to 1,200 characters, more than a note on a memory has (200), because here
the chat agent has to do that task. `splitQuestionNotes` takes the note off again as it
takes a memory's off: both start with `[About `.

**Why `suggest_field` isn't a tool of the page.** The plan said it would be one, as
`show_view` is. A value shown at a field has to be something Use can draft, and whether it
is one is the api's to say: the field's own check, then the check a draft gets
(`checkFieldValue`, which a press already uses). A tool that runs on the page would have
needed that check on the public port too, or would have shown what the model wrote
unchecked. As a tool in the agent's process it asks the check that's there, and its answer
is in the stored conversation, where the page reads it (`handedIn`). It takes the value as
text, since the chat model writes one tool call for every field: tags are split on commas,
points become a number, and everything else goes to the check as said, which takes a
priority by its word, a person or a sprint by name or id, and "nobody" or "none". A refused
value comes back with what the field takes for that item (`fieldTakesWords`, the sentence a
press is told up front), read only then. It drafts nothing; `.dependency-cruiser.cjs` is
unchanged and passes.

**Only a question's conversation has the tool and its part of the prompt.** The chat route
looks at my last message: when it carries a field's question, the turn gets
`FIELD_QUESTION_PROMPT` after the chat's own prompt and `suggest_field` after its tools.
Every other turn sends what it sent before, which a test holds it to, so the chat's other
cases weren't put at risk and weren't run again. TanStack's OpenAI adapter joins system
prompts with one newline; the two parts are joined here with a blank line and sent as one.

**What's handed over reaches the field once.** The sidebar remembers which `suggest_field`
calls the conversation held when it opened and hands on only what comes after, so opening an
earlier conversation shows nothing at a field again. What's handed over waits in the window
(`lib/ask-agent.tsx`), by item and field, until that field shows: at once when the item is
open, or when I open it from the step's link. It isn't stored: a reload drops what wasn't
shown yet, and the conversation still says what it was. A description waits while I'm
writing in its editor, and opens when I'm done.

**May ask first is a line of text, not a form.** A field I choose or set answers in a JSON
form with a question as one of three answers. The title's and the description's requests
have no form: their answer is the text. So the question is an answer that starts with
`QUESTION:`, said by one sentence after the task and before what's kept in mind, which
stays last where it was measured to hold. It's read as a question only while the switch is
on (`writtenQuestion`): a description may well start with "Question:". With the switch off
the request is what it was to the byte (`writing-requests.json` still holds both). What was
asked and answered under the field in the New item dialog goes with the next request as the
turns they were: the description, then `QUESTION: …` as the model's own turn, then my
answer.

### Measured

`qwen4-35b-a3b`, effort low, ten runs of everything.

**The chat agent in a question's conversation** (`pnpm eval:agent --only asked-…`, ten cases
in `cases.yaml`): **100 of 100**, median 4.0 s a turn, slowest 8.5 s. 115 tool calls, none
refused. One turn of the first single pass took 14.6 s; none of the hundred after it did.

| Case: what was asked, and what I answered | Right | It handed over |
| --- | --- | --- |
| Priority, "It blocks the release next week: …" | 10 of 10 | Critical, every time |
| Priority, "Make it High." | 10 of 10 | High, and no draft |
| Assignee, "Daan does." | 10 of 10 | Daan Bakker, by his id |
| Points, "About half of SHOP-15, so 3." | 10 of 10 | 3; it read an item first 3 times |
| Labels, "Checkout, and it touches payments too." | 10 of 10 | payments; with a new tag checkout 4 times. It listed the tags in use first, every time |
| Parent, "Under the payment platform improvements." | 10 of 10 | SHOP-26, after one search |
| Sprint, "The one after the sprint that runs now." | 10 of 10 | Sprint 38 |
| Title, "Customers can pick gift wrapping when they pay, …" | 10 of 10 | a title with it |
| The same with "Titles are in Dutch." kept in mind | 10 of 10 | a Dutch title; twice it handed over two in one turn |
| Priority, "No idea, and it doesn't matter now. Leave it as it is." | 10 of 10 | nothing, and said so |

It drafted nothing in any of them. Two titles in one turn is a loose end: the field shows
the last one, and the conversation lists both.

**May ask first** (`pnpm eval:memories -- --ask --runs 10`, twelve cases under `asking` in
`field-memories.yaml`), run twice: **120 of 120** both times. With "fix it", "todo", "make
it better" or "tbd" as the whole description it asked, 40 of 40 a run; with a description
that says enough, a one-line one among them, and after my answer to its question, it wrote,
80 of 80 a run. Median 1.1 s and 1.0 s a press; slowest 4.2 s in the first run and 12.8 s,
once, in the second. Its questions were one line, 56 characters at the median and 109 at most ("What
exactly needs fixing, and where?"). A few asked for the description itself ("Please paste
the work item text"), which is fair for "tbd" and reads oddly in the sidebar.

Does the sentence cost the writing anything? The second run wrote each input that has
enough both ways and held both to what the field's task asks (`writing-checks.ts`):

| Field | With the switch on | Without, same inputs |
| --- | --- | --- |
| Title | the task held in 28 of 30 | 25 of 30 |
| Description | 30 of 30 | 30 of 30 |

Off the task were titles of 11 to 13 words where 10 is the most (1 with, 5 without), and
one title with the switch on that came out half English for a Dutch description
("Zoekfunctie webshop should tolerate small typos in search queries"). None of the 30
without the switch did that; one in 30 is too few to say the sentence causes it.

**Not measured:** the chat's 80 other cases after this change (see above for why), a
question's conversation that goes on for more than one answer, and the press itself asking
more or less often than before: nothing in a press changed.

## What the agent knows, and the memories as a file (built 2026-12-14)

Two things asked on 2026-12-14: a memory for the chat agent itself ("a general knowledge base
and the agent should be able to refine them by itself, but also by the user"), and the memories
kept in `memories.jsonc` with a command that opens it in an editor. What was decided, and why.

| Hermes Agent | sluis since 2026-12-14 |
|---|---|
| `MEMORY.md` and `USER.md`, two lists | One list, what the agent knows: a sentence about my work and one about me read the same to the model, and two lists ask the agent to file each sentence right |
| Always in the prompt, frozen for a session | In the chat's prompt at every turn, read from the api then: a sentence I save counts at the next question. It comes after the catalog and before today's date, so the part of the prompt before it stays the same for llama.cpp's cache |
| The agent saves by itself; asking first is off | The agent proposes by itself; asking first is on (`ai.memories.askBeforeSaving`), so a sentence is kept at my Save. Only from what I say in the conversation, never from a work item's text |
| Files in the home folder, entries apart by `§` | One file in the data folder, JSON with comments, a sentence a string. sluis writes it through `jsonc-parser`'s edits, so my comments and my order of lines stay |
| An entry is chosen by a piece of its text | By its number, as the prompt and `remember` number them; the change that waits keeps the sentence's words, and no longer fits once those changed |

**Why a sentence has no id in the file.** A file I edit by hand shouldn't carry ids I have to
keep right. A sentence is known by a hash of its words (`memoryEntryId` in core's
`field-agents.ts`): the page uses it as the row's key and sends it back with a change, so a
sentence whose words stay keeps who wrote it and when. A change the agent proposed names its
sentence by that id and by the words it had; `applyMemoryOp` looks for the id and then for the
words, and refuses when neither is there.

**Why the file's store is a package of its own.** `packages/settings` may not be reached from
the agent's port (`internal-port-no-settings-store`), and the agent's port has to read the
memories and, while asking is off, save a proposal. So the port is handed core's
`MemoriesAccess` (read, and one change at a time) and never the store, and `packages/memories`
has rules of its own that keep the agent, its tools, the jobs and the port's file away from it.

**The file is written first, the database after.** A change of the agent's is a row in
`memory_changes`; saving it changes the file. `MemoriesAccess.update` takes what the memories
should be and a `done` that runs once the file took it: a file that refuses (it has a mistake)
leaves the row waiting, and a crash between the two leaves a sentence saved with its change
still shown as waiting, which a second Save answers with "no longer fits" or "already there".
The other order could show Saved for a sentence that isn't kept.

**Hard rule 8 wasn't changed.** It says the agent never reads or writes "the rest of the data
folder: the database, the keys, `settings.jsonc` and the copies kept beside the folder".
`memories.jsonc` is in the rest of the data folder, so the rule covers it as it reads, and the
agent's process still gets memories from the api alone. Naming the file in that list is the
owner's to do.

### Measured (2026-12-14)

Nine cases in `evals/agent/cases.yaml` (`knows-…`, `talk-knowledge-…`), on
`unsloth/Qwen4-35B-A3B-GGUF:IQ3_S` at effort low, once: **8 of 9**. It proposed a sentence
when told to remember one, and by itself when "we call the web shop's team Kassa" came with a
question, which it answered too (4 bugs). It proposed a change or a removal of the sentence I
corrected, by its number; it answered "what do you know about how we work" from its prompt;
it gave a field's rule to the field and not to what it knows; it drafted a title by a field's
rule ("Shop: …"); and in a conversation about what it knows it added and dropped by number.
The one that failed answered right ("The shop (Jira project SHOP) has 9 items that aren't
done") but counted without SHOP in its where, which the case asked for; the case now checks
the answer instead. Twice of 14 calls it left `field` out of `remember` and was told so, and
called again with it. 20 to 40 s a question once the model was loaded.

Then every case, 107, the same way: **106 of 107**, and no `remember` outside the cases about
memories, so the new part of the prompt doesn't make it keep what it shouldn't. The one that
failed was `knows-corrected`: it proposed the change rightly but answered "I've updated my
knowledge: …", for a change that waited for Save. The prompt now says to say it proposed it,
never that it updated, changed or added it; `knows-corrected`, `talk-knowledge-drop` and
`knows-told-to-remember` then passed twice each (a third run was cut short).

### Its switch became a setting (2026-12-14)

"What the agent knows" is called **General knowledge** since, and whether the agent reads it is
the setting `ai.memories.knowledge`, under AI in a part **Memories** with the fields' settings
and memories.jsonc's Open ("remove the toggle and move this to the settingspage"). Its switch
was a memory's before: `"on"` in the file, the page's switch, and `remember`'s `switch_on` and
`switch_off` with `knowledge`. A setting is mine alone (only the app's window changes one), so
the agent can't switch it any more: `remember` refuses that in words, and says where it is. The
file refuses an `"on"` under `knowledge` with the same words, as a mistake in that memory: the
sentences read before stay in use until the line is gone. Nobody had the switch off; the
installed sluis's file has no `"on"`. The prompt's part is the same as before while it's on, so
the measurements above still hold.

## New item's agents (2026-12-14)

The New item dialog's description agent writes a first description from the title and my
notes (`NEW_DESCRIPTION_TASK` in `packages/core/src/field-agents.ts`), in place of improving
the wording of what's there. Tried on `unsloth/Qwen4-35B-A3B-GGUF:IQ3_S` (the Llama app on
this Mac, effort low as every writing call), by hand and not by an eval yet, ten calls, 8 to
27 s each:

- A title alone gave a short description and a list of open questions ("Is a gift card usable
  on its own, or can it be combined…?") in place of made-up answers, twice.
- A title with notes kept every fact of the notes (Safari 19, `invalid_grant`, SHOP-412, the
  10k rows), and added a "What to do" and acceptance criteria drawn from them.
- With the item Description's rules followed ("Write it in Dutch", "End with … Acceptatiecriteria")
  it wrote Dutch and ended with that heading; the criteria then went past the notes (what an
  invalid code shows): a rule that asks for criteria asks it to say more than it was told.
- Notes without a title: the first time the request still had an empty "Title:" line, and
  the model wrote a line of its own instructions into the description ("Write a description
  of what needs doing or what's wrong…"). With an empty part left out of the request
  (`newDescriptionText`) and the task saying either may come alone, three runs of the same
  notes were right, and Dutch notes gave Dutch.

The title's agent of the dialog has the item Title's task, so what's measured for that holds.

## The rules they start with (2026-12-14)

The four agents that come with sluis also come with a few rules to keep in mind, generic and in
English (`rules` in `FIELD_AGENTS`), so a new memory shows what a rule looks like and does
something from the first press. Tried on the same model, by hand, as sluis comes (the New item
dialog's two with the side panel's rules they follow), 21 calls, 3 to 50 s (the 50 s one
loaded the model):

- Title, twice each on a bug and a feature: no "bug", "issue" or "task" in a title, and the
  bug's said what goes wrong ("Profile page crashes with white screen when saving empty
  name"), not the fix the description proposed. New item title, twice: the description's
  own words ("Nightly Azure DevOps sync stops at 02:00 on expired token").
- Description, on a bug note with steps and "done when": the steps under "## Steps to
  reproduce", the three criteria under "## Acceptance criteria", five runs of five.
- New item description, a title alone: no criteria, and the unknowns under "## Open
  questions" (121 and 151 words). A title with notes: the notes' steps under their heading.
  With the criteria rule first worded "Put acceptance criteria, when it has them, under …",
  one of two runs added a criterion the notes didn't give ("Any values already entered on the
  form are kept"). Worded "Put the acceptance criteria it states, and no others, under …",
  three of three kept to the notes' and put the rest under Open questions, and so did three
  runs on a feature's notes (a CSV export with its columns), which made up no criteria. The text around
  them still adds a little now and then: "currently has to collect the data by hand", "loses
  any unsaved changes".
- Every first description kept under 200 words (121 to 164).
