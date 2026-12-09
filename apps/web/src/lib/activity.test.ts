import type { ItemDetail } from "@planner/core";
import { describe, expect, it } from "vitest";
import { byDay, itemActivity, type ActivityEntry, type ChangeRow, type DraftRow } from "./activity";

type Version = ItemDetail["history"][number];

const draft = (id: string, at: string, rest: Partial<DraftRow> = {}): DraftRow => ({
  id,
  createdAt: at,
  author: "me",
  reason: "",
  state: "applied",
  summary: `Draft ${id}`,
  ...rest,
});

const change = (id: string, draftId: string, at: string, rest: Partial<ChangeRow> = {}): ChangeRow => ({
  id,
  at,
  draftId,
  summary: `Change ${id}`,
  revertible: true,
  ...rest,
});

const version = (revision: string, at: string, changes: Version["changes"] = []): Version => ({ revision, at, changes });

const kinds = (detail: Pick<ItemDetail, "history" | "drafts" | "changes">) => itemActivity(detail).timeline.map((entry) => `${entry.kind} ${entry.key}`);

describe("itemActivity", () => {
  it("shows an edit made from here once, with its draft and the version it produced", () => {
    const title = { label: "Title", from: "Old", to: "New" };
    const { timeline } = itemActivity({
      drafts: [draft("d1", "2026-11-07T10:00:00.000Z", { author: "agent", reason: "Clearer" })],
      changes: [change("c1", "d1", "2026-11-07T10:05:00.000Z", { revision: "2" })],
      history: [version("2", "2026-11-07T10:05:01.000Z", [title]), version("1", "2026-11-01T09:00:00.000Z")],
    });

    expect(timeline).toHaveLength(2);
    expect(timeline[0]).toMatchObject({ kind: "applied", at: "2026-11-07T10:05:00.000Z", change: { id: "c1" }, draft: { id: "d1", reason: "Clearer" }, fields: [title] });
    expect(timeline[1]).toMatchObject({ kind: "synced", first: true, fields: [] });
  });

  it("keeps versions from the tool apart, and only the oldest is the first one seen", () => {
    const state = { label: "State", from: "To Do", to: "Done" };
    const { timeline } = itemActivity({
      drafts: [],
      changes: [],
      history: [version("3", "2026-11-03T00:00:00.000Z", [state]), version("2", "2026-11-02T00:00:00.000Z"), version("1", "2026-11-01T00:00:00.000Z")],
    });
    expect(timeline.map((entry) => entry.kind === "synced" && [entry.first, entry.fields])).toEqual([
      [false, [state]],
      [false, []],
      [true, []],
    ]);
  });

  it("leaves a version alone when the change produced none, as a link from the other end", () => {
    expect(
      kinds({
        drafts: [draft("d1", "2026-11-07T10:00:00.000Z")],
        changes: [change("c1", "d1", "2026-11-07T10:00:01.000Z")],
        history: [version("1", "2026-11-01T00:00:00.000Z")],
      }),
    ).toEqual(["applied change:c1", "synced version:1"]);
  });

  it("matches a version to one change only", () => {
    const { timeline } = itemActivity({
      drafts: [],
      changes: [change("c2", "d2", "2026-11-07T11:00:00.000Z", { revision: "2" }), change("c1", "d1", "2026-11-07T10:00:00.000Z", { revision: "2" })],
      history: [version("2", "2026-11-07T11:00:00.000Z", [{ label: "Title" }])],
    });
    expect(timeline.map((entry) => entry.kind === "applied" && entry.fields)).toEqual([[{ label: "Title" }], []]);
  });

  it("keeps waiting drafts out of the timeline, and shows the ones that went nowhere", () => {
    const { waiting, timeline } = itemActivity({
      drafts: [
        draft("open", "2026-11-07T12:00:00.000Z", { state: "open" }),
        draft("failed", "2026-11-07T11:00:00.000Z", { state: "failed", error: "Refused" }),
        draft("outdated", "2026-11-07T10:00:00.000Z", { state: "out_of_date" }),
        draft("discarded", "2026-11-07T09:00:00.000Z", { state: "discarded" }),
      ],
      changes: [],
      history: [],
    });
    expect(waiting.map((d) => d.id)).toEqual(["open", "failed"]);
    expect(timeline.map((entry) => `${entry.kind} ${entry.key}`)).toEqual(["dropped draft:outdated", "dropped draft:discarded"]);
  });

  it("shows an applied draft whose change isn't listed, and a change whose draft isn't", () => {
    expect(
      kinds({
        drafts: [draft("old", "2026-10-01T00:00:00.000Z")],
        changes: [change("created", "create-draft", "2026-11-07T00:00:00.000Z")],
        history: [],
      }),
    ).toEqual(["applied change:created", "applied draft:old"]);
  });

  it("puts everything newest first", () => {
    expect(
      kinds({
        drafts: [draft("d1", "2026-11-05T00:00:00.000Z", { state: "discarded" })],
        changes: [change("c1", "d0", "2026-11-03T00:00:00.000Z")],
        history: [version("2", "2026-11-04T00:00:00.000Z", [{ label: "State" }]), version("1", "2026-11-01T00:00:00.000Z")],
      }),
    ).toEqual(["dropped draft:d1", "synced version:2", "applied change:c1", "synced version:1"]);
  });
});

describe("byDay", () => {
  const synced = (at: string): ActivityEntry => ({ kind: "synced", key: `version:${at}`, at, first: false, fields: [] });
  const now = Date.parse("2026-03-02T15:00:00");

  it("groups entries by the day they happened, keeping their order", () => {
    const entries = [synced("2026-03-02T12:00:00"), synced("2026-03-02T09:00:00"), synced("2026-03-01T18:00:00"), synced("2026-02-20T08:00:00")];
    const days = byDay(entries, now);
    expect(days.map((day) => day.label)).toEqual(["Today", "Yesterday", expect.any(String)]);
    expect(days.map((day) => day.entries.length)).toEqual([2, 1, 1]);
    expect(days[0]!.entries[0]).toBe(entries[0]);
  });

  it("has no days without entries", () => {
    expect(byDay([], now)).toEqual([]);
  });
});
