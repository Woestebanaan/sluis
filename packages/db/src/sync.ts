/**
 * The write path for snapshot tables (CLAUDE.md, hard rule 4). Only the worker's
 * sync jobs and the re-sync after an apply may call this. Everything here is safe
 * to run twice with the same input, because polls overlap and jobs can retry.
 */
import { toolFieldKey } from "@planner/core";
import type {
  BoardSnapshot,
  ItemComment,
  PersonSighting,
  Placement,
  ProjectToolFields,
  Source,
  ToolFieldLabel,
  SprintSighting,
  SyncedItem,
  ToolCatalog,
  TypeSnapshot,
  VersionJob,
} from "@planner/core";
import { and, count, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "./client";
import { relationToRow, itemToRow, type RelationInsert } from "./mapping";
import {
  boards,
  people,
  relations,
  sprints,
  syncState,
  toolFields,
  workItemAttachments,
  workItemComments,
  workItemTypes,
  workItems,
  workItemVersions,
} from "./schema";

/** Postgres allows 65,535 parameters per statement. This keeps every insert well below that. */
const ROWS_PER_STATEMENT = 500;

function chunks<T>(rows: readonly T[], size = ROWS_PER_STATEMENT): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < rows.length; i += size) result.push(rows.slice(i, i + size));
  return result;
}

/** The value a conflicting insert tried to write. */
const excluded = (column: { name: string }) => sql.raw(`excluded."${column.name}"`);

/** What an item held before a read stored it, for spotting notifications (PLAN.md milestone 16). */
export interface ItemObservation {
  itemId: string;
  /** It wasn't stored before. */
  isNew: boolean;
  /** Its assignee before: a person id, or null. */
  assigneeBefore: string | null;
  /** Comments the read found that weren't stored, oldest first. Empty when the read didn't carry comments. */
  newComments: ItemComment[];
}

export interface UpsertResult {
  /** Items that are new or have a new revision. */
  changedIds: string[];
  /** Items skipped because the database already has something newer. */
  staleIds: string[];
  /** Every item this stored, with what it held before. */
  observations: ItemObservation[];
}

/**
 * Writes one page of items: the snapshot, a version row for each new revision, the
 * item's links, and the people and sprints they mention. One transaction per page,
 * so an interrupted sync leaves whole items behind. `job` is which job read them, which
 * each new version keeps for the activity, with who changed the item in the tool.
 */
export async function upsertSyncedItems(db: Db, items: readonly SyncedItem[], now: Date, job?: VersionJob): Promise<UpsertResult> {
  if (items.length === 0) return { changedIds: [], staleIds: [], observations: [] };

  // The same item can appear twice in a page when it changes while being read. Keep the newest.
  const newest = new Map<string, SyncedItem>();
  for (const item of items) {
    const seen = newest.get(item.workItem.id);
    if (!seen || Date.parse(item.workItem.updatedAt) >= Date.parse(seen.workItem.updatedAt)) newest.set(item.workItem.id, item);
  }

  return db.transaction(async (tx) => {
    const existing = new Map(
      (
        await tx
          .select({ id: workItems.id, revision: workItems.revision, updatedAt: workItems.updatedAt, assigneeId: workItems.assigneeId, rank: workItems.rank })
          .from(workItems)
          .where(inArray(workItems.id, [...newest.keys()]))
      ).map((row) => [row.id, row]),
    );

    // A slow read must not overwrite what a newer read or an apply already stored.
    const staleIds: string[] = [];
    const fresh: SyncedItem[] = [];
    for (const item of newest.values()) {
      const stored = existing.get(item.workItem.id);
      if (stored && stored.updatedAt.getTime() > Date.parse(item.workItem.updatedAt)) staleIds.push(item.workItem.id);
      else fresh.push(item);
    }
    if (fresh.length === 0) return { changedIds: [], staleIds, observations: [] };

    await upsertPeople(tx, fresh.flatMap((item) => item.people));
    await upsertSprints(tx, fresh.flatMap((item) => item.sprints));

    for (const batch of chunks(fresh)) {
      await tx
        .insert(workItems)
        .values(
          batch.map((item) => ({
            ...itemToRow(item.workItem),
            // A read that didn't see the item's place keeps the rank it has (core's SyncedItem.rankUnread). A new item has none yet.
            ...(item.rankUnread ? { rank: existing.get(item.workItem.id)?.rank ?? null } : {}),
            raw: item.raw,
            syncedAt: now,
            removedAt: null,
          })),
        )
        .onConflictDoUpdate({
          target: workItems.id,
          set: {
            source: excluded(workItems.source),
            project: excluded(workItems.project),
            externalId: excluded(workItems.externalId),
            url: excluded(workItems.url),
            kind: excluded(workItems.kind),
            type: excluded(workItems.type),
            title: excluded(workItems.title),
            description: excluded(workItems.description),
            status: excluded(workItems.status),
            state: excluded(workItems.state),
            parentId: excluded(workItems.parentId),
            assigneeId: excluded(workItems.assigneeId),
            priority: excluded(workItems.priority),
            sprintId: excluded(workItems.sprintId),
            rank: excluded(workItems.rank),
            labels: excluded(workItems.labels),
            points: excluded(workItems.points),
            remainingHours: excluded(workItems.remainingHours),
            startDate: excluded(workItems.startDate),
            endDate: excluded(workItems.endDate),
            fields: excluded(workItems.fields),
            createdAt: excluded(workItems.createdAt),
            updatedAt: excluded(workItems.updatedAt),
            revision: excluded(workItems.revision),
            raw: excluded(workItems.raw),
            syncedAt: excluded(workItems.syncedAt),
            removedAt: excluded(workItems.removedAt),
          },
        });
    }

    const changed = fresh.filter((item) => existing.get(item.workItem.id)?.revision !== item.workItem.source.revision);
    // Each changed item's open version ends where its new one starts: one statement a batch, not one an item.
    for (const batch of chunks(changed.filter((item) => existing.has(item.workItem.id)))) {
      const ends = sql.join(
        batch.map((item) => sql`(${item.workItem.id}, ${item.workItem.source.revision}, ${new Date(item.workItem.updatedAt).toISOString()}::timestamptz)`),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${workItemVersions} AS v SET valid_to = x.valid_from
        FROM (VALUES ${ends}) AS x(item_id, revision, valid_from)
        WHERE v.item_id = x.item_id AND v.valid_to IS NULL AND v.revision <> x.revision`);
    }
    for (const batch of chunks(changed)) {
      await tx
        .insert(workItemVersions)
        .values(
          batch.map((item) => ({
            itemId: item.workItem.id,
            revision: item.workItem.source.revision,
            data: item.workItem,
            validFrom: new Date(item.workItem.updatedAt),
            syncedBy: job ?? null,
            changedBy: item.changedBy ?? null,
          })),
        )
        .onConflictDoNothing();
    }
    // A revision stored before the app kept who changed it gets that now, from the same revision.
    const named = fresh.filter((item) => item.changedBy && existing.get(item.workItem.id)?.revision === item.workItem.source.revision);
    for (const batch of chunks(named)) {
      const who = sql.join(
        batch.map((item) => sql`(${item.workItem.id}, ${item.workItem.source.revision}, ${JSON.stringify(item.changedBy)})`),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${workItemVersions} AS v SET changed_by = x.who::jsonb
        FROM (VALUES ${who}) AS x(item_id, revision, who)
        WHERE v.item_id = x.item_id AND v.revision = x.revision AND v.changed_by IS NULL`);
    }
    // A revision stored before the app read planning dates (PLAN.md M20) gets them now: the tool's
    // revision is the same one, and without this its next change would read as the dates being set.
    const dated = fresh.filter(
      (item) => existing.get(item.workItem.id)?.revision === item.workItem.source.revision && (item.workItem.startDate !== undefined || item.workItem.endDate !== undefined),
    );
    for (const batch of chunks(dated)) {
      const dates = sql.join(
        batch.map((item) => {
          const { startDate, endDate } = item.workItem;
          return sql`(${item.workItem.id}, ${item.workItem.source.revision}, ${JSON.stringify({ ...(startDate ? { startDate } : {}), ...(endDate ? { endDate } : {}) })})`;
        }),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${workItemVersions} AS v SET data = v.data || x.dates::jsonb
        FROM (VALUES ${dates}) AS x(item_id, revision, dates)
        WHERE v.item_id = x.item_id AND v.revision = x.revision AND NOT (v.data @> x.dates::jsonb)`);
    }

    // The same for a project's own fields (PLAN.md M35): a revision stored before they were read,
    // or read with fewer, gets them now. The tool didn't change them, since the revision is the same.
    const owned = fresh.filter((item) => existing.get(item.workItem.id)?.revision === item.workItem.source.revision && item.workItem.fields !== undefined);
    for (const batch of chunks(owned)) {
      const values = sql.join(
        batch.map((item) => sql`(${item.workItem.id}, ${item.workItem.source.revision}, ${JSON.stringify(item.workItem.fields)})`),
        sql`, `,
      );
      await tx.execute(sql`
        UPDATE ${workItemVersions} AS v SET data = jsonb_set(v.data, '{fields}', x.fields::jsonb)
        FROM (VALUES ${values}) AS x(item_id, revision, fields)
        WHERE v.item_id = x.item_id AND v.revision = x.revision AND v.data->'fields' IS DISTINCT FROM x.fields::jsonb`);
    }

    await replaceRelations(tx, fresh, now);
    const newComments = await replaceComments(tx, fresh, now);
    await replaceAttachments(tx, fresh, now);

    const observations = fresh.map((item): ItemObservation => {
      const stored = existing.get(item.workItem.id);
      return { itemId: item.workItem.id, isNew: !stored, assigneeBefore: stored?.assigneeId ?? null, newComments: newComments.get(item.workItem.id) ?? [] };
    });
    return { changedIds: changed.map((item) => item.workItem.id), staleIds, observations };
  });
}

/**
 * An item's discussion as the reader read it replaces the stored one: a comment deleted in the
 * tool goes here too. An item read without its comments keeps what's stored. Returns the
 * comments that weren't stored before, per item.
 */
async function replaceComments(db: Db, items: readonly SyncedItem[], now: Date): Promise<Map<string, ItemComment[]>> {
  const added = new Map<string, ItemComment[]>();
  const read = items.filter((item) => item.comments !== undefined);
  if (read.length === 0) return added;
  const ids = read.map((item) => item.workItem.id);
  const stored = new Set((await db.select({ id: workItemComments.id }).from(workItemComments).where(inArray(workItemComments.itemId, ids))).map((row) => row.id));
  for (const item of read) {
    const fresh = (item.comments ?? []).filter((comment) => !stored.has(comment.id));
    if (fresh.length > 0) added.set(item.workItem.id, fresh);
  }
  await db.delete(workItemComments).where(inArray(workItemComments.itemId, ids));
  const rows = read.flatMap((item) =>
    (item.comments ?? []).map((comment) => ({
      id: comment.id,
      itemId: item.workItem.id,
      authorId: comment.author?.id ?? null,
      authorName: comment.author?.name ?? null,
      body: comment.body,
      createdAt: new Date(comment.createdAt),
      updatedAt: comment.updatedAt ? new Date(comment.updatedAt) : null,
      syncedAt: now,
    })),
  );
  for (const batch of chunks(rows)) await db.insert(workItemComments).values(batch).onConflictDoNothing();
  return added;
}

/**
 * The files attached to an item as the reader read them replace the stored ones: a file deleted
 * in the tool goes here too. An item read without its attachments keeps what's stored.
 */
async function replaceAttachments(db: Db, items: readonly SyncedItem[], now: Date): Promise<void> {
  const read = items.filter((item) => item.attachments !== undefined);
  if (read.length === 0) return;
  await db.delete(workItemAttachments).where(inArray(workItemAttachments.itemId, read.map((item) => item.workItem.id)));
  const rows = read.flatMap((item) =>
    (item.attachments ?? []).map((attachment) => ({
      id: attachment.id,
      itemId: item.workItem.id,
      name: attachment.name,
      size: attachment.size ?? null,
      mimeType: attachment.mimeType ?? null,
      url: attachment.url,
      authorId: attachment.author?.id ?? null,
      authorName: attachment.author?.name ?? null,
      createdAt: attachment.createdAt ? new Date(attachment.createdAt) : null,
      syncedAt: now,
    })),
  );
  for (const batch of chunks(rows)) await db.insert(workItemAttachments).values(batch).onConflictDoNothing();
}

/**
 * Both tools report a link on both of its ends, so the links an item reports now are
 * the truth for that item: a link missing here was removed in the tool. Azure DevOps
 * only raises the revision of the end that was edited, so a poll usually reads just
 * that one, and that has to be enough to add or remove the link.
 */
async function replaceRelations(db: Db, items: readonly SyncedItem[], now: Date): Promise<void> {
  const bySystem = new Map<Source, SyncedItem[]>();
  for (const item of items) {
    const list = bySystem.get(item.workItem.source.system) ?? [];
    list.push(item);
    bySystem.set(item.workItem.source.system, list);
  }

  for (const [system, group] of bySystem) {
    const ids = group.map((item) => item.workItem.id);
    await db
      .delete(relations)
      .where(and(eq(relations.sourceSystem, system), or(inArray(relations.fromId, ids), inArray(relations.toId, ids))));
  }

  const rows = new Map<string, RelationInsert>();
  for (const item of items) {
    for (const relation of item.relations) {
      const row = relationToRow(relation);
      rows.set(row.id, { ...row, syncedAt: now });
    }
  }
  for (const batch of chunks([...rows.values()])) {
    await db
      .insert(relations)
      .values(batch)
      .onConflictDoUpdate({
        target: relations.id,
        set: {
          rawType: excluded(relations.rawType),
          linkId: excluded(relations.linkId),
          comment: excluded(relations.comment),
          syncedAt: excluded(relations.syncedAt),
        },
      });
  }
}

/**
 * One row per person, keyed by email. Jira and Azure DevOps each fill in their own
 * account field, so the same email seen in both tools becomes one person.
 */
export async function upsertPeople(db: Db, sightings: readonly PersonSighting[]): Promise<void> {
  const merged = new Map<string, PersonSighting>();
  for (const person of sightings) {
    const seen = merged.get(person.id);
    merged.set(person.id, { ...seen, ...person });
  }
  for (const batch of chunks([...merged.values()])) {
    await db
      .insert(people)
      .values(
        batch.map((person) => ({
          id: person.id,
          name: person.name,
          jiraAccountId: person.jiraAccountId ?? null,
          adoUniqueName: person.adoUniqueName ?? null,
          githubLogin: person.githubLogin ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: people.id,
        set: {
          name: excluded(people.name),
          jiraAccountId: sql`coalesce(${excluded(people.jiraAccountId)}, ${people.jiraAccountId})`,
          adoUniqueName: sql`coalesce(${excluded(people.adoUniqueName)}, ${people.adoUniqueName})`,
          githubLogin: sql`coalesce(${excluded(people.githubLogin)}, ${people.githubLogin})`,
        },
      });
  }
}

/** Adds or refreshes sprints. Old ones stay, because items keep pointing at them. */
export async function upsertSprints(db: Db, sightings: readonly SprintSighting[]): Promise<void> {
  const merged = new Map<string, SprintSighting>();
  for (const sprint of sightings) {
    const seen = merged.get(sprint.id);
    merged.set(sprint.id, { ...seen, ...sprint });
  }
  for (const batch of chunks([...merged.values()])) {
    await db
      .insert(sprints)
      .values(
        batch.map((sprint) => ({
          id: sprint.id,
          source: sprint.source,
          name: sprint.name,
          start: sprint.start ? new Date(sprint.start) : null,
          end: sprint.end ? new Date(sprint.end) : null,
          state: sprint.state ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: sprints.id,
        set: {
          name: excluded(sprints.name),
          // An item only knows part of a sprint, so it must not blank what the board told us.
          start: sql`coalesce(${excluded(sprints.start)}, ${sprints.start})`,
          end: sql`coalesce(${excluded(sprints.end)}, ${sprints.end})`,
          state: sql`coalesce(${excluded(sprints.state)}, ${sprints.state})`,
        },
      });
  }
}

/** Items in a project that a sync can still find in the tool. */
export async function countActiveItems(db: Db, source: Source, project: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(workItems)
    .where(and(eq(workItems.source, source), eq(workItems.project, project), isNull(workItems.removedAt)));
  return row?.total ?? 0;
}

/**
 * After a complete read of a project: anything we hold that the read didn't see is
 * gone from the tool. Returns the ids that were marked. Their rows stay, so history
 * and open drafts can still explain what happened.
 */
export async function markMissingRemoved(
  db: Db,
  options: { source: Source; project: string; seenIds: ReadonlySet<string>; now: Date },
): Promise<string[]> {
  const { source, project, seenIds, now } = options;
  const active = await db
    .select({ id: workItems.id })
    .from(workItems)
    .where(and(eq(workItems.source, source), eq(workItems.project, project), isNull(workItems.removedAt)));
  const missing = active.map((row) => row.id).filter((id) => !seenIds.has(id));
  for (const batch of chunks(missing)) {
    await markRemoved(db, batch, now);
  }
  return missing;
}

/**
 * Forgets the finished items of a project that a full read no longer returned. With
 * SYNC_DONE_DAYS the readers leave out items finished longer ago, so these are old rather
 * than deleted in the tool. Their rows go, and with them their history, board places,
 * vectors and duplicate searches; the links they own go too. Call it before
 * markMissingRemoved, which then leaves them alone.
 */
export async function forgetUnseenFinished(db: Db, options: { source: Source; project: string; seenIds: ReadonlySet<string> }): Promise<string[]> {
  const { source, project, seenIds } = options;
  const finished = await db
    .select({ id: workItems.id })
    .from(workItems)
    .where(and(eq(workItems.source, source), eq(workItems.project, project), isNull(workItems.removedAt), inArray(workItems.status, ["done", "removed"])));
  const forget = finished.map((row) => row.id).filter((id) => !seenIds.has(id));
  for (const batch of chunks(forget)) {
    await db.delete(relations).where(inArray(relations.fromId, batch));
    await db.delete(workItems).where(inArray(workItems.id, batch));
  }
  return forget;
}

/** Marks items removed: they no longer exist in the tool. */
export async function markRemoved(db: Db, ids: readonly string[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(workItems)
    .set({ status: "removed", removedAt: now, syncedAt: now })
    .where(inArray(workItems.id, [...ids]));
}

// ---------------------------------------------------------------------------
// Sync state
// ---------------------------------------------------------------------------

export interface SyncStateRow {
  source: Source;
  project: string;
  cursor: string | null;
  lastPollAt: Date | null;
  lastFullAt: Date | null;
  lastError: string | null;
}

export async function readSyncState(db: Db, source: Source, project: string): Promise<SyncStateRow | null> {
  const [row] = await db
    .select()
    .from(syncState)
    .where(and(eq(syncState.source, source), eq(syncState.project, project)));
  return row ?? null;
}

/** Every project's last reads, by tool and project: what the agent reads of the connections (PLAN.md M33). */
export async function listSyncStates(db: Db): Promise<SyncStateRow[]> {
  return db.select().from(syncState).orderBy(syncState.source, syncState.project);
}

export async function saveSyncState(
  db: Db,
  source: Source,
  project: string,
  patch: Partial<Pick<SyncStateRow, "cursor" | "lastPollAt" | "lastFullAt" | "lastError">>,
): Promise<void> {
  await db
    .insert(syncState)
    .values({ source, project, ...patch })
    .onConflictDoUpdate({ target: [syncState.source, syncState.project], set: patch });
}

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/** Replaces the types of each project present in the list. A project that couldn't be read keeps its old types. */
export async function saveTypes(db: Db, types: readonly TypeSnapshot[]): Promise<void> {
  const projects = new Map<string, { source: Source; project: string }>();
  for (const type of types) projects.set(`${type.source}/${type.project}`, type);
  if (projects.size === 0) return;
  await db.transaction(async (tx) => {
    for (const { source, project } of projects.values()) {
      await tx.delete(workItemTypes).where(and(eq(workItemTypes.source, source), eq(workItemTypes.project, project)));
    }
    for (const batch of chunks(types)) {
      await tx.insert(workItemTypes).values(batch.map((type) => ({ ...type })));
    }
  });
}

/**
 * Replaces each listed project's own fields (PLAN.md M35): the catalog lists a project only when
 * its fields were read whole, so a field gone from its tool goes, and a project that couldn't be
 * read keeps what it had.
 */
export async function saveToolFields(db: Db, read: readonly ProjectToolFields[]): Promise<void> {
  if (read.length === 0) return;
  await db.transaction(async (tx) => {
    for (const { source, project } of read) {
      await tx.delete(toolFields).where(and(eq(toolFields.source, source), eq(toolFields.project, project)));
    }
    for (const batch of chunks(read.flatMap((one) => one.fields))) {
      await tx.insert(toolFields).values(batch.map(({ id, ...field }) => ({ ...field, fieldId: id })));
    }
  });
}

/**
 * Saves boards. With `complete`, a board no longer in the list is deleted with its
 * placements: it left the mapping or the tool. Without it, some boards couldn't be
 * read, so nothing is deleted.
 */
export async function saveBoards(
  db: Db,
  source: Source,
  list: readonly BoardSnapshot[],
  options: { complete: boolean },
): Promise<void> {
  await db.transaction(async (tx) => {
    if (options.complete) {
      const keep = list.map((board) => board.id);
      await tx
        .delete(boards)
        .where(and(eq(boards.source, source), keep.length > 0 ? notInArray(boards.id, keep) : undefined));
    }
    for (const batch of chunks(list)) {
      await tx
        .insert(boards)
        .values(batch.map((board) => ({ id: board.id, source: board.source, name: board.name, config: board.config })))
        .onConflictDoUpdate({
          target: boards.id,
          set: { name: excluded(boards.name), config: excluded(boards.config) },
        });
    }
  });
}

export async function readBoards(db: Db, source: Source): Promise<BoardSnapshot[]> {
  const rows = await db.select().from(boards).where(eq(boards.source, source));
  return rows.map((row) => ({ id: row.id, source: row.source, name: row.name, config: row.config }));
}

// ---------------------------------------------------------------------------
// Placements
// ---------------------------------------------------------------------------

/**
 * Reads a few values out of `raw` for the items in scope, so a rebuild doesn't load
 * the whole response of every item. Each path is a list of JSON keys. Removed items
 * are left out: they aren't on any board.
 */
export async function readRawValues<K extends string>(
  db: Db,
  options: { source: Source; projects?: readonly string[]; paths: Record<K, readonly string[]> },
): Promise<{ id: string; values: Record<K, string | null> }[]> {
  const keys = Object.keys(options.paths) as K[];
  const select: Record<string, SQL> = {};
  keys.forEach((key, index) => {
    const path = options.paths[key];
    let value: SQL = sql`${workItems.raw}`;
    path.forEach((part, depth) => {
      value = depth === path.length - 1 ? sql`${value} ->> ${part}::text` : sql`${value} -> ${part}::text`;
    });
    select[`v${index}`] = value;
  });

  const rows = await db
    .select({ id: workItems.id, ...select })
    .from(workItems)
    .where(
      and(
        eq(workItems.source, options.source),
        sql`${workItems.status} <> 'removed'`,
        options.projects ? inArray(workItems.project, [...options.projects]) : undefined,
      ),
    );

  return rows.map((row) => {
    const record = row as Record<string, unknown>;
    const values = {} as Record<K, string | null>;
    keys.forEach((key, index) => {
      values[key] = (record[`v${index}`] as string | null | undefined) ?? null;
    });
    return { id: row.id as string, values };
  });
}

/** Arrays travel as JSON text, so every driver sends them the same way. */
const textArray = (values: readonly (string | null)[]) =>
  sql`array(select e from jsonb_array_elements_text(${JSON.stringify(values)}::jsonb) with ordinality as t(e, i) order by i)`;
const boolArray = (values: readonly (boolean | null)[]) =>
  sql`array(select (e #>> '{}')::boolean from jsonb_array_elements(${JSON.stringify(values)}::jsonb) with ordinality as t(e, i) order by i)`;

/**
 * Replaces one board's placements in one transaction, so a board is never seen half built.
 * Only what changed is written: rows that left the board are deleted, new and changed ones
 * upserted. A rebuild runs after every sync that changed something, and rewriting a million
 * placements each time would also rewrite every item's stored card (migration 0010's triggers).
 */
export async function replacePlacements(db: Db, boardId: string, rows: readonly Placement[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table new_placements (item_id text primary key, "column" text not null, done_half boolean) on commit drop`);
    // Arrays, so a board of a hundred thousand cards takes a few statements, not hundreds.
    for (const batch of chunks(rows, 20_000)) {
      await tx.execute(sql`
        insert into new_placements (item_id, "column", done_half)
        select * from unnest(
          ${textArray(batch.map((row) => row.itemId))}, ${textArray(batch.map((row) => row.column))},
          ${boolArray(batch.map((row) => row.doneHalf ?? null))})
        on conflict (item_id) do nothing`);
    }
    await tx.execute(sql`delete from placements p where p.board_id = ${boardId} and not exists (select 1 from new_placements n where n.item_id = p.item_id)`);
    await tx.execute(sql`
      insert into placements (item_id, board_id, "column", done_half)
      select n.item_id, ${boardId}, n."column", n.done_half from new_placements n
      left join placements p on p.item_id = n.item_id and p.board_id = ${boardId}
      where p.item_id is null or (p."column", p.done_half) is distinct from (n."column", n.done_half)
      on conflict (item_id, board_id) do update set "column" = excluded."column", done_half = excluded.done_half`);
  });
}

// ---------------------------------------------------------------------------
// Reading back
// ---------------------------------------------------------------------------

/** Items per type still in the tool, for comparing against the tool's own counts. */
export async function countItemsByType(db: Db, source: Source, project: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ type: workItems.type, total: count() })
    .from(workItems)
    .where(and(eq(workItems.source, source), eq(workItems.project, project), isNull(workItems.removedAt)))
    .groupBy(workItems.type);
  return Object.fromEntries(rows.map((row) => [row.type, row.total]));
}

/** Saves what a catalog read found, except boards: those depend on whether the read was complete. Fields too, when the read has them. */
export async function saveSprintsAndTypes(db: Db, catalog: Pick<ToolCatalog, "sprints" | "types"> & Partial<Pick<ToolCatalog, "fields">>): Promise<void> {
  await upsertSprints(db, catalog.sprints);
  await saveTypes(db, catalog.types);
  await saveToolFields(db, catalog.fields ?? []);
}

/** What each tool's own field is called, by its key (`jira:customfield_10050`), for the activity's words (core's itemChanges). */
export async function readToolFieldLabels(db: Db): Promise<Map<string, ToolFieldLabel>> {
  const rows = await db.selectDistinct({ source: toolFields.source, id: toolFields.fieldId, name: toolFields.name, fieldType: toolFields.fieldType }).from(toolFields);
  return new Map(rows.map((row) => [toolFieldKey(row.source, row.id), { name: row.name, longText: row.fieldType === "longText" }]));
}

/** A project's own fields as the catalog read them last, by type and then as the tool lists them. */
export async function readToolFields(db: Db, source: Source, project: string): Promise<ProjectToolFields["fields"]> {
  const rows = await db
    .select()
    .from(toolFields)
    .where(and(eq(toolFields.source, source), eq(toolFields.project, project)))
    .orderBy(toolFields.type, toolFields.name);
  return rows.map(({ fieldId, ...row }) => ({ ...row, id: fieldId }));
}
