# Memories: what Hermes Agent does, and what sluis takes from it

Read on 2026-12-12 for `PLAN.md` M30 ("make another milestone for memories (similar to
hermes-agent)"). Hermes Agent is Nous Research's agent (`NousResearch/hermes-agent` on GitHub,
"The agent that grows with you"). Its documentation moved: `hermes-agent.nousresearch.com`
answers with a redirect to `hermesagent.com`, which the repository names as its homepage.
Nothing of this is built in sluis.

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
