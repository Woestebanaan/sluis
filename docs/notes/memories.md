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
  metadata, which the agent's process writes in front of the question (`screen.ts`,
  `withScreenNotes`). So the chat agent knows which field's memory it's talking about and what
  it holds, without a tool call.
