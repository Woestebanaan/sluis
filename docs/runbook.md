# Runbook

What to do when the desktop app needs looking after (PLAN.md milestone 8, and section 16 for how
it's put together). Tokens never go in chat, a commit or a log: paste them into Settings.

## Where things are

| How sluis runs | The data folder | The log |
|---|---|---|
| `pnpm dev` | `.sluis-dev` in the repository | the terminal |
| `pnpm desktop` | `~/.local/share/sluis`, on every system (under `XDG_DATA_HOME` when that's set) | the terminal |
| The Mac's app, as a release has it (the cask's shape) | `~/Library/Application Support/cloud.smeding.sluis/data` | `backend.log`, beside the data folder |
| The Mac's app in the App Store's shape (`pnpm desktop:app`) | `~/Library/Containers/cloud.smeding.sluis/Data/Library/Application Support/cloud.smeding.sluis/data` | `backend.log`, beside the data folder |
| Windows' app | `%APPDATA%\cloud.smeding.sluis\data` | `backend.log`, beside the data folder |
| Linux's app (the `.deb`, the `.rpm` and the AppImage) | `~/.local/share/cloud.smeding.sluis/data` | `backend.log`, beside the data folder |

`SLUIS_DATA_DIR` names another data folder for the first two. In the folder: `db/`, the database;
`settings.jsonc`, every setting that differs from its default (no token is in it), with
`settings.schema.json` beside it for an editor to check it by; `variables.jsonc`, your own variables, with its schema; `settings.key`, which seals the
read tokens and the models' keys; `memories.jsonc` and `skills/`, what the agent knows and the skills; `write.key`, which seals the write tokens; `version.json`, the
version of sluis that last opened it; and a lock while sluis has it open. Beside the folder, after a version changed its database: the copy from before, named
after the folder and that version (`data-before-0.57.0`; `sluis-before-0.57.0` for
`pnpm desktop`, `.sluis-dev-before-0.57.0` for `pnpm dev`). One process has a folder at a time: the tools
beside `pnpm dev` (`pnpm sync:check`, `pnpm sync:verify`, `pnpm fixtures:record`,
`pnpm eval:duplicates`) say "sluis is already running on" it until you stop that one.

## Read the log

`LOG_FORMAT=json` makes each line one JSON object (`time`, `level`, `msg`, and the trace's ids when
there is one); `text` makes it plain text. In the app, when the backend can't start, the window shows the
log's last lines; the whole of it is in `backend.log`, which starts again at each start.

- A sync that failed: **Settings**, **Background jobs** shows each job's last run and why it
  failed, and the log has the whole error. `curl http://localhost:5173/api/meta` (with `pnpm dev`
  running) has `lastError` per project.
- The agent's lines are in the same log: the backend starts it and passes its output on.
- Traces and metrics leave the machine only when `OTEL_EXPORTER_OTLP_ENDPOINT` names a collector
  (`docs/notes/observability.md`).

## Rotate a token

Your tools' tokens and the models' keys live in the database, sealed with the keys in the data
folder, each under a name (`jira.read`, `jira.write`, `azure-devops.read`, `azure-devops.write`,
`github.read`, `chat.key`, `embeddings.key`, or one of your own that a setting names). You change them on the
Settings page. Nothing restarts.

1. Make the new token the way the README describes (Jira: step 3 or 11; Azure DevOps: step 4 or
   11; GitHub: step 21). Keep the old one until step 4.
2. Open **Settings** (the gear at the bottom of the menu), then **Secrets**. Select **Replace**
   beside the token's name, paste the new one, set the day it runs out, and save. A saved token
   is never shown again, so the field is empty: typing in it replaces the old one.
3. Check it:
   - a read token: the block's badge says Connected or Read-only, and **Background jobs** shows the
     next poll without a failure;
   - a write token: the banner is gone, and a small edit from the app reaches the tool;
   - the chat model's key: the chat answers a question;
   - the embeddings model's key: **AI** shows no failure under **Embeddings model**, and **Background jobs** shows the embeddings job without one
     after the next sync.
4. Revoke the old token in Jira, Azure DevOps or GitHub.

The agent's token on the internal port needs nothing: the backend makes a new one at each start.

## The keys are lost or changed

`settings.key` and `write.key` seal the saved tokens. If either is lost or changed, nothing is lost
but the saved tokens that key sealed: the app says a token "was sealed with another key". Work
items, drafts and the history of applied changes aren't touched.

1. If you still have the old file, stop sluis, put it back, and start sluis again: everything works
   again.
2. If not, either stop sluis and remove the file, and sluis makes a new one at its next start; or
   use **Settings**, **About**, **Reset…**, **Secrets**, which removes every saved secret and makes new keys,
   since new keys can't open what the old ones sealed.
3. Open **Settings** and save each read token, write token and model key again.

A copy of the data folder holds the keys with the tokens they sealed, so keep it as safe as the
tokens themselves.

## settings.jsonc

Every setting is a line of `settings.jsonc` in the data folder, and only the lines that aren't
comments are set. Settings writes it; you can change it in an editor too (press ⌘K or Ctrl+K and
type **Open settings.jsonc**), and sluis follows the file while it runs. `settings.schema.json` beside it
names every setting, for an editor's completion and checks.

It's JSON with comments, which is what the `c` in its name says: write `//` and `/* */` where you
like, and sluis leaves every comment where it is when it changes a line. A file sluis makes
(when there's none yet, or none any more after a factory reset) lists every setting as a comment,
with what it does and its default: take the `//` off a line to set it, and Reset setting in the app
puts it back. A file from before 2026-12-12 holds only what was changed and stays that way; to get
the filled-in one, move it aside while sluis is closed and set your lines again in the new one. A `settings.json` from an earlier build is renamed
when sluis next starts.

- **Open settings.jsonc opens the wrong app, or TextEdit.** Few Macs have an app for `.jsonc`.
  sluis then opens the file in the app your Mac opens a `.json` file with, and in the text
  editor when there's none. To choose: select the file in Finder, **File › Get Info**, **Open
  with**, **Change All…**.

- **A line I changed in the file isn't used.** Settings that decide where a token is sent,
  what a change of yours writes, what the agent may do without asking, or what a terminal runs
  and reaches (a tool's address,
  the projects, which secret is a token, the mapping, the models' addresses, whether the agent
  asks before it saves a memory or a skill, which skills are on, the pods of terminals) count only as you said yes to them in the app. Changed
  anywhere else, the line waits, which is no mistake: Settings asks at the top "Use your change to
  settings.jsonc?" and shows what differs. **Use it** makes it count, **Put it back** writes what was in use into the file again. What you said
  yes to is kept in the database, not in the file, so a `settings.jsonc` copied from elsewhere
  asks again.
- **The file has a mistake.** Settings says what and on which line. A file that isn't JSON at
  all counts for nothing until it's fixed: sluis goes by what it read before, or by its defaults
  after a start, and Settings can't save while it lasts. One wrong value only leaves that
  setting at what counts without it.
- **A token in the file.** There is none and sluis refuses one: a setting that needs a token
  holds a secret's name, as `${secret:jira.read}`. Save the token itself under **Secrets**.
- **"There's no variable model.host."** A setting names one, as `${variable:model.host}`, that isn't
  there. **Settings**, **Variables** lists it at the top: give it a value there, or correct the name in
  the setting. Until then the setting isn't used, and a terminal or an MCP server that needs it doesn't start.
- **A terminal can't reach a model server on this computer.** Look at `machine.clusterAddress` under
  **Variables**: that's the address the container uses. The server has to listen on it, not only on `localhost`.
- **Start over with the settings alone.** Stop sluis and take `settings.jsonc` away: every
  setting is at its default again, the saved secrets stay.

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
  **Settings**, **About**, **Reset…**, **Work items**. sluis starts again without them, and reads them again
  while a tool is connected.

## Reset

**Settings**, **About**, **Reset…** opens a dialog that clears what sluis keeps on this computer,
the parts you switch on or all of it, and sluis starts again without them. Nothing in Jira,
Azure DevOps or GitHub changes. It goes on only once you typed the word, since nothing of it comes back.

In the database:

| Part | What goes |
|---|---|
| Work items | Everything read from your tools; read again when sluis starts, while a tool is connected |
| Drafts and changes | Drafts that wait, the files waiting to go with them, the history of applied changes, and links kept only in sluis |
| Duplicates | The pairs found, the judge's verdicts and your decisions |
| Chats | Your conversations with the agent, the settings it proposed in them, and its calls to MCP servers |
| Terminals | The list of terminals, and what was tested of their clusters. A terminal still on a cluster is removed first if you say so |
| Job history | How each background job's runs went |
| Secrets | Every token and key you saved, with new `settings.key` and `write.key` to seal the next ones, and the copy kept before the last update, which holds them. The Secrets section in Settings stays as it is: save them again there |

Files in the data folder:

| Part | What goes |
|---|---|
| settings.jsonc | The file, kept beside it as `settings-before-reset.jsonc`: every setting is back to its default. With it go what sluis found in the tools, and your yes to its restricted lines. To reset part of the settings, edit the file, or use **Reset setting** on a row |
| variables.jsonc | Your own variables. A setting that names one has no value for it until you add it again; what sluis knows of this computer stays |
| memories.jsonc | The general knowledge, and what each field's agent does and keeps in mind, with the changes to them the agent proposed. The title's and the description's go back to how sluis came with them |
| Skills | `skills/` with every skill in it, how often each was used, and what the agent proposed. Which skills are on is a line of `settings.jsonc`, and stays |

And **This window's choices**: the last view, panel widths, the chat panel and the like.

All of it is the folder as on the first start, without the copy beside it. With sluis stopped, removing the data folder does
the same.

## Back up and restore

There's no automatic backup yet (PLAN.md M27, "After M27"). The database's writes aren't flushed
to disk one by one, so copy the folder only while sluis is stopped:

1. Quit the app, or stop `pnpm desktop` with Ctrl+C: it finishes running jobs and closes the
   database.
2. Copy the whole data folder (the table above) somewhere safe. `settings.jsonc` alone is safe to
   copy at any time, and holds no token.

To restore, stop sluis, put the copy in the data folder's place, and start sluis again. The next
poll catches up on what changed in the tools since the copy; drafts and decisions made since are
gone.

## After an update

A new version of sluis that changes the database (a migration, which has no way back) copies the
data folder first, beside it, with the database closed: `data-before-0.57.0` for 0.57.0. The log
says so ("Keeping a copy of the folder first", then where it is and how long it took). Only the
last copy is kept, and it holds the keys with the tokens, so a factory reset and a reset of
**Secrets** remove it too. A version that changes nothing in the database copies nothing.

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

**The update that puts a connection in every id (PLAN.md M40) reads the tools again.** After it
the app is empty until its first full sync is done: the items, their links, the boards and the
sprints were emptied and are read again, under ids that say their connection
(`jira:jira/SHOP-14` where it was `jira:SHOP-14`). My drafts, the applied changes, this app's own
links, my decisions on duplicates, the chats and the memories are kept. Gone for good are the
versions kept of each item, which the tools can't give back: what changed in the tools shows in
the activity from that sync on, and what I applied from here stays. The embeddings are made again
while AI is on. To have the versions, keep the copy
(`data-before-…`) and the version before.

**A connection shows "Not read"** (PLAN.md M40). It's to the same Jira site or Azure DevOps
organization as another connection, and one site is read once: the first of the two is read,
the one under its tool's own name before one of my own, then by name. Give it another site, add
its projects to the other connection, or take it out of settings.jsonc. Its lines are kept
meanwhile.

**"… each have a Jira project "SHOP". Say which connection the new item goes to".** Two
connections of one tool each read a project of that key, and a draft for a new item didn't say
which. Made in the New item dialog it says so by itself: pick the project with the connection's
name beside it. A draft of the agent's needs `connection` in its target.

**"This app can't change the Jira items of the connection work".** That connection has no write
token, though another connection of its tool has one: an item is changed with the token of the
connection it was read from. Add a write token under that connection in Settings.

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

## A skill isn't used

**Settings**, **AI**, **Skills** lists every folder in `skills/`, in the data folder.

- **It says what's wrong and has no switch.** Its `SKILL.md` can't be read: there's none, its first lines aren't
  the description between two lines of `---`, or the folder's name isn't small letters, digits and
  single hyphens. Mend it with the pencil, and come back to the page.
- **It's off.** A new one is, whoever put it there.
- **It's on, and the agent doesn't load it** (its count under **Used** stays the same). The agent picks by the
  description alone, so say in it when to use the skill, in the words you ask with. Or name it
  yourself: `/` and its name at the start of a message.
- **The last ones are left out.** The skills that are on may take a thirty-second of the model's context
  together; the page says when they take more. Switch some off, or shorten their descriptions.

## A look back proposes nothing

`/learn` in the message box (PLAN.md M29). Nothing looks back by itself: that was taken out on 2026-12-18.

- **"Nothing to keep" every time.** It's the usual answer, and it's given what you said and what the agent did,
  never what a page or a work item answered. Say the lesson in a message of yours ("next time, open it
  with ?format=3"), and `/learn` again.
- **"There's nothing to look back at yet."** The conversation has no message of yours.
- **It proposes the same again.** It's told what it proposed from that conversation before, what still waits,
  and the last ten you didn't save from any conversation; an older one you dropped may come back. Say in the
  conversation that it isn't wanted.

## Terminals

A terminal is a container on a Kubernetes cluster I switched on (PLAN.md M31, README step 19).
The cluster keeps it; sluis keeps only its row, its task and what went in.

- **sluis restarted while terminals ran.** It looks at each terminal's cluster when it starts,
  and takes hold of the running ones again, to type in; what a screen showed before the restart
  isn't kept. One that ended meanwhile shows as ended, and one whose container went as gone.
- **A cluster says "Doesn't answer".** Two causes. The cluster isn't running (`minikube status`;
  `minikube start` again), or kubectl's file now has another address for it: switch it on
  again. Or, on a Mac, while kubectl does reach it: macOS keeps sluis off the local network
  (Minikube's address among it) until sluis is switched on under System Settings › Privacy &
  Security › Local Network; the link under the cluster in Settings › Terminals opens it. Then
  switch the context on again. The system log doesn't always say so.
- **A cluster "isn't made ready for terminals".** Make it ready's first command wasn't run on
  that cluster, or ran on another one: README step 19, part 3.
- **A cluster "doesn't hold a terminal to its network"**, said at a terminal or at the cluster's
  line in Settings. A test container that sluis starts when the cluster is switched on, or a
  terminal's own check, reached the cluster's API, which no pod's network allows, the internet
  included. So the cluster takes NetworkPolicies and enforces none: a list can't be chosen
  there, and a terminal can only have the internet. Give it a network plugin that does
  (Minikube: make it again with `--cni=calico`, which removes what's on it), then **Test
  again** under it in Settings › Terminals. "Couldn't test its network" is the test container
  not running or not finishing: the cluster couldn't fetch `busybox`'s image, or had no room
  (`kubectl -n sluis get jobs -l sluis/network-test`, and its events). What was known before
  stays; **Test again** once the cluster is ready.
- **A terminal doesn't start: "has no room for it".** The namespace's quota is given out. Remove
  a terminal you're done with, also one that ended, give its pod less memory, or raise the
  quota: README step 19, part 4.
- **A terminal stays at "Fetching the image".** The cluster is pulling the image, which can take
  minutes the first time. A wrong name ends it as failed, in the cluster's words.
- **A terminal's program can't reach its model server, or anything else it needs.** Open New
  terminal with its pod and cluster: under **Network**, what its config files and list name that
  the network chosen won't let through is said in amber (a private address with the internet;
  localhost, which is the container itself). Choose another network there, or in its pod in
  Settings › Terminals. A server that answers but refuses the key, a 401, is on the terminal's screen.
- **A command in a terminal was ended, with "Killed", code 137 or signal 9.** Close to the terminal's memory limit the
  guard in its container ends the command that uses the most (`packages/clusters/src/memory-guard.ts`), and the
  terminal goes on. The page says which ("sluis ended …, since this terminal was close to its … of memory"); in the
  container, `/sluis/ended-for-memory` has them all, each with when, in seconds since 1970, and how many MB. If the
  command needs that much, give the pod more under **Memory** in Settings › Terminals and start a new terminal; or
  have it do less at once, such as a test run with fewer workers.
- **A terminal "ran out of memory, and the cluster ended it".** Its programs needed more than its pod may use:
  give the pod more under **Memory** in Settings › Terminals and start it again, since one that runs keeps what it
  started with. The guard above couldn't keep up, or isn't there: one that 0.70.5 or an earlier
  version started has none, nor has a machine with cgroup v1. The cluster ends a container at the most it may use (its pod's Memory, 4 GB when
  empty), and its files go with it. `kubectl -n sluis describe pod -l sluis/terminal` says `OOMKilled` for a minute
  after; then the Job is tidied up. "The cluster ended it, since its machine ran short" is another thing: the
  machine was full, and a terminal that uses more than the 256 MB it reserves goes early. A terminal that
  0.70.5 or an earlier one started with an empty Memory has the namespace's own 2 GB until it's started again.
- **A cluster can't be reached.** Its terminals stay in the list as they were. Remove offers
  **Take it off the list alone** when the cluster can't take the removal; the container is then
  the cluster's to remove (it does, the hours set under Terminals after its program ended).
- **A cluster switched off with terminals still there.** Settings, Terminals says how many and where,
  and **Remove them** takes them away. Left alone they run on, and each goes the hours set after
  its program ends. While off, a removal is the one thing sluis asks a cluster.
- **What a container holds.** Its secrets stay in it until it's removed: Remove takes them away
  sooner. `kubectl --context sluis-minikube get jobs,pods,secrets` lists what sluis made there,
  each named `sluis-<id>`; `kubectl --context sluis-minikube delete job sluis-<id>` removes one
  by hand, with its secret and network policy.
- **sluis's MCP server in a terminal doesn't answer.** In the container, `ls /sluis/.mcp` should
  show `relay` and a pipe `new.<n>` while sluis runs: if they're missing, sluis has let go of it
  (Stop, an end, or sluis isn't running) and takes hold again at its next look, within a few
  seconds of starting. `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' |
  /sluis/mcp sluis` asks it by hand. It needs `sh`, `cat`, `mkfifo` and `mktemp`; an image
  without one says so above its screen, and its program runs without the server. A changed
  `SLUIS_MCP_TOKEN` is refused: start the terminal again. A tool that "isn't found" isn't ticked
  for it: the first lines on its screen say how many are, and New terminal's tree which.
- **A reset** of Terminals, or a factory reset, says which terminals are still on their
  clusters and removes them first when I say so. kubectl's files are never touched.
- **What sluis may not reach.** Only `apps/api/src/terminals` imports `packages/clusters`, and
  only the public port has its routes: `pnpm lint` fails on anything else
  (`.dependency-cruiser.cjs`), and `apps/api/src/internal.test.ts` holds the agent's port to
  proposing one.

## Check that the agent is shut in

The agent drafts and never changes a work item. What it wants to keep, a memory or a skill, waits for
your Save unless you switched asking off. It holds no Jira, Azure DevOps or GitHub token and no key, and reaches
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
