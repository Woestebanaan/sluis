# Notifications: where they come from and how they're sent

**Web Push went on 2026-12-08** (PLAN.md M27, step 4): its keys, the devices and the service
worker's side are gone from the repository. **Since 2026-12-09 the desktop app's shell shows them**
as the system's own notifications, while sluis runs (M27, step 8; "The system's own", below). What
this note says about the kinds, where each is spotted and the rules still holds: the worker queues
them as before. The words are `notificationOf` in `packages/core/src/notifications.ts` (it was
`pushPayload`). The sections on sending, devices and push services are how it was, kept as
history, and so are the tests and files they name.

Milestone 16. What browsers and push services did was in `docs/notes/pwa.md`, which went in M27
and is in the git history; this note is about sluis's side. Decided with me on 2026-11-13: all four kinds, all on for a new
device, and a comment's first words only on a device where I turn that on.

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
own, `POST /agent/chat/stop` (behind Access, on the tunnel's `/agent/chat` route), because to the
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

## Sending

The worker's `notify` job (`apps/worker/src/notify.ts`), one job per notification:

- **Who gets it:** each device with the kind on (`push_subscriptions.kinds`); a test, or a retry,
  goes to its one device. Each device gets its own payload, encrypted for it, so the comment preview
  can differ per device.
- **The request:** web-push 4.0.0 (MPL-2.0) encrypts the payload with the device's keys
  (aes128gcm, RFC 8291) and builds the headers; `fetch` sends it, with a 10-second timeout. The
  VAPID JWT (RFC 8292) is signed once per push service and reused for 6 hours, valid for 12
  (`VapidSigner`): Apple asks not to make a new one more often than once an hour, and web-push alone
  would sign one per send. `TTL` 24 hours (5 minutes for a test), `Urgency` normal (high for a test).
- **The payload** (`pushPayload`): `{ v, kind, title, body, tag, open, badge }`. The tag is
  `item:<id>` for an item, so a second notification about it replaces the first. `open` is where a
  tap goes: an item, the drafts, or just the app. `badge` is the drafts waiting. Titles and bodies
  are clipped, so a payload stays under 3,000 bytes; push services take 4 KB.
- **What the answer means:**
  - 2xx: sent; the device's failures are cleared.
  - 404 or 410: the subscription is gone, so the device is dropped.
  - 429, 5xx, a timeout or no connection: that device alone is tried again later, after
    `Retry-After` (between 30 seconds and 6 hours) or 1, 5, 30, 120 and 360 minutes, six tries in
    all.
  - Anything else (400, 401, 403, 413): the request is wrong, so it isn't tried again; the device's
    last error says so. A 403 usually means the push key changed: turn notifications off and on
    again on that device.
  - A device that has only failed for a week goes, at its next failure or in the daily check.
- **Only push services are called.** A subscription's address must be https on a host under
  `push.apple.com`, `fcm.googleapis.com`, `push.services.mozilla.com` or `notify.windows.com`
  (`pushServiceOf`): the api refuses others, and the worker drops any it finds instead of calling it.
- **Off without keys.** Without `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY` and `PUSH_SUBJECT`
  the worker says so once and queues nothing; keys in the wrong shape stop it, with a message that
  doesn't repeat them.
- **Logs** name the kind, the device's id and the push service's status, never an address or a key.

## Devices

`push_subscriptions` (migration 0015, app data): the address, its keys, a name from the browser's
user agent ("iPhone", "Mac · Chrome · app"), the kinds, the comment preview, when it was made, last
sent, failures in a row and since when, and the last error. A device's id is `push_` and the first
32 hex digits of its address's SHA-256, so the page finds itself in the list without the api ever
handing an address back. The same browser subscribing again keeps its id and its kinds.

When the browser replaces a subscription (`pushsubscriptionchange`), the service worker subscribes
again with the same key and posts the new one with `replaces`, so the device keeps its name and
kinds. If Access's sign-in has expired by then, that fails, and the device turns them on again in
the app.

## Checked here, and not

Unit tests: spotting each kind (`packages/core/src/notifications.test.ts`, through a real sync in
`apps/worker/src/notify.test.ts`), the sender against a pretend push service (201, 404, 410, 429
with `Retry-After`, 503, no connection, 403, a week of failures, a test, an address that isn't a push
service, the JWT's claims), the api's routes (`apps/api/src/push-routes.test.ts`, and
`/internal/turns/unseen` in `internal.test.ts`), the agent going on after its page and stopping on
Stop (`apps/agent/src/app.test.ts`, `turns.test.ts`), and the service worker's handlers
(`apps/web/src/sw/notifications.test.ts`). The db, api and worker suites also ran on PostgreSQL 17.

Playwright (`apps/web/e2e/notifications.spec.ts`, `notifications-push.spec.ts`): the settings on
the full site and the phone with a stand-in PushManager; a push delivered to the real service worker
through the DevTools protocol, shown with its tag and target; and a `notificationclick` on that
notification opening the item in the open window. Nothing can click a real notification there, so
the event is dispatched in the worker.

Never tried: a real push service. That needed the push keys and a device, and Web Push went
before either was done (M27, step 4).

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
forward and sends the page a `sluis:open` event with where it goes, which the page follows through
`/?item=<id>` or `/?open=drafts` without loading again (`apps/web/src/lib/shell-open.ts`).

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
