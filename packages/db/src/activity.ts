/**
 * GET /api/activity: what happened to every item, newest first, a page at a time. The
 * entries are the ones an item's own activity shows (changes made from here, versions
 * from the tools and drafts that went nowhere), joined the same way: a change and the
 * version it produced are one entry. Drafts that wait for me come with the first page.
 * A version says which job stored it and who changed the item in the tool. `search`
 * keeps the entries about items whose id or title matches (activityMatch).
 */
import {
  ACTIVITY_PAGE,
  changedBySchema,
  displayId,
  externalIdInText,
  draftLine,
  draftSubject,
  inverseOf,
  isWaitingDraft,
  itemChanges,
  namedItemIds,
  producedVersion,
  workItemSchema,
  type ActivityEntry,
  type ActivityItem,
  type ActivityPage,
  type ChangedBy,
  type ChangeRow,
  type CopyContext,
  type Draft,
  type DraftRow,
  type FieldChange,
  type Person,
  type SprintRef,
  type VersionJob,
  type WorkItem,
} from "@planner/core";
import { and, desc, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./client";
import { decodeCursor, encodeCursor } from "./cursor";
import { readAppliedChangesById, readDrafts, type StoredChange } from "./drafts";
import { personFromRow, rowToDraft, rowToItem } from "./mapping";
import { anywhere, likeText, selectItems } from "./query";
import { readToolFieldLabels } from "./sync";
import { rowsOf } from "./raw";
import { drafts, people, sprints, workItems } from "./schema";

// ---------------------------------------------------------------------------
// Drafts and changes in words, shared with an item's details
// ---------------------------------------------------------------------------

export type Lookups = Pick<CopyContext, "people" | "sprints">;

/** Names for the people and sprints a draft can mention. */
export async function readLookups(db: Db): Promise<Lookups> {
  const [peopleRows, sprintRows] = await Promise.all([
    db.select({ id: people.id, name: people.name }).from(people),
    db.select({ id: sprints.id, name: sprints.name }).from(sprints),
  ]);
  return {
    people: new Map<string, Person>(peopleRows.map((p) => [p.id, personFromRow(p.id, p.name)])),
    sprints: new Map<string, SprintRef>(sprintRows.map((s) => [s.id, s])),
  };
}

export function toDraftRow(draft: Draft, context: CopyContext): DraftRow {
  return {
    id: draft.id,
    createdAt: draft.createdAt,
    author: draft.author,
    reason: draft.reason,
    state: draft.state,
    summary: draftLine(draft, context),
    ...(draft.error ? { error: draft.error } : {}),
  };
}

/** A draft in words, the way the activity says it, for the toast that reports applying it. */
export async function describeDraft(db: Db, draft: Draft): Promise<string> {
  const ids = namedItemIds(draft.op);
  const rows = ids.length > 0 ? await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, ids)) : [];
  const items = new Map(rows.map(rowToItem).map((item) => [item.id, item]));
  return draftLine(draft, { items, ...(await readLookups(db)) });
}

/** A change in words, with whether it can be reverted. `revision` is the version it produced, where that's shown with it. */
export function toChangeRow(change: StoredChange, context: CopyContext, revision?: string): ChangeRow {
  const inverse = inverseOf(change);
  const summary = draftLine(
    { id: change.draftId, batchId: "", author: "me", createdAt: change.at, reason: "", op: change.op, state: "applied" },
    context,
  );
  return {
    id: change.id,
    at: change.at,
    draftId: change.draftId,
    summary,
    revertible: inverse.revertible,
    ...(inverse.revertible ? {} : { revertNote: inverse.reason }),
    ...(revision !== undefined ? { revision } : {}),
  };
}

// ---------------------------------------------------------------------------
// Paging
// ---------------------------------------------------------------------------

/**
 * Where a page ends. `at` keeps Postgres' microseconds, so the next page starts exactly
 * after the last entry, even when several share a millisecond.
 */
const cursorSchema = z.object({ at: z.iso.datetime(), key: z.string().min(1) });
export type ActivityCursor = z.infer<typeof cursorSchema>;

export const encodeActivityCursor = (cursor: ActivityCursor): string => encodeCursor(cursor);

/** Null when the text isn't a cursor this module gave out. */
export const decodeActivityCursor = (text: string): ActivityCursor | null => decodeCursor(cursorSchema, text);

interface PageRow {
  kind: "change" | "draft" | "version";
  /** The change's or draft's id, or the version's item id. */
  id: string;
  revision: string | null;
  key: string;
  at: string;
}

const ISO_WITH_MICROSECONDS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

/** Every word of the search inside `text`, as ILIKE conditions. Undefined when the search has no words. */
function wordsIn(text: SQL, search: string): SQL | undefined {
  const words = search.trim().split(/\s+/).filter(Boolean);
  return words.length > 0 ? and(...words.map((word) => sql`${text} ILIKE ${anywhere(word)}`)) : undefined;
}

/**
 * The search on the activity page, in SQL: which items it means, by the start of their id
 * ("SHOP-1", "#4049" or "4049") or by every word inside their title, and for a draft of a new
 * item that never came to be, the title it had. Undefined when there's nothing to look for.
 */
interface ActivityMatch {
  /** Ids of the items the search means, as a subquery. */
  items: SQL;
  /** A create draft's own title, for one whose item was never made. */
  createTitle: (title: SQL) => SQL | undefined;
}

function activityMatch(search: string | undefined): ActivityMatch | undefined {
  const text = search?.trim();
  if (!text) return undefined;
  const id = externalIdInText(text);
  const title = wordsIn(sql`w.title`, text);
  const byId = id ? sql`lower(w.external_id) LIKE ${`${likeText(id)}%`}` : undefined;
  const either = byId && title ? sql`(${byId} OR ${title})` : (byId ?? title);
  if (!either) return undefined;
  return { items: sql`(SELECT w.id FROM work_items w WHERE ${either})`, createTitle: (column) => wordsIn(column, text) };
}

/** A draft the search means: about one of its items, or a new item's draft with the words in its title. `d` is the drafts table's alias. */
function draftMatches(match: ActivityMatch, d: SQL): SQL {
  const created = match.createTitle(sql`(${d}.op -> 'fields' ->> 'title')`);
  const about = sql`coalesce(${d}.op ->> 'itemId', ${d}.op -> 'relation' ->> 'from') IN ${match.items}`;
  return created ? sql`(${about} OR (${d}.op ->> 'kind' = 'create' AND ${created}))` : about;
}

/**
 * One page of what happened, newest first: every change made from here; every draft that
 * didn't lead to one and doesn't wait for me; and every version from the tools that no
 * change made from here produced, since those show with their change.
 *
 * Each of the three reads only its own newest `limit` rows before they're merged, so the
 * versions come off their index on valid_from instead of all being sorted: 11 ms instead of
 * 130 ms a page on 900,000 versions (docs/notes/activity-scale.md).
 */
async function readPageRows(db: Db, before: ActivityCursor | undefined, limit: number, match: ActivityMatch | undefined): Promise<PageRow[]> {
  const at = before ? sql`${before.at}::timestamptz` : sql``;
  const changeMatch = match ? sql`AND coalesce(c.after -> 'item' ->> 'id', c.op ->> 'itemId', c.op -> 'relation' ->> 'from') IN ${match.items}` : sql``;
  const draftMatch = match ? sql`AND ${draftMatches(match, sql`d`)}` : sql``;
  const versionMatch = match ? sql`AND v.item_id IN ${match.items}` : sql``;
  /** The rows of one branch that come after the cursor. The plain bound on the time is the one an index can use. */
  const after = (time: SQL, key: SQL) => (before ? sql`AND ${time} <= ${at} AND (${time}, ${key}) < (${at}, ${before.key})` : sql``);
  const newest = sql`ORDER BY at DESC, key DESC LIMIT ${limit}`;
  const versionKeyText = sql`'version:' || v.item_id || ':' || v.revision`;
  return rowsOf<PageRow>(
    db,
    sql`
      SELECT kind, id, revision, key, to_char(at AT TIME ZONE 'UTC', ${ISO_WITH_MICROSECONDS}) AS at
      FROM (
        (SELECT 'change' AS kind, c.id, NULL::text AS revision, c.at, 'change:' || c.id AS key
        FROM applied_changes c
        WHERE true ${changeMatch} ${after(sql`c.at`, sql`'change:' || c.id`)}
        ${newest})
        UNION ALL
        (SELECT 'draft', d.id, NULL, d.created_at AS at, 'draft:' || d.id AS key
        FROM drafts d
        WHERE d.state NOT IN ('open', 'failed')
          AND NOT EXISTS (SELECT 1 FROM applied_changes c WHERE c.draft_id = d.id)
          ${draftMatch}
          ${after(sql`d.created_at`, sql`'draft:' || d.id`)}
        ${newest})
        UNION ALL
        (SELECT 'version', v.item_id, v.revision, v.valid_from AS at, ${versionKeyText} AS key
        FROM work_item_versions v
        WHERE NOT EXISTS (
          SELECT 1 FROM applied_changes c
          WHERE c.after -> 'item' ->> 'id' = v.item_id
            AND c.after -> 'item' -> 'source' ->> 'revision' = v.revision
            AND c.before -> 'item' -> 'source' ->> 'revision' IS DISTINCT FROM v.revision
        )
          ${versionMatch}
          ${after(sql`v.valid_from`, versionKeyText)}
        ORDER BY v.valid_from DESC, key DESC LIMIT ${limit})
      ) AS activity
      ORDER BY activity.at DESC, activity.key DESC
      LIMIT ${limit}
    `,
  );
}

// ---------------------------------------------------------------------------
// What each version changed
// ---------------------------------------------------------------------------

interface VersionKey {
  itemId: string;
  revision: string;
}

interface VersionInfo {
  /** No earlier version of the item is stored. */
  first: boolean;
  fields: FieldChange[];
  job?: VersionJob;
  by?: ChangedBy;
}

const versionKey = ({ itemId, revision }: VersionKey) => `${itemId}\n${revision}`;

/** JSON columns come back parsed from both drivers; this covers one that doesn't. */
const json = (value: unknown): unknown => (typeof value === "string" ? JSON.parse(value) : value);

/** Each version with the one before it, compared the way an item's details do. */
async function readVersions(db: Db, keys: readonly VersionKey[]): Promise<Map<string, VersionInfo>> {
  if (keys.length === 0) return new Map();
  const labels = await readToolFieldLabels(db);
  const rows = await rowsOf<{ item_id: string; revision: string; data: unknown; previous: unknown; synced_by: VersionJob | null; changed_by: unknown }>(
    db,
    sql`
      SELECT v.item_id, v.revision, v.data, previous.data AS previous, v.synced_by, v.changed_by
      FROM work_item_versions v
      LEFT JOIN LATERAL (
        SELECT p.data FROM work_item_versions p
        WHERE p.item_id = v.item_id AND p.valid_from < v.valid_from
        ORDER BY p.valid_from DESC
        LIMIT 1
      ) AS previous ON true
      WHERE (v.item_id, v.revision) IN (${sql.join(
        keys.map((key) => sql`(${key.itemId}, ${key.revision})`),
        sql`, `,
      )})
    `,
  );
  return new Map(
    rows.map((row) => {
      // A version stored in an older shape can't be compared, but it still happened.
      const current = workItemSchema.safeParse(json(row.data));
      const previous = row.previous === null ? undefined : workItemSchema.safeParse(json(row.previous));
      const fields = current.success && previous?.success ? itemChanges(previous.data, current.data, labels) : [];
      const by = changedBySchema.safeParse(json(row.changed_by));
      const info: VersionInfo = { first: row.previous === null, fields, ...(row.synced_by ? { job: row.synced_by } : {}), ...(by.success ? { by: by.data } : {}) };
      return [versionKey({ itemId: row.item_id, revision: row.revision }), info];
    }),
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

async function readItems(db: Db, ids: ReadonlySet<string>): Promise<Map<string, WorkItem>> {
  if (ids.size === 0) return new Map();
  const rows = await selectItems(db, { omitDescription: true }).where(inArray(workItems.id, [...ids]));
  return new Map(rows.map(rowToItem).map((item) => [item.id, item]));
}

/** The item a change is about: the one it created or changed, or for a link, its `from` end. */
const changeSubject = (change: StoredChange): string | null => change.after.item?.id ?? draftSubject(change.op);

export async function readActivity(db: Db, options: { before?: ActivityCursor; limit?: number; search?: string } = {}): Promise<ActivityPage> {
  const limit = Math.max(1, Math.min(options.limit ?? ACTIVITY_PAGE.default, ACTIVITY_PAGE.max));
  const match = activityMatch(options.search);
  const rows = await readPageRows(db, options.before, limit + 1, match);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const next = rows.length > limit && last ? encodeActivityCursor({ at: last.at, key: last.key }) : undefined;

  const waitingRows = options.before
    ? []
    : await db
        .select()
        .from(drafts)
        .where(and(inArray(drafts.state, ["open", "failed"]), match ? draftMatches(match, sql`drafts`) : undefined))
        .orderBy(desc(drafts.createdAt), desc(drafts.id));
  const waiting = waitingRows.map(rowToDraft);

  const changes = await readAppliedChangesById(
    db,
    page.filter((row) => row.kind === "change").map((row) => row.id),
  );
  const changeById = new Map(changes.map((change) => [change.id, change]));
  const pageDrafts = await readDrafts(db, [...page.filter((row) => row.kind === "draft").map((row) => row.id), ...changes.map((change) => change.draftId)]);
  const draftById = new Map(pageDrafts.map((draft) => [draft.id, draft]));

  // The versions on this page, and the ones its changes produced.
  const produced = new Map(changes.flatMap((change) => {
    const version = producedVersion(change);
    return version ? [[change.id, version] as const] : [];
  }));
  const versionKeys: VersionKey[] = [
    ...page.flatMap((row) => (row.kind === "version" && row.revision !== null ? [{ itemId: row.id, revision: row.revision }] : [])),
    ...produced.values(),
  ];
  const versions = await readVersions(db, versionKeys);

  // Every item named, for the summaries and the links.
  const ids = new Set<string>(versionKeys.map((key) => key.itemId));
  for (const change of changes) {
    const subject = changeSubject(change);
    if (subject) ids.add(subject);
    for (const id of namedItemIds(change.op)) ids.add(id);
  }
  for (const draft of [...pageDrafts, ...waiting]) for (const id of namedItemIds(draft.op)) ids.add(id);
  const items = await readItems(db, ids);
  const context: CopyContext = { items, ...(await readLookups(db)) };

  const itemRef = (id: string | null): { item?: ActivityItem } => {
    const item = id ? items.get(id) : undefined;
    return item ? { item: { id: item.id, system: item.source.system, displayId: displayId(item), title: item.title } } : {};
  };
  /** A draft's item: the one it changes, or for a new item that still waits, the draft item, which opens like any item. */
  const draftItemRef = (draft: Draft): { item?: ActivityItem } => {
    const { op } = draft;
    if (op.kind !== "create") return itemRef(draftSubject(op));
    return isWaitingDraft(draft) ? { item: { id: op.tempId, system: op.target.system, displayId: "New", title: op.fields.title } } : {};
  };

  const shownVersions = new Set<string>();
  const entries: ActivityEntry[] = [];
  for (const row of page) {
    const at = new Date(row.at).toISOString();
    if (row.kind === "change") {
      const change = changeById.get(row.id);
      if (!change) continue;
      const draft = draftById.get(change.draftId);
      const version = produced.get(change.id);
      // Two changes can claim one version, when the tool didn't count a write as one. The first shows it.
      const found = version && !shownVersions.has(versionKey(version)) ? versions.get(versionKey(version)) : undefined;
      if (version && found) shownVersions.add(versionKey(version));
      entries.push({
        kind: "applied",
        key: row.key,
        at,
        ...itemRef(changeSubject(change)),
        change: toChangeRow(change, context, version?.revision),
        ...(draft ? { draft: toDraftRow(draft, context) } : {}),
        fields: found?.fields ?? [],
      });
    } else if (row.kind === "draft") {
      const draft = draftById.get(row.id);
      if (!draft) continue;
      const shown = { key: row.key, at, ...draftItemRef(draft), draft: toDraftRow(draft, context) };
      // Rewinding skips applied drafts, so an applied one always happened, even without a change this app could record.
      entries.push(draft.state === "applied" ? { kind: "applied", ...shown, fields: [] } : { kind: "dropped", ...shown });
    } else if (row.revision !== null) {
      const version = versions.get(versionKey({ itemId: row.id, revision: row.revision }));
      entries.push({
        kind: "synced",
        key: row.key,
        at,
        ...itemRef(row.id),
        first: version?.first ?? false,
        fields: version?.fields ?? [],
        ...(version?.job ? { job: version.job } : {}),
        ...(version?.by ? { by: version.by } : {}),
      });
    }
  }

  return {
    waiting: waiting.map((draft) => ({ ...toDraftRow(draft, context), ...draftItemRef(draft) })),
    entries,
    ...(next ? { next } : {}),
  };
}
