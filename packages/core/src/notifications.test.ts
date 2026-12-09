import { describe, expect, it } from "vitest";
import {
  firstWords,
  itemRef,
  notificationOf,
  notificationSettingsOf,
  notificationSettingsSchema,
  notificationTargetSchema,
  notificationWanted,
  notifyJobSchema,
  spotNotifications,
  tokenWarnings,
  type NotifyJob,
  type SyncObservation,
} from "./notifications";

const NOW = new Date("2026-11-13T10:00:00.000Z");
const ME = ["me@example.com"];
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function seen(overrides: Partial<SyncObservation> & { assigneeId?: string; updatedAt?: string } = {}): SyncObservation {
  const { assigneeId = "me@example.com", updatedAt = minutesAgo(1), ...rest } = overrides;
  return {
    item: { id: "ado:1207", title: "Show the delivery date", status: "in_progress", assigneeId, updatedAt },
    isNew: false,
    assigneeBefore: "sanne@example.com",
    changedBy: { id: "priya@example.com", name: "Priya Shah" },
    newComments: [],
    ...rest,
  };
}

const spot = (observations: SyncObservation[], changedHere: string[] = []) => spotNotifications(observations, { me: ME, now: NOW, changedHere: new Set(changedHere) });

describe("spotting notifications in a sync", () => {
  it("finds an item assigned to me by someone else", () => {
    expect(spot([seen()])).toEqual([{ kind: "assigned", itemId: "ado:1207", title: "Show the delivery date", by: "Priya Shah" }]);
  });

  it("finds a new item someone else made for me", () => {
    expect(spot([seen({ isNew: true, assigneeBefore: null })])).toHaveLength(1);
  });

  it("leaves out what I did myself, in the tool or from sluis (which writes with my token)", () => {
    expect(spot([seen({ changedBy: { id: "ME@example.com", name: "Me" } })])).toEqual([]);
  });

  it("leaves out an item that was mine already, isn't mine, or is removed", () => {
    expect(spot([seen({ assigneeBefore: "me@example.com" })])).toEqual([]);
    expect(spot([seen({ assigneeId: "sanne@example.com" })])).toEqual([]);
    expect(spot([seen({ item: { id: "ado:1", title: "x", status: "removed", assigneeId: "me@example.com", updatedAt: minutesAgo(1) } })])).toEqual([]);
  });

  it("leaves out what's a day old: an item's first read, or a long outage", () => {
    expect(spot([seen({ isNew: true, assigneeBefore: null, updatedAt: minutesAgo(25 * 60) })])).toEqual([]);
  });

  it("takes a change sluis made lately as mine when the tool doesn't say who", () => {
    const { changedBy: _, ...unknown } = seen();
    expect(spot([unknown], ["ado:1207"])).toEqual([]);
    expect(spot([unknown])).toEqual([{ kind: "assigned", itemId: "ado:1207", title: "Show the delivery date" }]);
  });

  it("finds someone else's comment on mine, the newest of them, with its first words", () => {
    const comments = [
      { id: "ado:1207/1", author: { id: "priya@example.com", name: "Priya Shah" }, body: "First **one**", createdAt: minutesAgo(5) },
      { id: "ado:1207/2", author: { id: "me@example.com", name: "Me" }, body: "Mine", createdAt: minutesAgo(4) },
      { id: "ado:1207/3", author: { id: "tom@example.com", name: "Tom" }, body: "Can we ship it [today](https://x)?", createdAt: minutesAgo(3) },
    ];
    expect(spot([seen({ assigneeBefore: "me@example.com", newComments: comments })])).toEqual([
      { kind: "comment", itemId: "ado:1207", title: "Show the delivery date", by: "Tom", commentId: "ado:1207/3", words: "Can we ship it today?", count: 2 },
    ]);
  });

  it("leaves out my own comments, old ones, and comments on items that aren't mine", () => {
    const mine = { id: "c1", author: { id: "me@example.com", name: "Me" }, body: "x", createdAt: minutesAgo(1) };
    const old = { id: "c2", author: { id: "tom@example.com", name: "Tom" }, body: "x", createdAt: minutesAgo(48 * 60) };
    expect(spot([seen({ assigneeBefore: "me@example.com", newComments: [mine, old] })])).toEqual([]);
    expect(spot([seen({ assigneeId: "sanne@example.com", newComments: [{ ...old, createdAt: minutesAgo(1) }] })])).toEqual([]);
  });

  it("finds nothing without MY_EMAILS", () => {
    expect(spotNotifications([seen()], { me: [], now: NOW, changedHere: new Set() })).toEqual([]);
  });
});

describe("what a notification shows", () => {
  const off = { commentPreview: false };
  const comment: NotifyJob = { kind: "comment", itemId: "ado:1207", title: "Show the delivery date", by: "Tom", commentId: "c3", words: "Can we ship it today?", count: 1 };

  it("says who assigned which item, with its title, and opens it", () => {
    expect(notificationOf({ kind: "assigned", itemId: "jira:SHOP-14", title: "Delivery date", by: "Priya Shah" }, off)).toEqual({
      kind: "assigned",
      title: "Priya Shah assigned you SHOP-14",
      body: "Delivery date",
      tag: "item:jira:SHOP-14",
      open: { to: "item", id: "jira:SHOP-14" },
    });
  });

  it("shows a comment's first words only when I turned that on", () => {
    expect(notificationOf(comment, off).body).toBe("Show the delivery date");
    expect(notificationOf(comment, { commentPreview: true }).body).toBe("Show the delivery date\n“Can we ship it today?”");
    expect(notificationOf(comment, off).title).toBe("Tom commented on #1207");
  });

  it("uses one tag per item, so the second about it replaces the first", () => {
    expect(notificationOf(comment, off).tag).toBe(notificationOf({ kind: "assigned", itemId: "ado:1207", title: "x" }, off).tag);
  });

  it("points the agent's drafts at their one item, or at the drafts", () => {
    expect(notificationOf({ kind: "agent", batchId: "b", count: 1, itemId: "ado:7" }, off).open).toEqual({ to: "item", id: "ado:7" });
    expect(notificationOf({ kind: "agent", batchId: "b", count: 3, summary: "Close the done ones" }, off)).toMatchObject({ title: "The agent drafted 3 changes", body: "For: Close the done ones", open: { to: "drafts" } });
  });

  it("says when syncing keeps failing and when a token runs out, never what the token is", () => {
    expect(notificationOf({ kind: "sync", reason: "failing", tool: "azure-devops", project: "Phoenix", polls: 3 }, off)).toMatchObject({ title: "Syncing keeps failing", body: "Azure DevOps Phoenix: the last 3 reads failed. Open sluis to see why." });
    expect(notificationOf({ kind: "sync", reason: "token", tool: "azure-devops", token: "write", date: "2026-11-20", daysLeft: 7 }, off).title).toBe("The Azure DevOps write token runs out in 7 days");
    expect(notificationOf({ kind: "sync", reason: "token", tool: "jira", token: "read", date: "2026-11-14", daysLeft: 1 }, off).title).toBe("The Jira read token runs out tomorrow");
    expect(notificationOf({ kind: "sync", reason: "token", tool: "jira", token: "read", date: "2026-11-12", daysLeft: -1 }, off).title).toBe("The Jira read token has run out");
  });

  it("stays short, however long the title", () => {
    const long: NotifyJob = { ...comment, title: "word ".repeat(2_000), by: "x".repeat(500), words: "y ".repeat(2_000) };
    const shown = notificationOf(long, { commentPreview: true });
    expect(shown.title.length).toBeLessThanOrEqual(100);
    expect(shown.body.split("\n").every((line) => line.length <= 300)).toBe(true);
  });

  it("reads ids the way I do", () => {
    expect(itemRef("ado:1207")).toBe("#1207");
    expect(itemRef("jira:SHOP-14")).toBe("SHOP-14");
  });
});

describe("Settings, Notifications", () => {
  const all = { assigned: true, comment: true, agent: true, sync: true };

  it("starts with every kind on and no comment's words", () => {
    expect(notificationSettingsOf(undefined)).toEqual({ kinds: all, commentPreview: false });
    expect(notificationSettingsOf(null)).toEqual({ kinds: all, commentPreview: false });
  });

  it("keeps what was saved, and fills in what it doesn't say or can't be read", () => {
    expect(notificationSettingsOf({ kinds: { comment: false }, commentPreview: true })).toEqual({ kinds: { ...all, comment: false }, commentPreview: true });
    // A kind that isn't one any more, a value that isn't on or off, and a shape from somewhere else.
    expect(notificationSettingsOf({ kinds: { agent: "no", gone: false, sync: false }, commentPreview: "yes" })).toEqual({ kinds: { ...all, sync: false }, commentPreview: false });
    expect(notificationSettingsOf("all of them")).toEqual({ kinds: all, commentPreview: false });
    expect(notificationSettingsOf({ kinds: ["assigned"] })).toEqual({ kinds: all, commentPreview: false });
  });

  it("takes a save only with every kind said and nothing else", () => {
    expect(notificationSettingsSchema.safeParse({ kinds: all, commentPreview: false }).success).toBe(true);
    expect(notificationSettingsSchema.safeParse({ kinds: { assigned: true }, commentPreview: false }).success).toBe(false);
    expect(notificationSettingsSchema.safeParse({ kinds: { ...all, push: true }, commentPreview: false }).success).toBe(false);
    expect(notificationSettingsSchema.safeParse({ kinds: all, commentPreview: false, devices: [] }).success).toBe(false);
  });

  it("lets a kind that's off stay quiet, and a test always show", () => {
    const off = notificationSettingsOf({ kinds: { assigned: false, comment: false, agent: false, sync: false } });
    expect(notificationWanted({ kind: "assigned", itemId: "jira:SHOP-14", title: "Delivery date" }, off)).toBe(false);
    expect(notificationWanted({ kind: "sync", reason: "failing", tool: "jira", project: "SHOP", polls: 3 }, off)).toBe(false);
    expect(notificationWanted({ kind: "test" }, off)).toBe(true);
    expect(notificationWanted({ kind: "assigned", itemId: "jira:SHOP-14", title: "Delivery date" }, notificationSettingsOf(undefined))).toBe(true);
  });

  it("has a test that says what it is and opens the app", () => {
    expect(notifyJobSchema.parse({ kind: "test" })).toEqual({ kind: "test" });
    const test = notificationOf({ kind: "test" }, { commentPreview: false });
    expect(test).toMatchObject({ kind: "test", open: { to: "app" } });
    expect(test.title).toMatch(/sluis/);
  });

  it("opens only an item, the drafts or the app", () => {
    expect(notificationTargetSchema.safeParse({ to: "item", id: "ado:1207" }).success).toBe(true);
    expect(notificationTargetSchema.safeParse({ to: "drafts" }).success).toBe(true);
    for (const target of [{ to: "item" }, { to: "item", id: "" }, { to: "settings" }, { to: "app", url: "https://example.com" }, { to: "item", id: "x".repeat(201) }]) {
      expect(notificationTargetSchema.safeParse(target).success, JSON.stringify(target)).toBe(false);
    }
  });
});

describe("a comment's first words", () => {
  it("are plain text: no images, link targets, code, HTML or marks", () => {
    expect(firstWords("## Note\n\n![shot](https://x/y.png) See **the** [docs](https://x) and `code`.\n\n```\nsecret\n```\n<b>bold</b>")).toBe("Note See the docs and code. bold");
  });

  it("stop at a word, with an ellipsis", () => {
    expect(firstWords("one two three four five six", 15)).toBe("one two three…");
  });
});

describe("token warnings", () => {
  it("warn within a week of running out, for each token", () => {
    const jobs = tokenWarnings(
      [
        { tool: "azure-devops", token: "read", date: "2026-11-20" },
        { tool: "azure-devops", token: "write", date: "2027-02-10" },
        { tool: "jira", token: "read", date: "2026-11-12" },
      ],
      NOW,
    );
    expect(jobs).toEqual([
      { kind: "sync", reason: "token", tool: "azure-devops", token: "read", date: "2026-11-20", daysLeft: 7 },
      { kind: "sync", reason: "token", tool: "jira", token: "read", date: "2026-11-12", daysLeft: -1 },
    ]);
    for (const job of jobs) expect(notifyJobSchema.parse(job)).toEqual(job);
  });
});
