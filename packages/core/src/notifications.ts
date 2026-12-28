/**
 * Notifications (PLAN.md milestone 16): what sluis tells me, and what each says. Web Push carried
 * them until 2026-12-08; since M27 step 8 the desktop app's shell shows them as the system's own
 * notifications, while sluis runs. Settings, Notifications keeps which kinds show and whether a
 * comment's first words do, once for the app (settings-values.ts).
 *
 * A notification only reads and points into the app. It has no buttons that change anything (an
 * Apply there wouldn't be a click in the app, CLAUDE.md hard rule 1), and it never carries a
 * token. It shows the item's id, title and who did it, never a description; a comment's first
 * words only when I turned that on.
 *
 * Pure like the rest of core: the sync, the api and the worker hand everything in, the time too.
 */
import { z } from "zod";
import { displayIdOf, SOURCE_LABELS } from "./board";
import { DAY_MS } from "./dates";
import type { ItemStatus, Source } from "./schemas";
import { sourceSchema } from "./schemas";
import { expiringTokens } from "./sync";

// ---------------------------------------------------------------------------
// Kinds
// ---------------------------------------------------------------------------

/** The kinds, each on or off. Decided 2026-11-13: all four, all on to start with. A terminal's, the fifth, came with M31. */
export const NOTIFICATION_KINDS = ["assigned", "comment", "agent", "sync", "terminal"] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** Each kind's words for Settings, Notifications (PLAN.md M27, step 8). */
export const NOTIFICATION_KIND_LABELS: Record<NotificationKind, { label: string; description: string }> = {
  assigned: { label: "Assigned to me", description: "Someone else assigns an item to you." },
  comment: { label: "Comments on mine", description: "Someone else comments on an item assigned to you." },
  agent: { label: "The agent finished", description: "The agent drafted changes after you'd left its conversation." },
  sync: { label: "Sync trouble", description: "Syncing failed three times in a row, or a token runs out within a week. At most once a day." },
  terminal: { label: "Terminals", description: "A terminal rang its bell, or its program ended, while you weren't looking at it. A bell at most once an hour." },
};

// ---------------------------------------------------------------------------
// Settings, Notifications
// ---------------------------------------------------------------------------

/**
 * What Settings, Notifications keeps (PLAN.md M27, step 8), once for the app: which kinds show,
 * and whether a comment's first words do. A kind that's off is still found, and its job's run
 * says it was left out. Each is a setting of its own (settings-list.ts), put together into this
 * by settings-values.ts.
 */
export interface NotificationSettings {
  kinds: Record<NotificationKind, boolean>;
  /** A comment's first words in its notification. Off to start with: they show on the lock screen too. */
  commentPreview: boolean;
}

/** Polls in a row that fail before the sync kind says so. */
export const SYNC_FAILURES_TO_NOTIFY = 3;
/** How close a token's expiry has to be for the sync kind to say so. */
const TOKEN_WARNING_DAYS = 7;
/** What a sync finds older than this is news no more: a first read of an item, or a poll that was down a long time. */
export const NOTIFY_MAX_AGE_MS = DAY_MS;

// ---------------------------------------------------------------------------
// What happened, as the worker's notify job carries it
// ---------------------------------------------------------------------------

const itemFacts = {
  itemId: z.string().min(1),
  /** The item's title as the sync stored it. */
  title: z.string(),
  /** Who did it, by name. Undefined when the tool doesn't say. */
  by: z.string().optional(),
};

export const notifyJobSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("assigned"), ...itemFacts }),
  z.object({
    kind: z.literal("comment"),
    ...itemFacts,
    commentId: z.string().min(1),
    /** The comment's first words, plain text. They show only when I turned that on. */
    words: z.string(),
    /** New comments on the item in this sync, this one included. */
    count: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("agent"),
    batchId: z.string().min(1),
    count: z.number().int().positive(),
    /** My question, which the batch is named after. */
    summary: z.string().optional(),
    /** The item, when every draft of the batch is about one. */
    itemId: z.string().optional(),
  }),
  // Both sync reasons in a union of their own: one union can't hold two options with the same kind.
  z.discriminatedUnion("reason", [
    // `connection`: the one whose project it is, by its name (PLAN.md M40). A job from before it says none: its tool's own.
    z.object({ kind: z.literal("sync"), reason: z.literal("failing"), tool: sourceSchema, connection: z.string().optional(), project: z.string(), polls: z.number().int().positive() }),
    z.object({
      kind: z.literal("sync"),
      reason: z.literal("token"),
      tool: sourceSchema,
      /** The connection the token is of, by its name, and what it's called (PLAN.md M40). A job from before them says neither: its tool's own. */
      connection: z.string().optional(),
      title: z.string().optional(),
      token: z.enum(["read", "write"]),
      date: z.string(),
      daysLeft: z.number().int(),
    }),
  ]),
  // A terminal of M31 that rang its bell, ended, or whose setup failed, while no window was in front of it.
  z.object({
    kind: z.literal("terminal"),
    terminalId: z.string().min(1).max(40),
    /** Its name as the list shows it. */
    name: z.string(),
    what: z.enum(["bell", "ended", "failed"]),
    /** Its program's exit code, for an end. */
    code: z.number().int().optional(),
  }),
  // Settings, Notifications' Send a test: shows whichever kinds are on, so I can see that they show at all.
  z.object({ kind: z.literal("test") }),
]);
export type NotifyJob = z.infer<typeof notifyJobSchema>;

/** Whether Settings lets a job's notification show: a test always does. */
export const notificationWanted = (job: NotifyJob, settings: NotificationSettings): boolean => job.kind === "test" || settings.kinds[job.kind];

/**
 * What the agent tells the api's internal port when a turn whose page went away has ended: which
 * turn, nothing else. The api reads that turn's drafts itself and decides whether I hear about
 * it, and what the notification says; the agent can't choose a text or anything else.
 */
export const unseenTurnSchema = z.strictObject({
  batchId: z.string().regex(/^bat_agent_[0-9a-f]{24}$/, { error: "That isn't an agent turn's batch id." }),
  threadId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/, { error: "That isn't a conversation's id." }),
});
export type UnseenTurn = z.infer<typeof unseenTurnSchema>;
export const unseenTurnResponseSchema = z.object({ notified: z.boolean() });

// ---------------------------------------------------------------------------
// What a notification shows
// ---------------------------------------------------------------------------

/**
 * Where a click goes: an item, selected in the list; the drafts, on the activity; the app, which
 * only comes forward; or a terminal, `/terminals?terminal=<id>` (routes/_site/terminals.tsx).
 * The shell hands it to the page in a `sluis:open` event (apps/web/src/lib/shell-open.ts), and
 * the page goes there (apps/web/src/main.tsx).
 */
export const notificationTargetSchema = z.discriminatedUnion("to", [
  z.strictObject({ to: z.literal("item"), id: z.string().min(1).max(200) }),
  z.strictObject({ to: z.literal("drafts") }),
  z.strictObject({ to: z.literal("app") }),
  z.strictObject({ to: z.literal("terminal"), id: z.string().regex(/^[a-z0-9]{1,40}$/) }),
]);
type NotificationTarget = z.infer<typeof notificationTargetSchema>;

const TITLE_LIMIT = 100;
const BODY_LIMIT = 300;

export interface NotificationText {
  kind: NotifyJob["kind"];
  title: string;
  body: string;
  /** One per item, so a second notification about it replaces the first. */
  tag: string;
  open: NotificationTarget;
}

/** An item's id as I read it: #1207 in Azure DevOps, SHOP-14 in Jira. */
export function itemRef(itemId: string): string {
  return displayIdOf(itemId);
}

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > limit * 0.6 ? cut.slice(0, space) : cut}…`;
}

/** How many days, in words. */
function inDays(daysLeft: number): string {
  if (daysLeft <= 0) return "has run out";
  if (daysLeft === 1) return "runs out tomorrow";
  return `runs out in ${daysLeft} days`;
}

/** What a notification shows for a job: its title, body, tag and where a click goes. `commentPreview`: a comment's first words show. */
export function notificationOf(job: NotifyJob, { commentPreview }: { commentPreview: boolean }): NotificationText {
  const make = (title: string, body: string, tag: string, open: NotificationTarget): NotificationText => ({
    kind: job.kind,
    title: clip(title, TITLE_LIMIT),
    body: body.split("\n").map((line) => clip(line, BODY_LIMIT)).filter(Boolean).join("\n"),
    tag,
    open,
  });

  switch (job.kind) {
    case "assigned":
      return make(job.by ? `${job.by} assigned you ${itemRef(job.itemId)}` : `${itemRef(job.itemId)} is assigned to you`, job.title, `item:${job.itemId}`, { to: "item", id: job.itemId });
    case "comment": {
      const who = job.by ?? "Someone";
      const title = job.count > 1 ? `${who} and others commented on ${itemRef(job.itemId)}` : `${who} commented on ${itemRef(job.itemId)}`;
      const words = commentPreview && job.words ? `\n“${clip(job.words, 120)}”` : "";
      return make(title, `${job.title}${words}`, `item:${job.itemId}`, { to: "item", id: job.itemId });
    }
    case "agent": {
      const changes = job.count === 1 ? "1 change" : `${job.count} changes`;
      return make(`The agent drafted ${changes}`, job.summary ? `For: ${job.summary}` : "They wait for you in sluis.", `agent:${job.batchId}`, job.itemId ? { to: "item", id: job.itemId } : { to: "drafts" });
    }
    case "sync":
      if (job.reason === "failing") {
        return make("Syncing keeps failing", `${SOURCE_LABELS[job.tool]} ${job.project}: the last ${job.polls} reads failed. Open sluis to see why.`, `sync:${job.connection ?? job.tool}/${job.project}`, { to: "app" });
      }
      return make(
        `The ${job.title ?? SOURCE_LABELS[job.tool]} ${job.token} token ${inDays(job.daysLeft)}`,
        job.daysLeft <= 0 ? `It ran out on ${job.date}. Make a new one and save it in Settings.` : `It's good through ${job.date}. Make a new one before then and save it in Settings.`,
        `token:${job.connection ?? job.tool}/${job.token}`,
        { to: "app" },
      );
    case "terminal": {
      const open = { to: "terminal" as const, id: job.terminalId };
      if (job.what === "bell") return make(`${job.name} rang its bell`, "It may be asking you something.", `terminal:${job.terminalId}`, open);
      if (job.what === "failed") return make(`${job.name} didn't start`, "Its setup ended with an error. What it wrote is on its screen.", `terminal:${job.terminalId}`, open);
      return make(`${job.name} ended`, job.code === undefined || job.code === 0 ? "Its program ended. Its files are there to download." : `Its program ended with code ${job.code}.`, `terminal:${job.terminalId}`, open);
    }
    case "test":
      return make("sluis can tell you things", "This is how its notifications look. Click one to bring sluis to the front.", "test", { to: "app" });
  }
}

/**
 * What the desktop app's shell shows (PLAN.md M27, step 8): the words and where a click goes. The
 * tag stays behind: Tauri's notification plugin can't replace one notification with the next on a
 * desktop, so each shows on its own.
 */
export interface ShellNotification {
  title: string;
  body: string;
  open: NotificationTarget;
}

// ---------------------------------------------------------------------------
// A comment's first words
// ---------------------------------------------------------------------------

/** A comment's Markdown as plain words: no images, link targets, code fences, HTML or emphasis marks. */
export function firstWords(markdown: string, limit = 120): string {
  const text = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return clip(text, limit);
}

// ---------------------------------------------------------------------------
// Spotting them in a sync
// ---------------------------------------------------------------------------

/** One item a sync stored, with what it held before. */
export interface SyncObservation {
  item: { id: string; title: string; status: ItemStatus; assigneeId?: string; updatedAt: string };
  /** The item wasn't stored before this read. */
  isNew: boolean;
  /** Who it was assigned to before this read: a person id, or null. */
  assigneeBefore: string | null;
  /** Who made the item's last change, when the tool says (Azure DevOps' System.ChangedBy). */
  changedBy?: { id: string; name: string };
  /** Comments this read found that weren't stored, oldest first. */
  newComments: readonly { id: string; author?: { id?: string; name: string }; body: string; createdAt: string }[];
}

export interface SpotOptions {
  /** My person ids in the tools: whom the settings page names as me (packages/core/src/settings.ts). */
  me: readonly string[];
  now: Date;
  /**
   * Items this app changed lately (applied_changes). When the tool doesn't say who made a change,
   * a change to one of these is taken as mine.
   */
  changedHere: ReadonlySet<string>;
}

/**
 * The notifications a sync's stored items call for: an item assigned to me by someone else, and
 * comments by someone else on an item assigned to me. Never for my own changes, which include
 * every change made from sluis (it writes with my token), and never for anything a day old.
 */
export function spotNotifications(observations: readonly SyncObservation[], options: SpotOptions): NotifyJob[] {
  const me = new Set(options.me.map((id) => id.trim().toLowerCase()));
  if (me.size === 0) return [];
  const isMe = (id: string | null | undefined) => id !== null && id !== undefined && me.has(id.toLowerCase());
  const recent = (at: string) => options.now.getTime() - Date.parse(at) <= NOTIFY_MAX_AGE_MS;
  const jobs: NotifyJob[] = [];

  for (const { item, assigneeBefore, changedBy, newComments } of observations) {
    if (item.status === "removed" || !isMe(item.assigneeId)) continue;

    const byOther = changedBy ? !isMe(changedBy.id) : !options.changedHere.has(item.id);
    if (!isMe(assigneeBefore) && byOther && recent(item.updatedAt)) {
      jobs.push({ kind: "assigned", itemId: item.id, title: item.title, ...(changedBy ? { by: changedBy.name } : {}) });
    }

    const theirs = newComments.filter(
      (comment) => recent(comment.createdAt) && (comment.author?.id ? !isMe(comment.author.id) : !options.changedHere.has(item.id)),
    );
    const latest = theirs.at(-1);
    if (latest) {
      jobs.push({
        kind: "comment",
        itemId: item.id,
        title: item.title,
        ...(latest.author?.name ? { by: latest.author.name } : {}),
        commentId: latest.id,
        words: firstWords(latest.body),
        count: theirs.length,
      });
    }
  }
  return jobs;
}

/** A token's expiry, as the worker has it from the settings page: which connection's, read or write, and the date. */
export interface TokenExpiry {
  /** The connection the token is of, by its name, and what it's called. */
  connection: string;
  title: string;
  tool: Source;
  token: "read" | "write";
  date: string;
}

/** The sync kind's token warnings: each token within a week of running out, or already out. */
export function tokenWarnings(tokens: readonly TokenExpiry[], now: Date): NotifyJob[] {
  const jobs: NotifyJob[] = [];
  for (const token of tokens) {
    for (const found of expiringTokens([{ name: token.connection, title: token.title, tool: token.tool, tokenExpiry: token.date }], now, TOKEN_WARNING_DAYS)) {
      jobs.push({ kind: "sync", reason: "token", tool: token.tool, connection: token.connection, title: token.title, token: token.token, date: found.date, daysLeft: found.daysLeft });
    }
  }
  return jobs;
}
