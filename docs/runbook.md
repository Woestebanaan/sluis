# Runbook

What to do when the desktop app needs looking after (PLAN.md milestone 8, and section 16 for how
it's put together). Tokens never go in chat, a commit or a log: paste them into Settings.

## Where things are

| | `pnpm dev` | `pnpm desktop` | The Mac's app |
|---|---|---|---|
| The data folder | `.sluis-dev` in the repository | `~/.local/share/sluis` | `~/Library/Containers/cloud.smeding.sluis/Data/Library/Application Support/cloud.smeding.sluis/data` |
| The log | the terminal | the terminal | `backend.log`, beside the data folder |

`SLUIS_DATA_DIR` names another data folder for the first two. In the folder: `db/`, the database;
`settings.key`, which seals the read tokens and the models' keys; `write.key`, which seals the
write tokens; `version.json`, the version of sluis that last opened it; and a lock while sluis
has it open. Beside the folder, after a version changed its database: the copy from before, named
after the folder and that version (`data-before-0.57.0`; `sluis-before-0.57.0` for
`pnpm desktop`, `.sluis-dev-before-0.57.0` for `pnpm dev`). One process has a folder at a time: the tools
beside `pnpm dev` (`pnpm sync:check`, `pnpm sync:verify`, `pnpm fixtures:record`,
`pnpm eval:duplicates`) say "sluis is already running on" it until you stop that one.

## Read the log

`LOG_FORMAT=json` makes each line one JSON object (`time`, `level`, `msg`, and the trace's ids when
there is one); `text` makes it plain text. In the Mac's app, when the backend can't start, the window shows the
log's last lines; the whole of it is in `backend.log`, which starts again at each start.

- A sync that failed: **Settings**, **Background jobs** shows each job's last run and why it
  failed, and the log has the whole error. `curl http://localhost:5173/api/meta` (with `pnpm dev`
  running) has `lastError` per project.
- The agent's lines are in the same log: the backend starts it and passes its output on.
- Traces and metrics leave the machine only when `OTEL_EXPORTER_OTLP_ENDPOINT` names a collector
  (`docs/notes/observability.md`).

## Rotate a token

Your tools' tokens and the models' keys live in the database, sealed with the keys in the data
folder. You change them on the Settings page. Nothing restarts.

1. Make the new token the way the README describes (Jira: step 3 or 11; Azure DevOps: step 4 or
   11). Keep the old one until step 4.
2. Open **Settings** (the gear at the bottom of the menu), then **Connections** (or **AI**, for a
   model's key). Paste the new token into the same field, set the new **Runs out on** day, and
   select **Save**. A saved token is never shown again, so the field is empty: typing in it
   replaces the old one.
3. Check it:
   - a read token: the block's badge says Connected or Read-only, and **Background jobs** shows the
     next poll without a failure;
   - a write token: the banner is gone, and a small edit from the app reaches the tool;
   - the chat model's key: the chat answers a question;
   - the embeddings model's key: **Background jobs** shows the embeddings job without a failure
     after the next sync.
4. Revoke the old token in Jira or Azure DevOps.

The agent's token on the internal port needs nothing: the backend makes a new one at each start.

## The keys are lost or changed

`settings.key` and `write.key` seal the saved tokens. If either is lost or changed, nothing is lost
but the saved tokens that key sealed: the app says a token "was sealed with another key". Work
items, drafts and the history of applied changes aren't touched.

1. If you still have the old file, stop sluis, put it back, and start sluis again: everything works
   again.
2. If not, either stop sluis and remove the file, and sluis makes a new one at its next start; or
   use **Settings**, **Reset**, **New keys**, which takes Connections and AI along, since new keys
   can't open what the old ones sealed.
3. Open **Settings** and save each read token, write token and model key again.

A copy of the data folder holds the keys with the tokens they sealed, so keep it as safe as the
tokens themselves.

## Read everything again

The synced items (work items, links, history, boards, sprints, types, places) are rebuilt from the
tools by the full sync. Drafts, applied changes, links kept only in sluis and duplicate decisions
exist only here and aren't touched by it.

- To read everything again now, as the night's sync does (02:00 in this machine's time zone unless
  Settings says otherwise): **Settings**, **Background jobs**, **Run now** beside the full sync. It
  marks items it no longer finds as removed, and places, embeddings and the drafts' reconcile
  follow it.
- To compare the result with the tools, stop sluis and run `pnpm sync:verify` (`pnpm dev`'s
  folder) or `pnpm --filter @planner/desktop verify` (`pnpm desktop`'s, or `SLUIS_DATA_DIR`'s).
- If what was read is wrong and has to go (for example after a mapping change that changes ids):
  **Settings**, **Reset**, **Work items**. sluis starts again without them, and reads them again
  while a tool is connected.

## Reset

**Settings**, **Reset** clears what sluis keeps on this computer, the parts you pick or all of it,
and sluis starts again without them. Nothing in Jira or Azure DevOps changes. Each reset asks
first, with the word typed, since nothing of it comes back.

| Part | What goes |
|---|---|
| Connections | Jira and Azure DevOps, their tokens, who you are in each, and the mapping |
| AI | Whether AI is on, the chat and embeddings models with their keys, and whether duplicate detection runs |
| Work items | Everything read from your tools; read again when sluis starts, while a tool is connected |
| Drafts and changes | Drafts that wait, the files waiting to go with them, the history of applied changes, and links kept only in sluis |
| Duplicates | The pairs found, the judge's verdicts and your decisions |
| Chats | Your conversations with the agent |
| Background jobs | Their times, back to the usual ones, and how their runs went |
| New keys | New `settings.key` and `write.key`; takes Connections and AI along, and the copy kept before the last update, which holds the old keys |

All of it is the folder as on the first start, without the copy beside it. With sluis stopped, removing the data folder does
the same.

## Back up and restore

There's no automatic backup yet (PLAN.md M27, "After M27"). The database's writes aren't flushed
to disk one by one, so copy the folder only while sluis is stopped:

1. Quit the app, or stop `pnpm desktop` with Ctrl+C: it finishes running jobs and closes the
   database.
2. Copy the whole data folder (the table above) somewhere safe.

To restore, stop sluis, put the copy in the data folder's place, and start sluis again. The next
poll catches up on what changed in the tools since the copy; drafts and decisions made since are
gone.

## After an update

A new version of sluis that changes the database (a migration, which has no way back) copies the
data folder first, beside it, with the database closed: `data-before-0.57.0` for 0.57.0. The log
says so ("Keeping a copy of the folder first", then where it is and how long it took). Only the
last copy is kept, and it holds the keys with the tokens, so a factory reset and **New keys**
remove it too. A version that changes nothing in the database copies nothing.

**Go back to the version before.** An older sluis won't open a database a newer one changed: it
stops at once and says "was last opened by sluis 0.57.0, which changed its database in a way this
sluis (0.56.0) doesn't know" (in the app's window, with the log's last lines). Either install
0.57.0 or newer again, or put the copy back:

1. Quit sluis.
2. Rename the data folder (`data` to `data-newer`, say), and the copy to the data folder's name
   (`data-before-0.57.0` to `data`).
3. Start the older sluis. Drafts, decisions and chats from after the update are gone; the next
   poll catches up on the tools. Remove `data-newer` once you're sure.

An older version that knows every migration the database ran opens it without any of this: going
back across a release that changed nothing in the database just works.

**"Couldn't keep a copy … so nothing in it was changed".** The copy needs as much room as the data
folder takes, beside it. Make room, or check that sluis may write in the folder that holds the
data folder, and start sluis again. Nothing was migrated, so the version before still opens it.

## No notification shows

sluis shows them only while it runs, through the system's own notifications (PLAN.md M27, step 8).
Go through it in this order:

1. **Settings**, **Notifications**: is the kind on? Press **Send a test**. A test shows whatever
   the kinds are.
2. **Settings**, **Background jobs**, **Notifications**, its last run: "Showed one (test)" means
   sluis handed it to the system; "a kind that's off" means step 1; no run at all means the job
   queue didn't take it (Send a test says why).
3. It was handed over, and still nothing shows: that's the system's settings. On a Mac, System
   Settings, Notifications, sluis (the first one may have asked whether sluis may). On Windows,
   Settings, System, Notifications, sluis; and only an installed sluis gets them, since the Start
   menu's shortcut is what Windows knows it by. On Linux, the desktop's notification settings,
   and a notification service must run (GNOME, KDE and most others have one).

A second notification about the same item doesn't replace the first, and on Windows a click from
the Action Center only opens sluis, not the item: what Tauri's plugin can do on a desktop
(`docs/notes/notifications.md`, "The system's own").

## Check that the agent is shut in

The agent drafts and never writes. It holds no Jira or Azure DevOps token and no key, and reaches
the api only through the internal port, which reads and drafts.

1. **What it may do is read and draft.** `apps/api/src/internal.test.ts` lists the internal port's
   routes and fails on anything that applies, edits, decides or syncs, and `pnpm lint` fails if the
   agent or its tools import the database, the connectors or a writer, or if the backend imports
   the agent's code (`.dependency-cruiser.cjs`). Both run in CI.
2. **What it's given.** `apps/desktop/src/agent-process.ts` starts it with `PATH`, `HOME` and what
   logging needs, plus the internal port's address and the token made at that start; nothing else
   of the backend's environment. `apps/desktop/src/desktop.test.ts` holds that no job can open a
   write token, and that every route answers 401 without the run's key.
3. **What it isn't kept from.** It runs as you, so nothing on the machine stops its process from
   reading the data folder or opening a connection: what keeps it out is its code, which steps 1
   and 2 hold (`docs/notes/desktop.md`, "The agent as a second process"). The cluster's
   NetworkPolicies, which also blocked it from the network, went with the cluster in M27.
