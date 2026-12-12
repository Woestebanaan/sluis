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

| Hermes Agent | sluis (M30) |
|---|---|
| Two memories for everything | A memory a task: `description` and `title` for the two writing buttons, `duplicates` for the judge, `chat` and `me` for the panel |
| Small and of a fixed size, always in the prompt | The same: 500 to 2,000 characters each |
| Frozen for a session | Read each time its task runs; a button is one call, and a change in the panel costs the cached start once |
| One tool: add, patch, remove | `remember`: show, add, change, remove, with the memory's name as its target |
| The agent keeps its memory up itself | The same: it adds and changes entries and tidies a full memory |
| A full memory refuses, nothing is dropped | The same |
| Saves by itself; asking first is a setting that's off | Asking first is a setting that's on; a work item's text is other people's |
| Entries scanned for patterns | An entry's size, no characters that don't show, nothing that reads like a token. The click is what's relied on while asking is on |
| Files in the home folder | Files in `memories/` in the data folder, which asks for a few words in hard rule 8 |
| Session search, scheduled jobs, outside services | Not in M30 |

Why a memory a task: the two writing buttons are each one model call without tools
(`apps/agent/src/writing.ts`), so nothing can decide to load anything there. What's always in
the prompt is the only thing that reaches them, and a memory of the chat's size would be
mostly about something else.

## On the Settings page (studied 2026-12-12)

Asked after the milestone was first written: how memories fit the Settings page. Two answers
were written that day.

**The first: a memory as a setting**, a line of `settings.jsonc` with a row on the page. The
page's own parts would carry all of it: a list is written over lines of its own
(`packages/settings/src/file.ts`); the jobs and the agent are handed the settings to read; a
page other than Settings already reads and changes a setting (`useSetting`,
`useChangeSettings`); a row has a control of its own, an address and the gear; and
`restricted` holds a line changed outside the window. The agent would only propose, and the
window would save. No hard rule would change.

**Decided against it the same day**: "memories should be separated from the settings because
the settings should be off limits for the agent. But the memories could be improved by the
agent itself". A setting only the window writes can't be improved by the agent itself, and a
memory the agent improves doesn't belong in the file it must never touch.

**The second, which M30 has: apart from the settings, as Secrets and Skills are.** What the
page gives for that:

- **A section under the menu's line** is where what isn't a setting goes
  (`SETTINGS_SECTIONS` without `LIST_SECTIONS`, `apps/web/src/lib/settings-sections.ts`), each
  showing on its own. Memories is the third, after Secrets and Skills.
- **Its data comes from routes of its own**, as Secrets' does: `apps/api/src/secrets-routes.ts`
  on the public port, `useSecrets` in the page. The buttons' own lists use the same routes.
- **A mark in the menu** for what wants looking at, as `secretsToMind` gives Secrets
  (`lib/secret-rows.ts`): here, what the agent saved since I looked.
- **The three switches are settings**, rows under AI made from the list: `ai.memories.enabled`,
  `ai.memories.off`, and `ai.memories.askBeforeSaving`, which is `restricted`, so a line that
  lets the agent save by itself, written outside the window, waits for my yes.
- **Open** for a memory's file goes the way Open settings.jsonc does
  (`apps/desktop/src/open-file.ts`), by a name from the list, never a path from the request.
- **Who reads a memory**: the agent asks the internal port before each answer and each
  button's call (`deps.model()` in `apps/agent/src/app.ts`), and a memory's text can come with
  that; the jobs are handed what they read (`WorkerSettings`, `apps/worker/src/live.ts`), and
  the judge's memory is handed the same way. Neither gets the store that writes.

What it costs against the first: a store, routes and a folder of its own, a row in the
database for who wrote what, and the words in rule 8; and a memory changed outside sluis
isn't held the way a restricted setting is, only marked.
