/**
 * An item's activity, in its details: its drafts, the changes made from here and the versions the
 * sync stored, joined into one list. An edit made from here is one entry, with the draft
 * that says who drafted it and why and the version that shows what changed, instead of
 * showing up three times. The activity page gets the same entries for every item from
 * the api, which joins them the same way (packages/db/src/activity.ts). Both show them
 * with ActivityFeed, grouped by day.
 */
import { isWaitingDraft, type ActivityEntry, type DraftRow, type ItemDetail } from "@planner/core";
import { dayKey, dayLabel } from "./format";

export type { ActivityEntry, ChangeRow, DraftRow } from "@planner/core";

export interface Activity {
  /** Drafts that wait for me, newest first. */
  waiting: DraftRow[];
  /** Everything else, newest first. */
  timeline: ActivityEntry[];
}

export function itemActivity({ history, drafts, changes }: Pick<ItemDetail, "history" | "drafts" | "changes">): Activity {
  const draftById = new Map(drafts.map((draft) => [draft.id, draft]));
  const versionByRevision = new Map(history.map((version) => [version.revision, version]));
  const shownDrafts = new Set<string>();
  const shownVersions = new Set<string>();
  const timeline: ActivityEntry[] = [];

  for (const change of changes) {
    const draft = draftById.get(change.draftId);
    if (draft) shownDrafts.add(draft.id);
    const version = change.revision !== undefined && !shownVersions.has(change.revision) ? versionByRevision.get(change.revision) : undefined;
    if (version) shownVersions.add(version.revision);
    timeline.push({ kind: "applied", key: `change:${change.id}`, at: change.at, change, ...(draft ? { draft } : {}), fields: version?.changes ?? [] });
  }

  for (const draft of drafts) {
    if (shownDrafts.has(draft.id) || isWaitingDraft(draft)) continue;
    // Rewinding skips applied drafts, so an applied one always happened.
    timeline.push(
      draft.state === "applied"
        ? { kind: "applied", key: `draft:${draft.id}`, at: draft.createdAt, draft, fields: [] }
        : { kind: "dropped", key: `draft:${draft.id}`, at: draft.createdAt, draft },
    );
  }

  history.forEach((version, index) => {
    if (shownVersions.has(version.revision)) return;
    timeline.push({
      kind: "synced",
      key: `version:${version.revision}`,
      at: version.at,
      first: index === history.length - 1,
      fields: version.changes,
      ...(version.job ? { job: version.job } : {}),
      ...(version.by ? { by: version.by } : {}),
    });
  });

  // The sort is stable, so entries from the same moment keep the order they came in.
  timeline.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { waiting: drafts.filter(isWaitingDraft), timeline };
}

export interface ActivityDay {
  key: string;
  /** "Today", "Yesterday", or the date. */
  label: string;
  entries: ActivityEntry[];
}

/** Entries come newest first, so one pass keeps each day together. */
export function byDay(entries: readonly ActivityEntry[], now: number): ActivityDay[] {
  const days: ActivityDay[] = [];
  for (const entry of entries) {
    const key = dayKey(entry.at);
    const last = days.at(-1);
    if (last?.key === key) last.entries.push(entry);
    else days.push({ key, label: dayLabel(entry.at, now), entries: [entry] });
  }
  return days;
}
