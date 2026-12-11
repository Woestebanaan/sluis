/**
 * The sync jobs (PLAN.md section 12). They only read from the tools and only write
 * to our snapshot tables (CLAUDE.md, hard rules 1 and 4). Every job is safe to run
 * again: polls overlap on purpose, and pg-boss can retry.
 *
 * These are plain functions, so they run the same from pg-boss, the CLI and tests.
 */
import { placementPlan, type ToolReader } from "@planner/connectors";
import { NOTIFY_MAX_AGE_MS, spotNotifications, type NotifyJob, type SkippedItem, type Source, type SyncedItem, type SyncObservation, type VersionJob } from "@planner/core";
import {
  countActiveItems,
  forgetUnseenFinished,
  itemsChangedHereSince,
  markMissingRemoved,
  readBoards,
  readRawValues,
  readSyncState,
  reconcileOpenDrafts,
  replacePlacements,
  safeErrorText,
  saveBoards,
  saveSprintsAndTypes,
  saveSyncState,
  upsertSyncedItems,
  type Db,
  type ItemObservation,
  readFound,
  saveDetectedMe,
  upsertPeople,
} from "@planner/db";

/** How far back each poll reaches past the last change it saw. Catches clock skew between the tools and us. */
const CURSOR_OVERLAP_MS = 60_000;

export interface JobDeps {
  db: Db;
  readers: readonly ToolReader[];
  now?: () => Date;
  log?: (message: string) => void;
  /**
   * My person ids, from the settings page. With them, a sync spots what to notify me about (PLAN.md milestone 16): an item
   * assigned to me by someone else, and someone else's comment on mine. Without, nothing.
   */
  me?: readonly string[];
}

export interface ProjectResult {
  source: Source;
  project: string;
  read: number;
  changed: number;
  removed: number;
  /** Finished longer ago than SYNC_DONE_DAYS, so no longer read, and forgotten by a full sync. */
  forgotten: number;
  ignored: number;
  skipped: SkippedItem[];
  /** Why this project didn't finish. */
  error?: string;
  /** Another job holds this project, so this one left it alone. */
  busy?: boolean;
  /** What to notify me about, from what this read stored. */
  notifications: NotifyJob[];
}

export interface SyncSummary {
  projects: ProjectResult[];
  /** What couldn't be refreshed besides items: boards, sprints, types. */
  catalogErrors: string[];
  /** Whether anything changed, so follow-up jobs should run. */
  changed: boolean;
}

/**
 * One reader of a project at a time in this process. A poll and a nightly sync could
 * otherwise move the cursor past each other. The worker runs as one replica, and the
 * jobs are idempotent even if that ever changes.
 */
const busyProjects = new Set<string>();

async function withProject<T>(source: Source, project: string, onBusy: () => T, run: () => Promise<T>): Promise<T> {
  const key = `${source}/${project}`;
  if (busyProjects.has(key)) return onBusy();
  busyProjects.add(key);
  try {
    return await run();
  } finally {
    busyProjects.delete(key);
  }
}

function emptyResult(source: Source, project: string): ProjectResult {
  return { source, project, read: 0, changed: 0, removed: 0, forgotten: 0, ignored: 0, skipped: [], notifications: [] };
}

/** The items a read couldn't map, as one line for sync_state. Ids and field names only. */
function skippedMessage(skipped: readonly SkippedItem[]): string | null {
  const [first] = skipped;
  if (!first) return null;
  const more = skipped.length > 1 ? ` (and ${skipped.length - 1} more)` : "";
  return `Couldn't read ${first.externalId}${more}: ${first.reason}`;
}

/** An item as stored, beside what it held before, for spotNotifications. */
function observationOf(item: SyncedItem, before: ItemObservation): SyncObservation {
  const { workItem } = item;
  return {
    item: { id: workItem.id, title: workItem.title, status: workItem.status, ...(workItem.assignee ? { assigneeId: workItem.assignee.id } : {}), updatedAt: workItem.updatedAt },
    isNew: before.isNew,
    assigneeBefore: before.assigneeBefore,
    ...(item.changedBy ? { changedBy: item.changedBy } : {}),
    newComments: before.newComments,
  };
}

/** How far back "changed here" reaches: a poll, and then some, so an apply's own re-read and the next poll both see it. */
const CHANGED_HERE_MS = 15 * 60_000;

/**
 * The notifications what a read stored calls for. Only items now assigned to me can call for
 * one, so only those are looked up in applied_changes.
 */
async function notificationsFrom(deps: JobDeps, stored: readonly { item: SyncedItem; before: ItemObservation }[]): Promise<NotifyJob[]> {
  const me = deps.me ?? [];
  if (me.length === 0 || stored.length === 0) return [];
  const now = (deps.now ?? (() => new Date()))();
  const mine = new Set(me.map((id) => id.toLowerCase()));
  const observations = stored
    .filter(({ item }) => item.workItem.assignee && mine.has(item.workItem.assignee.id.toLowerCase()))
    .filter(({ item, before }) => now.getTime() - Date.parse(item.workItem.updatedAt) <= NOTIFY_MAX_AGE_MS || before.newComments.length > 0)
    .map(({ item, before }) => observationOf(item, before));
  if (observations.length === 0) return [];
  const changedHere = await itemsChangedHereSince(deps.db, observations.map((observation) => observation.item.id), new Date(now.getTime() - CHANGED_HERE_MS));
  return spotNotifications(observations, { me, now, changedHere });
}

/**
 * Reads pages of items into the snapshot, and works out where the next poll should
 * start: the latest change seen, minus the overlap, and never past the moment the
 * tool ran the query, because an item could change right after that. With `notify`, it
 * also spots what to tell me about; a project's first read never does.
 */
async function readInto(
  deps: JobDeps,
  reader: ToolReader,
  project: string,
  since: Date | null,
  options: { job: VersionJob; onItem?: (id: string) => void; notify: boolean; spotted: NotifyJob[] },
): Promise<ProjectResult & { cursor: Date | null }> {
  const { onItem } = options;
  const now = deps.now ?? (() => new Date());
  const result = { ...emptyResult(reader.system, project), cursor: null as Date | null };
  let latest: number | undefined;
  let queriedAt: number | undefined;

  for await (const page of reader.readItems(project, since)) {
    const upserted = await upsertSyncedItems(deps.db, page.items, now(), options.job);
    if (options.notify) {
      const byId = new Map(page.items.map((item) => [item.workItem.id, item]));
      const stored = upserted.observations.flatMap((before) => {
        const item = byId.get(before.itemId);
        return item ? [{ item, before }] : [];
      });
      // Into the caller's list, so a read that fails later keeps what it stored and spotted.
      options.spotted.push(...(await notificationsFrom(deps, stored)));
    }
    result.read += page.items.length;
    result.changed += upserted.changedIds.length;
    result.ignored += page.ignored;
    result.skipped.push(...page.skipped);
    if (page.asOf) {
      const asOf = Date.parse(page.asOf);
      queriedAt = queriedAt === undefined ? asOf : Math.min(queriedAt, asOf);
    }
    for (const item of page.items) {
      onItem?.(item.workItem.id);
      const updated = Date.parse(item.workItem.updatedAt);
      if (latest === undefined || updated > latest) latest = updated;
    }
    for (const skipped of page.skipped) onItem?.(skipped.itemId);
  }

  if (latest !== undefined) {
    const safe = queriedAt === undefined ? latest : Math.min(latest, queriedAt);
    result.cursor = new Date(safe - CURSOR_OVERLAP_MS);
  }
  return result;
}

/** A sync's counts over every project it read, as the settings page shows its last run. */
export function syncLine(summary: SyncSummary): string {
  const done = summary.projects.filter((project) => !project.busy);
  if (done.length === 0) return "Another sync was reading these projects, so this one left them.";
  const sum = (count: (project: ProjectResult) => number) => done.reduce((total, project) => total + count(project), 0);
  const parts = [`read ${sum((p) => p.read)}`, `changed ${sum((p) => p.changed)}`];
  if (sum((p) => p.removed) > 0) parts.push(`removed ${sum((p) => p.removed)}`);
  if (sum((p) => p.forgotten) > 0) parts.push(`forgot ${sum((p) => p.forgotten)} finished long ago`);
  const failed = done.filter((project) => project.error).length;
  const line = parts.join(", ");
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}${failed > 0 ? `. ${failed} of ${done.length} projects failed` : ""}.`;
}

/** A cursor only moves forward, so a slow job can't undo a faster one's progress. */
function advanced(current: string | null | undefined, next: Date | null): string | undefined {
  if (!next) return undefined;
  if (current && Date.parse(current) >= next.getTime()) return undefined;
  return next.toISOString();
}

/**
 * sync.poll: reads what changed in each project since its cursor. A project with no
 * cursor yet gets a complete read, without marking anything removed; that's sync.full's job.
 */
export async function syncPoll(deps: JobDeps): Promise<SyncSummary> {
  const now = deps.now ?? (() => new Date());
  const projects: ProjectResult[] = [];

  for (const reader of deps.readers) {
    for (const project of reader.projects) {
      projects.push(
        await withProject<ProjectResult>(
          reader.system,
          project,
          () => ({ ...emptyResult(reader.system, project), busy: true }),
          async () => {
            const state = await readSyncState(deps.db, reader.system, project);
            const since = state?.cursor ? new Date(state.cursor) : null;
            const spotted: NotifyJob[] = [];
            try {
              // A project's first read has nothing to compare with: a new database doesn't notify.
              const { cursor, ...result } = await readInto(deps, reader, project, since, { job: "poll", notify: since !== null, spotted });
              const nextCursor = advanced(state?.cursor, cursor);
              await saveSyncState(deps.db, reader.system, project, {
                ...(nextCursor ? { cursor: nextCursor } : {}),
                lastPollAt: now(),
                lastError: skippedMessage(result.skipped),
              });
              return { ...result, notifications: spotted };
            } catch (error) {
              const message = safeErrorText(error);
              await saveSyncState(deps.db, reader.system, project, { lastPollAt: now(), lastError: message });
              return { ...emptyResult(reader.system, project), error: message, notifications: spotted };
            }
          },
        ),
      );
    }
  }

  return { projects, catalogErrors: [], changed: projects.some((project) => project.changed > 0) };
}

/**
 * sync.full: reads everything, marks what's gone as removed, and refreshes boards,
 * sprints and types. Nothing is marked removed unless the read finished, and a read
 * that finds nothing where we hold items is treated as a problem with access, not as
 * every item having been deleted.
 */
export async function syncFull(deps: JobDeps): Promise<SyncSummary> {
  const now = deps.now ?? (() => new Date());
  const projects: ProjectResult[] = [];

  for (const reader of deps.readers) {
    for (const project of reader.projects) {
      projects.push(
        await withProject<ProjectResult>(
          reader.system,
          project,
          () => ({ ...emptyResult(reader.system, project), busy: true }),
          async () => {
            const state = await readSyncState(deps.db, reader.system, project);
            const seen = new Set<string>();
            const spotted: NotifyJob[] = [];
            try {
              const { cursor, ...result } = await readInto(deps, reader, project, null, { job: "full", onItem: (id) => seen.add(id), notify: Boolean(state?.cursor), spotted });

              if (seen.size === 0 && (await countActiveItems(deps.db, reader.system, project)) > 0) {
                throw new Error(
                  `The read of ${project} found nothing, but we hold items for it, so nothing was marked removed. Check that the token can still see this project.`,
                );
              }
              // Finished items the read left out are old, not deleted: forgotten rather than marked removed.
              if (reader.doneDays !== undefined) result.forgotten = (await forgetUnseenFinished(deps.db, { source: reader.system, project, seenIds: seen })).length;
              result.removed = (await markMissingRemoved(deps.db, { source: reader.system, project, seenIds: seen, now: now() })).length;

              const nextCursor = advanced(state?.cursor, cursor);
              await saveSyncState(deps.db, reader.system, project, {
                ...(nextCursor ? { cursor: nextCursor } : {}),
                lastFullAt: now(),
                lastPollAt: now(),
                lastError: skippedMessage(result.skipped),
              });
              return { ...result, notifications: spotted };
            } catch (error) {
              const message = safeErrorText(error);
              await saveSyncState(deps.db, reader.system, project, { lastError: message });
              return { ...emptyResult(reader.system, project), error: message, notifications: spotted };
            }
          },
        ),
      );
    }
  }

  const catalogErrors: string[] = [];
  for (const reader of deps.readers) {
    try {
      const catalog = await reader.readCatalog();
      catalogErrors.push(...catalog.errors);
      await saveSprintsAndTypes(deps.db, catalog);
      await saveBoards(deps.db, reader.system, catalog.boards, { complete: catalog.boardsComplete });
    } catch (error) {
      catalogErrors.push(`Couldn't refresh boards and types for ${reader.system}: ${safeErrorText(error)}`);
    }
  }

  return {
    projects,
    catalogErrors,
    // A full sync always rebuilds placements: board configuration can change without any item changing.
    changed: true,
  };
}

/**
 * placements.rebuild: recomputes where every card sits on every board we read. Jira
 * from status and board configuration; Azure DevOps from the board's own fields.
 */
export async function rebuildPlacements(deps: Pick<JobDeps, "db" | "readers">): Promise<{ boards: number; placements: number }> {
  let boardCount = 0;
  let placementCount = 0;
  for (const source of new Set(deps.readers.map((reader) => reader.system))) {
    for (const board of await readBoards(deps.db, source)) {
      const plan = placementPlan(board);
      const rows = await readRawValues(deps.db, { source, projects: plan.projects, paths: plan.paths });
      const placements = rows.flatMap((row) => plan.toPlacement(row.id, row.values) ?? []);
      await replacePlacements(deps.db, board.id, placements);
      boardCount++;
      placementCount += placements.length;
    }
  }
  return { boards: boardCount, placements: placementCount };
}

/**
 * drafts.reconcile: after a sync and the placements it changed, marks open drafts the
 * tools already match as applied, and ones they no longer fit as out of date (PLAN.md
 * section 11). Drafts aren't snapshot tables, so the worker may update them; it never
 * creates a draft or writes to a tool.
 */
export async function reconcileDrafts(deps: Pick<JobDeps, "db">): Promise<{ applied: number; outOfDate: number }> {
  const updates = await reconcileOpenDrafts(deps.db);
  return {
    applied: updates.filter((update) => update.state === "applied").length,
    outOfDate: updates.filter((update) => update.state === "out_of_date").length,
  };
}

/** A job's failures as one message, or null when everything finished. */
export function failureMessage(summary: SyncSummary): string | null {
  const problems = [
    ...summary.projects.flatMap((project) => (project.error ? [`${project.source} ${project.project}: ${project.error}`] : [])),
    ...summary.catalogErrors,
  ];
  return problems.length > 0 ? problems.join("\n") : null;
}

/**
 * Asks each connected tool whose read token it is, and keeps the answer as who I am there, for
 * the settings page to show and for Mine, the agent's "me" and the notifications to go by
 * (docs/notes/who-am-i.md). The person is stored too, so they have a name before any of their
 * work was read. `onlyNeverAsked`: skip a tool that was asked before, whatever it said; the full
 * sync asks again each time, a poll only the first time. Whom I chose in the settings stays: this is only what counts until I do.
 * Says whether anything changed.
 */
export async function detectMe(deps: Pick<JobDeps, "db" | "readers" | "now">, options: { onlyNeverAsked?: boolean } = {}): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))();
  const before = (await readFound(deps.db)).me;
  let changed = false;
  for (const system of new Set(deps.readers.map((reader) => reader.system))) {
    const known = system === "jira" ? before.jira : before.azureDevOps;
    if (options.onlyNeverAsked && known !== undefined) continue;
    const reader = deps.readers.find((candidate) => candidate.system === system);
    const person = await reader?.whoAmI().catch(() => undefined);
    if (person) await upsertPeople(deps.db, [person]);
    if ((person?.id ?? null) === known) continue;
    await saveDetectedMe(deps.db, system, person?.id ?? null, now);
    changed = true;
  }
  return changed;
}
