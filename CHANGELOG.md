# What's new in sluis

Each version's changes, newest first, in plain words: what you'll notice, not how it's built. The app
shows a version's entry once, on its first start after an update (What's new; PLAN.md M27, step 9d),
and the command menu's What's new shows it again.

Write a version's entry when it's tagged: rename **Unreleased** to `## 0.57.0 — 2026-12-20`, and start
a new Unreleased above it. A heading is `## ` and the version; anything after the version (a date) is
shown beside it.

## Unreleased

- **On a Mac with a macOS older than 13.5, macOS now says sluis needs a newer one.** Before, it let you open sluis
  there, which isn't made for it and may not start.

## 0.72.0 — 2026-12-29

- **sluis has moved on GitHub**, to `smeding-cloud/sluis`. The app keeps updating itself. On Linux, if you get sluis
  through apt or dnf, add its repository again: the old address is gone, and the README has the new one.
- **GitHub Projects.** Under **Settings**, **Connections**, there's GitHub beside Jira and Azure
  DevOps: name a Project by its owner and number (`acme/1`) or paste its address, save a token to read it
  with, and its issues show in the list, the graph and the board, with the Project's Status as their column.
  An issue goes by its type, and its labels change nothing; **Mapping** has what a type or a Status means.
  Any issue can go under any other, as on GitHub. A scan for duplicates looks among its issues by meaning, as among
  Jira's and Azure DevOps's, and the agent knows them: it finds one by `owner/repo#12`, which is a link in its
  answer that opens the issue.
- **Change a GitHub issue, in part.** With a second token, the write token, you can change an issue's title,
  description, labels, assignee, type, Status and parent, comment on it, and make a new issue under a parent. Not yet:
  a new issue without a parent, its priority, points, iteration and dates, links between issues, files, a card's place
  in its column, and deleting. A draft for one of those waits, and Apply says why it can't be sent. This is new, so
  try it on a test Project first.
- **Several connections of one tool.** Two Jira sites, or two Azure DevOps organizations, are read side by side, each
  with its own tokens and mapping. **Settings**, **Connections** lists the ones you set up, and **New connection**, its
  last row, adds one. Where a tool has more than one, sluis says which an item is from, the filter has **Connection**,
  and a scan for duplicates looks between them too.
- **The first start after this update reads everything again.** Your items come back as each project is read, which
  can take a while for a big one. Your drafts, your links between tools, what you decided about duplicates and what you
  applied are kept. The changes sluis had seen others make in your tools are gone from **Activity**.
- **How to get a token, where you need one.** Under **Settings**, **Connections**, each token of GitHub, Jira and Azure
  DevOps has **How to get it**: the tool's page to open, what to tick there, and what else it needs.
- **A start page.** sluis opens on it, and it shows whenever no page is open: how to connect a tool while none is, and
  where to go next once one is. Behind it lies an island that slowly changes shape; it stands still if your system is
  set to reduce motion. Click the open page's icon in the menu, or press its shortcut, to go back to it.
- **Every page has a keyboard shortcut:** ⌘1 to ⌘7 in the menu's order and ⌘, for Settings (Ctrl on Windows
  and Linux). Pressed again, it goes to the start page.
- **Every keyboard shortcut can be changed**, the pages' and the others: search, find, filter, collapse the details,
  go back, go forward, and save or send. Select one under **Settings**, **Keyboard shortcuts**, and press other keys,
  or write it in `settings.jsonc`. On a Mac they go by ⌘ only: Ctrl+K, Ctrl+B and Ctrl+Enter no longer do the same.
- **A long title stays inside its card in the graph.** On a Mac and on Linux a title of more than two lines ran
  out of its card, with its tags and its id over the card below. It's cut to two lines, as on Windows, and a GitHub
  issue's long id (`kaas-rs/kaas-consumer-canary#1024`) keeps to one line there, with its number always shown.
- **New item from a card's + fits its window again.** Under an item with a long title the dialog ran out to the right,
  with **Save draft** out of sight. The title is cut off now, and so is a long file name.
- **Run now works after a run failed.** Under **Settings**, **Background jobs**, it was greyed out until the job had
  tried again by itself, minutes later. The job says when that is now.
- **While AI is off, nothing of AI shows.** Without a chat model under **Settings**, **AI**, there's no Memories page,
  no Skills or MCP servers, no embeddings and no judge, and New terminal gives a terminal no MCP servers. AI's settings
  show only the chat model, which turns it on, and duplicate detection, which compares words then. Your memories,
  skills and servers are kept, and come back once a chat model is set.
- **On a Mac, sluis comes as a disk image.** Download the `.dmg` from the release, open it and drag sluis to
  Applications. It's signed and checked by Apple, so it opens on any Mac with Apple's own chip. A sluis you have already
  updates itself as before.

## 0.71.0 — 2026-12-19

- **Kinds of terminal are called Pods.** What a terminal starts from is a pod, in Settings › Terminals and in
  `settings.jsonc`, where `terminals.kinds` is now `terminals.pods`. Your line still works; **Rename them**, at the top
  of Settings, gives it its new name.
- **Qwen Code's server and model are in its environment.** Adding Qwen Code puts in `OPENAI_BASE_URL`, `OPENAI_MODEL` and,
  when a key is saved for your chat model, `OPENAI_API_KEY`, where you see and change them. A Qwen Code you added before
  stays as it is: add it again for these.
- **A pod has an Environment instead of Secrets.** Each name its programs look for is a text, one of your
  variables or a secret, so `OPENAI_MODEL` can be `${variable:sluis.chatModel}` without a config file. The secrets you
  added stay as they are. New terminal shows all of it before you start, and you can leave any of it out of one start.
- **New terminal is shorter.** It names the pod it starts from, with a **Pod settings** button beside it, and no longer
  repeats its command, image and config files, which are in Settings › Terminals, as before.
- **Terminals are on while a cluster is switched on, and off without one.** The switch for terminals as a whole is gone,
  as AI has none: switch a cluster on under Settings › Terminals, which still looks first whether it answers and is made
  ready. If you had switched terminals off and left a cluster on, they're on after this update: switch that cluster off.
- **A terminal may use 4 GB of memory when its pod says nothing,** and the empty field says so. It said "No limit", while
  the cluster ended a terminal above 2 GB. Terminals that run now keep what they started with.
- **A pod's Memory and Processors are sliders** that end at what your cluster gives one terminal, with the number beside
  them to type. With sluis's own account as your sign-in, run **Make it ready** again so sluis can read the cluster's
  memory limit; until then the slider ends at 24 GB, and the one for processors at 8.
- **Memory and processors are a limit, and no longer reserved.** A pod with 12 GB can start, where the cluster refused
  it, and one with 6 GB no longer takes most of the room for the others.
- **One greedy command no longer takes a whole terminal with it.** Close to a terminal's memory limit sluis ends the
  command that uses the most, a Python script or a test run for example, and the rest goes on with its files. The page
  says which command and how much it used. This works for every pod, whichever program runs in it. Terminals that run now
  don't have it; new ones do.
- **A terminal that ran out of memory says so,** with how much it might use and where to give it more. One that doesn't
  fit on its cluster says what's given out and what you can do.
- **A terminal left on a cluster you switched off can still be removed,** in Settings › Terminals or from the list.

## 0.70.5 — 2026-12-19

- **A setting you changed in `settings.jsonc` is asked about, not warned about.** Settings asks "Use your change to
  settings.jsonc?", and for a list, such as the kinds of terminal, shows only what you changed instead of both texts
  whole.
- **Qwen Code knows how much your chat model's context holds.** A new variable, `${variable:sluis.chatContext}`, is what
  the model's server says, and a Qwen Code kind you add now uses it. Qwen Code took 262,144 tokens for any Qwen model. A
  kind you already have stays as it is: add
  `"model": { "generationConfig": { "contextWindowSize": "${variable:sluis.chatContext}" } }` to its `settings.json`.

## 0.70.4 — 2026-12-19

- **Each view remembers its own tools.** The board's **Lanes** and **Options**, the list's **Group by**, **Columns** and
  sorting, and the Planning chart's zoom and switches stay as you left them when you go to another page and come back.
- **A folder of any size can go into a terminal.** The limit of 200 MB is gone. New terminal says how big a folder is,
  and above 1 GB **Start** waits until you say it goes in.
- **A terminal's network is a list of addresses or the internet.** **None** is gone, since a list with nothing in it is
  the same: it reaches nothing. A kind that had None now lists nothing.
- **Qwen Code reaches only your chat model's server.** A kind you add now lists it by itself, as
  `${variable:sluis.chatServer}`. A Qwen Code kind you already have stays as it is: choose **The addresses listed** under
  its **Network** and put that in.
- **A dialog keeps its buttons inside it on Windows.** A long folder name, as in **Remove** for an MCP server, pushed
  them over its edge.
- **A kind of terminal's config file can name a secret.** Write `"OPENAI_API_KEY": "${secret:chat.key}"` in Qwen Code's
  settings, and sluis fills the key in when a terminal starts. The kind and New terminal list it under **Secrets**, and
  the file keeps only the name.

## 0.70.3 — 2026-12-19

- **Variables is shorter.** Its tables no longer have the **Used by** column, and **Open variables.jsonc** is gone from
  the page; the command bar still opens the file. Removing a variable still says which settings name it.
- **A kind of terminal no longer lists what its variables are now.** The Variables page does.
- **Add a kind no longer offers Claude Code with a browser.** One you added stays. The README has its setup line, for a
  terminal that uses Playwright MCP.

## 0.70.2 — 2026-12-19

- **The advice about a terminal's network fits your cluster.** On a cluster that doesn't hold a terminal to its network,
  such as Minikube as it comes, Settings and New terminal no longer say that nothing gets through, or tell you to list
  an address there: they say to choose the internet, which reaches everything there.
- **A green line over a terminal that isn't allowed on the internet.** It says what it does reach: nothing, or only the
  addresses listed. It shows only where the cluster really holds it to that. The long warning over a terminal on a
  cluster that doesn't is gone: New terminal says there that the internet reaches your own network too.
- **Testing a kind of terminal is gone.** It was more confusing than useful. New terminal still says when the network
  you choose won't let through an address the kind needs, and a cluster's own **Test again** stays.

## 0.70.1 — 2026-12-19

- **Reset is in About.** Settings › About has a **Reset…** button, and Reset is no longer a section of its own. It
  opens one dialog with every switch, Factory reset as the last, and asks for the word there too.

## 0.70.0 — 2026-12-19

- **Variables.** Settings has a new section, **Variables**, above Secrets: texts that any setting can name, as
  `${variable:name}`, also in settings.jsonc. sluis fills in its own, such as this computer's address as a terminal's
  container reaches it, your user name and your chat model's address, and they follow your computer. Add yours with
  **New variable**: change it in one place and every setting that names it follows. They're kept in `variables.jsonc` in
  the data folder, which has a switch of its own under **Reset**.
- **A Qwen Code terminal works from its start.** The kind asks the chat model you set under AI, without an address, a
  model or a key to type. A kind you added before stays as it is.

## 0.69.1 — 2026-12-19

- **Two quick changes in Settings keep both.** A change made right after another, such as a kind of terminal's
  longest run and then its setup, could take the first out again. Now each is kept.

## 0.69.0 — 2026-12-19

- **Reset is simpler.** Settings › Reset has a switch for each kind of data sluis keeps in its database (work items,
  drafts and changes, duplicates, chats, terminals, job history and secrets) and one for each file in its data folder
  (settings.jsonc, memories.jsonc and the skills). None turns another on. **Secrets** removes every saved token and key
  and makes new keys; **settings.jsonc** puts every setting back to its default and keeps the file as it was beside it,
  as `settings-before-reset.jsonc`. The switches for Connections, AI, Background jobs and New keys are gone: to reset part
  of your settings, edit settings.jsonc or use **Reset setting** on a row.

- **settings.jsonc follows the Settings page.** Each setting's name now says where Settings shows it: its section,
  then its part, as in `ai.mcp.servers` (MCP servers, under AI) or `connections.jira.address`. A new file has a
  heading for each part, and a new line goes beside the others of its part. The command bar has a command for each
  part, such as **Settings: AI › MCP servers**, and a setting it finds says where it is the same way. Your file keeps
  working as it is: Settings says which lines have new names, and **Rename them** renames them where they are, with
  their values and comments, and keeps a copy of the file as it was beside it.

- **The agent can read a terminal's screen, when you allow it.** Ask why a terminal failed, and the agent can ask to
  read its last lines. A card under its answer says which terminal and how many lines, with **Allow this once** and
  **Don't allow**; it waits five minutes at the most. Allowed, the values of your saved secrets are blanked out
  before anything goes to the chat model, and **Show** on the card has exactly what went. The next read asks again.

- **Test a kind of terminal.** Under each kind in Settings › Terminals, sluis says which addresses its config files
  and network list name that its network won't let through: a server on your own network with the internet, or
  localhost, which in a container is the container itself. New terminal says it too for the network you choose.
  **Test it** starts a small container on a cluster you switched on, with the kind's network, and tries each
  address: reached, refused, no answer, or a name not found. No secret goes in. The last test is kept under the kind,
  and the agent reads it with the settings.

- **The agent knows sluis's own settings.** Ask it why a sync, a model or a terminal doesn't work, or what a
  setting is set to: it reads the settings as the settings page shows them, with what sluis last found (each
  project's last sync, which secrets are saved and when they run out, the background jobs' last runs, the
  clusters' networks, how the last terminals ended), and opens the setting to change at its row. It can propose a
  change too: a card in the chat shows each setting with its value now and the new one, and only your **Apply**
  changes them. It can't propose a change to a setting only you change (where a token goes, what's written, where a
  terminal runs), nor to what it may reach itself, and it never sees a secret's value.

- **A simpler Memories page.** The menu has one entry for each field that has an agent, and **Add a field
  agent** finds the others by their name. A field's page has a section for each place its button is: the
  Details side panel, and the New item dialog for the title, the description and the parent, each with an
  agent of its own.
- **The New item dialog's Parent can have an agent of its own.** Until you give it one, its button uses the
  details' Parent agent. **Give it its own agent**, on Parent's page in Memories, starts it from that one's task.
- **A link to the Mac's Local Network setting.** When a cluster on your own network doesn't answer in
  Settings › Terminals, macOS may be keeping sluis off it: **Open Local Network settings** under the cluster
  takes you to the switch.
- **None and a list only where they hold.** When you switch a cluster on, sluis starts a small test container
  there to see whether the cluster keeps a terminal to its network. If it doesn't, its line in Settings ›
  Terminals says so, and New terminal can't choose **None** or **The addresses listed** on it, since they
  would let a terminal reach anything: only the internet. **Test again** under the cluster, once it has a
  network plugin that holds them.

## 0.68.4 — 2026-12-18

- **The Mac's update is back.** 0.68.1, 0.68.2 and 0.68.3 came out for Windows and Linux alone, so a Mac's
  **Check for updates** found nothing after 0.68.0. This version has the Mac's update again, with everything
  those three brought: a kind's config files, New terminal's task and Context, Qwen Code's start on its own
  image, and a network for each terminal, with names in its list.

## 0.68.3 — 2026-12-18

- **Each terminal has a network of its own.** New terminal starts at the kind's, and you can choose another
  for that start: none, the addresses you list, or the internet. The kind's network in Settings is what New
  terminal starts with. Where it's none, both say that a program that installs something or asks a model's
  server won't work.
- **A terminal's list of addresses takes names,** such as `model.example.com:443`, besides addresses and
  ranges. A name is looked up inside the terminal once it's up, through the cluster's name server, so a
  cluster's own names work too, and its first lines say which addresses each name found. They're the ones it
  reaches until it ends.
- **Qwen Code's start runs the Qwen team's own image,** with Qwen Code in it, so nothing is installed when a
  terminal starts. Its settings file has your model server's address to fill in, `OPENAI_BASE_URL`: without
  one, Qwen Code sent your key to Alibaba's server, which refused it. The setup asks your server which model it
  has, so you don't name one, unless you want another (`OPENAI_MODEL`). And it starts in yolo mode: it asks
  you about nothing, the task's file included. A Qwen Code kind you added before keeps what it has; add one
  again from its start, or copy those lines into yours.
- **The line beside a kind's Setup shows only when the setup writes over a config file,** such as a copy over
  it, and no longer when it only reads one.

## 0.68.2 — 2026-12-18

- **A kind of terminal has config files: its program's own settings.** Under **Settings**, **Terminals**, a kind
  opens to **Config files**, each a path and its text, written into the container before the setup runs. Claude
  Code's start has `~/.claude/settings.json` and Qwen Code's `~/.qwen/settings.json`, both with telemetry off, so
  every option those programs have is yours to set. A `.json` file has to be strict JSON. No key goes in one: a
  key goes in from the kind's secrets. A kind you added before has no config files; add one with **Add a file**.
  A Qwen Code kind from before copies sluis's MCP file over its settings in its setup, and says so: add it again
  from its start.
- **New terminal: choose the task, or say it yourself.** **Task** searches for a work item, whatever New terminal
  was opened on, and **No work item** clears it. **Context** takes your own words, which go first in the task's
  file, or are the task when there's no item. With neither, the file says there's no task, so a program that reads
  it asks you. The kind's config files are shown there as they are, each with **Show**.
- **Open a terminal is a button of its own** in an item's details, at the left, apart from Apply, Discard and
  Delete.

## 0.68.1 — 2026-12-18

- **sluis's own MCP server is listed under Settings, AI, MCP servers,** first, built in: its address, and its
  tools when you open it. Switch them off and on there, a group or one at a time; every tool is on until you
  switch it off. A tool that's off is gone for another MCP client, such as Claude Code pointed at sluis, and for a
  terminal's program: New terminal doesn't offer it. The agent in the sidebar keeps all of its own tools.

## 0.68.0 — 2026-12-18

- **Skills for the agent.** Write down how a kind of task is done, once, and the agent reads it when a question
  fits: how a bug report is made, how to read a web page. A skill is a folder with a `SKILL.md`, the format other
  agents use too, in `skills` in sluis's data folder. **Settings**, **AI**, **Skills** lists them, each with a switch: a new one is off
  until you switch it on.
- **The agent writes a skill when you ask.** "Make a skill of this", or "from now on, do it like that". It
  shows what it wrote under its answer, with **Save**, **Save and switch on** and **Don't save**. To have it save
  without asking, switch off **Ask before saving a skill**; memories have the same switch under AI. It changes
  only a skill that's on: of one that's off it says so, since it can't read it until you switch it on.
- **`/learn` has the agent look back at a conversation** and propose what to keep for later ones: a sentence it
  should know, a new skill or a change to one, at most three, each with **Save**. "Nothing to keep" is a fine
  answer. It reads what you said and what it did, never what a page or a work item said. A skill it writes
  stays off until you switch it on.
- **MCP servers are under AI in Settings now,** after Skills: what the agent knows, how it does a kind of task
  and which servers' tools it has are in one place. A new `settings.jsonc` lists them under AI too; a file you
  have already stays as it is. The command menu's **Settings: MCP servers** is gone with the section: type
  "mcp" there to find its settings, or pick **Settings: AI**. Resetting AI leaves the servers and the skills
  as they are.
- **`/` in the message box** lists the skills that are on. `/bug-report` and your question uses that one.
- **The agent reads the page it opened, also on a model with a small context.** With all of a browser's
  tools on, a question could run out of room after opening a page and answer that it couldn't read it. Now what
  it reads is cut shorter first, so there's room for it.
- **When the model's context is full, the agent says so,** with how much of it your MCP servers' tools
  take and what makes room, in place of a reason it made up.
- **`npx` is found when sluis is opened from the Dock,** with Node from Homebrew or from its own installer. With
  nvm you still give its full path.

## 0.67.0 — 2026-12-17

- **MCP servers for the agents.** Add a server under Settings, MCP servers, as other programs write
  it: a command sluis starts, such as Playwright's browser, or an address. Look at its tools
  and switch on the ones the agents may call. None is on until you do, and a tool does what its server
  does without asking you: with a server that changes Jira or Azure DevOps, it changes them.
  If a command such as `npx` isn't found, give its full path: what `which npx` says in a terminal.
- **Try it, and see what was called.** The play button on a server's row makes one call of a tool
  and shows what came back. Below the servers is each call the agents made, for 30 days.
- **Your MCP servers in a terminal.** New terminal lists them, and a program in the container
  gets only the tools you tick. There's a new kind of terminal, Claude Code with a browser.
- **The agent reads for as long as its model has room.** A question gets as many steps as the
  model's context allows, up to 20, in place of six, and older results are cleared as it fills up. That's
  **Compaction** under Settings, AI, where you also see the context your model's server has.
- **A field's agent gets 5 model calls** in place of 3 while a server's tool is on, so it can
  read a page. Model calls at a field, under Settings, AI, is Automatic unless you chose a number.

## 0.66.1 — 2026-12-15

- **Add a terminal's missing secret in one click.** When a kind of terminal names a secret
  that isn't saved yet, its **Secrets** link opens Settings › Secrets with that secret ready
  for you to paste it in. Secrets now also lists the secrets your kinds of terminal use, and
  which kind uses each.
- **Claude Code and Qwen Code start with new secret names and no time limit.** A new Claude
  Code kind looks for the secret `claude-code.token`, and a new Qwen Code kind for
  `qwen-code.key`, named like the other secrets. Neither stops after four hours any more. A
  kind you made before keeps its own.
- **New terminal fits a small screen.** With the MCP tools open, the dialog no longer grows
  past the window: Start stays in sight, and the rest scrolls.

## 0.66.0 — 2026-12-15

- **Update originals.** In a terminal's **Files**, tick the files you want back and select
  **Update originals**: they go back into the folders they were copied from, to the same place.
  First you see each file and where it goes. A file you changed in your own folder since the
  terminal started is shown in red, and is overwritten only when you select **Overwrite and
  update**. Nothing is deleted in your folder, nothing is kept of what's replaced, and nothing
  is written into a `.git`.
- **Files as a tree.** A terminal's files are shown as folders you can open and close: what
  changed since the start, or all of them. Tick a file, or a folder for everything in it, and
  **Download** takes the ticked files together.
- **Stop and Remove on a terminal's row.** In the list on the Terminals page, the selected row,
  or a row you point at, has its own button: Stop while it runs, Remove once it has ended.

## 0.65.0 — 2026-12-14

- **The New item dialog has field agents of its own.** Its description button now writes a
  first description from the title and what you noted, with the questions they leave open;
  its title button writes a title from the description. Each has its own memory, so they can
  work differently from the ones in an item's details.
- **A memory can follow another**, so a rule you give one field agent holds for another too:
  **Follows** on the Memories page. To start with, the New item dialog's title and description
  follow the details' Title and Description.
- **Field agents by where they are.** The Memories page lists each field agent under where its
  button is: Details side panel, New item dialog, or No agent yet.
- **Rules to start with.** The title's and the description's agents come with a few rules,
  marked sluis. Change or remove them as you like; **Reset** brings them back.
- **General knowledge** is what the agent knows about you and your work now, and whether it
  reads it is a setting: Settings, AI, Memories, beside Field agents, with **Open
  memories.jsonc**.

## 0.64.0 — 2026-12-14

- **Terminals.** A short-lived container on a Kubernetes cluster for a task, with a shell in it
  in sluis's window, for Claude Code, Qwen Code or anything else. They're off until you switch
  them on in Settings, Terminals, where you also choose which of kubectl's contexts sluis may use
  (it signs in as kubectl does), copy the kubectl commands that make a namespace ready, to run
  once yourself, and set up kinds of terminal: an image, a command, the secrets it gets, its
  network and how long it may run.
- **Start one from an item.** **New terminal** shows all a container will get: the item as a
  task file, copies of the folders you pick, and the secrets you tick, nothing else. The
  Terminals page, in the menu on the left, lists them; **Files** gives you back what the
  container changed, and a bell or an end shows as a notification.
- **sluis's MCP server in a terminal**, when you tick it in New terminal, with only the tools
  you tick, so a program in it can read your work items and draft changes. You still review and
  apply them. The agent can propose a terminal too; it starts only when you select **Start**.
- **The agent remembers what you tell it.** The agent in the sidebar has a memory of its own:
  short sentences about you and your work, which it reads with every question. When you tell it
  something that will matter later, it proposes to keep it, and nothing is kept until you select
  **Save**. When it drafts a field that has an agent, it follows that field's rules too.
- **Memories has a page of its own**, in the menu on the left: what the agent knows and each
  field's agent in a list, and the one you pick beside it, where you add, change and remove
  what it keeps in mind. **Talk about it** discusses one with the agent.
- **Your memories are a file you can edit**: `memories.jsonc` in sluis's data folder. **Open
  memories.jsonc**, on the Memories page or in the command menu, opens it in your editor; sluis
  reads it again when you save it, keeps your comments when it writes, and shows a mistake with
  its line while it goes on using what it read before. What your fields' agents kept moves into
  the file on the first start of this version.
- **Activity is under Planning** in the menu on the left.
- **Code is easier to read and copy**: kubectl's commands, a terminal's task, the bug report's
  details and code in the agent's answers are shown highlighted, each with a copy button.
- **The bug report stays open** when you open its GitHub issue form, so nothing you wrote is
  lost; only **Discard** empties it, and a dot on the bug at the top shows that one is kept.
- **Fixed:** the first answer in a new conversation no longer switches the window to an empty one.

## 0.63.2 — 2026-12-14

- **Scan every open item for duplicates.** Settings, Background jobs has **Scan every open item**:
  **Run now** scans each open item in turn, as Scan for duplicates does, the AI judge included. With
  the judge that takes a few seconds an item, so hours for a big project; it says how far it got,
  **Stop** ends it after the item it's on, a scan you start on an item goes first, and after sluis
  quits it goes on from where it was. Items whose closest haven't changed keep their verdicts, so
  a second run is quick.
- **Find the items with possible duplicates.** The Filter menu has **Possible duplicates** under
  Drafts: **Only** keeps the items a scan found possible duplicates for that you haven't decided
  on, and **Hide** leaves the items without. In the query line it's `duplicates = yes` or `= no`.
- **Show, Only and Hide are icons** in the Filter menu, for Drafts and Possible duplicates: an
  eye, a frame round a dot, and an eye struck through. Point at one to see what it does.
- **An item says when it was last scanned**, also when the scan of every open item did it or the
  scan found nothing, so "Not scanned yet" means just that.
- **The duplicate search index says how many open items it holds**, under Settings, Background
  jobs, beside how many it embedded in its last run.

## 0.63.1 — 2026-12-13

- **Apply and Discard on the activity page.** Each draft that waits for you there has its own
  **Apply** and **Discard**, as in an item's details, so you can go through them all in one list.
  Selecting a draft's line still opens its item.

## 0.63.0 — 2026-12-12

- **See only the drafts.** The Filter menu's last row is **Drafts**, with **Show**, **Only** and
  **Hide**. **Only** keeps just the items open drafts touch, and draft items, in any view; a
  "Drafts only" chip says so, and its × shows everything again. Typing "only drafts" in the
  menu and pressing Enter picks it too.
- **The sidebar agent can run a field's agent at many items.** Ask "run the title agent for
  each item in this list": it runs that field's agent at each item, and what each gives is a
  draft for you to review and apply. Its step shows how far it got.

## 0.62.0 — 2026-12-12

- **A field can have an agent of its own.** In an item's details, point at a field such as
  Priority and select the **+** beside it: the agent's sidebar opens with a task proposed for
  that field, and **Save** gives the field its agent. Its button then suggests a value with its
  reason. **Use** drafts it, as choosing it yourself does; **Not this** drops it; **For next
  time** tells the agent what should be different from now on.
- **Each field's agent has a memory**: its task, and what you told it to keep in mind. The
  speech balloon at the field opens a conversation about it ("in Dutch", "drop the second
  one"), and in any conversation you can say how a field should be written from now on. The
  agent shows the change whole, and it's kept once you select **Save**.
- **Settings has Memories**, where every field's memory is listed and changed by hand, switched
  off, reset or removed. Under AI, **Field agents** turns them all off, **Ask before saving a
  memory** decides whether the agent's changes wait for you, and **Model calls at a field** sets
  how much it may read before it answers.
- **An agent that has nothing to go on asks.** Its question opens as a conversation of its own
  in the sidebar: answer there, and the value comes back at the field with **Use**. The title's
  and the description's agents ask only with **May ask first** switched on in their memory.
- **The agent's buttons at the title and the description are such agents now.** They write as
  before, in the details and in the New item dialog, where Parent has one too.
- **Fixed: typing on after a mistake in a query.** The first letter closed "what's wrong", and
  the letters after it were lost. They land in the query field now.
- **Go to the selected item is last in every view's tools**, with collapse and expand just
  before it. The graph and the list no longer show how many items they hold.
- **The open query field takes only the room the view's tools leave**, so they stay on its row.
- **The list has Go to the selected item.** It opens the item's group, loads as far as its row
  and puts it in the middle. While the list is grouped, **Collapse all groups** and **Expand all
  groups** come before it.

## 0.61.1 — 2026-12-12

- **Show drafts is in the Filter menu**, as its last row, with its switch. While drafts are
  hidden, a "Drafts hidden" chip says so; its × shows them again.
- **Query sits right after Filter** and opens into one text field, with Show and **?** inside
  it. Enter shows the view, as before.
- **A query with a mistake** turns the **?** into a red triangle with a question mark, which
  says right away what's wrong while you go on typing. "How to write a query" is under it.
- **No more Clear button.** Press Escape in the query field to clear every filter, or close the
  field with Query, which clears them too. Escape no longer puts back what was typed.

## 0.61.0 — 2026-12-12

- **A shorter filter bar.** One **Filter** button, or the F key, opens the fields: Tool, Project,
  Kind, Status, Assignee, Sprint and Tags. A field opens its choices, and typing at the fields
  finds a choice in any of them ("bug", a name, a tag). Each field that's filtering is a chip
  that says what's picked, not how many: click it to change it, or its × to take it off. The
  bar was seven dropdowns over up to four rows; with a few filters it's one line now.
- **Each view's own tools are on that line too**, after Show drafts and Query: the list's count,
  Group by and Columns, the board's name, Lanes and "To do · In progress · Done", and the
  Planning view's and the graph's toolbar, which is no longer on the canvas. With many filters
  or in a narrow window they take a line of their own under the filters.
- **Options holds the switches that aren't for every day**, each with a sentence that says what
  it does: on the Planning view Sprints, Critical path and Only planned items, which left the
  filter bar, and on the board Stack under parents. The chart's zoom is beside Today.
- **The graph stays where you left it** after Expand one level or Collapse one level. It went
  back to the whole tree, or to its top-left corner, each time.

## 0.60.1 — 2026-12-12

- **The embeddings model says when it doesn't work.** A model server can list a model it won't
  make embeddings with, and until now duplicate detection then compared words only without a
  word about it, except under Background jobs. Now a change of the embeddings model is tried
  at once, and Settings, AI says under the model why it failed, with Try again.
- **A background job that fails is in sluis's log**, with the reason.

## 0.60.0 — 2026-12-12

- **No more "Use AI" switch.** AI is on as soon as the chat model has its address and its
  name, and off without them; Chat model says which beside its heading. If you had a chat model
  set with AI turned off, AI is on after this update: take the model's name out to keep it off.
  The embeddings model is used whenever it's set, with or without a chat model. An
  `"ai.enabled"` line left in your settings.jsonc is ignored, and goes with your next change.
- **A shorter Settings page.** Each setting shows one sentence of what it does, with the rest
  behind More, and no longer its id (the gear copies it, the search finds it). Short controls
  sit beside the title. Duplicate detection keeps its full explanation.
- **A new settings.jsonc lists every setting.** When sluis makes the file (there's none yet, or
  you did a factory reset), each setting is in it with what it does and its default, as a
  comment. Take the `//` off a line to set it, or set it in Settings, which does the same;
  Reset setting puts the `//` back. A token's setting is there too, showing the secret's name
  it holds, never the token. Your existing file stays as it is.
- **A model server that wants a key shows its models.** With its address and key set but no
  model picked yet, sluis asked the server for its list without the key, so the row kept saying
  the server asks for a key. Now the saved key goes along, and you pick the model from the list.
- **A tool given only its tokens says what it still needs.** With a token saved but no
  organization or project (or, for Jira, no address, email or project), Connections said only
  "Not connected". Now the tool's part and the token's own row say what's missing and where to
  fill it in.
- **Open settings.jsonc is a command now.** Press ⌘K (Ctrl+K) and type "json", "settings file"
  or its name. The button on the Settings page is gone.
- **Settings' search is as wide as the page**, with Changed at the end of its row, and both stay
  at the top while you scroll: look for a setting from anywhere in the list.

## 0.59.0 — 2026-12-11

- **Your settings are a file now: `settings.jsonc`.** Every setting is one line in it, in sluis's
  own folder, and it holds only what you changed. **Open settings.jsonc** in Settings opens it.
  Change it in an editor while sluis runs and sluis follows; your comments in it are kept. A line
  that decides where a token is sent, changed outside the app, waits in Settings for your yes.
  **After this update, set your connections, AI, mapping choices, schedules and notifications
  again in Settings: they aren't carried over.** Your saved tokens are kept, without the day each
  runs out.
- **Settings is one page to scroll**, with its menu beside it following along. A setting you
  changed has a blue bar beside it, and the gear on each row has Reset setting, Copy setting ID,
  Copy as JSON and Show in settings.jsonc. The search finds a setting by a word, and Changed shows
  only what you changed, with how many that is.
- **Secrets have a place of their own**, in Settings' menu above About: every token and key in a
  table, under a name, with what it's opened for, the day it runs out and which settings use it.
  A mark on Secrets in the menu says when one is missing or runs out soon. A token is never a
  setting: its row under Connections or AI is a frame marked "Kept in Secrets", where you add or
  replace it without leaving the row, and no token is ever written in settings.jsonc.
- **The command menu opens short**: only Go to and Create until you type, and typing finds every
  command.
- **Duplicate detection takes more embeddings models.** A model whose vectors aren't 1,024 wide,
  such as Qwen3-Embedding 8B, now works, and so does a llama.cpp address without `/v1`. When the
  server won't make embeddings with the model you picked, Background jobs says so and what to do,
  instead of asking whether it's running.
- **A bug report's screenshot is what you see.** In the app it's now the window's own pixels,
  rather than the page drawing itself again, which came out close but not the same: just what a
  report about how something looks needs. Retake moves the report aside while it takes another.
- **Hide or mark parts of the screenshot**, right in the report: drag over it to cover something in
  black before it leaves your computer, or to draw a red frame around the problem. ⌘Z (Ctrl+Z)
  takes the last box away. The report's buttons are smaller, so more of it fits.
- **Report a bug from the command menu**: type "bug" in the search field, or press ⌘K / Ctrl+K.
- **The window no longer scrolls away.** A sideways scroll over the collapsed agent, or scrolling
  the graph in a small window, could move the whole window and leave an empty band beside it. Now
  only what's in the window scrolls, and the graph and the planning shrink with a small window.

## 0.58.0 — 2026-12-11

- **Report a bug**, from the small bug beside Sync now in the top bar. It takes a screenshot of the
  page and asks what happened; Open GitHub issue form opens sluis's issue form in your browser with
  your report filled in, and copies the screenshot for you to paste there. Reports on GitHub are
  public: the screenshot shows your work items, so attach it only if all of it can be shared. Copy
  report keeps the text to send later.
- **Settings, About** now holds updates: what's going on, Check for updates, and Look for new
  versions (automatically, at start, or only when you ask). The Updates section is gone.
- **The app's icon is in the window's title bar** on Windows and Linux, at the bar's left end, as
  Windows' own title bar has it. Clicking it does nothing; dragging it moves the window, as the
  rest of the bar does.

## 0.57.0 — 2026-12-10

- **sluis is a desktop app** for the Mac, Windows and Linux: one window, everything on your computer,
  nothing in a cluster. The phone version and the installed web app are gone.
- **sluis is open source**, under the Apache License 2.0. What it carries from others, and their licenses,
  is in `THIRD-PARTY-NOTICES.txt` inside the app.
- **Updates come by themselves.** sluis looks for a new version, downloads it in the background and
  checks that it's sluis's own. Restart to update, in the top bar, is your click; nothing restarts by
  itself. Settings, Updates says when sluis looks: automatically, at start, or only when you ask.
  Installed from a `.deb` or `.rpm`, your system's own updater brings new versions.
- **Notifications are back**, as your system's own, while sluis runs: an item assigned to you, a
  comment on yours, the agent's drafts, and sync trouble. A click opens the item. Settings,
  Notifications says which you get, whether a comment's first words show, and sends a test.
- **Your data is copied before a new version changes it**, beside the data folder, and an older
  sluis won't open data a newer one changed.
- **Quitting waits for an apply under way**, so a change sent to Jira or Azure DevOps isn't cut off
  halfway.
- **Settings, Reset** clears what sluis keeps on your computer, a part at a time or all of it.
- **Settings, AI** is where the agent and duplicate detection are turned on, with the models they
  use.
- **Back and forward arrows in the top bar**, as VS Code's title bar has them: they walk the trail
  behind, and each sits disabled at its end. Alt+Left and Alt+Right do the same on Windows and
  Linux; on a Mac, Cmd+[ and Cmd+]. In the app's window they sit in the title bar, small.

## 0.56.0 — 2026-11-27

- **This is me**, under each connection in Settings: sluis asks each tool whose read token it is, and
  shows who it found there. Pick someone else from the people the sync has seen. Mine, the agent's
  "me" and the notifications go by it.
- **Settings closes the selected item**, from the menu's gear and from the command menu; Back brings
  the view back as it was.
