# The desktop app: sluis in one process, on a database in a folder

This began as the spike of milestone 25 and went on as the record of the desktop app, which is all sluis
is since 2026-12-08. It's in the order things were tried and built; `docs/code-map.md` says where each
part is now.

Built and measured 2026-11-28 for milestone 25 (PLAN.md). The question: does the whole backend
hold in one process with no cluster, no Postgres server and no sign-in in front, and what does the one
connection of an in-process database cost.

**So far:** it holds on sample data, on the real project (read only, 2026-11-29) and on generated
items up to 100,000, within the milestone's budget. A million loads and works, but no longer
within a second. **The verdict, 2026-12-04: go on, and the app replaces the cluster** ("The
verdict", near the end). Since the same day it applies changes ("Applying changes", milestone
26), and the shell is in the repository ("The shell in the repository"). Not done yet: a
duplicate scan with an embeddings server. "Still open" at the end lists it.

## What runs

`pnpm desktop` builds the web app and starts `apps/desktop`: one Node process that

- opens PGlite on a data folder and runs the migrations (`database.ts`),
- runs the worker's jobs on pg-boss in that same database (`startWorker`, `apps/worker/src/worker.ts`),
- serves the api's public routes, the web build and `/agent` on **127.0.0.1:8780**, to whoever
  carries the key made at this start (`key.ts`), and the agent's internal port on 127.0.0.1:8781
  (`desktop.ts`, `web.ts`),
- and starts the agent as a second process on 127.0.0.1:8790 (`agent-process.ts`).

Nothing of the cluster's code was copied: the routes are `createPublicApp` and
`createInternalApp`, the jobs are the worker's, the web build is `apps/web/dist`. The cluster's
worker and api got one seam each to make that possible (`startWorker` takes its database and
queue; `jobsOn` in `apps/api/src/jobs.ts` sends through a queue someone else runs) and run as
before: tried on a real PostgreSQL 17 with the sample data after the change (full sync, "Sync
now" from the api picked up by the worker, the probes).

The data folder (`SLUIS_DATA_DIR`, else `~/.local/share/sluis`) holds:

| | |
|---|---|
| `db/` | the database |
| `lock` | the number of the process that has the folder open |
| `settings.key` | the key the read tokens and the models' keys are sealed with, readable by me only |
| `write.key` | the key the write tokens are sealed with, readable by me only (since 2026-12-04) |
| `version.json` | the version of sluis that last opened it, and the newest migration its database ran (since 2026-12-09, `docs/notes/updates.md`) |
| `mapping.yaml` | only from before 2026-12-04, when the mapping was a file. Nothing reads it any more: the mapping is set in Settings, and a factory reset removes the file |

What it takes from the environment is in `apps/desktop/src/env.ts`: `PORT`, `INTERNAL_PORT`,
`AGENT_PORT`, `SLUIS_AGENT=off`, `SLUIS_KEY`, `SLUIS_STOP_WITH_STDIN` and `SLUIS_WEB_DIR`, and beside those
`CONNECTORS_MODE` and `SYNC_DONE_DAYS` as the worker reads them. It reads no
`.env` file. The jobs' schedules are in this machine's time zone (`PUSH_TIME_ZONE` set another until
M27, step 4).

**Until 2026-12-04 it read and never changed a tool**: one settings key, none for write tokens,
no writer, and a dependency rule that forbade `apps/desktop` to reach one. Everything measured
below was measured that way. Since then it applies changes: "Applying changes", near the end.
On sample data (`CONNECTORS_MODE=fixtures`) changes go to the pretend tools in memory, as in
local development.

## pg-boss on PGlite

The jobs keep pg-boss; no scheduler of our own was needed.

- pg-boss 12.38.0 has a backend for it: `new PgBoss({ backend: "pglite", db: fromPglite(pglite) })`.
  "Because PGlite is real PostgreSQL, pg-boss runs against it with no compatibility flags", and
  "pg-boss does not open or close the PGlite instance. You own it."
  <https://pgboss.io/database-backends>
- LISTEN/NOTIFY: "works entirely in-process. The `fromPglite` adapter wires it up automatically."
- "pg-boss's background loops (maintenance, scheduling, monitoring) and your workers all share
  that single connection", and "there is no benefit to large `batchSize` or many concurrent
  workers; they cannot run in parallel."
- Not stated there: whether transactional workers work on PGlite (we use none), and several
  pg-boss instances on one PGlite (the desktop has one: the api's side sends through the
  worker's).

Seen here, on a folder: stately queues and singleton keys refuse a second waiting job, a
schedule and `previewSchedule`, `findJobs` with a job's state and output, and all of it still
there after a restart. Settings, Background jobs works as in the cluster: the schedules, Run now,
each run's outcome.

## PGlite

- It's PostgreSQL 18.6, the version production runs, with pgvector and `pg_trgm`. Every
  migration passes, as the tests already showed.
- A folder: `new PGlite({ dataDir })` uses "the Node.js file system API to implement a VFS".
  <https://pglite.dev/docs/filesystems>, <https://pglite.dev/docs/api>
- One connection: "PGlite is single connection only" (<https://pglite.dev/docs/multi-tab-worker>),
  and it's "a fully synchronous WASM build of Postgres". The only worker the docs offer is the
  browser's; nothing for Node's `worker_threads`.
- License: "Dual-licensed under Apache 2.0 and the PostgreSQL License"
  (<https://pglite.dev/docs/about>). Both are on hard rule 5's list, and `pnpm license:check`
  passes with `apps/desktop` in the workspace (893 packages).
- **`fsync` is off and stays off**: `postgresqlconf: ["fsync = on"]` was tried and the setting
  still reads `off`. A process that's killed loses nothing the operating system already has
  (`kill -9` in the middle of a sync, then a start: 300 ms, everything there, tried once). A
  power cut or a crash of the machine can lose the last writes or more. What's only in this
  database is drafts, chats, decisions and settings; the work items can be read again.
- Two processes on one folder: the docs say nothing, so the desktop refuses it itself (`lock`).

## What PGlite leaves to the app

Three things a Postgres server does by itself. Each was found by measuring, and `database.ts`
does them now.

1. **The write-ahead log is capped at 1 GB**, a server's default. Generating 20,000 items left
   673 MB of log beside 288 MB of data, and a checkpoint didn't shrink it. With
   `max_wal_size = 64MB` (`postgresqlconf`, set when the folder is opened) the same run leaves
   65 MB.
2. **Nothing vacuums or analyzes.** `autovacuum` reads `on`, but there's no launcher in a single
   process: `last_autovacuum` stays empty. Every sync replaces rows, so the folder would keep
   growing and the planner would keep its first guess. `tidy()` runs `VACUUM (ANALYZE)` a table
   at a time, five seconds after each sync that changed something and once after a start.
3. **A job never lets go of the process.** PGlite runs a statement inside the call and answers
   with a promise that's already settled, so code that only awaits the database (a whole job)
   runs to its end before Node looks at the network again. A page's request then waits for the
   job, not for one statement. `breathing()` makes every statement wait one turn of the event
   loop first.

   | 20,000 items, the cards rebuilt on 85 boards | the job | longest wait of a view's read |
   |---|---:|---:|
   | as PGlite comes | 0.6 s | 619 ms |
   | every statement a turn of the event loop later | 1.4 s | 215 ms |

   The job takes longer because the pages' reads now run in between. What's left is the longest
   single statement or transaction: nothing can run inside one.

## Measured

- **Machine:** the dev machine (20 cores, 93 GB of memory), Node 26.13. Warm: the operating
  system had every file cached.
- **Data:** `pnpm --filter @planner/desktop seed:scale --items N`: the cluster's generator
  (`docs/notes/graph-scale.md`) on one connection, with boards and cards, raw responses padded
  to 2 kB, 250 open drafts and one stored version an item.
- **First look:** `measure:looks`. Headless Chromium on the same machine, a new profile for every
  run (nothing cached, no service worker), from opening the page to the answer of the last
  `/api` request before the page asks nothing for half a second. The median of three runs after
  a warm-up. Drawing isn't in it; it's the same web app as in the cluster.
- **Waits:** `measure:waits`. Each view's main read asked again and again, one at a time, while
  the cards are rebuilt on every board (what follows any sync that changed something), the
  drafts are checked again and the database is tidied. The sample tools were connected for
  this, so it's the worker's own job on the generated boards; **it isn't a real tool's sync**,
  which the real project has to show.

| | 20,000 items | 100,000 items | 1,000,000 items |
|---|---:|---:|---:|
| Generating them | 89 s | 489 s | 82 min, and 6 min for the boards |
| The folder | 372 MB | 1.7 GB | 13 GB |
| Start, with the folder there | 360 ms | 585 ms | 2.1 s |
| Memory of the process (resident) | 553 MB | 629 MB | 712 MB, 931 MB at most |
| **First look: graph** | 542 ms | 450 ms | 1,251 ms |
| **board** | 319 ms | 352 ms | 928 ms |
| **list** | 259 ms | 278 ms | 653 ms |
| **Planning** | 444 ms | 606 ms | 2,551 ms |
| **activity** | 185 ms | 174 ms | 177 ms |
| Search, a common word (11,891, 59,566 and 594,926 matches) | 130 ms | 277 ms | 2,771 ms |
| a rarer word (784, 3,816 and 38,484) | 32 ms | 58 ms | 497 ms |
| an item's key | 27 ms | 38 ms | 343 ms |
| The cards rebuilt (12,737, 63,765 and 637,609 cards) | 1.4 s | 3.3 s | 25.2 s |
| The tidy after it | 0.4 to 0.6 s | 1.2 to 1.4 s | 4.6 s (the folder's first: 28 s) |
| **Longest wait of a view's read meanwhile** | 457 ms | 870 ms | 3.3 s |

**The budget** (every first look under a second on 20,000 items, no request waiting more than a
second on a sync of changes) **is met on 20,000**, with the caveat above about the sync. 100,000
stays under a second too, with little room left on the wait. A million doesn't.

Also: a first start on an empty folder (making the database, 24 migrations, the queue's tables)
takes 1.2 s and leaves 41 MB. The agent's process takes about 180 MB more. With the sample data
the main process already uses about 520 MB: the cost is PGlite and the code, not the items.

**Where it ends** is between 100,000 and a million. A million loads, starts in two seconds and
every view works, in 700 to 900 MB of memory. But the first looks take 0.2 to 2.6 s, a search for
a common word 2.8 s, and while the cards are rebuilt a read waits up to 3.3 s. The reads that
carry the views are 9 to 18 times slower than on the PostgreSQL server of `graph-scale.md` and
`plan-scale.md` (the graph's top level 480 ms against 56 ms, Planning's 1,948 ms against 110 ms):
one thread of WebAssembly, no parallel workers.

Two things at that size are the app's own, not PGlite's:

- **The cards are rebuilt for every item after any sync that changed something**
  (`docs/refactor-backlog.md` has it already). On the server that's the worker's time; here it's
  25 s during which every page waits its turn, every two minutes if something changed.
- **The folder grew from 13 GB to 16 GB in two rebuilds.** Each one replaces every card. The
  tidy makes the old rows' space usable again but doesn't give it back to the disk.

The first measurement at a million was spoiled by exactly this: a scheduled sync started in the
middle, and the graph's first look read 22.7 s. The numbers above are with the schedules off, and
the waits measured on their own.

## The real project, read only

Tried 2026-11-29 on the Azure DevOps project production reads, with the cluster's mapping file
and the read token saved through the local settings page's route. No write token: the app can't
hold one. `SYNC_DONE_DAYS` is 90 on both, so finished work older than that isn't read.

| | The desktop's folder | |
|---|---:|---|
| The first full sync | 22.5 s | 1,337 items. The cluster's worker reads the same in 17 to 18 s |
| Counts per type against the tool (`verify`) | all 20 match | |
| The cards rebuilt after it | 0.4 s | 1,018 cards on 9 boards |
| A sync of changes | 0.3 to 0.5 s | on its schedule every two minutes, eight times: "read 1, changed 0" |
| **First look: graph** | 263 ms | |
| **board** | 199 ms | |
| **list** | 145 ms | |
| **Planning** | 241 ms | |
| **activity** | 118 ms | |
| A search (84 to 186 matches) | 6 to 10 ms | |
| **Longest wait of a view's read during a sync of changes** | 21 ms | no different from an idle app |
| **during a full sync** | 143 ms | |
| The tidy after a sync | 84 to 142 ms | |
| Start, with the folder there | 302 ms | |
| Memory of the process | 438 MB after a start, 615 MB after the views were opened | |
| The folder | 121 MB | |

The real project is fifteen times smaller than the budget's 20,000 items, and it shows: nothing
here comes near a second.

- **Who I am** was found from the read token (`@Me`), and it's the same person production's sync
  found. So `@Me` does name a token's owner over REST in this organization
  (`who-am-i.md` had it as not confirmed).
- **The full sync is recorded as failed, here and in production alike**, though every item is
  read: the mapping names two team boards that Azure DevOps no longer has ("has nothing at …"),
  and a board that can't be read fails the job. pg-boss then tries it twice more. Taking the two
  teams out of the mapping fixes both.
- The token in the cluster's secret store was tried first and rejected: it's from before the
  settings page. The working one was opened from production's sealed copy, with my say.

## The agent as a second process

As in the cluster: the agent gets the internal token and where the api's internal port is, and
nothing else.

- It's started with an environment of its own (`PATH`, `HOME` and what logging needs; nothing
  else of the desktop's) and its code is never imported (`desktop-no-agent-code`).
- Nobody signs in to an app on 127.0.0.1, so every route of the
  agent wants the token (`requireAppToken`; a setting for it, `AGENT_AUTH`, is gone), and the desktop adds it when it passes `/agent` on. Its own port answers
  401 to anything else on the machine. The token is made at each start.
- It listens on 127.0.0.1 alone, which keeps it off the network.
- `AGENT_STOP_WITH_STDIN`: the agent's standard input is a pipe the desktop holds. When the
  desktop goes, however it goes, the agent stops. Before this, `kill -9` of the desktop left the
  agent running with its port taken.
- Tried in the browser with the scripted model: a question, `search_work_items` through the
  internal port, the answer streamed back through the desktop's port.

What a second process doesn't give on a desktop: it runs as the same user, so it could read
`settings.key` and the database's files from disk. In the cluster the pod has neither. The
system's keychain (after the spike) doesn't change that for a process of the same user.

## Who can reach it

- Everything listens on 127.0.0.1 only.
- A request that names another host is refused (421), so a page elsewhere can't point a name of
  its own at 127.0.0.1 and read the answers.
- A change another site starts in my browser is refused, as in the cluster (`requireSameOrigin`),
  on `/agent` too.
- **Only what carries this run's key gets an answer** (2026-12-01, `key.ts`). A port on 127.0.0.1
  is open to every program of every user on the machine, so before this anything here could read
  the work items and change the settings.
  - sluis makes a key at each start (256 bits), or takes the one the shell that starts it made
    (`SLUIS_KEY`, 32 characters or more), so the shell can open its window with it.
  - The address that opens the app carries it: `http://127.0.0.1:8780/?sluis_key=…`, on any page
    of the app. The first answer sets a cookie (`HttpOnly`, `SameSite=Strict`, gone when the
    browser closes) and goes on to the same address without the key.
  - Without the cookie: `/api` and `/agent` answer 401 with a plain sentence, and so does the
    page. A key in an api route's address opens nothing. The web build's files (scripts, styles,
    icons, the manifest, the service worker) stay open: they hold nothing of mine, and a browser
    fetches some of them without cookies.
  - The key lasts until sluis stops; the next start has another. It never goes through the log,
    which may be sent on to a collector: `pnpm desktop` writes the address straight to the
    terminal, and not at all when a shell made the key. The agent's process doesn't get it.
  - Tried in headless Chromium on the sample data, from the repository and from a built copy: the
    address opens the app, the page's scripts can't see the key, the live updates and the service
    worker work, the agent's routes answer, and a browser without the key gets the sentence.
- **What the key doesn't do:**
  - A cookie goes to every port on 127.0.0.1, not just this one. In an ordinary browser, another
    local web server I open there would be sent it. The shell's own web view only ever opens
    sluis.
  - A program of the same user can read the data folder anyway, the database and the settings'
    key with it, unless the system keeps it out (the Mac's App Sandbox does, for other sandboxed
    apps).
  - `/agent/mcp` is behind the key too, so an MCP client on this machine can't keep its
    configuration from one start to the next. A token of its own for that is a later decision.

## The shell and rule 5

Verified 2026-11-29, for section 20's question: which window around the app rule 5 allows. Rule
5's list has no LGPL and nothing proprietary, so what matters is what would be **shipped inside
the app**, as against used from the system the way a browser is today.

**Electron** ships its own browser.

- Electron itself is MIT. <https://github.com/electron/electron/blob/main/LICENSE>
- It doesn't use the system's web view: Chromium comes inside every app, and Chromium's ffmpeg
  with it. "Most files in FFmpeg are under the GNU Lesser General Public License version 2.1",
  and "in combination the LGPL v2.1+ applies to FFmpeg".
  <https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/refs/heads/master/CREDITS.chromium>
- Electron's pages on distributing an app and its FAQ say nothing about ffmpeg or the LGPL.
- So Electron means shipping an LGPL library, which rule 5 doesn't allow as it reads.

**Tauri** uses the system's web view.

- Tauri is "MIT or MIT/Apache 2.0 where applicable". <https://github.com/tauri-apps/tauri>
- Windows: "WebView2 which is based on Microsoft Edge", which "comes preinstalled on Windows 11";
  on older versions "the installer generated by Tauri takes care of ensuring WebView2 is
  installed". macOS: "the webview that comes preinstalled with macOS". Linux: WebKit "through
  webkit2gtk", from the distribution. <https://v2.tauri.app/reference/webview-versions/>
- Microsoft: "The WebView2Loader code needs to be shipped with the app." Its license terms
  aren't on that page, nor the runtime's.
  <https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution>
- WebKit is "open source software with portions licensed under the LGPL and BSD licenses"
  (<https://webkit.org/licensing-webkit/>), and Apple's and Microsoft's web views are their
  systems' own. None of the three is shipped with the app, except that loader on Windows.
- What it costs: a Rust toolchain in the build, and a different browser engine on each system.
  sluis has only been tried in Chromium and in Safari on the iPhone.

**No shell: the browser's own app window.** sluis already installs as an app (M15).

- An address on this machine counts as secure without https: a host of "`127.0.0.0/8` or
  `::1/128`", or `localhost`. So the service worker and installing work on
  `http://127.0.0.1:8780`. <https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts>
- "Chromium browsers support installing PWAs that have a manifest file on all supported desktop
  operating systems"; Safari has Add to Dock since macOS Sonoma; "Firefox does not support
  installing PWAs using a manifest file".
  <https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable>
- Nothing is shipped for the window, so rule 5 has nothing to ask. What's still needed is
  something that starts the backend and opens the browser (the key made at each start is there
  since 2026-12-01). Not tried: installing it from 127.0.0.1 in a real desktop browser (the dev
  machine has only a headless one).

**Tauri's own packages** (looked up 2026-12-01, after "yes, test first on tauri"). `pnpm
license:check` reads npm packages, and Tauri's are Rust's. A smallest app on tauri 2.12.7 with
tauri-build 2.7.6 (both "Apache-2.0 OR MIT"), resolved for a Mac
(`cargo metadata --filter-platform aarch64-apple-darwin`, the same for `x86_64-apple-darwin`),
uses 240 packages. All are under licenses on rule 5's list (an "or" needs one side on it, an
"and" both), except 21 under two licenses that the OSI approves and the list doesn't name:

- **`Unicode-3.0`, 19 packages:** `icu_collections`, `icu_locale_core`, `icu_normalizer`,
  `icu_normalizer_data`, `icu_properties`, `icu_properties_data`, `icu_provider`, `litemap`,
  `potential_utf`, `tinystr`, `writeable`, `yoke`, `yoke-derive`, `zerofrom`, `zerofrom-derive`,
  `zerotrie`, `zerovec`, `zerovec-derive` (the Unicode project's own ICU in Rust, which reading
  an address needs), and `unicode-ident` ("(MIT OR Apache-2.0) AND Unicode-3.0"). The same
  license as the ICU inside Node, below. Approved by the OSI on 2023-11-17:
  <https://opensource.org/license/unicode-license-v3>.
- **`Zlib`, 2 packages:** `foldhash` and `zlib-rs`. On the OSI's list as "The zlib/libpng
  License": <https://opensource.org/licenses>.

So for Tauri to go in the repository, rule 5's list needs those two names. That's mine to say;
until then no `Cargo.toml` is committed. Five more packages are `MPL-2.0`, which is on the list.

**Said on 2026-12-04: both join the list** ("yes, add both licenses to rule 5"). They're in
`CLAUDE.md`'s rule 5 and in `scripts/license-check.mjs`. That check still reads npm packages
only: when a `Cargo.toml` comes in, the Rust packages need a check of their own against the
same list (`cargo metadata` has each one's license). (They have it since the same day: "The
shell in the repository", below.)

**Whatever the window, the backend needs Node on the machine or in the package.**

- Node is MIT, and its license file lists the libraries inside it. One isn't on rule 5's list:
  ICU, under "UNICODE LICENSE V3" (`Unicode-3.0`), which is on the list since 2026-12-04.
  <https://github.com/nodejs/node/blob/main/LICENSE>
  This is no new exposure: the cluster's images are built on `node:22-slim`, which is the same
  Node, and `pnpm license:check` only looks at npm packages. Shipping Node inside an app would
  make it ours to answer for.
- Node's "single executable applications" are "Stability: 1.1 - Active development": one
  embedded script, and "module loading does not read from the file system". PGlite's WebAssembly
  and extension files, the migrations and the web build are all files, so that route isn't
  ready; a Node binary beside a folder of files is.
  <https://nodejs.org/api/single-executable-applications.html>

## Publishing: Homebrew and the Mac App Store

Looked up 2026-11-29, after I said where it should end up: on Homebrew and in Apple's App Store.
Apple's own documentation pages (the sandbox, helper tools, the JIT entitlement, notarizing)
didn't load for the lookup; what's said about those here is from Tauri's and Electron's guides,
and is marked so. The guidelines and the program page did load. On 2026-12-01 Apple's pages did
load, as markdown (`https://developer.apple.com/tutorials/data/documentation/….md`): what they
say is in "The first try on a Mac", below.

**What it changes at once: the App Store needs a real app.** The browser's own window ("no
shell", above) can't go there. It can still be a way to run sluis from Homebrew.

### The Mac App Store

From the review guidelines, section 2.4.5 and 2.5.2
(<https://developer.apple.com/app-store/review/guidelines/>):

| Apple says | What it means here |
|---|---|
| "They must be appropriately sandboxed" | The app runs in the App Sandbox, the Node backend and the agent's process too |
| "packaged and submitted using technologies provided in Xcode; no third-party installers" | Built, signed and submitted on a Mac |
| may not "spawn processes that continue to run without consent after a user has quit the app" | The backend and the agent stop with the window. The agent already stops with its parent |
| "may not download or install standalone apps, kexts, additional code, or resources to add functionality" | Everything ships in the bundle: no model download, no code fetched later |
| "must use the Mac App Store to distribute updates; other update mechanisms are not allowed" | No updater of our own in that build |
| "may not read or write data outside the designated container area" | The data folder is the app's container; the mapping can't be a file I copy somewhere |
| "may not request escalation to root privileges" | Nothing here does |

Also: a link to a privacy policy in the app's record (5.1.1), and more than "a repackaged
website" (4.2); both from a summary of the page, not read word for word. The guidelines say
nothing about the licenses of open-source code inside an app.

What I need for it:

- **The Apple Developer Program**, "$99 annual membership". <https://developer.apple.com/programs/>
- **A Mac.** "Running on a macOS machine is a requirement" (Tauri's guide), and Apple's packaging
  tools only exist there. The dev machine and the CI runners are Linux.
- A bundle identifier, the app's name free in the store, a privacy policy's address, screenshots.
- Certificates: "Apple Distribution" for the app and "Mac Installer Distribution" for its
  package, with a "Mac App Store Connect" provisioning profile; `ITSAppUsesNonExemptEncryption`
  in its Info.plist. <https://v2.tauri.app/distribute/app-store/>

### Homebrew

- **An app is a cask, not a formula.** "A formula whose primary output is a native macOS `.app`
  bundle is not eligible", and "casks distribute applications and other pre-built files
  published by the upstream developer". <https://docs.brew.sh/Acceptable-Formulae>,
  <https://docs.brew.sh/Acceptable-Casks>
- **The cask's download is not the App Store's build.** It has to pass Gatekeeper, so it's a
  second build of the same app: signed with a "Developer ID Application" certificate, and
  "notarization is required when using a Developer ID Application certificate"
  (<https://v2.tauri.app/distribute/sign/macos/>). The same membership covers it.
- **Homebrew's own repositories want a known project**: "at least 30 forks, 30 watchers or 75
  stars", and for one I submit myself "at least 90 forks, 90 watchers or 225 stars"; a repository
  under 30 days old is "normally not eligible". <https://docs.brew.sh/Package-Acceptance-Policy>
- **Until then, a tap of my own**: a repository named `homebrew-…` with the cask in `Casks/`, and
  `brew install <me>/<tap>/sluis`. "Software that does not meet the official criteria can
  generally be maintained in a third-party tap", and "non-official taps require explicit trust
  by default". <https://docs.brew.sh/How-to-Create-and-Maintain-a-Tap>
- **A formula is possible too, for sluis without a window**: the server from the command line or
  as a service, opened in the browser, with `depends_on "node"`, so Node is Homebrew's and not
  shipped by us. In Homebrew's own repository that needs an open-source license and a build from
  source. <https://docs.brew.sh/Language-Specific-Formulae>
- **Both need what sluis doesn't have today: a public place to download from.** The repository
  is private and has no license of its own.

### Which shell, then

| | Electron | Tauri |
|---|---|---|
| A documented way into the Mac App Store | Yes, with its "MAS build": "only the MAS build of Electron can run with the App Sandbox" | Yes: "Your app must include the App Sandbox capability" |
| The backend | Node is inside Electron | Node comes along as a "sidecar", a binary in the bundle; its guide packs it with `pkg` |
| Ships under licenses rule 5 doesn't list | Chromium with its ffmpeg (LGPL) and everything else in a browser | Nothing but Node's own (ICU) |
| The browser engine | Chromium, which sluis is tested in | The system's: WebKit on macOS, where the full site hasn't been tried |
| Not in the store's build | `crashReporter` and `autoUpdater` | |
| The build | npm | a Rust toolchain as well |

Sources: <https://www.electronjs.org/docs/latest/tutorial/mac-app-store-submission-guide>,
<https://v2.tauri.app/distribute/app-store/>, <https://v2.tauri.app/develop/sidecar/>,
<https://v2.tauri.app/learn/sidecar-nodejs/>.

**Tauri fits both goals; Electron is the fallback.** (Rule 5 "as it reads" turned out to need
two names for Tauri's own packages: "Tauri's own packages", above.) What decides it
isn't in anyone's docs: whether the Node backend runs as a sandboxed helper inside the bundle,
with PGlite's WebAssembly, the server on 127.0.0.1 and the agent as its child. Electron's guide
says helpers are signed with `com.apple.security.app-sandbox` and `com.apple.security.inherit`;
Tauri's pages on sidecars say nothing about the sandbox. That's the next thing to try, and it
can only be tried on a Mac. If it doesn't hold, Electron's store build runs Node inside the
sandbox by design, and rule 5 would have to allow what a browser carries.

Either way rule 5 needs a sentence about what an app ships that isn't an npm package: Node (and
its ICU), and for Electron a browser.

This is the Mac's store. An iPhone app is a different thing: there's no Node there to run the
backend.

### The first try on a Mac

Decided on 2026-12-01: Tauri is tried first. Apple's own page on a command-line tool inside a
sandboxed app says how the helper has to be signed, and it's stricter than Electron's guide
reads (<https://developer.apple.com/documentation/xcode/embedding-a-helper-tool-in-a-sandboxed-app>,
read as its `.md`):

- "The tool's entitlements include just `com.apple.security.app-sandbox` and
  `com.apple.security.inherit`." And: "Adding other entitlements to the tool can cause problems.
  If the tool immediately crashes with a code signing error when your app runs the tool, check
  that the tool is signed with just these two entitlements".
- It goes in the app's `Contents/MacOS`, and gets a code signing identifier of its own under the
  app's (`-i <the app's id>.<tool>`).
- "the hardened runtime isn't required for App Store apps, but it's best practice for new code."
- The page says nothing about JIT.

Apple's other pages, read the same day:

- **The hardened runtime and JIT.** "The Hardened Runtime doesn't affect the operation of most
  apps, but it does disallow certain less common capabilities, like just-in-time (JIT)
  compilation." The exception is `com.apple.security.cs.allow-jit`: "whether the app may create
  writable and executable memory using the `MAP_JIT` flag". Without it, "frameworks that rely on
  just-in-time (JIT) compilation may fall back to an interpreter". Whether a program without the
  hardened runtime needs it, the page doesn't say.
  <https://developer.apple.com/documentation/security/hardened-runtime>,
  <https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.allow-jit>
- **Notarizing needs the hardened runtime**: "Enable the Hardened Runtime capability for your
  app and command line targets", with a "Developer ID" certificate and a secure timestamp on
  "all of the executables you distribute".
  <https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution>
- **The sandbox.** "The first time the user launches your sandboxed app, the system creates its
  container — a folder in ~/Library/Containers that your app has exclusive read-write access
  to." Listening takes `com.apple.security.network.server` ("Your app listens for incoming
  network connections") and calling out `com.apple.security.network.client`; the page doesn't
  say whether listening on 127.0.0.1 alone needs the first. The helper inherits, so both go on
  the app. <https://developer.apple.com/documentation/xcode/configuring-the-macos-app-sandbox>

So the question the try answers is narrower than "does Node run in the sandbox". Node compiles
JavaScript and PGlite's WebAssembly as it runs. Under the hardened runtime that takes an
entitlement of its own, which a helper may not have. So: **does a Node signed with just those
two entitlements, without the hardened runtime, run sluis's backend as the child of a sandboxed
Tauri app**, with PGlite on a folder in the app's container, the server on 127.0.0.1, calls out
to Azure DevOps, and the agent as its own child? The store's build doesn't need the hardened
runtime. The Homebrew cask's build does, since it's notarized, and isn't sandboxed, so there
Node gets the JIT entitlement; that's the second thing to try.

Tauri's store guide has the parent's side: an `Entitlements.plist` with
`com.apple.security.app-sandbox`, the application identifier and the team, built with
`tauri build --bundles app --target universal-apple-darwin`, packed with `productbuild` and a
"Mac Installer Distribution" certificate, with a "Mac App Store Connect" provisioning profile in
the bundle. It says nothing about sidecars in a sandboxed build
(<https://v2.tauri.app/distribute/app-store/>, updated 2026-08-20).

### Running the try

Written on 2026-12-01 for whoever picks this up on the Mac. A session there starts without the
conversation this came from, so what it needs is here. It's a try, so it happens **in a folder
outside the repository**, and only what it finds is committed. That also keeps Tauri's packages
out of the repository until rule 5's list is settled ("Tauri's own packages").

What stays as it is while trying: the desktop reads the tools and never changes one (no write
token, no writer, `.dependency-cruiser.cjs`); the work is committed on the `desktop` branch and
pushed only when I ask; no token goes in the repository, a note or a log. For a tool to read
from, I enter a read token on the settings page myself.

1. **The backend by itself, not sandboxed.** `pnpm install`, `pnpm --filter @planner/web build`,
   `pnpm --filter @planner/desktop build`, then
   `SLUIS_DATA_DIR=$(mktemp -d) node apps/desktop/dist/desktop.mjs`, and the address it prints
   opened in Safari. This is the first time the full site meets WebKit on a Mac, the engine
   Tauri's window uses: look at the graph, the board, the list, Planning, the activity and
   Settings, and write down what's off.
2. **A smallest Tauri app**, in a folder outside the repository. tauri 2.12.7 with tauri-build
   2.7.6 is what was looked at for the licenses; take the newest stable release that has been
   out for some days.
   - One window, on `http://127.0.0.1:8780/?sluis_key=<key>`, with a key the app makes at each
     start (32 characters or more: `apps/desktop/src/key.ts`).
   - At its start it runs Node with `desktop.mjs` as its child, with `SLUIS_KEY` and
     `SLUIS_DATA_DIR` set, the folder in the app's own data directory, and opens the window
     once the port answers.
   - Node is nodejs.org's own build for the Mac, version 26: `node-v26.14.0-darwin-arm64.tar.gz`
     was the newest on 2026-12-01 (<https://nodejs.org/dist/latest-v26.x/>, checked against its
     `SHASUMS256.txt`). Why 26: everything in this file was run on the dev machine's Node,
     which is 26.13.1, not on the 22 the cluster's images and CI use. And an app that carries
     its own Node should carry one that lasts: 22 ends on 2027-04-30, 24 on 2028-04-30, 26 on
     2029-04-30 (<https://github.com/nodejs/Release>). sluis hasn't been run on 24. Tauri bundles a binary named in `bundle.externalBin`, and wants the
     file to end in the machine's name: `binaries/node-aarch64-apple-darwin`
     (<https://v2.tauri.app/develop/sidecar/>).
   - `apps/desktop/dist` goes along through `bundle.resources`; Rust finds it with
     `app.path().resolve(…, BaseDirectory::Resource)` (<https://v2.tauri.app/develop/resources/>).
3. **Signed for the sandbox.** The app gets `com.apple.security.app-sandbox`,
   `com.apple.security.network.server` and `com.apple.security.network.client`. Node gets just
   `com.apple.security.app-sandbox` and `com.apple.security.inherit`, **without** the hardened
   runtime. `codesign -d --entitlements - <file>` shows how the downloaded Node comes signed
   and what each file ends up with; whatever Node came with, it's signed again. Tauri signs ad
   hoc with `"signingIdentity": "-"` (<https://v2.tauri.app/distribute/sign/macos/>). To find
   out first: whether an ad hoc signature is enough for the sandbox to apply. If it isn't, a
   free Apple account's development certificate is next; the paid program isn't needed for
   this.
4. **What to find out**, each with the exact refusal when one comes (Console shows what the
   sandbox denied):
   - Does Node start as the app's child, and does PGlite open? Its WebAssembly needs JIT.
   - Do the migrations run, and do the pages show in the window?
   - Is the data in the app's container, under `~/Library/Containers`?
   - Does a job run (Settings, Background jobs), and does a call out work (a connection saved
     on the settings page)?
   - Does the agent start as Node's own child, and answer on `/agent`?
   - Are all three sandboxed? Activity Monitor has a Sandbox column.
   - When the app quits, are both Node processes gone? The store wants nothing left running.
   - The start's time and the memory, beside the numbers in "A real build".
5. **If it holds, the cask's shape**: the same app not sandboxed, with the hardened runtime
   (`codesign -o runtime`) and Node given `com.apple.security.cs.allow-jit`. Notarizing needs
   the paid developer program and isn't part of this.
6. **If Node doesn't run sandboxed**, however it's signed: that's the answer, and Electron's
   store build is next ("Which shell, then").

Afterwards what was found goes in this file, the shell's box in `PLAN.md` (M25) says where it
stands, and `docs/progress-log.md` gets its entry.

### What the try found

Run on 2026-12-01 on a Mac of my own: Apple silicon (arm64), macOS 27.2.1, Rust 1.100.1 with
the Command Line Tools only (no Xcode), no signing certificate on the machine. The try is in
`~/sluis-tauri-try` (since 2026-12-04 `~/repos/sluis-tauri-try`), outside the repository: `app/` the Tauri app, `node/` the unpacked Node,
`sandboxed/`, `cask/` and `nojit/` the three signed copies. tauri 2.12.7 with tauri-build 2.7.6
and tauri-cli 2.12.6: the versions looked at for rule 5. 2.13.0 was out, but only since
2026-11-28.

**The answer: yes.** A Node signed with just `app-sandbox` and `inherit`, without the hardened
runtime, runs sluis's backend as the child of a sandboxed Tauri app, PGlite included, with an
ad hoc signature and no Apple account. Electron's store build isn't needed for this.

What the app is: `src/main.rs`, about 70 lines, with `libc` for the SIGTERM. At its start it
makes a 64-character key from `/dev/urandom`, starts `Contents/MacOS/node` on
`Contents/Resources/backend/desktop.mjs` with `SLUIS_KEY` and `SLUIS_DATA_DIR` (`app_data_dir()`
plus `data`), its output to `backend.log` beside it, waits until 127.0.0.1:8780 answers, and
then opens one window on `/?sluis_key=<key>` (`WebviewUrl::External`). On `RunEvent::Exit` it
sends Node SIGTERM and waits up to 10 s. The bundle: `externalBin: ["binaries/node"]`, `resources:
{"../backend/": "backend/"}` (a copy of `apps/desktop/dist`), `macOS.signingIdentity: "-"`,
`entitlements` the app's three, `hardenedRuntime: false`. `cargo tauri build --bundles app`:
33 s, a 188 MB `.app` (Node 140 MB, the backend 38 MB, the shell 11 MB).

**How Tauri signs, and what had to be done after.** Tauri signs the sidecar with the app's own
entitlements (`app-sandbox`, `network.client`, `network.server`, not `inherit`) and an
identifier of its own, `node-<hash>`, not `<the app's id>.node`. That's not the shape Apple's
page asks for, so after the build:

```bash
codesign -f -s - -i dev.sluis.try.node --entitlements Node.entitlements "sluis try.app/Contents/MacOS/node"   # app-sandbox + inherit
codesign -f -s - --entitlements Entitlements.plist "sluis try.app"                                           # app-sandbox + network.server + network.client
codesign --verify --strict --verbose=2 "sluis try.app"                                                       # valid on disk, satisfies its Designated Requirement
```

A real build needs this as a step after `tauri build`, or a sidecar signed by hand before it.
Node as nodejs.org signs it: Developer ID "Node.js Foundation", the hardened runtime, and
`allow-jit`, `allow-unsigned-executable-memory`, `disable-executable-page-protection`,
`disable-library-validation`, `allow-dyld-environment-variables`. All of it is replaced.

**Section 4's questions, in the sandboxed build:**

- **Node starts as the app's child, and PGlite opens.** No JIT refusal, nothing in the log. An
  ad hoc signature is enough for the sandbox to apply: the data went to the container on its
  own, and `sandbox_check()` (libsystem_sandbox, what Activity Monitor's Sandbox column shows)
  says **sandboxed for all three**, the shell, Node and the agent, and not sandboxed for the
  terminal that checked, as a control. No Apple account was needed for any of this.
- **The migrations ran** on the first start (41 MB of database). **The pages show in the
  window**: I couldn't look at it (this session can't take a picture of the screen), but the
  window's own WebKit cache in the container holds `index.html`, which is served only after the
  key is taken, the app's scripts, and `sw.js`, which the page registers only once its script
  has run; WebKit's network process held a connection to 8780. **Not yet seen by eye.**
- **The data is in the container**: `~/Library/Containers/dev.sluis.try/Data/Library/Application
  Support/dev.sluis.try/data` (`db/`, `lock`, `settings.key`).
- **Jobs run.** The two-minute poll ran on its schedule and "Run now" ran placements
  (`POST /api/jobs/placements/run`, succeeded). **A call out works**: an Azure DevOps connection
  saved through `PUT /api/settings/azure-devops`, with a made-up organization and a placeholder
  token, reached dev.azure.com and got the tool's own "nothing at /Try/_apis/..." back; DNS, TLS
  and the request all went through. Removed again afterwards. No real token was used: that's
  for me to enter on the settings page. On the way: **with no `mapping.yaml` a desktop can't
  read at all** ("MAPPING_CONFIG is empty"); copied into the data folder it was read at the next
  start. That's "A first-run setup", below. (Answered 2026-12-04: "The mapping at a first
  start", after the try's open points. A desktop needs no file now.)
- **The agent starts as Node's own child and answers on `/agent`**: a chat through `/agent/chat`
  came back with the agent's "No chat model is set", which it says after asking the api's
  internal port, so 8781 works between the two sandboxed processes. On its own port without the
  token: 401. A chat with a model wasn't tried (no `llama-server` on this Mac).
- **All three are sandboxed** (above). The sandbox refused only two things, both harmless:
  Node `system-info net.link.addr` (reading the network card's address, about 200 times in each
  Node process; nothing failed, not traced to what asks), and the shell's window
  `mach-lookup com.apple.Safari.SafeBrowsing.Service`.
- **Quitting** (`Quit` from the app): Node logs "SIGTERM: finishing running jobs, then closing
  the database", exits 0, the agent goes with it, and both are gone in about 0.5 s. **When the
  app is killed** (`kill -9`), **both Node processes stay**, under launchd: `desktop.mjs`
  doesn't stop when its parent goes, unlike the agent (`AGENT_STOP_WITH_STDIN`). Then the next
  start goes wrong quietly: its own Node is refused by the lock ("sluis is already running on
  ... (process 6427)"), but port 8780 answers, the old process's, so the window opens on it with
  a key that process doesn't know: the 401 page. The store wants nothing left running, so both
  sides need it: Node stops when its parent goes (stdin, as the agent does), and the shell waits
  for its own child to be ready, not for the port, and says so when the child exits.
- **Start and memory** (the numbers in "A real build" are from the dev machine, not sandboxed):

  | | Empty folder, first start | Empty, second start | 20,000 generated items |
  |---|---|---|---|
  | `desktop.mjs` started in | 814 ms (with the migrations) | 196 ms | 280 ms |
  | window could open after | 1,036 ms | 467 ms | 532 ms |
  | memory: shell / Node / agent | 97 / 523 / 117 MB | | 109 / 587 / 110 MB |

  First looks on the 20,000, measured with `measure:looks` against the sandboxed app: graph
  396 ms, board 383 ms, list 204 ms, Planning 329 ms, activity 146 ms. "A real build" had 173 to
  563 ms and 550 MB on the same 20,000, so the sandbox costs nothing to see. The folder: 372 MB,
  as on Linux. Generating the 20,000 took 68 s here.

**The cask's shape (step 5)**: the same app, not sandboxed, everything signed with the hardened
runtime (`codesign -o runtime`), Node with `com.apple.security.cs.allow-jit` and nothing else.
It runs: the port in 1,050 ms, the data in `~/Library/Application Support/dev.sluis.try`,
nothing sandboxed, a clean quit. **Without `allow-jit` Node doesn't start at all** under the
hardened runtime: `Fatal process out of memory: Failed to reserve virtual memory for CodeRange`,
for `node -e` too. So `allow-jit` is needed and enough; whether notarizing accepts it with a
Developer ID wasn't tried (the paid program).

**Step 1, the pages in WebKit.** Safari itself couldn't be driven: WebDriver needs "Allow remote
automation" in Safari's Developer settings, which I haven't turned on. In its place: Playwright's
WebKit 27.2 on the sandboxed app with the 20,000 items, at 1280×820, a picture of each page.
The graph, the board, the list, Planning, the activity and Settings all show and work as in
Chromium; nothing in the console but one `404 /api/chats/<id>` on each page, which Chromium shows
too (the chat panel asks for a thread it hasn't saved yet). What's off is the desktop's, not
WebKit's: Settings says under the write token "Can't be saved yet: the api has no key to seal it
with. Set SETTINGS_WRITE_KEY for the api", which tells someone with the app to set a variable
that doesn't apply to it. Playwright's WebKit isn't the system's WebKit the window uses; a look
in Safari and at the window itself is still mine to do.

What else came up:

- **The key is visible to the same user**: `ps eww` shows another process's environment, so
  `SLUIS_KEY` can be read by any program running as me (it's how these measurements got it).
  Other users and sandboxed apps can't. The key guards against other users and against web
  pages, not against my own programs, which can read the container anyway.
- **The settings' key is a file in the container** (`settings.key`), as known: "What the app
  still needs", 4.
- **The service worker registers in the window**, as in a browser. Harmless, but it caches the
  web build between starts; an app that's updated in place may want it off.
- No icon was set, so the bundle has none; Tauri wants `bundle.icon` for a real one.

**A chat with a local model** (asked for during the try): llama.cpp on this Mac, through the
Llama app on `http://localhost:9931/v1`, model `ggml-org/gemma-4-26B-A4B-it-GGUF:Q4_0`. Named
on the settings page of the sandboxed app, the agent reached it from inside the sandbox, and the
server refused: "request (88071 tokens) exceeds the available context size (4096 tokens)". The
Llama app starts the model with `ctx-size = 4096` (its `models.ini`, which it writes itself;
changes go in `~/.config/llama/models.user.ini`). What the agent sends, caught with a listener
of my own in the model's place: on the 20,000 generated items 230 KB, of which the instructions
198 KB (nearly all the generated data's thousands of people and 80 projects, listed with their
types and states) and the 11 tools' definitions 32 KB (`propose_changes` 6.3 KB, `show_view`
6.0, `count_work_items` 5.6, `search_work_items` 4.5). **On an empty folder still 7,872
tokens**: 6.4 KB of instructions and the same 32 KB of tools. So the agent needs a context of
well over 8,000 tokens before anything is asked or read; with the tools' answers and a few
turns, more. The error reaches the chat as the server's own words, not sluis's.

**With the context raised to 32,768** (2026-12-02, by me in the Llama app):

- **In the sandboxed app** on an empty folder: "Hello!" answered in 17.7 s; "How many work
  items are there, and in which projects?" called `count_work_items` (grouped by project) and
  answered "There are no work items in any projects" in 61.6 s, which is right. So the chat and
  its tools work from inside the sandbox. The generated data can't be used for this at any
  context the Mac holds: `seed:scale` puts its whole pool of made-up people in every folder,
  so the 2,000-item folder's request is as large as the 20,000's (230 KB).
- **On the sample data** (`CONNECTORS_MODE=fixtures pnpm desktop`, 11 items, not sandboxed),
  three questions, each a new chat:
  - "Which work items are open in the Phoenix project?": the 5 right ones, in **223 s**.
  - "Is anything blocked? Say by what.": **711 s**, and wrong. Gemma filled the search tool's
    lists with `null` (`"kinds":[null]`, `"status":[null]`) and got a validation error five
    times, then searched the text "blocked" and said nothing was. The sample data has a
    blocking link in each tool.
  - "Draft a change that sets the priority of the first open Phoenix bug to P1.": 343 s. It
    found #1208, which is already P1, and drafted **priority 4 ("set priority to Low")**, the
    opposite. Its second call, with 1, was rightly refused ("This draft changes nothing"). The
    answer then said it "couldn't successfully draft the change", while the wrong draft stayed
    open. Nothing was applied: the sample tools, and drafts change nothing until applied.
- **Where the time goes**, from the server's log: each request holds 9,100 to 10,100 tokens,
  and the prompt cache works (13 to 365 new tokens read per step, under a second). The time is
  the writing: 800 to 1,300 tokens per step, mostly thinking, even at `reasoningEffort: low`, at
  10 to 23 tokens a second, so 70 to 90 s a step and three to eight steps a question.

So on this Mac with this model the agent works but is too slow and too unreliable to use: minutes
per question, wrong tool arguments, and a wrong draft it doesn't own up to. Not tried: the
agent's evals (`pnpm eval:agent` against `LLM_BASE_URL`), which would put a number on it, a
smaller or faster model, and thinking turned off.

Not done in the try: a real read (my token), a look by eye at the window and
at Safari, and a universal build (`--target universal-apple-darwin` needs Node's x64 build too).

### After the try: its open points

Done on 2026-12-04, on the same Mac, after "can you fix the open points? I think this is the
way to go". The shell's side is still in the try's folder, now `~/repos/sluis-tauri-try`; the
backend's side is in the repository.

**Nothing is left running when the app is killed.**

- The backend stops with its standard input: `SLUIS_STOP_WITH_STDIN=true` (`apps/desktop/src/env.ts`
  and `index.ts`), as the agent has had. The shell gives Node a pipe as its standard input and
  never writes to it. When the shell goes, however it goes, the system closes its end; Node
  reads the end and stops the way SIGTERM stops it. `index.test.ts` starts sluis as a shell
  does and closes the pipe.
- The shell (`app/src-tauri/src/main.rs` in the try's folder, 185 lines; the first one is
  kept beside it as `main.try-2026-12-01.rs`) starts Node with `Stdio::piped()`. Quitting closes
  the same pipe and waits up to 10 s, so there's no SIGTERM and no `libc` any more.
- In the sandboxed build: 300 ms after a `kill -9` of the app both Node processes are gone, the
  log's last line is "The app that started sluis is gone: finishing running jobs, then closing
  the database", the folder's lock is given back, and the next start opens its window after
  about 500 ms. A quit from the app: Node exits 0. The same in the cask's shape.

**The shell waits for its own Node, not for the port.** The window opens only when port 8780
answers `GET /api/meta` with 200 for this run's key and with 401 for another: another sluis
refuses both, and a program that says yes to everything takes both. Between tries it looks
whether its child has ended. Tried, sandboxed:

- Another sluis on the ports (another folder, its own key): the child ends with "Port 8781 is
  already in use", and a window says "sluis couldn't start" with the log's last lines. No
  window opens on the other sluis.
- A program on 8780 that answers 200 to everything: the same, with "Port 8780 is already in
  use".
- Node killed while the app is open: the app's window closes and one says "sluis stopped". The
  agent goes with Node.
- Not tried: the 60 s without an answer.

The window that says so is the app's own page (`app/dist/index.html`), given its text through
`initialization_script`: no plugin. `serde_json`, which Tauri brings anyway, is named for it.
What it shows is the backend's own last lines, so on a taken port it still says to set `PORT`,
which an app has no place for. Ports the shell picks itself are for the real one.

**Signing is a script now**: `app/sign.sh store|cask "<the .app>"`, run after every
`cargo tauri build`, since Tauri signs Node with the app's entitlements. `store`: Node with
`app-sandbox` and `inherit` under `<the app's id>.node`, then the app with its three. `cask`:
`--options runtime` on both, Node with `allow-jit`. Ad hoc unless `SIGN_IDENTITY` names a
certificate. Both shapes were built, signed with it and run (`fixed/` and `fixed-cask/`).

**Settings** says at the write token "This app reads your tools and can't change them yet, so
it keeps no write token." The settings view has `readsOnly` for it, which only the desktop
sets. (Both gone on the same day, later: the app applies changes, "Applying changes".) Looked at in Playwright's WebKit on a built copy. The api's own refusal of a write token
still names `SETTINGS_WRITE_KEY`; the page can't get there.

Still not done:

- **The look by eye.** This session may not take a picture of the screen or ask System Events
  about windows, so the windows were only counted and measured (`CGWindowListCopyWindowInfo`):
  1280×820 for the app's, 760×460 for the one that says what went wrong. What's in them is
  still mine to look at.
- ~~The field mapping at a first start.~~ Said the same day ("put the mapping on the settings
  page"): "The mapping at a first start", below.
- ~~Notarizing, which needs the paid program.~~ Done on 2026-12-28: "A disk image, signed and
  notarized", below.
- ~~Rule 5's two names.~~ Said the same day, after this was written: both are on the list
  ("Tauri's own packages"). The shell is still outside the repository, until I've looked at
  the window and the Rust packages have a license check.

### The mapping at a first start

Done 2026-12-04, after "put the mapping on the settings page". The sandbox's rule in the table
above ("the mapping can't be a file I copy somewhere") and the try's finding ("with no
`mapping.yaml` a desktop can't read at all") are both answered the same way: the mapping is kept
in the database, the worker's jobs fill it in, and Settings has a Mapping section to change it.

- **What a first start does now.** I connect a tool on the settings page with a read token.
  Saving starts its first read; before the readers for it are built, the jobs look in the tool
  (the reads `pnpm sync:check` always did: the field list and the boards in Jira; the story
  type's fields and the team boards in Azure DevOps), keep what it offers (`mapping-found`) and
  fill in that tool's part of the mapping: the first field named like story points, the sprint,
  rank and start date fields, Bug as a bug, the usual date fields and `Europe/Amsterdam`. Then
  the read goes on. No file, no field id typed.
- **What's left to me**: the boards. None is switched on, so the board view starts empty and
  says where to switch one on. And any guess that's wrong: a site with two story point fields
  gets the first, with the other one click away on the page.
- **When it can't settle a tool** (no field named like story points, or the token can't read
  the field list), nothing is read from that tool and its jobs fail with why and "Fill them in
  on Settings, under Mapping". It looks once per change of the settings, not at every poll.
- **Tested**: on the recorded fixtures of both tools with no mapping saved, the first readers
  are built and the mapping holds the fixtures' own field ids (`apps/worker/src/live.test.ts`,
  `packages/connectors/src/find-mapping.test.ts`); the page in a browser on the sample data
  (`apps/web/e2e/settings.spec.ts`).
- **Seen in the desktop's own process** on this Mac (`pnpm --filter @planner/desktop start` on
  an empty folder, the agent off): a made-up organization with a placeholder token, saved
  through `PUT /api/settings/azure-devops`, was looked in at once. dev.azure.com answered "has
  nothing at /Try/_apis/…", the poll failed 230 ms later with "Azure DevOps's fields aren't
  known yet: sluis looked and couldn't read what it needs: …", the mapping stayed empty, and
  Settings, Mapping showed the block as "Not filled in" with the three reads that failed and
  the fields to fill in. And a `mapping.yaml` in another folder was saved to Settings at the
  first start (the log says so) and not read at the second.
- **Not seen yet**: a first start against my real Azure DevOps project, where the look
  succeeds, and the same in the sandboxed build. That needs a read token, which is mine to
  enter. The build in `fixed/` is from before this change.
- A `mapping.yaml` in the data folder from an earlier try is brought along once, when no mapping
  is saved, and not read after that.

### Where the Mac work happens

Answered 2026-12-01: a Mac of my own. The first try ran there ("What the try found").

The dev machine and the CI runners are Linux. Asked on 2026-12-01: can a Mac be virtualised
inside a container? **No.**

- The dev machine is a pod with no `/dev/kvm` and no privileges, so nothing virtual starts in
  it as it is.
- Apple's license forbids it on this hardware (the cluster's node is an Intel PC). The macOS
  Tahoe license, section 2: "The grants set forth in this License do not permit you to, and you
  agree not to, install, use or run the Apple Software on any non-Apple-branded computer, or to
  enable others to do so." Virtual copies are allowed "on each Apple-branded computer you own or
  control that is already running the Apple Software", up to two, for "software development"
  and "testing during software development" among others.
  <https://www.apple.com/legal/sla/docs/macOSTahoe.pdf>
- A Mac under QEMU is an Intel Mac besides, and the build to try is Apple silicon's.

The ways that are allowed:

| | Cost | How the work goes |
|---|---|---|
| A Mac of my own | none | Claude Code on the Mac, on the `desktop` branch. The quickest loop. A virtual Mac on it is allowed, for a clean machine to try an install on. |
| A rented Mac mini | Scaleway: €0.11 an hour for an M1, €0.22 for an M4 (its pricing page as a search quoted it on 2026-12-01; the page itself refused the fetch). At least 24 hours each time, so about €3 to €5 a day | I create it and give access over SSH; the work is done from the dev machine |
| GitHub's macOS runners | $0.062 a minute in a private repository; "The use of standard GitHub-hosted runners is free" in public repositories | A workflow is pushed and its log read: minutes for every try. Hosted runners fail on this account's billing today (CI runs on the cluster's own since 2026-11-23) |

The 24 hours are Apple's: a leased Mac's "lease period must be for a minimum period of
twenty-four (24) consecutive hours" (the same license, section 3). GitHub's prices:
<https://docs.github.com/en/billing/reference/actions-runner-pricing> and
<https://docs.github.com/en/billing/concepts/product-billing/github-actions>; that the free
runners include the macOS ones is read from the price table, where they stand among the
standard ones, not from a sentence.

The release builds need a Mac in CI in the end, whichever of these the first try uses.

### What the app still needs before either

1. ~~A real build.~~ Done 2026-11-29: "A real build", below.
2. ~~The secret made at each start.~~ Done 2026-12-01: "Who can reach it", above.
3. ~~The backend's life tied to the window, and its data in the app's container.~~ Tried
   2026-12-01 and 2026-12-04, in the try's shell: "What the try found" and "After the try".
4. **The settings' keys in the keychain**, not in files beside the database. Two since
   2026-12-04: `settings.key`, and `write.key` for the write tokens.
5. ~~A first-run setup that finds the field mapping itself: no file to copy.~~ Done
   2026-12-04: "The mapping at a first start", above.
6. ~~My answer on rules 1 and 2: the spike only reads. An app that can't apply a change is
   half of sluis.~~ Answered and built 2026-12-04: "Applying changes", below.

## A real build

Built 2026-11-29: `pnpm --filter @planner/desktop build` (`apps/desktop/build.mjs`, with esbuild)
turns the backend into a folder that runs with Node alone, `apps/desktop/dist`, 39 MB:

| | |
|---|---|
| `desktop.mjs` (8.8 MB) | the api, the worker's jobs and what serves the pages, in one file |
| `agent.mjs` (6.2 MB) | the agent, started by `desktop.mjs` as a second process |
| `web/` | the web app's build |
| `migrations/` | the database's migrations |
| `node_modules/` | PGlite and its pgvector (27 MB), copied as they are: they load their WebAssembly and extension files from beside themselves |
| `*.LEGAL.txt` | the license notices esbuild found in what's inside each file |

`node dist/desktop.mjs` starts it. No TypeScript at run time, no workspace, no `tsx`.
`resources.ts` is the one place that knows whether the files are in the repository or beside
the built file.

Tried from a copy outside the repository, with plain Node: an empty folder (the migrations, the
pages, the api, the jobs, the agent's process and the chat passed on to it; a clean stop), and
the 20,000 generated items, where the first looks are what they are from the repository (173 to
563 ms) and the process takes 550 MB. The agent's process takes 115 MB built, against 180 MB
through `tsx`.

Not in it yet:

- **Node itself.** The folder needs a Node 22.13 or newer on the machine. A package for the
  Mac's store carries its own, as a helper in the bundle; a Homebrew formula uses Homebrew's.
- **Every notice.** `*.LEGAL.txt` has what the packages mark for keeping, not the license text
  of each one. A package that's handed out needs the full list.
- **The sample data.** `CONNECTORS_MODE=fixtures` is refused in a built copy, with a plain
  message.
- **A check in CI.** The build was run by hand.

## Found on the way

- **A service that refused to start said nothing.** `log.error` followed by `process.exit` lost
  the line: the SDK's `SimpleLogRecordProcessor` holds a record until the resource's detectors
  have answered, which they haven't in a process's first moments. The api, the worker and the
  agent all exited with code 1 and no reason (a missing `DATABASE_URL`, a port in use at once).
  `ConsoleLineProcessor` in `packages/telemetry` writes the line at once.

## Applying changes

Built 2026-12-04 (PLAN.md milestone 26), after "use your rewording for rules 1 and 2, start with
apply". Hard rules 1 and 2 now say whose requests the apply routes answer in an app with no
the sign-in in front of it: the app's own window, which is what carries the key made at each start ("Who
can reach it", above).

**What stands between a program on this machine and a change in a tool:**

| | |
|---|---|
| Everything on 127.0.0.1, and only under its own name | as before (`requireOwnHost`) |
| This run's key, on every route | no key, no answer: `/api/edits`, `/api/drafts/apply`, a draft's discard and a change's revert answer 401 without it (in the test) |
| The same-origin check, behind the key | a page of another site in a browser that holds the cookie gets 403; the cookie is `SameSite=Strict` besides |
| The agent | a second process with the internal token only. Its port has no apply route, it never gets this run's key, and the public port is the only one with the applier |
| The jobs | handed `settings.key` alone, and may import neither the apply path nor a writer (`jobs-no-writers`) |

**Two keys.** `write.key` is made beside `settings.key` at the first start (0600, 64 hex
characters) and seals the write tokens, as `SETTINGS_WRITE_KEY` does in the cluster. A folder
from before this gets one at its next start; nothing saved has to be entered again. The same key
in both files is refused at the start, with what to do.

**What two keys buy in one process, and what they don't.** In the cluster the worker is another
pod and never has the second key. Here the jobs run in the process that holds both, so this
keeps code apart, not memory: `startWorker` and the internal port are given `{ settings }`, so a
job that asks for a write token gets "this process can't open it", and the dependency rule keeps
the jobs' code from importing what could build a writer. A bug in that process, or anything that
runs as me, isn't stopped by it: it can read both files, as it can read the database. The
keychain (next) and the Mac's sandbox are what narrow that.

**The writers** are built in `apps/api/src/apply/writers.ts` (`writersFromSettings`), for the
desktop and for the cluster's api alike: from the connections and the mapping on the settings
page, at start, after each save, and when a job announces that it filled the mapping in. A tool
is changed only when it has a write token this key opens and its part of the mapping; until
then editing one of its items says what's missing, and where.

**Tried:**

- The tests (`pnpm test`): on the sample data an edit from the app's window reaches the pretend
  tool and the item is read again; with a write token and the fields saved through the settings
  routes, `GET /api/meta` says Azure DevOps is writable, and not any more once the connection is
  removed. That test saves no read token, so no job has anything to read with and nothing calls
  out.
- **A built copy outside the repository** (`node desktop.mjs` on an empty folder, the agent
  off): both keys are in the folder, 0600; Settings says a write token can be saved; the apply
  and edit routes answer 401 without the key and 403 to another site; a write token saved
  without a read token and then the fields make `writable.azureDevOps` true, the log says
  "Changes go to: Azure DevOps.", and removing the connection takes it back. The token isn't in
  the log, and nothing called a tool: the token was a placeholder, with nothing to read.
- **The sandboxed build**, the try's app rebuilt with this backend and signed ad hoc with
  `sign.sh store` (`~/repos/sluis-tauri-try/apply/sluis try.app`, 188 MB): it starts on the
  container's folder from before, makes `write.key` there beside the `settings.key` it had,
  says a write token can be saved, answers 401 to an apply without the key, and all three
  processes are gone after the app is ended. Nothing is connected in that container, so its
  log says "Changes go to: nowhere".

**Not tried, and mine:** a change in my real Azure DevOps project. Rule 1 says only I make one:
the write token on the app's settings page, then an edit or Apply. The app to do it in is the
one `pnpm desktop:app` builds ("The shell in the repository"): the try's app above is gone
since later that day ("The try's app, uninstalled").

## The shell in the repository

Since 2026-12-04, after "continue" with the shell next in line: `apps/desktop/shell`, what was
in `~/repos/sluis-tauri-try/app`, and `pnpm desktop:app` builds the app from it (README step 15).

| | |
|---|---|
| `src-tauri/src/main.rs` | the shell, as "After the try" left it: the key, Node with a pipe as its standard input, the window on its own Node only, the window that says why when Node ends |
| `src-tauri/Cargo.toml`, `Cargo.lock` | tauri `=2.12.7`, tauri-build `=2.7.6`, serde_json `=1.0.154`; the lock file as the try had it, with the shell's own name changed |
| `src-tauri/tauri.conf.json` | `sluis`, `cloud.smeding.sluis` ("The identifier"), the version read from the repository's `package.json`, Node as `externalBin`, `apps/desktop/dist` as the resource `backend/` (no copy of it is kept) |
| `src-tauri/*.entitlements`, `Entitlements.plist`, `sign.sh` | the two signatures of "What the try found": the store's and the cask's |
| `page/index.html` | the shell's own page, for when the backend didn't start. It was `dist/`, which git ignores here |
| `src-tauri/icons/` | on Apple's grid (the tile at 824 of 1024, round corners, nothing around it), drawn by `apps/web/scripts/render-icons.mjs`. Until 2026-12-05 the mark; since then `icon.svg`, the drawing I gave for the app ("can you change the icon to this?"): a wave over a line, cream on red, a square filling its box, which the script makes smaller and cuts the corners of. The web's mark (the browser's tab, the top bar there) was still the coral one until 2026-12-18, when this icon became the one drawing everywhere ("use the desktop icon everywhere"); the title bar on Windows and Linux shows this icon too, from the copy `render-icons.mjs` makes of it (`apps/web/public/app-icon.svg`, since 2026-12-11, "The app's icon in the title bar" below). The try's icon was a blue square |
| `build.mjs` | `pnpm desktop:app [store\|cask]`: the web build and the backend, Node, `cargo tauri build --bundles app`, `sign.sh` |

Not in git: `src-tauri/target/` (Rust's output, 1.2 GB), `src-tauri/gen/`, and
`src-tauri/binaries/`, where the build puts Node. ESLint and dependency-cruiser leave `target/`
alone: it holds a copy of the backend.

**Node comes with the build, checked.** `build.mjs` downloads
`node-v26.14.0-darwin-arm64.tar.gz` from nodejs.org when `binaries/` doesn't hold that version,
and refuses it unless its SHA-256 is the one in nodejs.org's `SHASUMS256.txt`, which is written
in the script. Only `bin/node` is kept. Tauri's command line is checked the same way: the build
stops with the line to install it when `cargo tauri --version` isn't 2.12.6.

**The Rust packages' licenses** (hard rule 5). `pnpm license:rust` (`scripts/rust-licenses.mjs`)
asks cargo for every package the shell is built from on a Mac
(`cargo metadata --locked --filter-platform`, for `aarch64-apple-darwin` and
`x86_64-apple-darwin`) and writes them with their licenses to `src-tauri/rust-licenses.json`:
239 packages, the 240 of "Tauri's own packages" without the shell itself. `pnpm license:check`
then:

- holds each license to the same list as npm's, with an older crate's "MIT/Apache-2.0" read as
  an "or";
- fails when `Cargo.lock` isn't the one the list was made from (its SHA-256 is in the list), so
  a changed package can't go unlisted;
- where cargo is installed, lists the packages again and fails when the file says anything
  else. CI's runners have no cargo and check the file as committed.

Seen to fail: a license changed by hand in the file (named, and "isn't what cargo lists"), a
package with no license, and a changed `Cargo.lock`. Passes without cargo on the path.

**What it doesn't cover:** `Cargo.lock` names 434 packages, for every system Tauri runs on. The
195 that only Windows, Linux, Android or iOS would use aren't downloaded or built for a Mac and
aren't in the list. All but one would pass: `target-lexicon` 0.12.16 is "Apache-2.0 WITH
LLVM-exception", which the list doesn't have. It comes in through Linux's GTK packages. A new
system goes in the script's `TARGETS` first, and that question is asked then. (Asked and
answered: rule 5 took the pair on 2026-12-08, and the check on 2026-12-09, with Linux.)

**Built from the repository and run** (2026-12-04, this Mac): `pnpm desktop:app` took the web
build, the backend, the download of Node and 28 s of Rust (its packages were compiled before),
and gave `sluis.app`, 188 MB, version 0.56.0 from `package.json`, with `icon.icns`, signed ad
hoc for the store. Opened: a new container (`~/Library/Containers/dev.sluis.desktop`) with the
database, `settings.key` and `write.key`; three processes (the shell, Node, the agent's Node);
one window of 1280×820, counted, not looked at; `GET /api/meta` answers this run's key and 401
without; Settings says a write token can be saved. Ended with a signal to the shell: both Node
processes gone within 2 s, and the log's last line is "The app that started sluis is gone:
finishing running jobs, then closing the database". `cargo clippy` has nothing to say about
`main.rs`.

**Still as the try left it:** the ports are fixed (8780, 8781, 8790, 8793), so the app can't run
beside `pnpm desktop` or a second copy, and the window that says so still names `PORT`; the
service worker registers in the window; no license notices beyond esbuild's are in the bundle;
nothing is notarized; and the build is for Apple's own chip only. Not in CI: building and
linting the shell takes a Mac.

### The try's app, uninstalled

2026-12-04, after "can you uninstall sluis try?", once the app could be built from the
repository. Nothing of it was running. Moved to the Trash, in one folder ("sluis try,
uninstalled 2026-12-04", 1.9 GB), so it can be put back until the Trash is emptied:

- the eight copies of `sluis try.app`: `sandboxed/`, `cask/`, `nojit/`, `fixed/`, `fixed-cask/`,
  `mapping/` and `apply/` in `~/repos/sluis-tauri-try` (the folders went with them), and the
  one in `app/src-tauri/target`; each taken out of the system's list of apps first;
- its data: in the sandbox's container the database (329 MB, generated items; no tool was
  connected), `settings.key`, `write.key`, `mapping.yaml.from-the-try`, `backend.log`, and the
  window's WebKit files, caches and preferences; and what the cask's shape and the unsigned
  runs left outside it, in `~/Library/Application Support`, `Caches`, `WebKit` and `Application
  Scripts` under `dev.sluis.try`.

What the system wouldn't give up: the container's own folder, `~/Library/Containers/dev.sluis.try`,
now 32 KB with nothing of sluis in it ("Operation not permitted" for a program; Finder can move
it to the Trash). The links in it to my own Desktop, Documents and the like were left alone.

Left where they are: the try's sources and build output (`~/repos/sluis-tauri-try/app`, 1.2 GB,
with `main.try-2026-12-01.rs`, the first shell), its download of Node and the unpacked Node.
The sources are in the repository now; the folder isn't needed for anything. `dev.sluis.desktop`,
the app built from the repository, and its container weren't touched.

Later that day, after "can you already remove: sluis-tauri-try or do you still need it?": the
whole folder, 1.5 GB, went to the Trash as well. Nothing used it and it held no repository of
its own. The one file in it that is nowhere else is `main.try-2026-12-01.rs`, the first shell,
which "What the try found" describes.

### The identifier

`cloud.smeding.sluis`, since 2026-12-04. I asked what `dev.sluis.desktop` meant, never having
made a Mac app, and then said which domain is mine.

What it is: the name macOS knows an app by, never shown to me. By convention a domain its
maker owns, written backwards, with the app's name after it (`com.apple.Safari`), so that two
makers can't pick the same one. macOS hangs the app's own things on it: the sandbox's container
(`~/Library/Containers/<identifier>`, where the database and the keys are), its keychain
entries, what I allowed it. A new version with the same identifier keeps all of that; another
identifier is another app with nothing. In the Mac App Store it's registered to my developer
account, must be the only one of its name, and can't change after the first upload.
`dev.sluis.desktop` was made up when the shell joined the repository, after a domain nobody
checked I own.

**The data came along** (the app was closed throughout):

1. The app built with the new identifier was started once, so that macOS made its container;
   it started empty ("nothing to read yet", "Changes go to: nowhere") and was ended.
2. `data/` (the database, `settings.key`, `write.key`, 96 MB) was copied from the old
   container's `Application Support/dev.sluis.desktop` to the new one's
   `Application Support/cloud.smeding.sluis`; `diff -r` finds no difference, and the keys are
   still readable by me only. The empty database of step 1 was removed.
3. Started on the copy, its log says "Worker started (live connectors): azure-devops [sluis,
   sluis-agile]" and "Changes go to: Azure DevOps": both keys open their tokens. One window;
   nothing left running after it ended.

Not carried over: what the window keeps for itself (which view was open last, and a few such
choices in `localStorage`), which WebKit stores per identifier.

**Still there, and mine to remove:** the old container, `~/Library/Containers/dev.sluis.desktop`,
with the same database, keys and tokens in it. Nothing reads it now.

### My look at the app

2026-12-04, in the app built from the repository. My words: "all pages seem to work." And with
a read and a write token of mine entered on its settings page: "It reads items and I can change
items so that works too." That's the first change the desktop app made in Azure DevOps itself,
by my hand; its log names the projects it read, the test ones (`sluis`, `sluis-agile`).

"I quited the application but I dont know if everything is quited": it had. Looked at right
after: no process of the app or of its Node, nothing listening on 8780 or 8781, and the log's
last line is "The app that started sluis is gone: finishing running jobs, then closing the
database".

One thing found: "the link to the work item in the details sidepanel does not work. It does
not start a browser."

### Links out of the window

**Why nothing happened.** Every link out of the app has `target="_blank"`: the item in its tool
(the details, a board's card), a link in a description or in the agent's answer, a link between
items that is a web address, a file in its tool. A browser opens a tab for those. In the shell,
WebKit asks the app for a new window (`createWebViewWithConfiguration`), and wry 0.57.4 answers
with none unless the app gave it a handler (`wry_web_view_ui_delegate.rs`). The shell gave none.

**What the shell does now** (`main.rs`): the app's window has Tauri's `on_new_window`
(`WebviewWindowBuilder`, there in 2.12.7). The answer is always no new window. Before that,
`for_my_browser` says whether the address goes to my browser:

- only `http` and `https`. Anyone in the tools can write a description, and the system's `open`
  starts a program or opens a file for other kinds of address. The web app already makes links
  of web addresses only (`safeUrl`); the shell doesn't lean on that.
- not the app's own address (this Mac, port 8780). My browser doesn't hold this run's key, so
  the app would only refuse it there.

It's opened with `/usr/bin/open` and the address as its one argument, off the window's thread.
No package was added for it (Tauri's opener plugin does the same call), so `Cargo.lock` and the
license list are as they were.

**Checked:**

- *From inside the App Sandbox.* A stand-in app of a few lines of Rust making the same call,
  signed ad hoc with the shell's own `Entitlements.plist` (it ran with
  `APP_SANDBOX_CONTAINER_ID` set), opened a page served on 127.0.0.1: `open` ended with 0, and
  the page's server saw Safari ask for it. No further entitlement is needed.
- *The rule.* Three tests beside it in `main.rs`: a web address goes out, also one on this Mac
  on another port; `file:`, `javascript:`, `mailto:`, `data:` and a system settings address
  don't; the app's own address doesn't, in eight spellings (`localhost`, `127.1`, `[::1]`, a
  bare number, `0.0.0.0`). CI has no Rust, so `pnpm desktop:app` runs them (`cargo test
  --release --locked`) before it builds the shell: 8 s the first time, half a second after.
- *The app.* Rebuilt (18 s), it starts sandboxed, opens its one 1280×820 window and leaves
  nothing running when it ends.
- **Not checked by me: the click itself.** Nothing here can press a link in the window. Mine.

**Still without an answer:** a file I added that isn't in its tool yet links to the app itself
(`/api/attachments/<id>`), also asking for a new window. A browser's tab shows such a file or
downloads it; in the window the click still does nothing. It needs a window of the app's own
for the file, or a save dialog, with the sandbox's permission for files I pick.

The stand-in left an empty container, `~/Library/Containers/dev.sluis.linktest` (28 KB): like
the try's, the system doesn't let a program remove it, and Finder can.

### The Local Network setting

**What happened** (2026-12-18, 0.68.4, the cask's shape, reinstalled at 17:43): Settings ›
Terminals said "Doesn't answer" for both of Minikube's contexts (`https://192.168.64.2:8443`, on
vfkit's network), while kubectl reached it from Terminal, and the same look from
`packages/clusters`, run from the shell with `apps/desktop`'s tsx, answered `ready`. The window's
Node was kept off the local network: macOS's Local Network privacy lets an app reach addresses
on the networks this Mac is on only once it's switched on under System Settings › Privacy &
Security › Local Network. Switching sluis on there fixed it at once. The system log had no line
about it this time ("Got local network blocked notification" was there on an earlier day), so
the log doesn't settle it.

**Where macOS keeps it**: `/Library/Preferences/com.apple.networkextension.plist`, readable
without sudo, an `NSKeyedArchiver` file. A rule's `SigningIdentifier` is the app's
(`cloud.smeding.sluis`; the try's and the earlier `dev.sluis.desktop` have their own), and
`DenyMulticast: true` was the switch off. The rule matches the identifier with an empty
designated requirement allowed, so a rebuild signed ad hoc keeps the choice.

**The link** (`src/system_settings.rs`): `open_local_network_settings` opens
`x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork` with
`/usr/bin/open`, the address the shell's own, so `for_my_browser` still lets only web
addresses out. The page offers it in the Mac's app alone (`titleBar() === "mac"`), under a
cluster that doesn't answer at an address that may be on the local network
(`mayBeOnLocalNetwork` in core: a private or link-local address, or a name; never this machine
or the internet). *Checked*: `open` with that address from Terminal opened System Settings at
Privacy & Security, on this Mac (macOS 27). *Not checked*: the click in the built app, and from
inside the App Sandbox (the store's shape).

### The top bar in the title bar

2026-12-04, asked for as "can you integrate the search/command bar and the sync button into the
macos title bar? and remove the logo".

**What there was to build on.** The web app installed on the desktop already puts its top bar
in the window's title bar (Window Controls Overlay; that web app went in M27): a `wco` variant makes
the search field and the sync button small, and CSS keeps the bar clear of the window's buttons
and makes it drag the window. A Tauri window on a Mac has neither that display mode nor
`app-region`, so three things are the shell's instead.

**The shell** (`main.rs`):

- The window's title bar lies over the page (`TitleBarStyle::Overlay`) with no title in it. The
  page now starts at the window's top edge.
- A script before the page loads writes `data-title-bar="mac"` on the root element (`TITLE_BAR`).
  It waits for the root element where there isn't one yet: Chromium runs such a script that
  early, and the first version of it, which didn't wait, did nothing there.
- The window's three buttons are placed for a bar 38 points tall (`WINDOW_BUTTONS`, 13 and 21).
  **Measured on macOS 27.2** with a window that was never shown: a plain title bar is 32 tall
  with buttons of 14 by 14, the first 9 from the left and from the top, the third ending at 69.
  Tao moves them by making the title bar a button's height plus `y` tall, and the buttons keep
  their distance to its lower edge, so their middle is `y` less 2 from the top: 21 gives 19.
  At 13 from the left the third one ends at 73. (Before measuring I had it as half of the
  title bar's height, which was wrong by 8 points for this bar.)

**The page** (`lib/title-bar.ts`, `top-bar.tsx`, `index.css`): with that attribute the `wco`
variant holds too, so the parts are the small ones; the bar is 38 tall; the mark isn't drawn and
its place is an empty part 76 wide, which with the bar's own edge keeps the search field 84
from the left; and the bar carries `data-tauri-drag-region="deep"`. A browser never has the
attribute and shows the bar as before.

**Dragging, and what the page may now ask the shell.** Tauri's own script, which it puts in
every page, moves the window when a marked part is pressed, and zooms it on a double click; a
button or link in the bar is still clicked as usual. That's a call from the page to the shell,
and until now `capabilities/default.json` allowed the page none. It now allows two, to the page
at `http://127.0.0.1:8780/*` and nowhere else: `core:window:allow-start-dragging` and
`core:window:allow-internal-toggle-maximize`. The shell still holds no token and calls no tool.

**Checked:**

- *The layout*, in a browser on the sample data with the attribute set (`e2e/title-bar.spec.ts`,
  and a picture of it looked at): 38 tall, no mark and no link in the bar, the field and the
  sync button 24 tall, the field clear of the buttons at 1440 and at 520 wide, the search still
  opens; and without the attribute the bar is as before.
- *In the real window.* A build with one more script, since taken out, waited until the bar
  was all of that in the app's own window (38 tall, field 24 tall and more than 81 from the
  left, no link, the marked part there) and then double-clicked the bar's empty part itself.
  The window went from 1282×822, as it read a moment after opening, to 1512×872, the whole
  screen's usable part. So the first
  script runs before the page draws, Tauri's script is in a page it didn't serve, and the call
  from that page is allowed. The build without that script opens at 1280×820 and leaves nothing
  running.
- **Not seen by me:** the window's three buttons in the bar, and a drag by hand. Mine to look at.

**Known and left:** in full screen the buttons go and their room stays empty; a window that
isn't in front takes one click before it can be dragged (Tauri issue 4316; letting the first
click through would also press whatever is under it, an Apply button included); a page without
the top bar, such as the one that says the key is missing, starts under the buttons and can't be
dragged (since 2026-12-09 the page's own not-found and error pages have a bare bar to drag, see
below; the backend's page about the key still hasn't); the window that says the backend didn't
start keeps a plain title bar.

### On Windows and Linux too

2026-12-09, asked for as "integrate the search and command bar into the windows title bar (and
remove the logo) similar as in the mac version", then "if possible do the same for the linux
build".

**What there was to build on.** Tauri 2.12 has no title bar that lies over the page on Windows
or Linux: `TitleBarStyle` is the Mac's alone, and there's nothing like Electron's
`titleBarOverlay`. What it has is a window without decorations, with no title bar and no
buttons, which the page then has to give back. Read in the sources of the versions in
`Cargo.lock`:

- *Moving the window* is the same script as on a Mac (`tauri-2.12.7/src/window/scripts/drag.js`):
  a press on `data-tauri-drag-region` asks `start_dragging`, a double click
  `internal_toggle_maximize`, which `capabilities/default.json` already allows. On Windows
  tao starts the system's own move, as from a title bar (`drag_window`, with `HTCAPTION`), so a
  drag to the screen's edge should snap and a drag of a maximized window restore it, as usual.
- *Resizing* is Tauri's too: for a window without decorations, `tauri-runtime-wry-2.12.5`
  (`undecorated_resizing.rs`) gives it edges to resize by, on Windows and on Linux through GTK,
  and `tao-0.37.3` answers the top edge on Windows itself.
- *The shadow* is Windows' alone (`WebviewWindowBuilder::shadow`): with it the window keeps the
  system's shadow, a 1-pixel border, and on Windows 11 rounded corners. Linux has none to ask for.

**The shell** (`main.rs`): on Windows and Linux the window opens without decorations (on Windows
with the shadow), and `TITLE_BAR`, now with the system's name filled in by `title_bar`, writes
`data-title-bar="windows"` or `"linux"` before the page loads. The window's three buttons are
Tauri's own commands, which the page may now ask for on those two systems alone, from the app's
own address: `core:window:allow-minimize`, `allow-toggle-maximize`, `allow-close` and
`allow-is-maximized` (`capabilities/window-buttons.json`, with `"platforms": ["windows",
"linux"]`). Closing the window quits sluis, as the system's own button did: nothing in the shell
catches a close. The shell still holds no token and calls no tool.

**The page** (`lib/title-bar.ts`, `components/window-buttons.tsx`, `top-bar.tsx`, `index.css`):
the bar is 38 tall with the small parts, as on a Mac; no mark, and its first column stays empty
so the search keeps the middle. At its right end, flush with the window's edge and from the
bar's top to its border: Minimize, Maximize (Restore once the window is maximized) and Close, 46
wide as Windows' own, with their glyphs drawn in one thin line and Close turning Windows' red.
The same buttons on Linux, as VS Code draws them there. Whether the window is maximized is asked
of the shell (`is_maximized`) when the page loads and whenever its size changes. They're not in
the tab order, as Windows' own aren't. The shell's invoke moved to `lib/shell.ts`, which
`updates.ts` uses too. The not-found and error pages, which have no top bar, get a bare one
(`BareTitleBar`): the bar's height to drag, with the buttons on Windows and Linux, so no page of
the app's leaves the window without a way to close it.

**Checked:**

- *The layout and the buttons*, in a browser on the sample data with the attribute set and a
  stand-in for the shell's invoke (`e2e/title-bar.spec.ts`, and pictures of it light and dark
  looked at): for `windows` and for `linux`, 38 tall, no link in the bar, the three buttons 46
  wide and 37 tall at the window's edge, each asking its command, Restore once the stand-in says
  maximized and the page's size changes, everything fitting at 520 wide, and the bare bar on the
  not-found page; on a Mac no buttons of the page's; in a browser none, and no bare bar.
- *The shell*: `cargo check --target x86_64-pc-windows-msvc` passes and clippy says nothing (on
  this Linux machine, with an empty stand-in for `llvm-rc`, which only makes the `.exe`'s
  resources); on Linux the 26 tests pass, a new one for `title_bar` among them, and clippy says
  nothing.
- **Not seen by me:** either window. Mine to look at: the buttons, a drag, a double click,
  resizing at each edge, and on Linux how the window's edge looks on my desktop.

**Known and left:** Windows 11 shows Snap Layouts when the pointer rests on its own Maximize
button; a button the page draws doesn't get that (a drag to the screen's edge still snaps).
Right-clicking the bar doesn't give the system's window menu (Alt+Space should). On Linux the window has no shadow
and no border, so against a background of the same colour its edge doesn't show. The backend's
page about a missing key has no bar (Alt+F4 closes it), and the window that says the backend
didn't start keeps the system's title bar, on all three systems.

### The app's icon in the title bar

2026-12-11, asked for as "in windows (and linux) its normal to show the application icon in the
top right corner in the window title bar", then "sorry I mixed up left and right. The icon should
be in the left corner." and "and its still the old logo. Can you update that too?". After the
review, "The icon in the windows should not be clickable, but it should be dragable. Behaviour
should be similar in linux and windows."

**Why the page draws it.** Tauri 2.12 can't keep the system's title bar and put the page in it on
Windows or Linux ("On Windows and Linux too" above), so the window has no decorations there, and
with the title bar its icon is gone. The window's icon (`bundle.icon`) still shows in the taskbar
and in Alt+Tab, but nothing of Tauri's draws it inside the window. Tauri's own guide to a custom
title bar draws the bar in HTML too, without an icon
([window customization](https://v2.tauri.app/learn/window-customization/)). Its one way to hand
the page the icon is `defaultWindowIcon()` in `@tauri-apps/api/app` (since 2.0.0, behind
`core:app:allow-default-window-icon`), which answers with the icon's pixels: they'd have to be
painted on a canvas, from a small bitmap, with a new permission for the page. Not used.

**The icon** is the desktop app's own (`src-tauri/icons/icon.svg`, the red stamp given
2026-12-05), which since 2026-12-18 is the web's mark too. The web may not import the desktop's files (dependency-cruiser's
`desktop-is-a-leaf`), so `apps/web/scripts/render-icons.mjs`, which already reads that file for
the Mac's `icon.png`, copies it as it is to `apps/web/public/app-icon.svg`, beside the favicon,
with one comment line saying where it comes from. Run the script after changing `icon.svg`. The
first try took the drawing apart into a JSON file and drew its three shapes again in React; that
broke on any drawing but one rectangle and two lines, and set some of the stroke's attributes by
itself.

**The page** (`components/window-buttons.tsx`, `TitleBarMark`; `top-bar.tsx`): an `<img>` of
that file at the bar's left end, 8 points in (the bar's `pl-2`) and centred in it, 20 points,
rounded, with an empty `alt`. The bare bar of the not-found and error pages has it at its left
end too, the buttons at its right. Windows and Linux are the same. A Mac is unchanged (the
system's buttons lie over the bar's left end, and no icon is drawn), and a browser keeps the
mark as the bar's own link there.

**Clicks and drags.** The shell's drag script (`tauri-2.12.7/src/window/scripts/drag.js`) moves
the window on a press inside `data-tauri-drag-region="deep"` unless a link, a button, a field,
something in the tab order or something with a control's role lies between it and the region; it
asks `internal_toggle_maximize` on the second press of a double click. A plain picture is none of
those, so a press on the icon moves the window and a double click maximizes it, as on the rest of
the bar, and a click alone does nothing. That differs from Windows' own icon, whose click opens
the window's menu and whose double click closes the window. `draggable={false}` keeps the
browser from dragging the picture itself; the script's `preventDefault` would stop that too.
Linux's own title bars differ by desktop: KDE's carry the icon, GNOME's don't. The page draws it
the same on both, as asked.

**Checked:** `e2e/title-bar.spec.ts`, on `windows` and on `linux`: the icon's place, size and
centre, and that it loads; its fitting at 520 wide; its place in the bare bar; its absence on a
Mac and in a browser. Its stand-in shell follows the drag script's rule, so a click on the icon
asks `start_dragging` and nothing else (the address stays, no dialog or menu opens, and it
doesn't take the focus), a double click `internal_toggle_maximize`, and Minimize still only
minimizes. No screenshots in the repository: they're for the conversation, not the code.

**Not seen by me:** either window itself. Mine to look at.

## Windows, built on Linux

2026-12-08, PLAN.md M27 step 7, asked for as "Can you make the cluster's runners build the windows
application?". Decided with me the same day: built on the cluster's runners only (no Windows tools on
the Mac), for a version's tag (and by hand, to try it), Windows before Linux, and Microsoft's
license terms for the C runtime and Windows SDK accepted.

**What Tauri says** (<https://v2.tauri.app/distribute/windows-installer/>, "Build Windows apps on
Linux and macOS", read 2026-12-08, the page last updated 2026-11-05): cross-compiling "is possible
with caveats when using NSIS"; it's "not as straight forward as compiling on Windows directly and
is not tested as much", and meant "as a last resort if local VMs or CI solutions like GitHub
Actions don't work for you". Only NSIS's `-setup.exe`: ".msi installers can only be created on
Windows as WiX can only run on Windows systems." It takes NSIS, LLVM's `lld` and `llvm-rc` (the
icon goes in with a resource compiler, and Microsoft's linker only runs on Windows), the Rust
target `x86_64-pc-windows-msvc` ("Tauri officially only supports the MSVC Windows target"), and
`cargo-xwin` as the runner: `cargo tauri build --runner cargo-xwin --target
x86_64-pc-windows-msvc`. Signing the installer needs a separate tool; not done here.

**Microsoft's terms.** cargo-xwin fetches Microsoft's C runtime and Windows SDK, and its README
says: "By using this software you are consented to accept the license at
<https://go.microsoft.com/fwlink/?LinkId=2086102>". Every Windows build takes them, on Windows from
Visual Studio's build tools; they're build tools, as Apple's are for the Mac. cargo-xwin itself is
MIT (0.24.2).

**The runners** are Ubuntu 24.04 on x86_64 (a CI run's log, 2026-12-08), with `sudo apt-get`,
which Playwright's install already uses. `.github/workflows/windows.yml` installs NSIS, clang, lld,
LLVM and unzip with apt and puts `/usr/lib/llvm-<version>/bin` on PATH, where `clang-cl`,
`lld-link` and `llvm-rc` have those names; Rust 1.100.1 (the Mac's) with rustup; and Tauri's
command line and cargo-xwin with cargo, kept in Actions' cache with cargo's registry and the
Microsoft files. Then `pnpm desktop:app windows`, and the installer goes with the run.
Since 2026-12-11 both tools are their makers' own ready-made Linux builds from their GitHub
releases (`cargo-tauri-x86_64-unknown-linux-gnu.tgz` at `tauri-cli-v2.12.6`,
`cargo-xwin-v0.24.2.x86_64-unknown-linux-musl.tar.gz`), checked against the SHA-256 GitHub gives
for each, which matched a download of them here. cargo install took nearly five minutes for
Tauri's alone whenever the cache missed, and it missed on each new tag: a run can only restore
what its own ref or main saved, and the cache was saved by tag runs. Actions' cache now holds
Rust's compiled dependencies (`target/`, without the packages) too, saved on main only, by a
compile without the update key (`pnpm desktop:app windows --compile-only`, and linux) that the
workflows run by themselves there when `Cargo.lock` or `Cargo.toml` changes, and twice a week
so GitHub doesn't drop it after 7 days unused.

**The licenses.** Windows adds 30 Rust packages to the Mac's 239: 17 "MIT OR Apache-2.0", 8 MIT,
5 "Unlicense OR MIT" (`jiff-tzdb` and friends, the time zone database, and `winapi-util`).
`x86_64-pc-windows-msvc` joined `rust-licenses.mjs`'s targets first; the check passes on 269.
The shell's two new direct dependencies add no package: `getrandom` 0.3.4 and `windows-sys`
0.61.2, both already in the build through Tauri, the second with the features asked for.

**What changed in the shell for Windows**, each marked `cfg(windows)` or
`cfg(target_os = "macos")` in `main.rs`:

- The run's key comes from `getrandom`: Windows has no `/dev/urandom`.
- `windows_subsystem = "windows"`, or Windows opens a console window beside the app's.
- Node is `sluis-node.exe` beside the program (`node.exe` until Linux came; see there), and
  starts with `CREATE_NO_WINDOW`: it's a console
  program too. The backend starts the agent with Node's `windowsHide` for the same reason, and
  passes it `SystemRoot`, `TEMP`, `TMP` and `USERPROFILE`, which Node on Windows needs for its
  network calls, its temporary folder and its home folder.
- Stopping: the app closes Node's standard input, as on the Mac, which is the only way to ask it
  on Windows (no SIGTERM). The backend now stops the agent the same way, and on Windows sends no
  signal at all, since Node's `kill` there ends a process at once; after 6 s it's ended anyway.
- A link out of the window opens with `ShellExecuteW`, as Explorer does, never through
  `cmd /c start`, which would take a `&` or `|` in an address from a description for a command.
- The title bar is the Mac's alone: on Windows the window keeps the system's title bar, and the
  page its top bar, with the mark.
- The installer is Tauri's NSIS one with its defaults: installed for me alone, without an
  administrator, and WebView2 fetched only where it's missing (Windows 11 has it). The data folder
  is Tauri's `app_data_dir`, `%APPDATA%\cloud.smeding.sluis`, with `data\` and `backend.log`.

**The first build** (2026-12-08, run 48184791191): 12 minutes on the runner, of which the
shell's compile 37 s and NSIS 30 s; the rest is installing the tools, the web build and the
backend. It gives `sluis_0.56.0_x64-setup.exe`, 34 MB: "PE32 executable (GUI) Intel 80386 …
Nullsoft Installer self-extracting archive", the installer itself 32-bit as Tauri says, sluis in
it 64-bit. The run before it stopped at the build script's own check: cargo-xwin doesn't need a
`clang-cl` on PATH, since it makes one in its own folder as a link to `clang`, and Ubuntu has no
`clang-cl` by that name. Two kinds of warnings, both harmless: lld-link has no debug information
for one object of Microsoft's C runtime (LNK4099), and cargo says some versions are yanked on
crates.io. Those include our own lockfile's serde 1.0.229 (with `serde_core` and `serde_derive`)
and `pin-project-lite` 0.2.18, in the Mac's build as much as Windows': updating them is a change
of its own, with the license listing again.

**Not tried yet: anything on Windows.** The shell's tests run in the Mac's build; a Windows build
of them would only run on Windows. To see on Windows: that it installs and opens; that the window
shows the page and a link opens the browser; that quitting stops Node and the agent (no
`sluis-node.exe` left in Task Manager) and the next start finds the database whole; that a sync and an apply work
through Windows' network; that no console window shows; and that the resource folder's path, which
Tauri may hand over in Windows' `\\?\` form, is one Node takes for its first module.

## Linux, built on the runners

2026-12-09, PLAN.md M27 step 7, after Windows. Decided with me the same day: a `.deb`, an `.rpm`
and an AppImage, built on the cluster's runners, for a version's tag and by hand, like Windows.

**Rule 5 and the AppImage.** Tauri's AppImage "does not rely on the system installed packages
and instead bundles all dependencies", which takes it "from the 2-6 MB range to 70+ MB"
(<https://v2.tauri.app/distribute/appimage/>, read 2026-12-09). For a Tauri app that means GTK,
WebKitGTK and what they load, copied from the build machine: LGPL libraries inside the app, which
is why Electron was turned down ("The shell and rule 5"). Asked; my answer: all three. Then,
shown what the first build carried (below), my answer to where its licenses are allowed: "AppImage
only". So rule 5 has a second list, for the AppImage's system libraries alone, and npm's and
Rust's packages keep the first (CLAUDE.md). The `.deb` and `.rpm` ask the system for
`libwebkit2gtk-4.1-0` and `libgtk-3-0` (Tauri adds those), as the Mac and Windows use theirs.
`apps/desktop/shell/appimage-libraries.json` records every Ubuntu package the AppImage carries
libraries from, with those libraries' own license, reviewed by hand. `pnpm desktop:app linux`
extracts the AppImage it built, asks dpkg which package each library file came from, and fails
on a package the record lacks, or one it records that's gone; `pnpm license:check` holds each
recorded license to the two lists, so npm's and Rust's packages can't use the second.

**How Tauri makes them** (tauri-bundler at `tauri-cli-v2.12.6`, read 2026-12-09):

- The `.deb` and `.rpm` put the program in `/usr/bin`, the resources (the backend) in
  `/usr/lib/sluis`, and every `externalBin` in `/usr/bin` too, with the system's name taken off
  (`settings.rs`, `copy_binaries`). Our Node was `binaries/node`, so it would have gone to
  `/usr/bin/node`: the file Debian's and Fedora's `nodejs` own, which the package manager refuses
  to share, and with `nodejs` not installed, every user's `node` would have become sluis's. So
  Node is `sluis-node` now, on every system (`Contents/MacOS/sluis-node` on a Mac, where
  `sign.sh` follows it; rebuilt and signed here on 2026-12-09, the shell's tests passing).
- The AppImage is made by linuxdeploy, pinned by Tauri to a build of commit `07333c6` from Tauri's
  own releases, with Tauri's GTK plugin script inside the CLI; its AppImage plugin comes from
  linuxdeploy's `continuous` release, not pinned, and Tauri says it falls back to a built-in one.
  Tauri sets `APPIMAGE_EXTRACT_AND_RUN=1`, so they run without FUSE, as in the runners'
  containers. They're downloaded to `~/.cache/tauri`, which the workflow keeps between runs. The
  start program in the AppImage is AppImageKit's old `AppRun` (`apprun-old` in Tauri's releases).

**Links out of the window** open with `xdg-open`, as one argument and no shell, after the same
check as everywhere: only http and https, never the app's own address. The `.deb` and `.rpm`
depend on `xdg-utils`, which has it. Inside the AppImage, a program started from the app inherits
what the AppImage's two start programs set: AppImageKit's `AppRun` puts the AppImage's folders
first in `PATH`, `LD_LIBRARY_PATH`, `XDG_DATA_DIRS`, `PYTHONPATH`, `PERLLIB`,
`GSETTINGS_SCHEMA_DIR`, `QT_PLUGIN_PATH` and GStreamer's paths, and sets `PYTHONHOME`
(`AppRun.c`); Tauri's GTK plugin points `GTK_DATA_PREFIX`, `GTK_PATH`, `GDK_PIXBUF_MODULE_FILE`,
`GIO_MODULE_DIR` and more into it, and sets `GTK_THEME` to Adwaita. A browser started with those
would load the AppImage's GTK and fail, or look wrong. So the shell takes every folder inside
`$APPDIR` out of every variable, drops a variable left empty, and drops `APPDIR`, `APPIMAGE`,
`ARGV0`, `OWD` and `GTK_THEME` (`outside_the_appimage` in `main.rs`, with its tests, which run on
the Mac too). Node, which the app starts, keeps the AppImage's environment: it loads nothing from
GTK.

**The rest**, as on the Mac: the window keeps Linux's own title bar; Node stops when its standard
input closes, and the agent with SIGTERM; data in Tauri's `app_data_dir`, which is XDG's,
`~/.local/share/cloud.smeding.sluis`. The runners are Ubuntu 24.04, so the packages need glibc
2.39 and WebKitGTK 4.1: Ubuntu 24.04, Debian 13, Fedora 40 and newer. Tauri: build "using the
oldest base system you intend to support".

**Licenses of the Rust packages**: Linux adds 68 (36 MIT, 30 "MIT OR Apache-2.0" in its spellings,
1 ISC, and `target-lexicon`), 337 in all. `dbus` and `libdbus-sys` come with Tauri's default
`dbus` feature, through tao; `libdbus-sys` links the system's libdbus through pkg-config (its
default) rather than compiling it in (`vendored`, off).

**The first build** (2026-12-09, run 48242786337, the first try): 8½ minutes on the runner, Tauri's
command line included, of which the shell's tests 38 s (5 pass, the AppImage's two among them),
its build 11 s, and the three packages under a minute. No warnings from Rust. It gives
`sluis_0.56.0_amd64.deb` and `sluis-0.56.0-1.x86_64.rpm`, 64 MB each, and
`sluis_0.56.0_amd64.AppImage`, 132 MB. The `.deb` installs `/usr/bin/sluis`, `/usr/bin/sluis-node`,
the backend in `/usr/lib/sluis/backend` and `sluis.desktop`, and depends on `xdg-utils`,
`libwebkit2gtk-4.1-0` and `libgtk-3-0`; its description says "(none)" and its maintainer
"smeding", since `tauri.conf.json` gives neither. The AppImage's start is a static program (the
newer AppImage runtime), so it doesn't ask for libfuse2.

**What the AppImage carries**: 174 library files from 118 Ubuntu packages, besides sluis and its
Node (the first run's list said 119: a schema file with ".so" in its name, which the build's
check doesn't take for a library). That run's list gave each package's `License:` lines, which
name every license anywhere in its source, tests and build scripts included, so they say more
than the library has; the groups below, and the record, go by each library's own license. Where a
package's copyright file has no such lines (X's libraries, Kerberos, cairo, libgcrypt and some
more), by its upstream's license, not read on the runner. Debian names the Beerware license for
code in `libbsd` and `libmd` (FreeBSD's, by Poul-Henning Kamp), so it's on the second list too.

- **LGPL, or LGPL or something else**, most of them: GTK, GDK, WebKitGTK and JavaScriptCore, GLib
  and its networking module, GStreamer, Pango, cairo, ATK and AT-SPI, libsoup, libsecret, GnuTLS,
  libgcrypt, nettle, libtasn1, libidn2, libunistring, systemd's libsystemd and libudev, libblkid
  and libmount, librsvg, enchant, libmanette, libproxy, libseccomp, libssh, librtmp, Avahi's,
  colord's, elfutils' and Thai's libraries, dconf's GSettings module.
- **On rule 5's list already**: X's and Wayland's libraries, xkbcommon, libxml2, libxslt, pixman,
  epoxy, libffi, OpenSSL 3 (Apache-2.0), ICU (Unicode), zstd, lz4, brotli, libdeflate, WebP,
  LERC, PCRE2, HarfBuzz, Little CMS, libunwind, libevdev, libpsl, nghttp2, p11-kit, ORC, libbsd,
  libmd, duktape, CUPS (Apache-2.0), libcap (BSD or GPL), graphite2 and hyphen (MPL among theirs).
- **Permissive, but not on rule 5's list**: libjpeg-turbo (the IJG license, with BSD and Zlib),
  libpng's, libtiff's, bzip2's, curl's, Kerberos (MIT's), Cyrus SASL (CMU's), OpenLDAP's public
  license, and public domain (SQLite, libselinux, xz).
- **Copyleft beyond the LGPL**: `libjbig0`, JBIG-KIT, GPL-2.0-or-later and nothing else (libtiff
  depends on it); `libatomic1`, GCC's, GPL-3.0-or-later with GCC's runtime library exception;
  `libdbus-1-3`, AFL-2.1 or GPL-2.0-or-later.

Not in it: glibc, libstdc++ and libgcc_s, which linuxdeploy leaves to the system. Handing the
AppImage to someone else would mean offering the LGPL and GPL libraries' source, at those
versions (Ubuntu's source packages); for my own use there's no one to offer it to.

**Not tried yet: anything on a Linux desktop.** To see: that each package installs and sluis is in
the app list; that the window shows the page (WebKitGTK may show it blank on some graphics
drivers and in VMs, for which `WEBKIT_DISABLE_DMABUF_RENDERER=1` is the usual answer); that a link
opens the browser, from the AppImage too; that quitting leaves no `sluis-node` running and the
next start finds the database whole; and that a sync and an apply work.

## The Mac's app isn't built on the runners

Asked 2026-12-09: can the cluster's runners build the Mac's app too? No, and it stays built by hand on
my Mac (`pnpm desktop:app`, README step 15).

- Apple's Xcode and Apple SDKs Agreement (<https://www.apple.com/legal/sla/docs/xcode.pdf>, read
  2026-12-09): "USE OF APPLE SOFTWARE IS GOVERNED BY THIS AGREEMENT AND IS AUTHORIZED ONLY FOR
  EXECUTION ON AN APPLE-BRANDED PRODUCT RUNNING MACOS", and the license is to "Install a
  reasonable number of copies of the Apple Software on Apple-branded computers that are owned or
  controlled by You". The macOS SDK is part of it, and the shell links against it (AppKit,
  WebKit). The runners are Linux on a machine that isn't Apple's, so there's no cross-compiling
  as for Windows, and no macOS in a VM there either.
- Tauri documents no way to build for macOS elsewhere: its GitHub guide builds the Mac's app on
  `macos-latest` (<https://v2.tauri.app/distribute/pipelines/github/>), and its Windows page is
  the only one that describes building away from the system.
- What could build it without me starting it, for later: a GitHub Actions runner installed on my
  Mac itself (not the cluster's runners), which runs only while the Mac is on; or GitHub's own
  macOS runners, which Apple's hardware runs, paid by the minute while the repository is private.

## The verdict

2026-12-04, my words: "I want to pivot completely to a desktop implementation of sluis and ditch
the web / kubernetes implementation." So: **go on, and the app replaces the cluster.**

- **On PGlite.** Nothing measured asks for a Postgres that ships with the app: the budget holds
  on 20,000 and on 100,000 items, the real project's first looks are under 270 ms, and the
  sandboxed build costs nothing to see. What PGlite doesn't do stays the app's to do: tidying
  (done), and a backup, since its `fsync` is off.
- **What goes with the cluster**: syncing and notifications while the app is closed, the phone
  version and the installed web app.
- **What's next** is in PLAN.md under milestone 26, in order. The cluster keeps running until the
  app has changed a tool and holds the data: production is the only sluis that has done both.

## The start page's island without a graphics card

Measured on 2026-12-25 in WebKitGTK 2.52.6 on Ubuntu 24.04, in a container with 4 cores and no
graphics card (under Xvfb), with the renderer alone on a page: the CPU of all of WebKit's processes
over 8 seconds, from 4 seconds after the page opened.

| Window | Hardware acceleration | Moving, before | Standing still | As it is now |
| --- | --- | --- | --- | --- |
| 1280 x 820 | always | 1.60 cores | 0.00 | 0.00 |
| 1280 x 820 | never | 1.33 cores | not measured | 0.00 |
| 1900 x 1150 | always | not measured | not measured | 0.00 |
| 500 x 360 | always | not measured | not measured | 0.31 cores |

- **WebKit doesn't say that it draws in software**: the renderer's name reads "Apple GPU", and
  `failIfMajorPerformanceCaveat` gives a context all the same. Chromium 1243 gives one too, with
  SwiftShader. So asking for a second context tells nothing, and the renderer times itself.
- **One frame**, waited for by reading a pixel back: 4 to 7 ms at 500 x 360, 17 to 32 ms at
  1280 x 820, 31 to 47 ms at 1900 x 1150. In Chromium, after its first: 14 to 21, 70 to 111 and
  123 to 222 ms.
- **What it does**: it times its first 8 frames, and stands still from then on if the fastest took
  more than 8 ms. A small window drawn in software stays under that and moves, for a third of a core.
- **Not measured**: a computer with a graphics card, a Mac or Windows. If the island stands still on
  one that has a card, `TOO_SLOW` in `apps/web/src/lib/island-background.ts` is too low.

## Still open

- ~~**A duplicate scan** end to end, with an embeddings server through a port-forward.~~
  Measured on 2026-12-09 without the server, which went with the cluster: the search on PGlite
  at 20,047 open items takes about half a second, twice PostgreSQL's, and the closest show after
  about 0.75 s, at most 1.1 s (`docs/notes/duplicate-scan.md`, "On PGlite"). Embedding 20,000
  items took that server about half an hour at 12 texts a second; the real project's 1,337
  would take about two minutes.
- ~~The shell.~~ In the repository since 2026-12-04 ("The shell in the repository"), with a
  license check for its Rust packages. ~~A look at the app's window by eye~~: done the same
  day ("My look at the app").
- ~~A change in Azure DevOps from the app.~~ Made by me on 2026-12-04, in the test projects
  ("My look at the app"). Not yet in the project with my work in it.
- **A click on a link out of the window**, now that it opens my browser ("Links out of the
  window"): mine to try. And the link of a file that's still only in the app, which opens
  nothing.
- **A look at the top bar in the title bar** ("The top bar in the title bar"): mine, for where
  the window's three buttons sit and how a drag feels.
- **A night's full sync the app wasn't open for** isn't made up: pg-boss sends a scheduled job
  in the minute it's due and, as the app schedules it, skips what was missed (its `missed`
  policy can be `once`, which would run it once at the next start). On a Mac that sleeps at
  night, 02:00 mostly won't happen. Mine to say whether it should catch up.
- ~~The verdict.~~ In since 2026-12-04: "The verdict", above.

## A disk image, signed and notarized

2026-12-28, after "I want to create a dmg file for sluis". `pnpm desktop:app cask --dmg`
(`apps/desktop/shell/disk-image.mjs`; README step 15 has the setup). Apple's two pages on
notarizing load only as a title without a browser, so the tools' own manuals on the Mac were
read (`man notarytool`, `man stapler`, `man codesign`), and the account's help pages:

- **No Xcode needed**: `notarytool` and `stapler` are in Apple's command line tools.
- **The certificate**: "Developer ID Application", made by the Account Holder from a request
  Keychain Access writes; up to five.
  <https://developer.apple.com/help/account/certificates/create-developer-id-certificates/>
  The intermediary to choose is G2 Sub-CA: the previous one expires on 2027-02-01.
  <https://developer.apple.com/help/account/certificates/replace-developer-id-certificates>
  Apps signed before a certificate expires keep running; a revoked one stops them. Mine, made
  this day, runs until 2028-01-27.
- **What went wrong on the way**: added to the iCloud keychain it fails with -25294, "The
  specified keychain could not be found"; it goes in login, where its private key is. Then it was
  there and not valid, since without Xcode the G2 intermediate isn't on the Mac. Apple's
  `DeveloperIDG2CA.cer`, checked against the Mac's own "Apple Root CA", made it valid.
- **What Apple takes**: "works only with UDIF disk images, signed "flat" installer packages, and
  zip files". A ticket goes in an app, a disk image or a package, not in a zip, so the app is sent
  as a zip and stapled itself, before the update's archive and the disk image are made from it.
- **`allow-jit` passes**: Node with that entitlement alone, the hardened runtime and a timestamp was
  accepted at the first try, which was still open above. The app and the image each took minutes.
- **The certificate's name is a person's**, so the build reads it from the Keychain, and it isn't in
  the repository. Whoever has the app can read it there.
- **`hdiutil create` says it's deprecated** on macOS 27, for `diskutil image create`; the older
  systems a build may run on don't have that one, so it stays for now.

**Tried**: a copy of the image marked as downloaded (`com.apple.quarantine`): `spctl` accepts it and
the app in it as "Notarized Developer ID", both have their ticket, and the signed Node started the
backend on an empty folder in 885 ms. **Not tried**: another Mac, and a copy signed ad hoc updating
itself to a notarized one.

## Which macOS it needs

Looked up on 2026-12-30. The Node inside the app needs macOS 13.5 (`vtool -show-build` on it says `minos 13.5`; Node's
own [BUILDING.md](https://github.com/nodejs/node/blob/v26.14.0/BUILDING.md) says the same for 26). Tauri writes 10.13 in
`Info.plist` (`LSMinimumSystemVersion`) unless `bundle.macOS.minimumSystemVersion` says otherwise, and up to 0.72.0 it
didn't: an older Mac would be let in, to a window whose backend may not start. It's 13.5 now, which Tauri also compiles the
shell for (`MACOSX_DEPLOYMENT_TARGET`), and `build.mjs` stops when it isn't what the Node it carries needs. Not tried on
an older Mac.

**Intel Macs** have no build. nodejs.org still makes that Node for them (`darwin-x64`, which Node keeps up until early
2028), and nothing in the backend is compiled for one chip. It would take Rust's `x86_64-apple-darwin`, a second disk
image, and an entry of its own in `latest.json`.

## What the Mac's files say of who built them

2026-12-29, after "Is my email address visible via this dmg file?" and the wish to leave my name out as
much as can be. Everything in the notarized 0.72.0-beta.1 image was searched, its certificate too:

- **No mail address**, neither in the certificate nor in a file.
- **The certificate has a name, a Team ID and a country**, and everyone who has the app can read them. It's
  the name the Apple account is enrolled under: a person's, for an individual. Only an organization's
  enrollment gives another.
- **The shell had the home folder's path 763 times**, where Rust writes for its error messages which file of a
  package they're from. `build.mjs` has it written as `~` (`--remap-path-prefix`) and then looks
  through the whole app: it stops if the path is anywhere in it.
- **The update's archive had the Mac's user name with every file**, as tar keeps the owner. It's made with
  `--numeric-owner` now, which leaves a number.

The releases up to 0.71.0 have both: a published release's files don't change. Windows' and Linux's are built
on GitHub's own machines, under its user name.

## The disk image's window

2026-12-29, after "can you make the dmg more 'fancy' similar to blender?". What the Finder shows of
an opened image is read from a `.DS_Store` in it, which Apple doesn't document. It was read from
Blender 5.3.1's own disk image, byte by byte, and `apps/desktop/shell/disk-image-window.mjs`
writes one like it. Everything here was seen on macOS 27.3 alone:

- **Six records do it**: the window's place, size and hidden bars (`bwsp`), icons and not a list
  (`icvl`), the icons' size and the picture (`icvp`), a version (`vSrn`), and a place for each of the
  two icons (`Iloc`). The window's place counts from the bottom left of the screen, an icon's from
  the top left of the picture.
- **The picture is named by an alias**: the volume, the file, when each was made and the file's
  number there. So the image is made writable first, mounted out of the Finder's sight, given its
  `.DS_Store`, and packed after.
- **The Finder writes the icons' names in black over a picture, in dark mode too**, and that can't be
  set. Blender draws a light place under its app's name, and so does ours on the red.
- **The window's height has the bar with its name in it**: 32 points on macOS 27. The settings count 22,
  as Blender's do, so the picture's last 10 points fall outside the window there.
- **One PNG at 144 to the inch is enough** for a sharp screen. A TIFF with both sizes works as well, but
  `tiffutil -cathidpicheck` takes the sharp one by its file's name, which has to end in `@2x`; by
  another name it says nothing and marks it 72, and the picture would show twice as large.

**Not tried**: light mode, an older macOS, and a screen that isn't sharp.

## Running it again

```bash
pnpm desktop                                             # the app, on ~/.local/share/sluis
CONNECTORS_MODE=fixtures SLUIS_DATA_DIR=/tmp/sluis-try pnpm desktop   # on sample data, in a folder to throw away

SLUIS_DATA_DIR=/tmp/sluis-20k pnpm --filter @planner/desktop seed:scale --items 20000
export SLUIS_KEY=$(openssl rand -hex 32)                 # a key of my own, so the scripts below can carry it
SLUIS_DATA_DIR=/tmp/sluis-20k pnpm --filter @planner/desktop start
pnpm --filter @planner/desktop measure:looks http://127.0.0.1:8780 3 /tmp/looks.json
pnpm --filter @planner/desktop measure:waits http://127.0.0.1:8780 /tmp/looks.json placements
```

`pnpm desktop` prints the address to open, with this run's key in it. The measuring scripts
can't read that, so for them sluis is started with `SLUIS_KEY` set and they're given the same
value.

For `measure:waits` on generated items the sample tools have to be connected
(`CONNECTORS_MODE=fixtures`), on a folder whose sample projects were read once before the items
were generated: a first full sync of the sample tools removes boards it doesn't know, the
generated ones too.
