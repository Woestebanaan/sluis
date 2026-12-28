# Notifications: where they come from and how they're sent

**Built: the desktop app's shell shows them as the system's own notifications, while sluis runs**
(since 2026-12-09; PLAN.md M27, step 8; "The system's own", below; the code is in `docs/code-map.md`, "A
notification"). What this note says about the kinds, where each is spotted and the rules holds: the
worker queues them as it did. The words are `notificationOf` in `packages/core/src/notifications.ts`.
**Web Push went on 2026-12-08** (M27, step 4); a short section below says how it was.

Milestone 16. What browsers and push services did was in a note of its own, `pwa.md`, which went in M27
and is in the git history; this note is about sluis's side. Decided with me on 2026-11-13: all four kinds,
all on, and a comment's first words only where I turn that on.

A notification only reads and points into the app. It has no buttons (an Apply there wouldn't be a
click in the app, hard rule 1) and carries no token. The lock screen gets the item's id, its title
and who did it; never a description.

## The kinds, and where each comes from

| Kind | Spotted by | When |
|---|---|---|
| Assigned to me | the sync (`apps/worker/src/jobs.ts`, `notificationsFrom`) | a stored item's assignee becomes me (whom the settings page names under a connection; `MY_EMAILS` before M24), it wasn't before, and the last change isn't mine |
| Comments on mine | the same | the read brings comments that weren't stored, on an item now assigned to me, by someone else |
| The agent finished | the api (`POST /internal/turns/unseen`) | an agent turn whose page went away has ended and left open drafts |
| Sync trouble | the worker (`SyncTrouble`, `notify.daily`) | a project's third failed read in a row (polls and full syncs), or a token within 7 days of running out (checked daily at 09:00 in this machine's time zone); at most once a day per project or token |

The rules are pure, in `packages/core/src/notifications.ts` (`spotNotifications`, `tokenWarnings`):

- **Mine means my change.** sluis writes with my Azure DevOps token, so every change made from the
  app has me as `System.ChangedBy`, and so does anything I do in the tool myself. Neither
  notifies. When a tool doesn't say who made a change (Jira's search has no such field), a change to
  an item sluis applied a change to in the last 15 minutes (`applied_changes`) counts as mine.
- **Nothing older than a day.** An item read for the first time (it moved into the project, or
  `SYNC_DONE_DAYS` let it back in) and a poll after a long outage would otherwise bring old news.
- **Never on a project's first read.** A new database, or a project just added, has nothing to
  compare with: the poll without a cursor and the first full sync spot nothing.
- **Comments:** one notification per item per sync, for the newest of the new comments, saying
  "and others" when there were more.
- **The re-read after an apply spots nothing.** The api reads the item again inside the apply
  route (`apps/api/src/apply/applier.ts`) and stores what it finds, so a comment someone wrote
  just before my change never looks new to the next poll and gets no notification. Rare, and the
  item's page shows it anyway. (A `sync.item` job that would have spotted it was never queued and
  was removed on 2026-11-15.)
- A poll that fails halfway keeps what it already stored and spotted.

`System.ChangedBy` comes with every item in the `workitemsbatch` read (its `$expand=relations`
returns all fields). It's in the hand-written fixture; the recorded fixture predates it, because
the scrubber didn't keep the field until now. `pnpm fixtures:record` keeps it, scrubbed like
`System.AssignedTo`.

## The agent's turns go on without their page

Before this milestone, a turn stopped as soon as its page went away: closing the page, or iOS
suspending it, cancels the response's stream, and TanStack AI then aborts the run
(`toServerSentEventsResponse` aborts the controller it's given when the stream is cancelled). So
"the agent finished while sluis wasn't open" couldn't happen.

Now (`apps/agent/src/turns.ts`): the chat runs on a controller of its own, and the response only
reads from it. When the page stops reading, the turn goes on to its end, still at most
`MAX_ITERATIONS` model calls, and stops after 10 minutes without a page. Stop is a request of its
own, `POST /agent/chat/stop`, because to the
agent a page that stops reading looks the same as one that's gone; the web app sends it before it
closes the stream. A new question in the same conversation stops a turn still running there.

When a turn whose page went away ends, the agent tells the api's internal port which turn it was
(`POST /internal/turns/unseen`, `{ batchId, threadId }`, nothing else). The api reads that turn's
open drafts itself and, if there are any, queues the notification, its words from those drafts: how
many, my question, and the one item when they're all about one. The agent can't choose a device or
a text, can't subscribe anything, and can't send anything else; the internal port's route-table test
forbids push, device and notify routes. One notification per turn.

What isn't kept: the answer of a turn nobody saw. The page saves conversations, and it wasn't there.
The drafts are in the drafts, as always.

## How they were sent until M27: Web Push (history)

Until 2026-12-08 the worker's `notify` job sent each notification through Web Push to every device that had
its kind on. All of it is gone from the repository: the table of devices (`push_subscriptions`, dropped by migration 0025), the push
keys, the api's routes for a device, the service worker's handlers, and the tests of each. How it was built
is in this file's history (`git log -- docs/notes/notifications.md`). What was learned about push services
still holds:

- A payload is encrypted for one device (aes128gcm, RFC 8291), and push services take 4 KB. sluis kept its
  own under 3,000 bytes by clipping titles and bodies.
- The VAPID JWT (RFC 8292) can be signed once per push service and used again. Apple asks not to make a new
  one more often than once an hour; sluis used one for 6 hours, valid for 12.
- What a push service's answer means: 2xx, sent; 404 or 410, the subscription is gone; 429, 5xx, a timeout
  or no connection, try that device again later, after `Retry-After`; 400, 401, 403 or 413, the request is
  wrong and trying again doesn't help. A 403 usually means the push key changed.
- A subscription's address is https on a host under `push.apple.com`, `fcm.googleapis.com`,
  `push.services.mozilla.com` or `notify.windows.com`. sluis called no other.
- When a browser replaces a subscription (`pushsubscriptionchange`), the service worker has to subscribe
  again and send the new one, or the device stops getting anything.
- Never tried: a real push service. That needed the push keys and a device, and Web Push went before either
  was done.

What's still checked of the parts that stayed: spotting each kind (`packages/core/src/notifications.test.ts`,
and through a real sync in `apps/worker/src/notify.test.ts`), `/internal/turns/unseen`
(`apps/api/src/internal.test.ts`), and the agent going on after its page and stopping on Stop
(`apps/agent/src/app.test.ts`, `turns.test.ts`). What's checked of the system's notifications is at the end
of the next section.

## The system's own (M27, step 8, 2026-12-09)

**The way one goes.** Whatever spots one queues a `notify` job, as before; so does Settings,
Notifications' Send a test (`{ kind: "test" }`), so a test shows only if the whole way works. The
job (`showNotification` in `apps/worker/src/notify.ts`) reads Settings, Notifications (app_settings,
key `notifications`: the four kinds on or off, and a comment's first words, once for the app; all
on and no words to start with), leaves out a kind that's off (its run says so, with the kind only),
puts the words together, and hands `{ title, body, open }` to the desktop process's outbox
(`apps/desktop/src/notifications.ts`). The shell asks `GET /api/notifications?after=<n>` with this
run's key and waits there up to 25 s for one (a long poll), shows each, and asks again after the
last number it got (`apps/desktop/shell/src-tauri/src/notifications.rs`). A click brings the window
forward and sends the page a `sluis:open` event with where it goes, which the page follows as a link
would, without loading again (`apps/web/src/lib/shell-open.ts` checks it, and `apps/web/src/main.tsx`
goes there): the list with the item selected, the activity, or a terminal. Until 2026-12-23 it went
through two addresses of their own, `/?item=<id>` and `/?open=drafts`, which are gone.

Why the shell asks, and not the page: the shell runs as long as the app does, whatever the page is
doing (loading again after a reset, say), and only the shell can show one: in the app's window the
plugin's script puts its own stand-in where the page's `Notification` was, which asks the shell
too. The outbox is in memory, numbered for the whole process so a reset's next run carries on, and
keeps the last 20: in a browser (`pnpm dev`) nothing asks, and they're dropped.

**Tauri's notification plugin, 2.8.1** (MIT or Apache-2.0), read in its source as published on
crates.io (<https://crates.io/crates/tauri-plugin-notification/2.8.1>, `src/desktop.rs`,
`src/models.rs`, `src/init-iife.js`):

- **A click is reported on a desktop too.** With a handler registered (`on_action`), a click on the
  notification itself comes as the action `tap`, with the notification's data, `extra` included:
  that's where the shell keeps where a click goes. "Notifications shown before the first handler
  or listener existed report nothing", so the shell registers it in `setup`, before any shows.
  - **Linux**: sent over D-Bus with zbus (pure Rust, so the AppImage needs no system library for
    it), on one connection the plugin keeps open, "since servers like GNOME's close a notification
    once the connection that sent it goes away"; a click is the `ActionInvoked` signal with the
    action `default`, which the plugin offers only while a handler exists.
  - **Windows**: a toast, through notify-rust and tauri-winrt-notification; "a click is only
    reported while the toast is on screen, not once it moved to the Action Center." The toast's
    AppUserModelID is the app's identifier, except when the program runs from `target/debug` or
    `target/release`. Tauri's NSIS installer gives the Start menu's shortcut that same ID
    (tauri-bundler 2.10.6, `installer.nsi`, `SetLnkAppUserModelId` with `${BUNDLEID}`), which is
    why the plan says Windows shows them for an installed app.
  - **Mac**: notify-rust 4.19.0's default is `NSUserNotificationCenter` (mac-notification-sys
    0.6.16); `UNUserNotificationCenter` is behind a feature it calls a preview. A click waits on a
    thread of its own per notification ("Requires the main run loop to be running", which Tauri's
    is). The plugin names the app by its identifier, or Terminal's in development.
- **Permission is the system's.** On a desktop `request_permission` and `permission_state` always
  say granted: whether and how they show is the system's settings, which Settings, Notifications
  points to.
- **No replacing.** Only the title, body, icon, sound and actions reach the system on a desktop:
  a second notification about an item can't replace the first by its tag, as Web Push's did. So
  the tag stays behind (`ShellNotification` in core).
- **Its script in every page** replaces `window.Notification` and, on a Mac and Linux, asks
  `is_permission_granted` when the page loads. The page is granted that one yes or no
  (`capabilities/default.json`), so it doesn't fail in the console at every load; none of the
  plugin's commands that show anything.
- It brings 44 Rust packages (zbus and the async parts under it, notify-rust,
  mac-notification-sys, tauri-winrt-notification, rand), all MIT or Apache-2.0: `pnpm
  license:check` passed with 428. The notices for the Mac, Windows and Linux were made with them
  here.

**Hono's answer** to the long poll has a `Content-Length` (@hono/node-server for `c.json`, seen
here); the shell reads a chunked one as well, in case.

**Checked here:** the kinds' setting and the test in core, db, api and worker tests; the outbox and
the route end to end in `apps/desktop/src/desktop.test.ts` (a test goes through the worker's job
and out of the route, behind the key); the shell's reading of answers and its `sluis:open` script
(`cargo test`, 25 tests, and clippy, on Linux); and Playwright (`e2e/notifications.spec.ts`):
Settings › Notifications saved for the app, Send a test in the app's window only, and a
`sluis:open` opening an item and the drafts without loading again. **Not tried**: a notification
on any system, and its click (this machine has no desktop); the Mac's and Windows' builds with the
plugin (the Mac and the runners build those). That's for trying on each system: the Mac may ask
for permission, Windows shows them for an installed app, and Linux through its desktop's
notification service.
