# Work Planner

A personal tool that shows Jira, Azure DevOps and GitHub work items together as a graph, a list, a
board and a planning chart, finds duplicates between the tools, between two connections of one, and within one, and lets an AI agent draft changes that
you review and apply. GitHub's items can be changed since 2026-12-25, with calls that haven't been tried on GitHub yet (step 21). `PLAN.md` has the full plan, and `CLAUDE.md` has the rules it's built under.

## Where it stands

sluis is a desktop app since 2026-12-08 (PLAN.md M27): it runs on your machine, in a window of its own, on a
database in a folder. Until then it ran in a Kubernetes cluster behind a sign-in, with a phone version and
notifications through Web Push; those are gone from this repository.

What each version brought is in `CHANGELOG.md`, which the app shows as What's new. What's still open of each
milestone is in `PLAN.md`, section 19. `docs/progress-log.md` has what changed and why, by date.

## Getting Started

sluis is a desktop app (PLAN.md M27): one process on a database in a folder, in a window of its own. You can
run it from the repository without any tokens first, on recorded data. Then connect your real tools, open the
app, and give it the tokens it needs to make changes (step 11). Step 15 builds the app itself.

**Your tools' addresses, projects, tokens and the AI models are entered on the app's Settings page**, not in
`.env`. The app stores them in its database and seals each token with a key it makes in its data folder (step 5).
That means the app has to run before it can be connected. You create the tokens in
Jira, Azure DevOps and GitHub (steps 3, 4 and 21), then paste them into Settings (step 5). **Tokens never go in chat, a
commit or a log.** `.env` is ignored by git.

Each tool gets two tokens. The **read** token is used by the background sync, which only reads. The
**write** token is sealed with a second key, which the background jobs aren't given, and is used only when you
save an edit, drag a card, create or delete an item, or click Apply in the app's window. Nothing writes in the background or on the agent's behalf (`CLAUDE.md`, hard
rules 1 to 3). You can run everything except editing with only the read tokens.

### 1. What you need

- Node 22.13 or newer, and pnpm through `corepack enable`. Nothing else: the database is
  [PGlite](https://pglite.dev), PostgreSQL built for WebAssembly, which runs inside sluis on a folder.

### 2. Run it without tokens

```bash
pnpm install
cp .env.example .env            # starts with CONNECTORS_MODE=fixtures
pnpm dev
```

and open <http://localhost:5173>. `pnpm dev` runs the desktop app's backend under watch (the api, the background
jobs and the agent, on a database in `.sluis-dev` in the repository) with Vite in front of it: a change to the
page reloads it, and a change to the backend restarts the backend. The backend answers only Vite, which passes on
the key of its run. It runs its migrations when it starts, and its first full sync reads the recorded fixtures.

Then stop it (Ctrl+C) and compare the counts:

```bash
pnpm sync:verify                # counts per project and type, in the tools and in .sluis-dev
```

If it ends with "All 8 rows match", your setup works. (With `CONNECTORS_MODE=fixtures`, sluis reads the recorded
fixtures and needs no connection. Settings says so, and connections saved there are kept but not used.) The tools
beside `pnpm dev` (`sync:check`, `sync:verify`, `fixtures:record`) open the same folder, so stop `pnpm dev` before
running one; it says so if you didn't.

Fixture items stay in the folder until you clear it. Before connecting real tools, start with an empty one so they
don't sit next to your real items: stop `pnpm dev` and remove `.sluis-dev`, or use **Settings**, **About**, **Reset…**.

### 3. Create a Jira token

You create the token here, in Jira. You enter everything in step 5, on the app's Settings page, where **How to get
it** at a token's row has these steps in short. Have these four values ready:

| Field on the Settings page | What it is |
|---|---|
| Address | What the sync calls. Not your site's own address: see below |
| Account email | The email of your Atlassian account |
| Read token | The token you create below |
| Projects | Project keys, separated by commas, such as `SHOP,PAY`. Use the key, not the project's name: it's the prefix of an issue, `SHOP` in `SHOP-14`. A project named "Webshop" can have any key |

**Find the Address:**

1. Open Jira in your browser. The address starts with your site: `https://<your-site>.atlassian.net`.
2. Open this, with your own site name. It works without signing in:

   ```
   https://<your-site>.atlassian.net/_edge/tenant_info
   ```

   It shows your cloud id: `{"cloudId":"a436116f-02ce-4520-8fbb-7301462a1674"}`.
3. Put the cloud id at the end of Atlassian's gateway address:

   ```
   https://api.atlassian.com/ex/jira/a436116f-02ce-4520-8fbb-7301462a1674
   ```

The right value depends on the kind of token. This guide uses a scoped token, because that's the only
kind that can be read-only:

| Token | Address | Can it write? |
|---|---|---|
| Scoped ("Create API token with scopes") | `https://api.atlassian.com/ex/jira/<cloudId>` | No, only what its scopes allow |
| Classic ("Create API token") | `https://<your-site>.atlassian.net` | Yes, anything your account can do |

A scoped token doesn't work with your site's own address
([Atlassian](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)).
Links to issues in the app still point at your site: the sync asks Jira for its address.

**Create the token:**

1. Go to <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. Select **Create API token with scopes**. Not the plain "Create API token": that one can do
   everything your account can, including writing.
3. Name it `work-planner-read`.
4. Pick an expiry date, up to 365 days out. Write it down: you enter it as the "Runs out on" day in step 5.
5. Select the **Jira** app.
6. Select these scopes:

   | Scope | Needed for |
   |---|---|
   | `read:jira-work` | Searching issues, projects, statuses, the field list |
   | `read:jira-user` | People's names and emails on issues |
   | `read:board-scope:jira-software` | Reading a board |
   | `read:board-scope.admin:jira-software` | Reading a board's columns |
   | `read:sprint:jira-software` | Reading sprints |
   | `read:project:jira` | Reading a board's project |
   | `read:issue-details:jira` | Reading a board |

7. Select **Create**, then **Copy to clipboard**, and keep it until step 5, where you paste it into the
   **Read token** field. You can't see it again later.

If the token dialog doesn't let you combine these, or `pnpm sync:check` (step 6) reports a missing
scope, see [Troubleshooting](#troubleshooting). The full table per call is in
`docs/notes/jira-read-api.md`.

### 4. Create an Azure DevOps token

You create the token here, in Azure DevOps. You enter everything in step 5, on the app's Settings page. Have
these three values ready:

| Field on the Settings page | What it is |
|---|---|
| Organization | Your organization: `example` in `https://dev.azure.com/example` |
| Projects | Project names, separated by commas, exactly as shown, such as `Phoenix` |
| Read token | The token you create below |

**Create the token**
([Microsoft](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate)):

1. Sign in at `https://dev.azure.com/<your-organization>`.
2. Open **User settings** (the icon next to your picture, top right), then **Personal access tokens**.
3. Select **+ New Token**.
4. Name it `work-planner-read`.
5. Under **Organization**, pick your one organization. Don't pick "All accessible organizations":
   Microsoft is retiring those global tokens.
6. Set an expiry date. Write it down: you enter it as the "Runs out on" day in step 5.
7. Under **Scopes**, choose **Custom defined**, select **Show all scopes** if you don't see them all,
   and tick only:
   - **Work Items: Read**
   - **Project and Team: Read**
8. Select **Create** and copy the token. You paste it into the **Read token** field in step 5. You can't see it again later.

If your organization uses Microsoft Entra ID, a token that hasn't been used for 90 days goes
inactive. The sync uses it all the time, so this only matters if the app has been off for a while.

### 5. Make the keys and connect your tools

This step has five parts: the keys, starting the app on live data, saving your connections on the Settings page,
a look at the mapping sluis made for them, and who you are in each tool.

**One tool is enough.** Connect only the tools you use, and skip the steps for the others: step 3 without Jira,
step 4 without Azure DevOps, step 21 without GitHub. The app speaks only of the tools in use: the ones you connected,
and any whose items are still here. With one in use there's no **Tool** to filter or group by, no Tool column and no
dot beside an item's id, the agent is told of that tool alone, and a sprint and a label are called what that tool
calls them ("Iteration" with Azure DevOps or GitHub alone, "Labels" with Jira or GitHub alone).

**a. The keys.** The app seals every token it stores (AES-256-GCM), so the database never holds one in the
clear. It makes the two keys itself, the first time it starts on a data folder: `settings.key` seals the read tokens
and the models' keys, and `write.key` seals the write tokens (step 11). The background jobs get the first alone,
so they can never open a write token; the agent gets neither. Both are files in the data folder, readable by you
only. If one is lost, nothing is lost but the tokens it sealed, which you save again (`docs/runbook.md`, "The keys
are lost or changed").

**b. Start the app on live data.** Set `CONNECTORS_MODE=live` in `.env`, then:

```bash
pnpm dev
```

and open <http://localhost:5173>. A new data folder starts with nothing connected: the background jobs wait, and
the app opens on a start page with a button for each tool to connect.

**c. Set your connections.** Select the gear at the bottom of the menu to open **Settings**. The settings are one
list to scroll: **Connections**, **Mapping**, **AI**, **Terminals**, **Keyboard shortcuts**, **Planning**, **Notifications** and **Background jobs**. The menu
down the left side brings a section into view and follows the list as you scroll. Under a line in that menu is what
isn't a setting, each on a page of its own: **Variables**, **Secrets** and **About** (with updates: Check for updates, and Look for new
versions; and **Reset…**, to start over). Above the list, the search field finds a setting by a word, and **Changed**, at its end,
shows only the settings you changed; both stay at the top while you scroll. To open the file itself, press ⌘K (Ctrl+K) and type **Open settings.jsonc**.

Every setting is a row that saves by itself: a switch or a choice at once, a text field when you leave it or press
Enter (Escape puts back what was there). A row you changed has a blue bar beside it. The gear at a row's right has
**Reset setting**, which puts it back to its default, **Copy setting ID**, **Copy as JSON** and **Show in
settings.jsonc**. What you change is written to `settings.jsonc` in the data folder, one line per setting; a
connection's settings are together, inside `"connections"` and under the connection's name, with what you changed of its
mapping under `"mapping"` there. A file
sluis makes lists every setting with what it does and its default, each as a comment (`//`) until you set it:
[docs/settings.new.jsonc](docs/settings.new.jsonc) is what a new one looks like. Only the lines without `//` are set.
No token is ever in that file: a token's setting holds the name of its secret, such as `${secret:jira.read}`.

**Connections**, which is first, lists the connections you set up, each with where it is, its projects and how it's
doing. Select one to unfold its settings. The list's last row, **New connection**, adds one: pick its tool there, and
its settings unfold to fill in:

- **Azure DevOps:** the organization and the projects.
- **GitHub:** the Projects, each by its owner and number or its address (step 21).
- **Jira:** the address, the account's email and the projects.

A tool can have several connections, each to another site, organization or account. What one is **shown as** is its
first setting. Its name in the file is made for it and stays: the first of a tool has the tool's own, `jira`,
`azureDevOps` or `github`, and the next ones a number, such as `jira-2`, with the secrets `jira-2.read` and
`jira-2.write`. For a name of your own, write the connection in the file:
`"connections": { "work": { "tool": "jira", "title": "Work", … } }`. The name is lower-case letters, digits and hyphens.
Its `"tool"` line says which tool it's of. Because that line decides where a token is sent, sluis asks before it
uses a connection you wrote in the file, at the top of Settings. Every connection is read, each with its own
tokens and mapping, and an item is changed with the write token of the connection it was read from. One site or
organization is read once: a second connection to the same one is refused on the page, and one written in the
file is kept and shown as **Not read**. Where a tool has more than one connection, sluis says which an item is
of: in its details, and beside a project's name when you make a new item.

A text that isn't secret can have a name too. **Variables** lists what sluis knows of this computer, such as
`machine.clusterAddress`, its address as a terminal's container reaches it, and the ones you add with **New variable**.
Any setting can name one, as `${variable:machine.clusterAddress}`; **Copy** beside it copies that text. The setting
follows when the variable changes. Yours are kept in `variables.jsonc`, beside `settings.jsonc`.

- **The tokens** aren't settings: sluis keeps them in **Secrets**, each under a name (`jira.read`, `jira.write`,
  `azure-devops.read`, `azure-devops.write`, `github.read` and `github.write` to start with). A connection's read token and write token rows are a
  frame marked **Kept in Secrets**, which shows the secret's name and whether a token is saved under it. Select
  **Add the token** in the read token's frame, paste the token, pick the day it runs out (the day you picked when you
  created it) and select **Save in Secrets**. The app warns two weeks before that day. Leave the write tokens for
  now: step 11 adds them. A saved token is never shown again. **Secrets**, in the menu, lists them all in a table,
  with **Replace** and Remove beside each and which settings use it, and carries a warning mark in the menu when one
  is missing or runs out soon.

A part's badge says Not connected, No read token, Read-only or Connected. **Remove connection** asks first, puts
the tool's settings and its mapping back as they were at the start, and leaves its tokens saved under Secrets.

Setting a connection starts the tool's first read by itself, and changes nothing in Jira, Azure DevOps or GitHub. Nothing
needs a restart: the background jobs use the connection from their next run.

You can also change `settings.jsonc` in an editor while sluis runs: it follows the file, and `settings.schema.json`
beside it names every setting for the editor. To set one there, take the `//` off its line and change its value. One thing differs from changing it in the app:
a line that decides where a token is sent, what a change of yours writes, what the agent may do without asking, or
what a terminal runs and reaches isn't used until you say yes to it in Settings, which asks at the top.
`docs/runbook.md`, "settings.jsonc", says which lines those are, and what to do when a line isn't used or the file
has a mistake.

The Azure DevOps organization can't be changed while work items of another organization are stored, because
item ids are numbers per organization. Switching needs an empty one: **Settings**, **About**, **Reset…**, or a new data folder.

**d. Look at the mapping, and pick your boards.** Which field holds the story points, which one the sprint, and
which boards there are differs per Jira site and per Azure DevOps process. Before a tool's first read, the worker
looks in it and fills that in, so there's no file to write. Open **Settings**, **Mapping** to see what it found.
There is one block per connected tool:

- **Jira:** the Story points, Sprint, Rank and Start date fields, each with the name Jira gives it. A site often has
  two story point fields (one for company-managed projects, one for team-managed); the other one is under
  **Found**, one click away. Then the issue types that count as another kind (Bug is a bug to start with), priority
  names of your own, and the boards.
- **Azure DevOps:** the Story points field (several when your projects use different processes), what Resolved
  counts as, the date fields with their time zone, the work item types that count as another kind, and the boards.
- **GitHub:** the issue types that count as a kind, and what a Status means (step 21).
- **Jira: boards** and **Azure DevOps: boards** start with every board switched off. Switch on the ones you want in
  the board view. Items are synced from the whole project either way. A GitHub Project's board is read with the Project.

A change here changes nothing in Jira, Azure DevOps or GitHub. It starts a full sync, because every item is read differently
with another mapping. What the worker found counts until you choose something else, and **Reset** on a row goes back
to it. **Look again** has the worker look in the tool once more, for a board or field made since.
If the block says sluis couldn't settle the fields by itself (a site with no field named like story points, or a
token that can't read the field list), nothing is read from that tool until you fill them in here: step 6 shows
what the tool has.

Planning dates need nothing for Azure DevOps unless you're not in the Netherlands: it stores a picked day as
midnight where you are, so set **Azure DevOps: time zone of dates** (for example `Europe/London`) if dates show a day off.
For Jira, the **start date field** is the timeline's "Start date"; without it issues have a due date and no start.

You enter the AI models on the same page, in steps 12 and 13.

**e. Who you are.** Your own name at the top of the **Assignee** filter, the agent's "me" and what you're notified about go by which person you are in each tool. You don't
have to say: the sync asks each tool whose read token it is, and takes that person as you. Under each connected
tool on **Settings**, **Connections**, **This is me** shows who was found, as "Your Name (the read token's owner)".
It appears once the connection has been read, so give a new connection a couple of minutes, or start the sync from
**Background jobs**. If the token isn't your own (a shared or service account), or the tool didn't say, pick
yourself from the list: it holds the people the sync has seen in that tool. Your pick is saved at once and stays
until you change it; to go back to the token's owner, pick the first entry of the list, or select **Reset**.

Azure DevOps has no call a read token may make that names its owner, so there the sync looks for the newest work
item you are assigned, made or changed, and reads who you are from it. With no such item in the projects you
connected, it can't tell, and you pick yourself (`docs/notes/who-am-i.md`).

### 6. Check access

```bash
pnpm sync:check
```

It reads the connections, the read tokens and the mapping you saved in step 5 from `pnpm dev`'s data folder, so
stop `pnpm dev` first. This tries every read the sync depends on, says what works and what to do about
what doesn't, and prints what each tool offers for the mapping, which is what **Settings**, **Mapping** offers too:
Jira's story point, sprint, rank and start date fields and its boards, Azure DevOps's story points field and each
team's boards, and a GitHub Project's Status options and issue types:

```
Jira:
  ok   Reach the site: https://example.atlassian.net
  ok   Read the field list: 7 fields
  ok   Read the fields of SHOP: 12 fields of its own on 4 issue types
  ...

For the mapping, on Settings, under Mapping. The worker fills these in by itself at a tool's first read; the boards are yours to pick there:

  Jira:
    Story points field: customfield_10016 ("Story point estimate"), customfield_10028 ("Story Points")
    Sprint field: customfield_10020 ("Sprint")
    Rank field: customfield_10019 ("Rank")
    Start date field: customfield_10015 ("Start date")
    Boards, by id:
      42: "SHOP board" (scrum, SHOP)
      43: "SHOP support" (kanban, SHOP)
  Azure DevOps:
    Story points field: Microsoft.VSTS.Scheduling.StoryPoints
    Boards, by project, team and backlog:
      "Phoenix", "Phoenix Team", "Epics"
      "Phoenix", "Phoenix Team", "Features"
      "Phoenix", "Phoenix Team", "Stories"

Everything could be read. Next: start sluis, and run the full sync from Settings, Background jobs.
```

That's what it prints on the sample data (`CONNECTORS_MODE=fixtures`), after a first line that says it checks the
recorded answers and not your tools; on your tools the names and numbers are yours. The sample data has no GitHub
Project. With one connected there's a part for GitHub as well: who the token is, then each Project with its fields,
its Status options, its issue types and how many issues it holds, and under the mapping a line `Status options:`
and a line `Issue types:`.

Fix what a line says on the Settings page and run it again until every line says `ok`. It only reads: the tools,
and the settings from the data folder.

**Read the fields of** counts each project's own fields, beyond the ones sluis shows already: in Jira the fields of
each issue type's create screen, in Azure DevOps each work item type's (`PLAN.md` M35). In Jira this needs the
**Create issues** permission in the project for the token's account; without it the line is a warning, the sync
still runs, and the project's own fields don't show in sluis.

### 7. Run the first sync

Saving a connection in step 5 already starts its first read. **Settings**, **Background jobs** shows it running
and how it ended; **Run now** beside the full sync reads everything again. A large project can take a few minutes.
Then stop `pnpm dev` and compare:

```bash
pnpm sync:verify      # counts per project and type, in the tool and in the data folder
```

It should end with "All N rows match". Azure DevOps test cases, test plans and other
types outside Epic, Feature, Requirement, Task and Bug aren't synced, so they don't count.

### 8. Keep it in sync

The background jobs run inside sluis, so they run whenever `pnpm dev` (or the app) does. They poll every 2
minutes and do a full sync at 02:00 in this machine's time zone. Settings,
**Background jobs**, changes both times, shows how each job's last run went, and has Run now. To see that it
works, change something in each tool, wait up to 3 minutes, and look at the item in the app. To see a deletion
without waiting for the night: delete a test issue in Jira, select **Run now** beside the full sync, and the item
is gone from the views.

What was synced, through Vite, which adds the key:

```bash
curl http://localhost:5173/api/meta
```

`lastError` per project in that response says what went wrong in the latest sync, if anything. If a port is taken,
set `PORT`, `INTERNAL_PORT` or `AGENT_PORT` in `.env`: the backend uses 8780, 8781 and 8790 on 127.0.0.1.

**Tracing:** set `OTEL_EXPORTER_OTLP_ENDPOINT` to an OpenTelemetry collector's address, in `.env` for `pnpm dev` or
in the shell for `pnpm desktop`. sluis then sends its traces and metrics there, and the agent its own
(`docs/notes/observability.md`). Without it nothing leaves the machine, and the log goes to the console.

`docs/runbook.md` has rotating tokens, re-syncing, lost keys, the log, and Reset.

### 9. Record real fixtures

The connector tests run on fixtures written by hand from the documentation. Once your tokens work,
record the real thing, so the tests can check real responses. It uses the connections and read tokens saved
in step 5, from `pnpm dev`'s data folder (stop it first):

```bash
pnpm fixtures:record   # writes packages/connectors/fixtures/recorded/
pnpm test
```

It reads a small sample, and replaces names, emails, titles, descriptions, tags and your project,
team and organization names. Of each project's own fields it keeps the shape, and replaces what a custom field is
called and every value a field offers (`Field 3`, `Option 2`), because those often name teams and customers.
It refuses to write a file its leak check flags. **Read through the files before committing them:** only you know
which other words in there are sensitive.

A recording made before 2026-12-19 has no calls for the projects' own fields. The tests accept that, and check the
fields once you record again.

### 10. Open the app

With `pnpm dev` running (step 2, or step 5b on your own tools), open <http://localhost:5173>. Every view is its URL, so you can bookmark or send any of them. No tokens yet?
`CONNECTORS_MODE=fixtures` syncs the recorded fixtures (step 2).

Editing needs the write tokens from step 11, pasted into Settings. With `CONNECTORS_MODE=fixtures`, edits go to a pretend
tool inside sluis instead, which starts from what's in the database and forgets everything when the backend
restarts. That's enough to try the screens without touching Jira or Azure DevOps.

Run the browser tests with `pnpm test:e2e`. They bring their own database, in memory, and need no tokens. The first
time, install the browsers with `pnpm --filter @planner/web exec playwright install --with-deps chromium webkit`: WebKit,
the desktop app's window on a Mac and Linux, runs `e2e/webkit.spec.ts`.

### 11. Let the app make changes: write tokens

Editing, dragging cards, creating, linking and deleting items need a second token per tool, one that can write.
GitHub's is in step 21, with what it can change so far. Only
the app's window can have it used, and only when you click: Save, a drop on the board, Create, Delete, or Apply. The
background jobs keep the read-only token, and the agent (step 12) never gets either.

**Try it on a test project first**: an Azure DevOps organization and a Jira site of your own, with nothing in them that matters, are
fine for this. A delete in Jira is permanent.

You add each token in its tool's **write token** row on Settings, under Connections: select **Add the token** in
the row's frame, paste it, pick the day it runs out (the app warns two weeks before) and select **Save in Secrets**. Never in chat or `.env`. The write tokens are sealed with `write.key` (step 5a),
so the background jobs can't open them.

**a. Create the Jira write token**
([Atlassian](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)):

1. Go to <https://id.atlassian.com/manage-profile/security/api-tokens>, signed in as the account in the Jira block's Account email.
2. Select **Create API token with scopes**. It has to be the same kind as your read token, because both use
   the block's Address, and the `api.atlassian.com` address only works with scoped tokens.
3. Name it `work-planner-write`.
4. Pick an expiry date, up to 365 days out. Write it down for the **Runs out on** day.
5. Select the **Jira** app.
6. Select these scopes, and nothing else:

   | Scope | Needed for |
   |---|---|
   | `read:jira-work` | Reading an issue right before a change, to catch an edit someone else made, and right after, to store the result. Also listing the transitions a status change can use |
   | `read:jira-user` | People's names and emails on the issue read after a change |
   | `write:jira-work` | Editing fields, changing status, creating, deleting and linking issues, and adding a link to an Azure DevOps item |
   | `write:issue:jira-software` | Reordering cards on a board, which Jira calls ranking |

7. Select **Create**, then **Copy to clipboard**. You paste it in part c.

A token can't do more than its account. Your account needs these project permissions in each project you edit:
*Browse projects*, *Edit issues*, *Transition issues*, *Create issues*, *Assign issues*, *Link issues*, *Schedule
issues* (for reordering) and *Delete issues*. A project administrator has them all. To see yours, open this in a
browser where you're signed in to Jira, with your own site and project key:

```
https://<your-site>.atlassian.net/rest/api/3/mypermissions?projectKey=SCRUM&permissions=BROWSE_PROJECTS,EDIT_ISSUES,TRANSITION_ISSUES,CREATE_ISSUES,ASSIGN_ISSUES,LINK_ISSUES,SCHEDULE_ISSUES,DELETE_ISSUES
```

Each permission should say `"havePermission": true`. The scopes per call are in `docs/notes/jira-write-api.md`.

**b. Create the Azure DevOps write token**
([Microsoft](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate)):

1. Sign in at `https://dev.azure.com/<your-organization>`.
2. Open **User settings** (the icon next to your picture, top right), then **Personal access tokens**.
3. Select **+ New Token**.
4. Name it `work-planner-write`.
5. Under **Organization**, pick your one organization, not "All accessible organizations".
6. Set an expiry date. Write it down for the **Runs out on** day.
7. Under **Scopes**, choose **Custom defined** and tick only **Work Items: Read & write**. Every call the api makes
   is covered by that one, including reordering on a board and deleting. It doesn't need *Project and Team*.
8. Select **Create** and copy the token. You paste it in part c.

Your account needs **Basic** access, not Stakeholder, and to be in the project's **Contributors** group. That covers
editing, moving, reordering, and deleting, which sends an item to the Recycle Bin. Stakeholders can't delete
([Microsoft](https://learn.microsoft.com/en-us/azure/devops/boards/backlogs/remove-delete-work-items)). The app
never destroys an item for good.

**c. Paste them into Settings**, as the start of this step says: at the tool's **write token** row, or under
**Settings**, **Secrets**, with **Add** beside `jira.write` or `azure-devops.write`. This works the same in
`pnpm dev` and in the app, and needs no restart: the writers follow at once. Under **Connections** its entry changes from
Read-only to Connected.

Without a tool's write token, editing an item of that tool says so, and everything else keeps working.

**d. Only the app's window can use them.** `write.key` is handed to the settings and apply routes alone, which
answer only what carries the key of this run; the background jobs and the agent never get it. A test holds that
(`apps/desktop/src/desktop.test.ts`, "no job can open that token").

**e. Try each kind of change** on a test item: change the title, change the status, drag the card to another column
and up or down within one, create an item, link two items, then delete one. Each should show in the tool within a few
seconds, and in the app in the item's details under **Activity** (click the item to open them), where a field change
has a **Revert** button.

**To rotate a token:** `docs/runbook.md`, "Rotate a token". Nothing restarts.

### 12. Turn on the agent

Agents draft and never change an item: the chat agent, a field's agent and the duplicate judge make a draft at
most. The agent reaches the api only through the api's internal port (8781), with a token
sluis makes at each start, which reads and drafts and can't apply anything; it holds no Jira, Azure DevOps or GitHub token.
Its drafts wait for you in each item's details, where you apply or discard them.

1. Reach a chat model: any server with OpenAI's API that this machine can reach, such as llama.cpp's
   `llama-server` started with `--jinja`. Without one, `pnpm --filter @planner/agent fake-llm` answers from a
   script on port 18099.
2. Open the app, open **Settings** (the gear at the bottom of the menu) and open **AI**. Fill in the chat model
   first: its **address** (such as `http://127.0.0.1:8080/v1`, or `http://127.0.0.1:18099/v1` for the fake one) and
   its **name**: once the address answers, the field offers the server's own list. If the server gives no list, the
   field says why and you type the name. A server that asks for a key (such as a `llama-server` started with
   `--api-key`) gets it under **Secrets**: select **Add** beside `chat.key`. **Agent effort** is one of the levels
   the server names for that model (llama.cpp's server tells; for another server the page offers the usual ones).
   It stays on Low unless you've measured better. Under the model's name is its **context**, the tokens a question's
   conversation may hold, as llama.cpp's server says it (its `--ctx-size`, shared by its `--parallel` slots): how many model calls a question
   gets follows from it, and so does how much of an MCP server's result it reads (a tenth) and gets back with a
   later question (a hundredth). A server that doesn't say is counted as 64,000. **Compaction**, on unless you
   turn it off, clears older tool results from what the model is sent when a question or a field's press nears
   that context, so it can read on; the sidebar keeps them either way. There's no switch for AI: it's on once the chat model has its
   address and its name, which **Chat model** says beside its heading (**AI is on**), and off without them, when
   the app shows no agent at all. Each row saves by itself. No restart: the agent asks which chat model before each
   answer, and its sidebar appears on the right of every page.
3. **Give a field an agent.** A field of a work item can have an agent of its own: a button at the field that
   writes it or suggests a value for it. Each has a memory, which is its task and what you told it to keep in mind.
   The title and the description come with one; the other ten (Type, Status, Assignee, Priority, Sprint, Labels,
   Points, Parent, Start date, End date) have none until you give them one.
   - Open an item's details and point at a field, such as Priority. A small **+** appears beside it: select it. The
     agent's sidebar opens with the task proposed for that field. Select **Save**, or first say in the message box
     what it should do differently.
   - The field now has two buttons: the agent's, and a speech balloon. Select the agent's button. Under the field
     you get a value with its reason, and **Use** and **Not this**. **Use** is the same as choosing the value
     yourself: it becomes a draft, and nothing reaches the item's tool before you select **Apply**.
   - When it's wrong, select **For next time** and type what should be different ("an outage that stops customers
     from paying is Critical"). That's added to what the field's agent keeps in mind, and it offers to try again.
   - When it has nothing to go on, it asks. The question opens as a conversation of its own in the agent's sidebar:
     answer there in your own words, and the value comes back under the field with **Use**.
   - The title's agent writes a title from the description, into the title's own field: Enter keeps it, Esc keeps
     yours. The description's improves the wording of what's there, in the description's editor.
   - The **New item** dialog has agents of its own for these two, at the right end of each field, and Parent's.
     Its title's writes a title from the description; its description's writes a first description from the title
     and whatever notes you typed, with **put mine back** under it. They keep to the item's Title and Description
     rules as well as their own: see **Follows** below.
   - To run a field's agent at many items at once, ask in the agent's sidebar: "run the title agent for each item
     in this list", with the eye on so it sees the list. It runs that field's agent at each item in turn, at most
     50 at a time (10 for the description), and its step says how far it got. What each gives becomes a draft of
     the agent's, which you review and apply as any draft: **See the drafts** under its step. What it asked, and
     where it had nothing to suggest, is in its answer.
4. **Change what a field's agent remembers.** Three ways, and all three end in the same memory:
   - The speech balloon at the field opens a conversation about that field's agent. Say it short: "at most eight
     words", "drop the second one", "switch it off". The agent shows the change whole; it's kept once you select **Save**.
   - In any conversation, say how a field should be written from now on ("from now on, titles name the component first"). The
     agent proposes the rule, and it waits for your **Save** the same way.
   - **Memories**, in the menu on the left, lists every memory: select a field there to change its task, add, change
     or remove what it keeps in mind, switch it off (its button goes, the memory stays), **Reset** the title's or
     the description's to how sluis came with it, or **Remove** another field's. **Add a field agent**, under the
     list, finds a field without one by its name and shows the task proposed for it: **Add its agent** gives it one
     without the sidebar. **May ask first**, for the title and the description, lets their agent ask one question in
     place of writing when the description gives it too little. A field's page has a section for each place its
     button is: **Details side panel** for an item's fields, and **New item dialog** for the title, the description
     and the parent, each with an agent of its own. The dialog's Parent uses the details' until you select **Give it
     its own agent**.
   - The title's and the description's agents, in both places, come with a few rules to start with, shown as
     **sluis**'s: change or remove them as you like, and **Reset** brings them back.
   - **Follows**, under what a memory keeps in mind, lists other memories whose rules it keeps to as well, with
     those rules: **Follow…** adds one, the × stops following it. New item's Title follows Title and its
     Description follows Description to start with, so a rule you give the one holds for the other.

   A memory is said to the model at every press of that field's button, so keep it short: a task of at most 2,000
   characters and, in all, 1,000 characters to keep in mind. It isn't a setting and isn't in `settings.jsonc`: the
   agent may propose a change to a memory and can never change a setting. The settings that go with it are under
   **Settings**, **AI**, **Memories**: **General knowledge** (item 5 below), **Field agents** (off, no field shows a button and the memories wait as they are), **Ask before
   saving a memory** (off, a change the agent proposes is saved at once, and Memories says what it changed; turning
   it off in the file wants your yes in the app first, as step 5c says), and **Model calls at a field** (how often
   a press may call the model: by itself 3, or 5 while a tool of an MCP server is on; fewer is quicker, more lets it
   read more items first).

5. **Tell the agent what it should know.** The agent in the sidebar has a memory of its own: short sentences about
   you and your work ("Sprints run two weeks, from Thursday to Wednesday", "When I say the release, I mean the epic
   Checkout redesign"). It reads them with every question.
   - Just say it in a conversation. When you tell the agent something that will matter later, it proposes to keep
     it, and the sentence shows under its answer with **Save** and **Don't save**. Correct it the same way: "no,
     sprints start on Monday".
   - **Memories**, **General knowledge** has the list. Add a sentence, change one in place with the pencil, or
     remove one. **Talk about it** opens a conversation about it.
   - To have the agent ignore the list for a while, switch **General knowledge** off in **Settings**, **AI**,
     **Memories**. The list stays as it is.
   - At most 3,000 characters together and 300 a sentence: it's said to the model every time.
6. **Give it a skill.** Where a memory is a sentence, a skill is how a kind of task is done: the agent sees its name
   and description with every question, and reads the rest only when a question fits.
   - Ask for one in a conversation: "Make a skill of how I want a bug report: count the open bugs first, then
     name each with who has it, and end with the ones nobody has." It shows under the answer, whole. Select **Save and
     switch on**.
   - Or make a folder in `skills`, in the data folder (**Settings**, **AI**, **Skills**, **Open the folder**), with a file
     `SKILL.md`, and switch it on in **Settings**, **AI**, **Skills**. The folder's name is the skill's: small letters, digits
     and hyphens. Say in the description when to use it:

     ```markdown
     ---
     name: bug-report
     description: How a report on bugs is made. Use it when asked how the bugs stand.
     ---

     1. Count the bugs that aren't done, in every tool.
     2. Name each one with who has it, and last the ones nobody has.
     ```

   - Use it: ask "How do the bugs stand?", and the agent says it read the skill. Or name it yourself: type `/` in
     the message box and pick it.
   - A skill from elsewhere is a folder you copy in. Read it before you switch it on: the agent does what it
     says. Nothing in one is run, so a script in it is only text.
   - Change one by saying so ("from now on a bug report also says how old each bug is"), or with the pencil on its
     row. With **Ask before saving a skill** off, the agent's changes are saved at once, and **Skills** says
     what it wrote. A new one stays off until you switch it on.
   - **Have it learn from a conversation.** Type `/learn` in the message box when a conversation went the long
     way, or you corrected the agent: it reads what you said and what it did, and proposes at most three things
     to keep, a sentence it should know or a skill, each with **Save** and **Don't save**. "Nothing to keep" is a
     fine answer. It never reads what a page or a work item said, only what you and the agent said. What it
     proposes also waits at **Memories** and in **Settings**, **AI**, **Skills**, with the conversation it's from, unless
     you switched asking off; a skill stays off either way. It only looks back when you type `/learn`.
7. **Edit the memories as text.** Everything on the Memories page is kept in `memories.jsonc` in the data folder.
   Press ⌘K (Ctrl+K) and type **Open memories.jsonc**, or select the button with that name in **Settings**, **AI**,
   **Memories**:
   the file opens in your editor, with comments that say what each part takes. sluis follows the file while it
   runs, and keeps your comments when it writes in it. A sentence is a text between double quotes:

   ```jsonc
   {
     "knowledge": { "knows": ["Sprints run two weeks, from Thursday to Wednesday."] },
     "fields": { "title": { "keepsInMind": ["Titles are at most eight words."] } }
   }
   ```

   When the file has a mistake, the Memories page says which line. Until it's fixed, sluis goes on with what it
   read before and writes nothing in that part of the file. No token or key belongs in it: sluis refuses a sentence
   that reads like one.

`pnpm eval:agent` asks the agent the questions in `evals/agent/cases.yaml` against the sample data and prints a pass
rate. It runs on its own in-memory database and names its own model, so it takes `LLM_BASE_URL` and `LLM_MODEL` (and
`LLM_API_KEY`) from the shell, not from Settings. `docs/notes/agent-evals.md` has the results so far.

`pnpm eval:memories` asks the same model whether what a field's memory keeps in mind changes what its agent writes:
it writes titles and descriptions for the made-up descriptions in `evals/agent/field-memories.yaml`, without a memory
and with each one listed there, and says how often a memory was followed and whether the rest of the field's task
still held (`-- --runs 5 --field title --out results.json`). With `-- --ask` it runs May ask first: whether the
agent asks when a description gives it nothing to go on, and writes when it gives enough. It takes the model from
the shell as `pnpm eval:agent` does, opens no database and reaches no tool. `docs/notes/memories.md` has what was
measured.

`pnpm eval:fields` presses the agent's button at a field you choose or set, such as Priority, on the sample data. A
case in `evals/agent/fields.yaml` names the field, the item, what the field's memory keeps in mind and what a right
answer is; the press runs through the agent's own code and the api's agent port, on an in-memory database
(`-- --runs 5 --only priority-outage --calls 4 --out results.json`, and `--show` prints what one press says to the
model without calling it). It takes the model from the shell as the other two do, and `docs/notes/memories.md` has
what was measured.

**The MCP endpoint** has the same tools for another MCP client, through sluis's own port. Point the client at
`http://127.0.0.1:8780/agent/mcp` with the header `Cookie: sluis_key=<the run's key>`: the key in the address
`pnpm desktop` printed (step 14), which changes at every start, or one of your own that stays, given with
`SLUIS_KEY=<32 or more letters and digits> pnpm desktop`. Every tool is on until you switch it off: **Settings**,
**AI**, **MCP servers**, where sluis is the first row, built in. Open it and untick a tool or a group (Read, Draft,
Show); another client and a terminal's program no longer get it from their next message, and the chat keeps its own.

### 13. Duplicates

**Duplicates** are found one item at a time: **Scan for duplicates** in an item's details (or ask the agent
whether an item is tracked twice) compares it with every open item, by meaning and by words, shows the ten
closest after about a second, and the AI judge gives them a verdict a few seconds later, about 8 s in all. Nothing
searches in the background, and nothing changes in the tools until you decide.

They're off by default, because comparing by meaning needs an embeddings model. On the Settings page, in **AI**,
turn **Duplicate detection** on and fill in the embeddings model (without one, duplicate detection
compares words only; without a chat model, nobody judges what it finds): its **address**, its **name**, and its key under **Secrets** (`embeddings.key`) when the
server asks for one. A `llama-server` that has several models answers for an embeddings model too, at the chat model's
address; or run a second one with `--embedding --pooling last`. Type the address and pick the model from the list.
The model has to make 1,024-wide vectors, as Qwen3-Embedding 0.6B does. Without an embeddings model a scan compares
words only. No restart. The background jobs then embed every open item, and after that only what
each sync changed. Then:

1. Open an item, then **Possible duplicates** › **Scan for duplicates**. **Settings**, **Background jobs** shows
   how the last scan went.
2. Decide on what it suggests: **Same work** links the two in this app; **Not the same** keeps them apart.

The judge shares the chat model: while you chat, a scan's verdicts wait their turn, and its closest items show
anyway. The judge doesn't think by default (**Judge effort**, under Duplicate detection: Off (quickest)), which
keeps it at about 7 s; Low makes it think, for 20 s and more (`docs/notes/duplicate-scan.md`). Those times were
measured in the cluster; a scan in the desktop app with an embeddings server is still to try (`docs/notes/desktop.md`).

To measure it on your data, run the eval. It reads your connections from `pnpm dev`'s data folder (stop `pnpm dev`
first), syncs your projects with the read tokens into an in-memory database and scans the items in
`docs/notes/duplicate-test-data.md`. Nothing it does reaches the tools. It takes the model settings from the shell
or `.env`, not from Settings:

```bash
EMBED_BASE_URL=http://127.0.0.1:8080/v1 LLM_BASE_URL=http://127.0.0.1:8080/v1 LLM_API_KEY=… pnpm eval:duplicates -- --data live
```

### 14. Run it as one process on this machine

This is what the desktop app runs (milestones 25 and 26), without its window: one process holds the api, the
background jobs and the pages, on a database in a folder; the agent runs beside it. It only listens on this machine (127.0.0.1) and answers only the address it
prints. **It changes Jira or Azure DevOps only once you give it a write token** on its settings page; with a read
token alone it reads. What was measured, and what's still open, is in `docs/notes/desktop.md`.

1. **On sample data first**, in a folder you can throw away:

   ```bash
   CONNECTORS_MODE=fixtures SLUIS_DATA_DIR=/tmp/sluis-try pnpm desktop
   ```

   It builds the web app, starts, and prints the address to open, with this run's key in it:
   `http://127.0.0.1:8780/?sluis_key=…`. Open that one: sluis answers only the browser that came in with the key,
   so that no other program on the machine can read your work items. The key changes at every start, so after a
   restart use the new address. If you work on this machine from another one, forward the port first
   (`ssh -L 8780:127.0.0.1:8780 …`, or your editor's port forwarding) and open the same address there. Stop it
   with Ctrl+C: it finishes running jobs and closes the database.

2. **Then your real project, read only.** Its data goes in `~/.local/share/sluis` (or `SLUIS_DATA_DIR`).

   1. Start it: `pnpm desktop`
   2. Open the address it printed, go to **Settings**, **Connections**, and enter Azure DevOps as in step 5:
      the organization, the project and the **read token only**. The token is sealed with a key in the data folder
      (`settings.key`) and stays on this machine.
   3. The first read starts when you save: sluis looks in the tool for the mapping's fields first, so there is no
      file to copy. **Settings**, **Mapping** shows what it found and has the boards to switch on, as in step 5d;
      **Settings**, **Background jobs** shows the full sync running and how it ended. Note how long it took.
   4. To compare the counts with the tool, stop sluis (Ctrl+C) and run `pnpm --filter @planner/desktop verify`.
      It prints each type's count in the tool and in the folder, as `pnpm sync:verify` does for `pnpm dev`'s.
   5. Start it again and look around: the graph, the board, the list, Planning and the activity should each
      show within a second.
   6. To change items from here, add the **write token** on the same page (step 11 says what it may do). It's
      sealed with a second key in the data folder (`write.key`), which the background jobs aren't given. Until
      then an edit says there's no write token, and nothing in the tool changes.

3. **The agent** is there once AI is turned on under **Settings**, **AI**, with a chat model: the address of any server
   with OpenAI's API that this machine can reach, such as a `llama-server` at `http://127.0.0.1:8080/v1` (its own
   port), its key if it asks for one, and a model from its list.

4. **A built copy**, which runs without the repository: `pnpm --filter @planner/web build`, then
   `pnpm --filter @planner/desktop build`. It makes `apps/desktop/dist`; copy that folder anywhere and start it with
   `node desktop.mjs` (Node 22.13 or newer). It takes the same settings from the shell as `pnpm desktop`.

Its ports are `PORT` (8780), `INTERNAL_PORT` (8781) and `AGENT_PORT` (8790); set one in the shell if it's taken. `SLUIS_AGENT=off` leaves the agent out. Two can't run on one data folder: the second says
so and stops. `SLUIS_KEY` (32 characters or more) is the run's key when whatever starts sluis wants to make it
itself; then the address isn't printed. `SLUIS_STOP_WITH_STDIN=true` stops sluis when its standard input closes,
for an app that starts it and holds the other end. A page that says "sluis only answers its own window" was opened without
the key, or with an earlier run's: use the address the last start printed.

### 15. Build the desktop app: on a Mac, Windows' installer and Linux's packages

The desktop app is the backend of step 14 inside a window of its own: a small Tauri app (`apps/desktop/shell`)
that carries Node and the backend, starts them, and opens one window on them (PLAN.md M25 and M26;
`docs/notes/desktop.md`). The Mac's is built by hand on a Mac with Apple's own chip: Apple's terms allow its SDK on a
Mac only, so the runners can't. Windows' installer and Linux's packages are built on Linux, by GitHub's own runners (below;
PLAN.md M27, step 7). Step 18 puts all three in a release.

1. **Tools on the Mac**, in Terminal. It needs macOS 13 or newer.
   - Apple's command line tools, for git, the compiler and `codesign`: `xcode-select --install`
   - Node, which brings `npm`: the macOS installer from <https://nodejs.org/en/download>, then a new Terminal
     window. `node --version` should answer. Take 26: 22.13 is the oldest that works, and 26 is what the desktop's
     work was run on (`docs/notes/desktop.md`, "Running the try"). This Node builds the app; the one inside the
     app is downloaded by the build.
   - pnpm, the version this repository names: `sudo npm install -g pnpm@12.18.0`. It asks for the Mac's password:
     the installer puts Node in a system folder.
   - Rust, which Tauri builds with: `curl --proto '=https' --tlsv1.2 https://sh.rustup.rs -sSf | sh`
   - Tauri's command line, at the version the app is built with: `cargo install tauri-cli --version 2.12.6 --locked`
   - GitHub's command line, to sign in and clone a private repository: <https://cli.github.com>, then `gh auth login`
2. **The code**:

   ```bash
   gh repo clone smeding-cloud/sluis && cd sluis
   pnpm install
   pnpm typecheck && pnpm lint && pnpm test
   ```

3. **Build it**:

   ```bash
   pnpm desktop:app
   ```

   It builds the web app and the backend, downloads Node 26.14.0 from nodejs.org once (checked against its
   SHA-256), runs the shell's own tests, builds the shell, and signs the result for the App Store's sandbox. The first time takes a few
   minutes, for Rust's packages; after that about a minute. The last lines say where the app is
   (`apps/desktop/shell/src-tauri/target/release/bundle/macos/sluis.app`, about 190 MB) and how to open it.
   `pnpm desktop:app cask` signs it the way a Homebrew cask needs instead: the hardened runtime, not sandboxed.
   That shape updates itself, so it also makes the update, `sluis.app.tar.gz` beside the app with its `.sig`, and
   needs the update key (step 16). The App Store's shape doesn't, and needs no key.

   The signature is ad hoc, so the app runs on this Mac only. For other people's Macs there's a disk image, signed
   and notarized: "A disk image for other Macs", below.

4. **Open it**: `open apps/desktop/shell/src-tauri/target/release/bundle/macos/sluis.app`. It starts its own
   backend and opens one window on it; quitting stops everything it started. If the backend can't start, the
   window says why, with its last lines.
   - The store's shape keeps its data in the app's own container, `~/Library/Containers/cloud.smeding.sluis`, and
     can't read or write anywhere else. In it are the data folder, `data`, with the database and the two keys, and
     `backend.log` beside it. `docs/runbook.md`, "Where things are", has the whole path for each system.
   - The cask's shape isn't sandboxed and keeps both in `~/Library/Application Support/cloud.smeding.sluis`. Its first
     start moves the store's data there from the container, once (PLAN.md M27, step 9e); macOS may ask whether sluis
     may use another app's data first. If the move fails, the window says why and what to move by hand, and sluis
     starts nothing until it's done.
   - It uses ports 8780, 8781 and 8790 on 127.0.0.1, so it can't run beside `pnpm dev`, `pnpm desktop` (step 14)
     or a second copy of itself: the window says the port is taken.
5. **Connect a tool**: in the app's **Settings**, **Connections**, as in step 5. A read token alone reads; with a
   write token (step 11) the app changes items too. Enter tokens yourself: nobody else needs to see them. For a
   first try use a test project of your own, not work's.

**A disk image for other Macs** (`.dmg`) is the cask's shape signed with a certificate of yours and notarized: Apple
scans it by machine and gives it a ticket, without which macOS refuses it on any Mac but this one
(`docs/notes/desktop.md`, "A disk image, signed and notarized"). It needs the Apple Developer Program ($99 a year), and
no Xcode. Once, on the Mac that builds:

1. **The certificate.** Open Keychain Access (`open -a "Keychain Access"`), and in the menu bar choose **Keychain
   Access**, **Certificate Assistant**, **Request a Certificate from a Certificate Authority**: your email and name, the
   CA's email empty, **Saved to disk**. At <https://developer.apple.com/account/resources/certificates/add> choose
   **Developer ID**, then **Developer ID Application**, with **G2 Sub-CA** if it asks, and give it that file. Download
   the certificate, double-click it, and add it to the **login** keychain: with iCloud it fails with error -25294.
   Your name is in the certificate, and anyone who has the app can read it there.
2. **Apple's intermediate certificate**, which Xcode would have brought. `security find-identity -v -p codesigning` should
   now name your certificate. If it says `0 valid identities found`, download
   <https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer> and add it to the **login** keychain too.
3. **The notarizing password.** At <https://account.apple.com>, **Sign-In and Security**, **App-Specific Passwords**,
   generate one, then save it in the Keychain under the name the build looks for. It asks for the password; your
   Team ID is at <https://developer.apple.com/account>, under **Membership details**:

   ```bash
   xcrun notarytool store-credentials sluis-notary --team-id <Team ID> --apple-id <your Apple Account's email>
   ```

Then, each time:

```bash
pnpm desktop:app cask --dmg
```

The first time, macOS asks whether `codesign` may use your key: give your Mac's password and choose **Always Allow**.
It sends the app and then the disk image to Apple and waits for each answer, usually minutes. The disk image is
`apps/desktop/shell/src-tauri/target/release/bundle/dmg/sluis_<version>_aarch64.dmg`; open it and drag sluis to
Applications. It's for Macs with Apple's own chip. The certificate lasts a limited time, which Keychain Access shows:
what was signed before it ran out keeps working, and a new version needs a new one.

**Windows' installer** is built by GitHub Actions on GitHub's own runners, by cross-compiling on Linux
(`.github/workflows/windows.yml`; `docs/notes/desktop.md`, "Windows, built on Linux"). It builds for a version's tag
(step 18), and by hand: on GitHub, **Actions**, **Windows installer**, **Run workflow**. Or from a terminal:

```bash
gh workflow run windows.yml --ref main
gh run watch                     # pick the run; about 5 minutes
gh run download --name sluis-windows-installer
```

That gives `sluis_<version>_x64-setup.exe` and its update signature (`.sig`), kept with the run for 30 days. The
build needs the update key in the repository's Actions secrets (step 16) and stops at its start without it. The
installer isn't signed for Windows, so Windows warns before it runs it the first time (**More info**, **Run anyway**). It installs for you alone, without asking for an
administrator, and keeps its data in `%APPDATA%\cloud.smeding.sluis`: the data folder, `data`, with the database and the two keys, and `backend.log` beside it.
WebView2, which draws the window, is part of Windows 11; on Windows 10 the installer fetches it.

Building it means accepting Microsoft's license terms for the C runtime and Windows SDK that cargo-xwin fetches (accepted
for sluis on 2026-12-08). On a Linux machine of your own, the same build is `pnpm desktop:app windows`, with Rust and the
Windows target (`rustup target add x86_64-pc-windows-msvc`), `cargo install tauri-cli --version 2.12.6 --locked`,
`cargo install cargo-xwin --version 0.24.2 --locked`, and `sudo apt-get install nsis clang lld llvm unzip` with LLVM's
own folder (`/usr/lib/llvm-<version>/bin`) on PATH, and the update key as in step 16. The script says what's missing.

**Linux's packages** are built the same way, on GitHub's own runners (`.github/workflows/linux.yml`; `docs/notes/desktop.md`,
"Linux, built on the runners"): for a version's tag (step 18), and by hand with **Actions**, **Linux packages**, **Run workflow**:

```bash
gh workflow run linux.yml --ref main
gh run watch                     # pick the run
gh run download --name sluis-linux-packages
```

That gives three, kept with the run for 30 days, for Linux on Intel's or AMD's chips (x86_64). A release (step 18)
has the same three, and its `.deb` and `.rpm` are in sluis's apt and dnf repositories too, which keep them up to
date the way VS Code's do: the app itself only says a new version is out.

- `sluis_<version>_amd64.deb`, for Debian, Ubuntu, Mint and Pop!_OS: `sudo apt install ./sluis_<version>_amd64.deb`
  (the `./` matters), which brings WebKitGTK and `xdg-utils` from the distribution. It asks whether to add sluis's
  apt repository, as VS Code's `.deb` does, and adds it when nothing can ask; from then on `sudo apt upgrade`
  brings new versions. To add it by hand instead:

  ```bash
  curl -fsSL https://smeding-cloud.github.io/sluis/sluis.asc | sudo tee /usr/share/keyrings/sluis.asc > /dev/null
  printf 'Types: deb\nURIs: https://smeding-cloud.github.io/sluis/apt\nSuites: stable\nComponents: main\nArchitectures: amd64\nSigned-By: /usr/share/keyrings/sluis.asc\n' | sudo tee /etc/apt/sources.list.d/sluis.sources
  sudo apt update && sudo apt install sluis
  ```

- `sluis-<version>-1.x86_64.rpm`, for Fedora and openSUSE: `sudo dnf install ./sluis-<version>-1.x86_64.rpm`. As with
  VS Code, the `.rpm` doesn't add sluis's dnf repository; for new versions through `sudo dnf upgrade`, add it once
  and install from it. dnf asks once whether to trust sluis's key, and shows it:

  ```bash
  sudo curl -fsSL -o /etc/yum.repos.d/sluis.repo https://smeding-cloud.github.io/sluis/rpm/sluis.repo
  sudo dnf install sluis
  ```

- `sluis_<version>_amd64.AppImage`, one file that carries GTK and WebKitGTK itself: `chmod +x` it and open it. If it
  says FUSE is missing, install `fuse3`, or start it with `--appimage-extract-and-run`. It updates itself, as the
  Mac's and Windows' copies do, when it's somewhere you can write.

The packages put `sluis` in the desktop's app list. Built on Ubuntu 24.04, they need a system as new: glibc 2.39 or
newer, so Ubuntu 24.04, Debian 13, Fedora 40 and later. Data goes in `~/.local/share/cloud.smeding.sluis`: the data folder,
`data`, with the database and the two keys, and `backend.log` beside it. On a Linux machine of your own, x86_64, the same build is `pnpm desktop:app linux`, with
Rust, `cargo install tauri-cli --version 2.12.6 --locked`, on Ubuntu or Debian
`sudo apt-get install build-essential pkg-config file libwebkit2gtk-4.1-dev libxdo-dev librsvg2-dev`, and the update
key as in step 16.

**After a change to the shell's Rust packages** (`apps/desktop/shell/src-tauri/Cargo.toml` or `Cargo.lock`): run
`pnpm license:rust`, which lists every package the Mac's, Windows' and Linux's builds use with its license in `rust-licenses.json`, and
then `pnpm license:check`, which holds that list against the same licenses as the npm packages. The check fails
when `Cargo.lock` changed and the list didn't. **When the Linux build says the AppImage doesn't match**
`apps/desktop/shell/appimage-libraries.json`: Ubuntu brought in or dropped a library. Record a new package with its
library's own license, as its upstream states it, or take out the one that's gone, then run `pnpm license:check`,
which holds the record to rule 5's AppImage list (CLAUDE.md).

**After a change to the mark**: `pnpm --filter @planner/web exec node scripts/render-icons.mjs` draws the app's
`icon.png` too; its header says how the other icon files are made from it.

### 16. The update key

The app updates itself (PLAN.md M27, step 9), and it takes an update only when it's signed with this key: an
installed app trusts this key and no other, and the check can't be turned off. So it's made once, and kept. **If it's
lost, every installed copy has to be installed again by hand**, with a new key. Make it on the Mac, which has Tauri's
command line (step 15):

**It's made** (2026-12-09, key id `9E2FE0957E628685`), and steps 1 to 5 are done: a long password made at random, in
the Mac's login Keychain as `sluis-updates`, and the key with its password in a note in the password manager, which
says how to put the key's file back. Don't make another one: the steps below are what was done, and what to do
again only if the key is lost.

1. **Make it**:

   ```bash
   mkdir -p ~/.tauri && cargo tauri signer generate -w ~/.tauri/sluis-updates.key
   ```

   It asks for a password twice: pick a long one. It writes the private key, sealed with that password, to
   `~/.tauri/sluis-updates.key`, and the public key to `~/.tauri/sluis-updates.key.pub`.
2. **Keep a copy apart**: the file `sluis-updates.key` and its password, in your password manager, not in the
   repository and not in the app's data folder. Never paste the private key into a chat or an issue.
3. **The public key goes in the repository**: it's public, and it's what every copy of the app checks against. Give
   Claude the text of `~/.tauri/sluis-updates.key.pub` (`cat ~/.tauri/sluis-updates.key.pub`), or put it yourself in
   `apps/desktop/shell/src-tauri/tauri.conf.json`, under `plugins`, `updater`, beside `endpoints`, as the text itself,
   not a path:

   ```json
   "pubkey": "<the text of sluis-updates.key.pub>",
   ```

4. **The private key goes in Actions' secrets**, for Windows' and Linux's builds (step 15), from the clone:

   ```bash
   gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/sluis-updates.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD      # asks for the password
   ```

   Only the build step of `windows.yml` and `linux.yml` gets them, and those run for a tag (step 18) or by hand,
   never for a pull request.
5. **On the Mac, for the cask's shape**: the password goes in the login Keychain (the Mac's own store of passwords,
   which your login unlocks), where the build finds it:

   ```bash
   security add-generic-password -s sluis-updates -a "$USER" -l "sluis update key password" -w
   ```

   It asks for the password twice. Then `pnpm desktop:app cask` takes the key from `~/.tauri/sluis-updates.key` and
   its password from the Keychain, unless `TAURI_SIGNING_PRIVATE_KEY` or `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is set
   in that Terminal. Without the Keychain's item, Tauri asks for the password while it signs the update. Actions'
   secrets can't stand in: only workflows on GitHub can read them. The build hands both to Tauri alone.

Without the public key in `tauri.conf.json`, or without `TAURI_SIGNING_PRIVATE_KEY`, the shapes that update
themselves (`cask`, `windows`, `linux`) stop before building and say so. `pnpm desktop:app`, the App Store's, needs
neither.

### 17. The repository key, and Pages

sluis's apt and dnf repositories are signed with a key of their own, which apt and dnf check every update against:
an installed `.deb` gets its public half, and dnf asks to trust it once (PLAN.md M27, step 9e). They're served by
GitHub Pages from this repository, at `https://smeding-cloud.github.io/sluis/`, beside the website
(`apps/website/README.md`). **If the key is lost**, a new one
means every `.deb` installed so far needs the new key by hand, so keep a copy as with the update key.

**It's made** (2026-12-11, key id `A72DFD21E9196FFF`, fingerprint `C2B6 98B7 8D67 35AF 4C79 8CFF A72D FD21 E919
6FFF`), and steps 1, 3, 4 and 5 are done: its public half in the repository, its private half in Actions' secrets,
and Pages on, with Actions as its source. GnuPG wasn't on the Mac, so it was made with OpenPGP.js 6.3.3 instead,
run once from a scratch folder and not part of sluis: the same key the command below makes, RSA 4096, one key that
signs, no subkeys, no expiry, no password, user ID `sluis repository`. No GnuPG keyring on the Mac holds it: only
Actions signs with it. Don't make another one: the steps below are what to do again only if the key is lost.

1. **Make it**, on the Mac (GnuPG: `brew install gnupg`), without a password: it's kept in Actions' secrets, where
   a password beside it would add nothing:

   ```bash
   gpg --batch --passphrase '' --quick-gen-key "sluis repository" rsa4096 sign never
   gpg --armor --export "sluis repository" > sluis-repository.asc                 # the public half
   gpg --armor --export-secret-keys "sluis repository" > sluis-repository.key     # the private half
   ```

2. **Keep a copy apart**: `sluis-repository.key` in your password manager, then delete the file. Never paste it into
   a chat or an issue.
3. **The public half goes in the repository**, as `apps/desktop/shell/linux/repository.asc`: the `.deb` carries it,
   and the Linux build stops without it. Give Claude the text of `sluis-repository.asc`, or commit it yourself.
4. **The private half goes in Actions' secrets**, for `repositories.yml` alone:
   `gh secret set SLUIS_REPOSITORY_KEY < sluis-repository.key`
5. **Pages**: on GitHub, the repository's **Settings**, **Pages**, **Source**: **GitHub Actions**. The site appears with
   the first published release (step 18), or by hand: **Actions**, **Website, apt and dnf**, **Run workflow**. Pages
   serves a public repository on GitHub's free plan.
   Pages' environment, `github-pages`, lets only `main` deploy at first, and a published release's run is on its
   tag, so it would build the repositories and then be refused. Let the version tags deploy too (done 2026-12-11): **Settings**,
   **Environments**, **github-pages**, **Deployment branches and tags**, **Add deployment branch or tag rule**,
   type **Tag**, `v*`. Or from the clone:
   `gh api -X POST repos/smeding-cloud/sluis/environments/github-pages/deployment-branch-policies -f name='v*' -f type=tag`

### 18. Releasing a version

A version's tag builds Windows' and Linux's files into a draft release; the Mac's update is added from the Mac, and
publishing the draft is yours. Every copy of sluis reads the newest published release's `latest.json`, so a copy
finds the new version within six hours, or at once with **Check for updates** (PLAN.md M27, step 9e).

1. **The version and what's new**, in one commit: set `version` in the root `package.json` (the app shows it, and its
   updates are signed with it), and in `CHANGELOG.md` rename **Unreleased** to `## <version> — <today>`, in plain
   words, with a new empty Unreleased above it. That entry is the release's notes and the app's What's new.
2. **The tag**, on that commit, after CI passed on it: `git tag v<version> && git push origin v<version>`. That starts
   **Release** (`.github/workflows/release.yml`): Windows' installer and Linux's packages, about 5 to 7 minutes, then a
   draft release `v<version>` with them, with each update's signature. It stops when the tag isn't `package.json`'s
   version or `CHANGELOG.md` has no entry for it.
3. **The Mac**, once the draft is there: `git pull`, then with the update key (step 16)
   `pnpm desktop:app cask --dmg && pnpm release mac v<version>` (step 15, "A disk image for other Macs"). That adds
   the Mac's update and its disk image to the draft and writes
   `latest.json`, the manifest, with all three systems in it. Without a Mac build this time,
   `pnpm release manifest v<version> --without-mac` writes it anyway, and every Mac copy's look fails until the next
   release has one.
4. **Publish it**: look the draft over on GitHub (**Releases**) and publish it, or
   `gh release edit v<version> --draft=false`. Copies of sluis find it from then on. Publishing starts
   **Website, apt and dnf**, which puts the `.deb` and `.rpm` in their repositories (step 17) and that version's
   website beside them; `apt update` sees it a few minutes later.

**A beta**, such as 0.67.0-beta.1, goes the same way from the branch it's on, with that version in `package.json`,
`CHANGELOG.md` and the tag. Its draft is a pre-release, and has to stay one when you publish it
(`gh release edit v<version> --draft=false --prerelease`): then no copy of sluis updates to it and apt and dnf don't
get it, so you download it by hand from **Releases**. It gets no `latest.json`. A copy that runs a beta updates to the
version itself once that's out (0.67.0 after 0.67.0-beta.1), and not to a next beta. The `.deb` is the exception:
apt takes 0.67.0-beta.1 for newer than 0.67.0, so there you install 0.67.0's `.deb` by hand.

A published release's files don't change: a fix is a new version. `pnpm release` needs GitHub's command line
signed in (`gh auth login`) with the right to write the repository's releases.

### 19. Terminals: a first cluster, a pod and a terminal

A terminal is a shell in a short-lived container on a Kubernetes cluster you switched on, for a task: an item's
text, or what the agent proposed (PLAN.md M31, `CLAUDE.md` hard rule 9). Copies of the folders you pick go in;
nothing of yours is mounted, and files come out only as downloads when you ask. sluis signs in to a cluster as
`kubectl` does, from kubectl's own files, and keeps none of it. Terminals are on while a cluster is switched on for them, and off until then.

1. **A cluster on this machine.** On a Mac, Minikube with its VFkit driver needs nothing else:
   `brew install minikube kubectl vfkit`, then `minikube start --driver=vfkit --cni=calico`. Calico is what makes
   a pod's network limit hold; without it Minikube accepts the limit and does nothing with it, and a terminal
   started there says so above its screen. `kubectl config get-contexts` then lists `minikube`.
2. **Find the cluster**: **Settings**, **Terminals**. **kubectl's file** is
   `~/.kube/config` to start with, written as `KUBECONFIG` is, so several files go with `:` between them
   (`;` on Windows, where `~` is your user folder, `C:\Users\<you>`). The
   clusters of those files are listed below it, each with what it signs in with, never the sign-in itself.
3. **Make its namespace ready, once.** At `minikube`, **Make it ready** shows two commands of kubectl: copy
   them with the button in their corner and run them in a terminal on this computer (PowerShell on Windows). The
   first makes the namespace `sluis`, from the YAML written inside it, with a limit on what its terminals may use
   together, root that stays inside a container, and no network but what a pod lists; the second adds a
   context, `sluis-minikube`, that points at it. sluis runs neither. `sluis-minikube`
   then shows in the list by itself: switch that one on, not `minikube`, whose namespace is `default`. sluis looks
   first and says whether the namespace is ready. With it on, terminals are on: **Terminals** is in the menu.
4. **A first pod.** A pod is what a terminal starts from. Under **Pods**, **Add a pod** starts from Shell, Claude Code or Qwen
   Code: an image, a setup that runs once, a command, its environment, and its network (the
   internet, or the addresses and names you list, such as `model.example.com:443`; with none listed it reaches
   nothing). A pod's network is where New
   terminal starts, and you can choose another there for one start.
   **Environment** is what its programs find under a name, such as `OPENAI_MODEL`: a text, one of your
   variables, or a secret. A secret is one of **Settings**, **Secrets**, under the name the program looks
   for it (`CLAUDE_CODE_OAUTH_TOKEN`); it goes in only because you added it, to the pod or to one start.
   A text is kept in `settings.jsonc` as it is, so a key is always a secret: sluis refuses a text that holds a
   saved one.
   Claude Code's start names `claude-code.token`: while it isn't saved, the pod says so, and its link opens
   Secrets with that secret's Add ready for the token.
   **Config files** are the program's own settings, written in at their paths before the setup: Claude Code's
   start has `~/.claude/settings.json` and Qwen Code's `~/.qwen/settings.json`, both with telemetry off. Change
   them here as text, or **Add a file**; New terminal doesn't show them. A `.json` file has to be
   strict JSON, without comments. Never write a key itself in one: the file is kept in `settings.jsonc` as it is,
   and sluis refuses one that holds a saved secret. Name the secret instead, as in
   `"OPENAI_API_KEY": "${secret:chat.key}"`: it's filled in when a terminal starts, in the container's copy alone.
   A Qwen Code pod added before 0.68.2
   copies `/sluis/mcp.json` over its settings in its setup, and the pod says so: add it again from its start,
   or take the copy out of its setup and put `QWEN_CODE_SYSTEM_SETTINGS_PATH=/sluis/mcp.json` in front of its
   command.
   **Qwen Code** starts from the Qwen team's own image, `ghcr.io/qwenlm/qwen-code` with a version, so nothing is
   installed at each start. It asks the chat model you set under **AI**. Its environment has that one's address
   and name as variables, `OPENAI_BASE_URL` as `${variable:sluis.chatAddress}` and `OPENAI_MODEL` as
   `${variable:sluis.chatModel}`, and, when a key is saved for the chat model, `OPENAI_API_KEY` from that secret,
   `chat.key`. So there's nothing to fill in. A model server
   on this computer has to listen on your network, not only on `localhost`, for a container to reach it. For
   another server, change those three: its address, ending in `/v1`, its model, and a secret with its key. Without
   `OPENAI_MODEL` the setup uses the first model the server lists. Then put how many tokens that
   model's context holds in `contextWindowSize` in its settings file, as a number: Qwen Code goes by the model's
   name otherwise. A Qwen Code pod you added before this keeps the address and the model in its settings file, which
   still works; an `OPENAI_BASE_URL` in the environment counts before one in the file. It
   starts in yolo mode: it asks you about nothing, so what it does in
   the container, it does at once. Its network is that server alone, listed as
   `${variable:sluis.chatServer}`, so it follows the chat model you set. Only when no cluster you switched on
   holds a terminal to its network does the pod start with the internet, since a list can't be chosen there.
   **Memory** and **Processors** are sliders that end where your cluster does: at what its quota or its largest machine
   gives one terminal. You can type a higher number. sluis reads the quota with its own account only where Make it ready ran
   since 0.71.0, and a machine's processors only with a sign-in that may list nodes; where it can't, the sliders end at 24 GB
   and 8 processors. Processors has no limit when you leave it empty.
   **Memory** is the most a terminal of the pod may use: 4 GB when you leave it empty. Close to it, sluis ends the command
   that uses the most, and says which on the page; the rest of the terminal goes on. A command that fills what's left in
   an instant can be faster than that: the cluster then ends the whole terminal, and its files go with it. So give a pod
   that builds or tests a big project more. What all terminals on
   a cluster may have together is a quota Make it ready sets: 24 GB, counting what each *may* use, and 16 terminals.
   With room for more on your cluster, raise `limits.memory` in it, signed in as someone who may:
   `kubectl -n sluis edit resourcequota sluis-terminals`. Running Make it ready again sets it back.
5. **A first terminal**: **Terminals** in the menu on the left, **New terminal**. It shows what the terminal gets
   before you start it: the task, the pod it starts from, the cluster, the folders to copy in, the secrets, the network and
   the MCP servers. **Network** starts at the pod's, and what you choose there is for this start alone; on a
   cluster that doesn't hold a terminal to its network, only the internet can be chosen. A folder goes in as a copy,
   without what its `.gitignore` leaves out; above 1 GB, **Start** waits until you say it goes in. A name
   in its list is looked up inside the container once it's up, as its programs would, and its first lines say
   which addresses that found. **Task** searches for a work item, whose text with what's around it goes in as
   `/sluis/task.md`; **Context** is your own words, at the top of that file, or the task alone without an item.
   With neither, the file says there's no task. **MCP** has sluis's own MCP server as a tree of its tools, off at every start: tick the ones
   this start's program may use, and the line says about how many tokens of its context they take. Ticking the
   server gives every tool but `show_view`. A tool you switched off under **Settings**, **AI**, **MCP servers** isn't
   in the tree. Its program finds it in `/sluis/mcp.json` (Claude Code's pod has
   `claude --mcp-config /sluis/mcp.json -- "…"`), reads work items and drafts changes, which you apply. It needs
   no network and works while sluis runs. The MCP servers you added (step 20) are listed under it.
   **Start**, and the screen comes up when the container runs. From an item, **Open a terminal** in its details
   opens New terminal with that item as its task. Its files: the folder button in its bar, each file marked new or
   changed, with **What changed** and **All** as a `.tar`.
6. **When it's done**: **Stop** ends its program; **Remove** takes its container and every file in it from the
   cluster. Left alone, the cluster removes an ended one after the hours set under Terminals (24 to start with).

Ask the agent "start Claude Code on SHOP-14" and it proposes one: a card under its answer with **Start…**, which
opens New terminal filled in, and **Don't start**. It starts nothing itself.

### 20. MCP servers: a first server for the agents

An MCP server you add gives the chat and the fields' agents its tools beside their own (PLAN.md M32, `CLAUDE.md`
hard rules 3 and 8). It isn't sluis: a tool you switch on does what its server does, at once, when an agent calls
it, with no draft and without asking you. With a browser signed in to Jira, Azure DevOps or GitHub, that includes
changing them. sluis adds no server and switches on no tool by itself. A terminal gets them too, at your tick
(item 6 below).

1. **Add it**: **Settings**, **AI**, **MCP servers**, **Add servers**, and paste a config as other programs write it.
   Playwright MCP, a browser, with a version in place of `@latest` so an update doesn't change its tools under
   you:

   ```json
   { "mcpServers": { "playwright": { "command": "npx", "args": ["@playwright/mcp@0.0.87", "--headless", "--isolated"] } } }
   ```

   `--isolated` keeps no profile, so nothing stays signed in between questions; `--headless` opens no window.
   sluis starts it with that command in a folder of its own, beside the data folder, so `npx` and Node have to be
   on this computer: the Node inside sluis is for sluis itself and has no `npx`. An app opened from the Dock has a
   short list of folders to look in, so sluis also looks in `/opt/homebrew/bin` and `/usr/local/bin`, where
   Homebrew and Node's own installer put it. If the command still isn't found, as with nvm, give its full path as
   `command`: what `which npx` says in a terminal (`where npx` on Windows).
   sluis then looks for what the command needs in its folder first, so `npx` finds the Node beside it. After a
   new Node from nvm the path is another one. If it says npm's "cache folder contains root-owned files", run
   `sudo chown -R "$(id -u):$(id -g)" ~/.npm` in a terminal once. A value in `env` or `headers` that holds a key is kept under
   **Secrets**, never in `settings.jsonc`: Add proposes each one as a secret.
2. **Look at its tools**: the round arrow on its row starts it and lists them. The first start downloads the
   package and can take a minute or two. Nothing is on yet. The play button beside it, **Try it**, makes one call
   of a tool you choose, on or off, and shows what came back: a browser that won't open shows here first.
   A server gets only the few variables a program needs, not sluis's own: on Linux a browser with a window needs
   `"DISPLAY"` in its `env`, and behind a proxy a server needs `HTTPS_PROXY`. A start or a call that failed
   for the lack of one says which.
3. **Switch on a few**: tick the tools the agents may call. Each one costs tokens in every question, and the page
   says how many against a sixteenth of the chat model's context (4,000 tokens at 64,000, 8,192 at 131,072); keep
   them under it. For reading pages, `browser_navigate`, `browser_snapshot` and
   `browser_find` are enough, and you need more than the first: it opens a page and the other two read it. Leave
   `browser_run_code_unsafe` off: it runs a script in the server's own process.
   With many tools on and a small context, a question has few calls: what it reads is cut shorter first, and when
   no call fits any more the agent answers with what it has and says that the context is full.
   A field's agent reads a page in two rounds or more (the page, then what's on it), so with a server's tool on
   it gets 5 model calls a press in place of 3. If you chose a number yourself at **Model calls at a field**
   under Settings › AI, that holds: choose **Automatic** or 5 there.
4. **Ask**: "What does https://example.com/release say about the date?" The step under the answer says "Used
   playwright's browser_navigate", with **What was sent** on a click. Under **MCP servers**, **The calls the
   agents made** lists each call for 30 days, with what was sent and never what came back.
5. **Remove** on its row stops it and empties its folder; the folder button empties the folder alone. Its
   secrets stay under Secrets.
6. **In a terminal** (step 19): New terminal lists each server you added under sluis's own, with the tools the
   last look saw, off at every start. Tick it and the tools its program may use: it finds the server in
   `/sluis/mcp.json`, and sluis passes every message on, so a tool you didn't tick is neither listed nor called.
   A server at an address is reached by sluis, and its key never enters the container. A server that has a
   command is started in the container by sluis, so the container's image needs what the command does: for
   Playwright MCP, add the pod **Claude Code** and put this in its **Setup**, which installs the server and
   its browser at every start:

   ```bash
   npm install -g @anthropic-ai/claude-code @playwright/mcp@0.0.87 && node "$(npm root -g)/@playwright/mcp/node_modules/playwright/cli.js" install --with-deps chromium
   ```

   Then give the server a form for a container with **Change** on its row, since `npx` and a path on this
   computer aren't there and Chromium as root needs `--no-sandbox`:

   ```json
   { "mcpServers": { "playwright": { "command": "npx", "args": ["@playwright/mcp@0.0.87", "--headless", "--isolated"],
     "container": { "command": "playwright-mcp", "args": ["--headless", "--isolated", "--browser", "chromium", "--no-sandbox"] } } } }
   ```

   Its secrets go into its own environment in the container, not the program's. It answers while sluis runs
   with the terminal in its list, as sluis's own does; the program has a shell in the container, so it could
   start a server there itself with every tool. Nothing of this was tried on a real cluster yet.

How well the agent uses a browser was measured on one model (`docs/notes/agent-evals.md`, "A browser").

### 21. GitHub: read a Project

sluis reads the issues of a GitHub Project (the kind with a table and a board, at
`github.com/orgs/<owner>/projects/<number>`), from whichever repositories they're in, and shows them beside
Jira's and Azure DevOps's (PLAN.md M34). Only issues: pull requests, drafts and archived items in the Project
are left out. With a read token alone it only reads; a second token lets the app change an issue (item 7).
This is on `main` since 2026-12-28, and not in a release yet.

1. **A token to read with.** On GitHub: your picture, **Settings**, **Developer settings**, **Personal access
   tokens**, **Tokens (classic)**, **Generate new token (classic)**. Name it `sluis-read`, set a day it runs
   out, and tick:
   - **read:project**, which reads the Project;
   - **repo**, when a repository in the Project is private (a public one needs nothing more);
   - **read:org**, when the Project is an organization's: without it GitHub won't list the organization's issue types.

   Copy the token: GitHub shows it once. If the organization uses SAML single sign-on, authorize the token for it
   there. These steps are in the app too, with a link: **How to get it**, at the token's row. What was tried is a
   token with `repo`, `read:org` and `project`. A fine-grained token can't read a Project of a personal account
   ([GitHub](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)),
   and hasn't been tried on an organization's, so use a classic one for now. An organization can refuse classic
   tokens, and then GitHub answers 403.
2. **Name the Project.** In sluis: **Settings**, **Connections**, at **New connection**, select **GitHub**. Under **GitHub Projects**, paste
   the Project's address from your browser, or type its owner and number, such as `acme/1`. Several go in
   with commas between them. The address is kept as the owner and number.
3. **Save the token.** In the same entry, at **GitHub: read token**, select **Add the token**, paste it, give
   the day it runs out if you want a warning before then, and select **Save in Secrets**. It's kept
   encrypted, never shown again, and never written in `settings.jsonc`.
4. **The first read starts by itself.** The box says **Read-only** with the Project's name, and the top bar
   says when it last synced. A Project of a hundred issues takes a few seconds.
5. **Look at it.** The list and the graph have the issues, with ids as GitHub writes them (`acme/shop#12`).
   The board has a board for each Project, its Status options as the columns. In the filter, **Tool** has
   GitHub, and the query line takes `tool = github` and `id = acme/shop#12`.
6. **What an issue type or a Status means** is under **Settings**, **Mapping**, **GitHub**. To start with, an issue
   type is the kind its name says (Bug, Feature, Epic, Story, Task), any other type is a task, as an issue
   without one is, and a Status option goes by its name ("In Progress", "Done"). Labels say nothing about it.
   Add a line for a type or a Status of your own, and everything is read again with it.

7. **A token to change with**, when you want to change issues from the app. The same way as the first, named
   `sluis-write`, with **project** (a Project's fields, such as Status) and **repo** (issues; **public_repo**
   is enough when every repository is public), and **read:org** for an organization's Project. GitHub has
   nothing smaller for a classic token: it can change everything in those repositories, code included. Save
   it at **GitHub: write token**, as a secret **for changing**: it's sealed with the key the background jobs
   don't have, and is sent only when you save, drag, create or apply. The box then says **Connected**.

   What a change can be so far: the title, the description, labels, the assignee (the first one; the others
   stay), the type, the Status (also by dragging a card to another column), the parent (the issue becomes a
   sub-issue of it; the parent has to be of the same owner and in a Project sluis reads), a comment, and a
   new issue under a parent, which goes into the parent's repository and into the Project. **None of this
   has been tried on GitHub yet**: the calls are as GitHub's API description has them. Try each on a test
   Project first, and look at the issue on GitHub after.

Not there yet: a new issue without a parent (the app can't ask for its repository yet), a card's place in its
column, deleting, files and pasted images, links between issues, iterations as sprints, and the Project's
other fields (priority, size, dates). Apply says so in words for each. An issue with no Status shows in the
board's first column.

### Troubleshooting

**Connecting a tool, and `pnpm sync:check`**

| What you see | What to do |
|---|---|
| `Jira has nothing at /rest/api/3/serverInfo` | The cloud id in the Jira Address on the Settings page is wrong. Check it against `_edge/tenant_info` |
| `needs the project's key` or `Jira calls that project` | The Jira Projects field holds a project's name. The message gives the key to use |
| `Jira rejected the read token` | The token expired or was copied wrong, the Account email isn't the account that made it, or the Address doesn't fit the token: a scoped token needs the `api.atlassian.com` address from step 3. Fix it on the Settings page |
| `missing a scope` | The line names the call that failed. Find its scopes in `docs/notes/jira-read-api.md` and create a new token with them |
| Only the board lines fail in `sync:check` | Items still sync; only the board view is affected. The board scopes are the part least sure to work with scoped tokens. See below |
| The token dialog won't let you pick all the scopes | Try the granular-only list in `docs/notes/jira-read-api.md`. If that doesn't work either, see below |
| `Azure DevOps rejected the read token`, or `answered with a sign-in page` | The token expired, was copied wrong, or was made for another organization. Paste a new one on the Settings page |
| `Azure DevOps has nothing at ...` for a team or board | A renamed project renames its default team too. **Settings**, **Mapping**, **Look again** lists the current names; a board saved under the old name is marked "Not found at the last look". Switch it off and the new one on |
| `Azure DevOps has nothing at ...` | Check the Organization on the Settings page, then the spelling of the project name |
| `doesn't hold sprints` | Jira's **Sprint field** on **Settings**, **Mapping** points at the wrong field. The right one is under **Found** there |
| `Jira's fields aren't known yet`, or `Azure DevOps's fields aren't known yet` | sluis looked in the tool and couldn't fill in its part of the mapping; the message says why. Fill the fields in on **Settings**, **Mapping**, or fix what it couldn't read and select **Look again** |
| A token "was sealed with another key" | `settings.key` or `write.key` in the data folder changed or was lost. Nothing else is lost: `docs/runbook.md`, "The keys are lost or changed" |

**If scoped Jira tokens don't work out:** a classic token works everywhere. Select plain **Create API
token** in step 3 and set the Jira Address on the Settings page to `https://<your-site>.atlassian.net`. The catch is that it
isn't read-only: Jira lets it do anything your account can. The sync's HTTP client still refuses to
send anything but reads, but the token itself is no longer the safeguard, so treat it as a stopgap.

**Syncing, and what shows**

| What you see | What to do |
|---|---|
| Nothing syncs, and the app says "Nothing is connected yet" | No connection is saved. Open Settings and connect a tool: step 5c |
| `The read of X found nothing, but we hold items for it` | The token lost access to that project. Nothing was marked removed. Fix the access; the next sync recovers |
| A person shows up twice | Their email is hidden in one tool, so nothing joins the two. In Jira that's their profile's visibility setting |
| The board says items aren't on a board | No boards switched on yet. **Settings**, **Mapping** lists them at **Jira: boards** and **Azure DevOps: boards**. Saving reads everything again |

**Starting sluis**

| What you see | What to do |
|---|---|
| `relation "..." does not exist` | sluis runs its migrations when it starts: start it again. If it says the same, its log says which migration failed |
| A page says "sluis only answers its own window" | It was opened without this run's key, or with an earlier run's. Open the address the last start printed, or the app itself |
| A tool says `sluis is already running on` the folder | `pnpm dev`, `pnpm desktop` or the app has it open. Stop that one first: two can't share a data folder |
| sluis won't start: the data `was last opened by sluis X, which changed its database` | You started an older sluis on data a newer one changed. Install X or newer again, or put back the copy it kept beside the data folder (`data-before-X`): `docs/runbook.md`, "After an update" |
| `Couldn't keep a copy of … so nothing in it was changed` | A new version copies the data folder before it changes the database, and there was no room for the copy beside it, or no right to write there. Make room and start again: `docs/runbook.md`, "After an update" |

**The agent**

| What you see | What to do |
|---|---|
| There's no agent: no sidebar, no Ask the agent | AI is off, which it is until a chat model is set, its address and its name: Settings, AI (step 12) |
| The agent says "AI is off" | The chat model was taken out on the Settings page meanwhile. Set it again there, in AI (step 12) |

**Changing items**

| What you see | What to do |
|---|---|
| Saving says the app can't change items in Jira or Azure DevOps | That tool's write token isn't set. See step 11 |
| Saving says the app can't change GitHub items yet | It has no write token for GitHub. Add one (step 21, item 7) |
| `Jira rejected the write token` | It expired or was copied wrong, or it's a classic token. With the `api.atlassian.com` address, both Jira tokens have to be scoped |
| `the write token is missing a scope` | Usually `write:issue:jira-software`, when reordering a card. Create a new token with the scopes in step 11a |
| `Jira's workflow has no transition from X to Y` | The workflow doesn't allow that move in one step. Move it in Jira through a status in between, or change the workflow |
| `the account behind ... has no permission for this` | The token is fine, but the account lacks a project permission. Step 11a shows how to see which |
| A dialog says someone changed the item since you opened it | Someone edited it in the tool, or the sync brought in a newer version. It shows both versions: apply yours anyway, or discard it |
| An Azure DevOps save fails on the item's revision | The same, a moment later: the item changed in the tool in the second between the app's check and its write. Reload the item and try again |

**Terminals**: a cluster that doesn't answer or isn't made ready, a network it doesn't hold a terminal to, a terminal
that doesn't start or ran out of memory, and sluis's MCP server in one: `docs/runbook.md`, "Terminals".

### Commands

```bash
pnpm dev               # the desktop app's backend under watch on .sluis-dev, with Vite in front at localhost:5173 (step 2)
pnpm desktop           # the desktop app's backend: everything in one process on a database in a folder (step 14)
pnpm desktop:app       # the desktop app itself, built and signed on a Mac; `windows` and `linux` build Windows' installer and Linux's packages on Linux (step 15)
pnpm release           # `mac vX.Y.Z`: the Mac's update and latest.json into a version's draft release; `manifest vX.Y.Z` latest.json alone (step 18)
pnpm typecheck         # tsc --noEmit in every package
pnpm lint              # eslint + dependency-cruiser + knip (unused files, exports and dependencies)
pnpm test              # vitest in every package, on PGlite in memory
pnpm test:e2e          # Playwright against the web app, on the sample data
pnpm license:check     # fails on any dependency outside the allowed licenses
pnpm license:rust      # lists the shell's Rust packages with their licenses for that check, after a change to Cargo.toml or Cargo.lock (step 15)
pnpm db:generate       # drizzle-kit: a migration from schema changes; sluis applies it when it starts
pnpm sync:check        # try every read, and print what the mapping can take (reads pnpm dev's folder: stop pnpm dev first)
pnpm sync:verify       # compare counts with the tools (same)
pnpm fixtures:record   # record scrubbed real responses for the tests (same)
pnpm eval:agent        # ask the agent evals/agent/cases.yaml against LLM_BASE_URL and LLM_MODEL from the shell; prints a pass rate
pnpm eval:memories     # whether a field's memory changes what its agent writes, and (`-- --ask`) whether it asks first; the same model from the shell
pnpm eval:fields       # press the agent's button at the fields in evals/agent/fields.yaml on the sample data; the same model from the shell
pnpm eval:learning     # whether `/learn` keeps what's worth keeping from the conversations in evals/agent/learning.yaml, and only that; the same model from the shell
pnpm eval:duplicates   # duplicate detection on sample or live data (EMBED_*, LLM_*, JUDGE_REASONING_EFFORT from the shell or .env), checked against docs/notes/duplicate-test-data.md
```
