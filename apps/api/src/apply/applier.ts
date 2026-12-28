/**
 * Applying drafts (PLAN.md section 10). This is the only path from the app to Jira
 * and Azure DevOps, and it only runs because I clicked: Save, a drop on the board,
 * Create, Delete or Apply (CLAUDE.md, hard rule 1).
 *
 * Each draft goes on its own, in the order drafts were made:
 * 1. Skip it unless it's open (or failed, to retry).
 * 2. Local ops write to this app's tables and are done.
 * 3. Re-read the item from the tool. A revision other than the draft's is a conflict,
 *    returned without writing, unless I said to apply anyway. Tags are added and removed
 *    on what the item has now (mergedLabels), so a draft that only changes tags never
 *    conflicts once the item as it was when drafted is known.
 * 4. Write through the writer of the item's own connection (writerFor; PLAN.md M40): a tool
 *    can have several, and another connection's write token changes nothing of it. A create
 *    also swaps its temporary id in the rest of its batch.
 * 5. On success: the audit trail, the draft marked applied, the item re-synced. A link the
 *    tool has now no longer needs this app's own copy of it, which goes.
 * 6. On failure: the draft marked failed with the reason in plain words.
 */
import {
  ToolRequestError,
  PartialWriteError,
  WriteConflictError,
  WriteRefusedError,
  placementsForItem,
  type AttachmentUpload,
  type ToolWriter,
  type WriteContext,
  type WriteOutcome,
} from "@planner/connectors";
import {
  SETTINGS_CONNECTIONS,
  hasTokenSetting,
  DUPLICATE_PAIR_SEPARATOR,
  conflictRows,
  descriptionImageIds,
  draftLine,
  duplicateOf,
  externalIdOf,
  byConnectionOrder,
  connectionOfId,
  inverseOf,
  isLocalOp,
  mentionsTempId,
  mergedLabels,
  onlyOwnChangesBetween,
  opProblem,
  replaceTempId,
  revertReason,
  SOURCE_LABELS,
  itemToFocus,
  systemOfOp,
  systemOfItemId,
  targetItemId,
  itemChanges,
  withImageUrls,
  withNewItemId,
  type AppliedState,
  type ApplyRequest,
  type AttachmentFile,
  type ItemAttachment,
  type ApplyResult,
  type Draft,
  type DraftOp,
  type DraftOpInput,
  type DuplicateDecisionResponse,
  type EditableFields,
  type EditRequest,
  type Relation,
  type RevertResponse,
  type Source,
  type SyncedItem,
} from "@planner/core";
import {
  addLocalLink,
  columnNeighbors,
  createBatch,
  deleteAttachmentFiles,
  describeDraft,
  findStoredRelation,
  insertAppliedChange,
  insertDrafts,
  loadOpenDrafts,
  loadRelations,
  markRemoved,
  notifyEvent,
  pruneAttachmentFiles,
  readAttachmentFile,
  readAllBoards,
  readAppliedChange,
  readAppliedChangesFor,
  readBatchDrafts,
  readDrafts,
  accountIn,
  readItemConnection,
  readProjectConnection,
  readPeopleAccounts,
  readItem,
  readItemPlacements,
  readToolFieldLabels,
  readVersion,
  recordDuplicateDecision,
  removeLocalLink,
  replaceItemPlacements,
  safeErrorText,
  updateDraft,
  upsertSyncedItems,
  type Db,
} from "@planner/db";
import { inSpan, log as defaultLog, trace, type Tracer } from "@planner/telemetry";
import { tellPages } from "../events";
import { newId as defaultNewId } from "../ids";

/** The writers there are, each by its connection's name (PLAN.md M40): a change goes to the writer of the item's connection. */
export type Writers = Record<string, ToolWriter>;

export interface ApplierDeps {
  db: Db;
  /** A span per draft applied, when OpenTelemetry is on. */
  tracer?: Tracer;
  writers: Writers;
  now?: () => Date;
  newId?: (prefix: string) => string;
  log?: (message: string) => void;
}

type DiscardResult = { ok: true } | { ok: false; status: 404 | 409; error: string };
type RevertResult = { ok: true; value: RevertResponse } | { ok: false; status: 404 | 409; error: string };

export interface Applier {
  /** POST /api/edits: drafts one change from the UI and applies it in the same request. */
  edit(request: EditRequest): Promise<ApplyResult>;
  /** POST /api/drafts/apply: applies drafts one at a time, in the order they were made. */
  apply(request: ApplyRequest): Promise<ApplyResult[]>;
  discard(draftId: string): Promise<DiscardResult>;
  /** Makes the draft that undoes an applied change, for me to apply. It changes nothing by itself. */
  revert(changeId: string): Promise<RevertResult>;
  /**
   * "Same work" or "not the same" on a duplicate pair: a duplicate-decision draft, applied
   * here at once. For "same", the pair is linked too: in one tool that can write, by the
   * tool's own Duplicate link, drafted and left for me to apply (clicking Apply is the
   * decision, CLAUDE.md hard rule 1); otherwise by a link stored in this app, applied with
   * the decision. Nothing reaches a tool here.
   */
  decide(pairId: string, decision: "same" | "different"): Promise<DuplicateDecisionResponse>;
  /** The connections the api holds a writer for, each by its name and its tool. */
  writable(): { name: string; tool: Source }[];
}

/** A tool's own words where it gave any, otherwise what went wrong here. Never a query's parameters. */
function failureText(error: unknown): string {
  if (error instanceof ToolRequestError || error instanceof WriteRefusedError || error instanceof PartialWriteError || error instanceof WriteConflictError) {
    return error.message;
  }
  return safeErrorText(error);
}

/**
 * A tool with no setting for a write token can't be given one: changing its items isn't built yet
 * (none now; GitHub until its writer, PLAN.md M34). `connection`: the one the change goes to,
 * said where another connection of its tool can be changed, so it's plain which lacks a token.
 */
const NO_WRITER = (system: Source, connection?: string) => {
  if (!hasTokenSetting(system, "write")) return `This app can't change items in ${SOURCE_LABELS[system]} yet: they're read here, and changing them from the app isn't built. Nothing was changed.`;
  return connection === undefined
    ? `This app can't change items in ${SOURCE_LABELS[system]}: it has no write token for it. Add one in ${SETTINGS_CONNECTIONS}. Nothing was changed.`
    : `This app can't change the ${SOURCE_LABELS[system]} items of the connection ${connection}: it has no write token for that one. Add one in ${SETTINGS_CONNECTIONS}. Nothing was changed.`;
};

export function createApplier(deps: ApplierDeps): Applier {
  const { db, writers } = deps;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? ((prefix: string) => defaultNewId(prefix, now()));
  const log = deps.log ?? ((message: string) => defaultLog.info(message));
  const tracer = deps.tracer ?? trace.getTracer("planner-api");

  // One apply at a time. Two clicks on the same draft must not both reach the tool.
  let queue: Promise<unknown> = Promise.resolve();
  const serially = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  const announce = () => tellPages(() => notifyEvent(db, { type: "drafts.changed" }), "Couldn't announce a change to open pages", log);

  /**
   * The writer a change goes to: the one of the item's connection (PLAN.md M40), which a new
   * item's target says (else its project does), and an item's id where its tool's ids are one site's. An id that doesn't
   * (GitHub's) is of the connection that read the item, and of the tool's first with a writer
   * when that one has none: an issue is the same whoever's token changes it.
   */
  async function writerFor(op: DraftOp, system: Source): Promise<ToolWriter | undefined> {
    const own = (name: string | undefined) => (name !== undefined && Object.hasOwn(writers, name) ? writers[name] : undefined);
    if (op.kind === "create") {
      // A target from before says no connection: its project's, as it's read, and the tool's first writer for one that isn't.
      const named = op.target.connection ?? (await readProjectConnection(db, system, op.target.project));
      return named === undefined ? writersOf(system)[0] : own(named);
    }
    const itemId = targetItemId(op) ?? undefined;
    const said = itemId === undefined ? undefined : connectionOfId(itemId);
    if (said !== undefined) return own(said);
    const readBy = own(itemId === undefined ? undefined : await readItemConnection(db, itemId));
    return readBy?.system === system ? readBy : writersOf(system)[0];
  }
  /** A tool's writers, in its connections' order. */
  const writersOf = (system: Source): ToolWriter[] =>
    Object.values(writers)
      .filter((writer) => writer.system === system)
      .sort((a, b) => byConnectionOrder(system, a.connection, b.connection));

  /** People named in a change, with their account in the connection it goes to. */
  async function contextFor(op: DraftOp, connection: string, system: Source): Promise<WriteContext> {
    const ids = op.kind === "update" || op.kind === "create" ? [op.fields.assigneeId].filter((id): id is string => typeof id === "string") : [];
    const accounts = await readPeopleAccounts(db, ids);
    return {
      person(id) {
        const found = accounts.get(id);
        if (!found) return undefined;
        const account = accountIn(found, connection, system);
        return { name: found.name, ...(account ? { account } : {}) };
      },
    };
  }

  /** Names for the conflict dialog: the person a draft assigns, and its sprint. */
  async function namesFor(op: DraftOp) {
    const assignee = op.kind === "update" && typeof op.fields.assigneeId === "string" ? op.fields.assigneeId : undefined;
    const people = await readPeopleAccounts(db, assignee ? [assignee] : []);
    return {
      personName: (id: string) => people.get(id)?.name,
      sprintName: (id: string) => externalIdOf(id).split("\\").at(-1),
    };
  }

  /** Stores the item as the tool has it now, and where it sits on the boards. Part of the apply, so hard rule 4 allows it. */
  async function resync(tx: Db, item: SyncedItem | null, removedId?: string): Promise<void> {
    if (item) {
      // Under the connection it was read from: its id's, or the one its row has (an id that says none keeps it, db's sync.ts).
      await upsertSyncedItems(tx, [item], now(), "apply");
      const boards = await readAllBoards(tx);
      await replaceItemPlacements(tx, item.workItem.id, placementsForItem(boards, item));
    }
    if (removedId) {
      await markRemoved(tx, [removedId], now());
      await replaceItemPlacements(tx, removedId, []);
    }
  }

  async function fail(draft: Draft, error: unknown): Promise<ApplyResult> {
    const message = failureText(error);
    log(`Applying draft ${draft.id} (${draft.op.kind}) failed: ${message}`);
    await updateDraft(db, draft.id, { state: "failed", error: message });
    return { status: "failed", draftId: draft.id, error: message };
  }

  async function record(
    draft: Draft,
    entry: { system: Source | "app"; itemId: string; before: AppliedState; after: AppliedState; response: unknown; note?: string },
    sync: { item?: SyncedItem | null; removedId?: string } = {},
  ): Promise<ApplyResult> {
    const changeId = newId("chg");
    const change = { id: changeId, draftId: draft.id, at: now(), system: entry.system, itemId: entry.itemId, op: draft.op, before: entry.before, after: entry.after, response: entry.response };
    const applied = (note?: string): ApplyResult => ({ status: "applied", draftId: draft.id, itemId: entry.itemId, changeId, ...(note ? { note } : {}) });
    try {
      await db.transaction(async (tx) => {
        await insertAppliedChange(tx, change);
        await updateDraft(tx, draft.id, { state: "applied", appliedChangeId: changeId, error: entry.note ?? null });
        await resync(tx, sync.item ?? null, sync.removedId);
      });
      return applied(entry.note);
    } catch (error) {
      // The tool has the change. Whatever else fails, the draft must not look unapplied: trying it
      // again could create an item twice. So each step goes on its own, the draft first.
      const note = `It's done in the tool, but this app couldn't store all of it (${safeErrorText(error)}). The next sync catches up.`;
      log(`Draft ${draft.id} was applied, but recording it failed: ${safeErrorText(error)}`);
      await updateDraft(db, draft.id, { state: "applied", error: note });
      await insertAppliedChange(db, change)
        .then(() => updateDraft(db, draft.id, { appliedChangeId: changeId }))
        .catch((step: unknown) => log(`Couldn't store the audit trail for draft ${draft.id}: ${safeErrorText(step)}`));
      await db.transaction((tx) => resync(tx, sync.item ?? null, sync.removedId)).catch(() => undefined);
      return applied(note);
    }
  }

  /**
   * Once the tool has a link, this app's own copy of it goes, so it can't linger behind the
   * tool's (and come back when that one is removed). A copy "Same work" made has its ends in
   * id order, not by which item is the duplicate, so for duplicates either direction goes.
   */
  async function dropLocalCopy(relation: Relation): Promise<void> {
    const copies = relation.type === "duplicates" ? [relation, { ...relation, from: relation.to, to: relation.from }] : [relation];
    for (const copy of copies) {
      await removeLocalLink(db, copy).catch((error: unknown) => log(`Couldn't drop this app's copy of a link the tool has now: ${safeErrorText(error)}`));
    }
  }

  /** Whether the two are linked as duplicates already, by a tool, by this app or by a draft that waits. */
  async function linkedAsDuplicates(aId: string, bId: string): Promise<boolean> {
    const pair = (relation: Relation) => relation.type === "duplicates" && [relation.from, relation.to].sort().join() === [aId, bId].sort().join();
    if ((await loadRelations(db, [aId])).some(pair)) return true;
    return (await loadOpenDrafts(db)).some((draft) => (draft.op.kind === "add-link" || draft.op.kind === "local-link") && pair(draft.op.relation));
  }

  /**
   * The tool's own Duplicate link for a pair in one tool that this app can write to, or null.
   * The newer item is the duplicate of the older one (duplicateOf).
   */
  async function toolDuplicateLink(aId: string, bId: string): Promise<Relation | null> {
    const system = systemOfItemId(aId);
    if (!system || system !== systemOfItemId(bId) || connectionOfId(aId) !== connectionOfId(bId)) return null;
    // A tool's own link stays in one connection, and needs its writer.
    const stub: DraftOp = { kind: "delete", itemId: aId };
    if (!(await writerFor(stub, system))) return null;
    const [a, b] = await Promise.all([readItem(db, aId), readItem(db, bId)]);
    if (!a || !b) return null;
    const { duplicate, original } = duplicateOf(a, b);
    return { from: duplicate.id, to: original.id, type: "duplicates", source: { system, rawType: "duplicates" } };
  }

  async function applyLocal(draft: Draft): Promise<ApplyResult> {
    const { op } = draft;
    switch (op.kind) {
      case "local-link":
      case "add-link": {
        const stored = await addLocalLink(db, op.relation);
        return record(draft, { system: "app", itemId: stored.from, before: {}, after: { relation: stored }, response: null });
      }
      case "remove-link": {
        const removed = await removeLocalLink(db, op.relation);
        return record(draft, { system: "app", itemId: op.relation.from, before: { relation: removed ?? op.relation }, after: {}, response: { removed: Boolean(removed) } });
      }
      case "duplicate-decision": {
        const previous = await recordDuplicateDecision(db, op.pairId, op.decision);
        return record(draft, {
          system: "app",
          itemId: op.pairId,
          before: previous ? { decision: previous } : {},
          after: { decision: op.decision },
          response: null,
        });
      }
      default:
        throw new Error(`A ${op.kind} change isn't local.`);
    }
  }

  async function conflict(draft: Draft, current: SyncedItem): Promise<ApplyResult> {
    const base = draft.baseRevision ? await readVersion(db, current.workItem.id, draft.baseRevision) : null;
    // The tool's newer version was just read, so the snapshot takes it now rather than at the next sync.
    // Then the page behind the dialog, and what's left after a discard, shows what the tool has.
    await db.transaction((tx) => resync(tx, current)).catch((error: unknown) => log(`Couldn't store ${current.workItem.id} after a conflict: ${safeErrorText(error)}`));
    return {
      status: "conflict",
      draftId: draft.id,
      current: current.workItem,
      draft,
      rows: conflictRows(draft.op, current.workItem, await namesFor(draft.op)),
      changes: base ? itemChanges(base, current.workItem, await readToolFieldLabels(db)) : [],
    };
  }

  /** The other end of a link within one tool also changed in the tool. Best effort: the next sync catches up anyway. */
  async function resyncOtherEnd(writer: ToolWriter, relation: Relation, ownId: string): Promise<void> {
    const other = relation.from === ownId ? relation.to : relation.from;
    if (systemOfItemId(other) !== writer.system || (connectionOfId(other) ?? writer.connection) !== writer.connection) return;
    try {
      const item = await writer.readItem(externalIdOf(other));
      if (item) await db.transaction((tx) => resync(tx, item));
    } catch (error) {
      log(`Couldn't re-read ${other} after linking it: ${failureText(error)}`);
    }
  }

  /** A stored file with its bytes, to send. Refused when it's gone, since then there's nothing to send. */
  async function upload(file: AttachmentFile): Promise<AttachmentUpload> {
    const stored = await readAttachmentFile(db, file.id);
    if (!stored) throw new WriteRefusedError(`The file "${file.name}" isn't stored here any more, so it can't be attached. Add it again.`);
    return { name: stored.name, contentType: stored.contentType, content: stored.content };
  }

  /**
   * A description's images stored here (core's description-images.ts) go to the tool's own store
   * first, and the description the tool gets shows them from there. Refused before anything else
   * is sent when the tool has no store for them (Jira), or when an image isn't stored any more.
   * One sent before a later step fails stays unseen in the tool's store; the draft keeps its own.
   */
  async function sendImages<F extends EditableFields>(writer: ToolWriter, project: string, fields: F): Promise<{ fields: F; sent: string[]; responses: unknown[] }> {
    const ids = descriptionImageIds(fields.description);
    if (ids.length === 0 || fields.description === undefined) return { fields, sent: [], responses: [] };
    const tool = SOURCE_LABELS[writer.system];
    if (!writer.uploadImage) {
      throw new WriteRefusedError(`${tool} doesn't take images in a description from this app. Take them out of the description and add them under Attachments instead.`);
    }
    const files = await Promise.all(ids.map((id) => readAttachmentFile(db, id)));
    if (files.some((file) => !file)) throw new WriteRefusedError("An image in the description isn't stored here any more, so it can't be sent. Paste it into the description again.");
    const urls = new Map<string, string>();
    const responses: unknown[] = [];
    for (const file of files) {
      if (!file) continue;
      const uploaded = await writer.uploadImage(project, { name: file.name, contentType: file.contentType, content: file.content });
      urls.set(file.id, uploaded.url);
      responses.push(uploaded.response);
    }
    return { fields: { ...fields, description: withImageUrls(fields.description, urls) }, sent: ids, responses };
  }

  /** Deletes files the tools have now. Best effort: the files nothing waits for are cleared away later anyway. */
  async function forgetFiles(ids: readonly string[]): Promise<void> {
    await deleteAttachmentFiles(db, ids).catch((error: unknown) => log(`Couldn't delete files ${ids.join(", ")} after sending them: ${safeErrorText(error)}`));
  }

  /**
   * A new item's files, one at a time, once the item is in its tool. A file the tool doesn't take
   * becomes a draft of its own on the new item, failed with the tool's words, so it waits in the
   * item's details to try again or discard. The create stays applied either way: it happened.
   */
  async function attachAll(
    writer: ToolWriter,
    created: SyncedItem,
    files: readonly AttachmentFile[],
    draft: Draft,
  ): Promise<{ item: SyncedItem; attached: ItemAttachment[]; sent: string[]; responses: unknown[]; note?: string }> {
    let item = created;
    const attached: ItemAttachment[] = [];
    const sent: string[] = [];
    const responses: unknown[] = [];
    const failed: { file: AttachmentFile; error: string }[] = [];
    for (const file of files) {
      try {
        const outcome = await writer.addAttachment(item, await upload(file));
        if (outcome.item) item = outcome.item;
        if (outcome.attachment) attached.push(outcome.attachment);
        sent.push(file.id);
        responses.push(outcome.response);
      } catch (error) {
        failed.push({ file, error: failureText(error) });
      }
    }
    if (failed.length === 0) return { item, attached, sent, responses };

    const itemId = item.workItem.id;
    try {
      const at = now();
      const batchId = newId("bat");
      await createBatch(db, { id: batchId, author: "me", createdAt: at });
      await insertDrafts(
        db,
        failed.map(({ file, error }) => ({
          id: newId("dft"),
          batchId,
          author: "me" as const,
          createdAt: at.toISOString(),
          reason: draft.reason,
          op: { kind: "add-attachment" as const, itemId, file },
          baseRevision: item.workItem.source.revision,
          state: "failed" as const,
          error,
        })),
      );
    } catch (error) {
      log(`Created ${itemId}, but couldn't keep the files it didn't take as drafts: ${safeErrorText(error)}`);
    }
    const names = failed.map(({ file }) => `"${file.name}"`).join(", ");
    const said = failed.length === 1 ? failed[0]!.error : failed.map(({ file, error }) => `${file.name}: ${error}`).join(" ");
    const note = `Created ${itemId}, but ${failed.length === 1 ? `the file ${names} wasn't` : `the files ${names} weren't`} attached. ${said} ${failed.length === 1 ? "It waits" : "They wait"} in the item's details: apply to try again, or discard.`;
    return { item, attached, sent, responses, note };
  }

  /** Applies one draft, in a span that says which, where to and how it went. Never its values. */
  async function applyOne(draft: Draft, anyway: boolean): Promise<ApplyResult> {
    return inSpan(tracer, "apply draft", { "draft.id": draft.id, "draft.op": draft.op.kind, "draft.author": draft.author, "draft.system": systemOfOp(draft.op) }, async (span) => {
      const result = await applyDraft(draft, anyway);
      span.setAttribute("apply.status", result.status);
      return result;
    });
  }

  async function applyDraft(draft: Draft, anyway: boolean): Promise<ApplyResult> {
    if (draft.state === "applied") return { status: "skipped", draftId: draft.id, reason: "This draft was already applied." };
    if (draft.state === "discarded") return { status: "skipped", draftId: draft.id, reason: "This draft was discarded." };
    if (draft.state === "out_of_date") {
      return { status: "skipped", draftId: draft.id, reason: `This draft is out of date${draft.error ? `: ${draft.error}` : ""}. Discard it and make the change again.` };
    }

    const { op } = draft;
    const problem = opProblem(op);
    if (problem) return fail(draft, new WriteRefusedError(problem));
    if (isLocalOp(op)) return applyLocal(draft);

    const system = systemOfOp(op);
    if (system === "app") return applyLocal(draft);
    const writer = await writerFor(op, system);
    if (!writer) {
      // Another connection of the tool can be changed: say which one this change is for.
      const of = op.kind === "create" ? (op.target.connection ?? (await readProjectConnection(db, system, op.target.project))) : connectionOfId(targetItemId(op) ?? "");
      return fail(draft, new WriteRefusedError(NO_WRITER(system, writersOf(system).length > 0 ? of : undefined)));
    }

    try {
      const context = await contextFor(op, writer.connection, system);
      if (op.kind === "create") {
        let outcome: WriteOutcome & { item: SyncedItem };
        let note: string | undefined;
        // The description's images first: the item is made with them in place.
        const images = await sendImages(writer, op.target.project, op.fields);
        try {
          outcome = await writer.create(op.target, images.fields, context);
        } catch (error) {
          // The item exists even though part of it failed. Marking the draft failed would invite a second create.
          if (!(error instanceof PartialWriteError) || !error.item) throw error;
          outcome = { item: error.item, response: error.response };
          note = error.message;
        }
        // Its files, once it's there. A file the tool doesn't take waits on the new item, to try again.
        const files = op.attachments?.length ? await attachAll(writer, outcome.item, op.attachments, draft) : null;
        if (files) {
          outcome = { ...outcome, item: files.item };
          if (files.note) note = note ? `${note} ${files.note}` : files.note;
        }
        const itemId = outcome.item.workItem.id;
        const after: AppliedState = { item: outcome.item.workItem, ...(files?.attached.length ? { attachments: files.attached } : {}) };
        const response =
          files || images.sent.length > 0
            ? { ...(outcome.response as object), ...(files ? { attachments: files.responses } : {}), ...(images.sent.length > 0 ? { images: images.responses } : {}) }
            : outcome.response;
        const result = await record(draft, { system, itemId, before: {}, after, response, ...(note ? { note } : {}) }, { item: outcome.item });
        await forgetFiles([...(files?.sent ?? []), ...images.sent]);
        // Drafts can't name a draft item any more (draftItemProblem), but ones stored before that
        // may: later drafts in the batch that named it by its temporary id now name it for real.
        try {
          for (const later of await readBatchDrafts(db, draft.batchId)) {
            if (later.id !== draft.id && later.state !== "applied" && mentionsTempId(later.op, op.tempId)) {
              await updateDraft(db, later.id, { op: replaceTempId(later.op, op.tempId, itemId) });
            }
          }
        } catch (error) {
          log(`Created ${itemId}, but couldn't point the rest of batch ${draft.batchId} at it: ${safeErrorText(error)}`);
        }
        return result;
      }

      const itemId = targetItemId(op);
      if (!itemId) throw new Error(`A ${op.kind} change has no item to change.`);
      const current = await writer.readItem(externalIdOf(itemId));
      if (!current) {
        throw new WriteRefusedError(`${itemId} is gone from ${SOURCE_LABELS[system]}, or moved to a project this app doesn't read. Nothing was changed.`);
      }
      // The item as it was when its tags were drafted: they're added and removed on what it has now.
      const drafted = op.kind === "update" && op.fields.labels !== undefined && draft.baseRevision ? await readVersion(db, itemId, draft.baseRevision) : null;
      const onlyTags = op.kind === "update" && drafted !== null && Object.keys(op.fields).every((name) => name === "labels");
      // A comment or a file doesn't depend on what the item looks like: someone's change since isn't a conflict.
      if (draft.baseRevision && op.kind !== "add-comment" && op.kind !== "add-attachment" && current.workItem.source.revision !== draft.baseRevision) {
        // Only my own changes since, such as another draft of this item applied just before: no conflict.
        const own = !anyway && onlyOwnChangesBetween(await readAppliedChangesFor(db, itemId), itemId, draft.baseRevision, current.workItem.source.revision);
        if (!anyway && !own && !onlyTags) return conflict(draft, current);
        await updateDraft(db, draft.id, { baseRevision: current.workItem.source.revision });
      }

      const before: AppliedState = { item: current.workItem };
      let outcome: WriteOutcome;
      let after: AppliedState;
      // Stored images a description sent to the tool, which this app's copies can go after.
      let imagesSent: string[] = [];
      switch (op.kind) {
        case "update": {
          const fields = op.fields.labels === undefined ? op.fields : { ...op.fields, labels: mergedLabels(current.workItem.labels, drafted?.labels, op.fields.labels) };
          const images = await sendImages(writer, current.workItem.source.project, fields);
          outcome = await writer.update(current, images.fields, context);
          if (images.sent.length > 0) outcome = { ...outcome, response: { ...(outcome.response as object), images: images.responses } };
          imagesSent = images.sent;
          after = { item: outcome.item?.workItem ?? current.workItem };
          break;
        }
        case "move": {
          const board = (await readAllBoards(db)).find((candidate) => candidate.id === op.boardId);
          if (!board) throw new WriteRefusedError(`The board ${op.boardId} isn't known here any more. The next sync refreshes the boards.`);
          const placed = (await readItemPlacements(db, itemId)).find((p) => p.boardId === board.id);
          if (placed) before.placement = { boardId: placed.boardId, column: placed.column };
          outcome = await writer.move(current, { board, column: op.column });
          after = { item: outcome.item?.workItem ?? current.workItem, placement: { boardId: board.id, column: op.column } };
          break;
        }
        case "rank": {
          // Ordering happens on a board: the first one the card is on.
          const boards = await readAllBoards(db);
          const placed = await readItemPlacements(db, itemId);
          const board = boards.find((candidate) => candidate.source === system && placed.some((p) => p.boardId === candidate.id));
          if (board) before.rank = await columnNeighbors(db, itemId, board.id);
          outcome = await writer.rank(current, { ...(op.beforeId ? { beforeId: op.beforeId } : {}), ...(op.afterId ? { afterId: op.afterId } : {}), ...(board ? { board } : {}) });
          after = { item: outcome.item?.workItem ?? current.workItem };
          break;
        }
        case "delete":
          outcome = await writer.delete(current);
          after = {};
          break;
        case "add-link":
          outcome = await writer.addLink(current, op.relation);
          after = { item: outcome.item?.workItem ?? current.workItem, relation: outcome.relation ?? op.relation };
          break;
        case "remove-link": {
          // The stored link knows the tool's id for it, which removing it may need.
          const stored = op.relation.source.linkId ? op.relation : ((await findStoredRelation(db, op.relation)) ?? op.relation);
          before.relation = stored;
          outcome = await writer.removeLink(current, stored);
          after = { item: outcome.item?.workItem ?? current.workItem };
          break;
        }
        case "add-comment":
          outcome = await writer.addComment(current, op.body);
          after = { item: outcome.item?.workItem ?? current.workItem, ...(outcome.comment ? { comment: outcome.comment } : {}) };
          break;
        case "add-attachment":
          outcome = await writer.addAttachment(current, await upload(op.file));
          after = { item: outcome.item?.workItem ?? current.workItem, ...(outcome.attachment ? { attachments: [outcome.attachment] } : {}) };
          break;
        default:
          throw new Error(`A ${op.kind} change can't be sent to a tool.`);
      }

      const result = await record(
        draft,
        { system, itemId, before, after, response: outcome.response },
        op.kind === "delete" ? { removedId: itemId } : { item: outcome.item },
      );
      if (op.kind === "add-link" || op.kind === "remove-link") await resyncOtherEnd(writer, op.relation, itemId);
      if (op.kind === "add-link") await dropLocalCopy(op.relation);
      // The tool has the file now, so this app's copy can go.
      if (op.kind === "add-attachment") await forgetFiles([op.file.id]);
      if (imagesSent.length > 0) await forgetFiles(imagesSent);
      return result;
    } catch (error) {
      if (error instanceof WriteConflictError) {
        const fresh = await writer.readItem(externalIdOf(targetItemId(op) ?? "")).catch(() => null);
        if (fresh) return conflict(draft, fresh);
      }
      if (error instanceof PartialWriteError && error.item) {
        // Part of it landed, so the snapshot follows the tool. Retrying is safe: the rest is sent again.
        await db.transaction((tx) => resync(tx, error.item)).catch(() => undefined);
      }
      return fail(draft, error);
    }
  }

  /** A result with what its toast says and the item it opens. */
  function reported(draft: Draft, result: ApplyResult, about: { summary?: string; system: Source | "app" }): ApplyResult {
    const focusId = itemToFocus(draft.op, result);
    return { ...result, ...about, ...(focusId ? { focusId } : {}) };
  }

  /** The change in words and its tool, said before applying it so it names the item as it was. Never fails an apply. */
  async function aboutDraft(draft: Draft): Promise<{ summary?: string; system: Source | "app" }> {
    const system = systemOfOp(draft.op);
    try {
      return { summary: await describeDraft(db, draft), system };
    } catch (error) {
      log(`Couldn't describe draft ${draft.id}: ${safeErrorText(error)}`);
      return { system };
    }
  }

  async function newDraft(op: DraftOpInput, reason: string, baseRevision?: string): Promise<Draft> {
    const [draft] = await newBatch([{ op, reason, ...(baseRevision ? { baseRevision } : {}) }]);
    return draft!;
  }

  /** One batch of drafts by me: one thing I did in the app. */
  async function newBatch(list: { op: DraftOpInput; reason: string; baseRevision?: string }[], summary?: string): Promise<Draft[]> {
    const at = now();
    const batchId = newId("bat");
    await createBatch(db, { id: batchId, author: "me", createdAt: at, ...(summary ? { summary } : {}) });
    const drafts: Draft[] = list.map(({ op, reason, baseRevision }) => {
      const id = newId("dft");
      return {
        id,
        batchId,
        author: "me",
        createdAt: at.toISOString(),
        reason,
        // A new item goes by its own draft's id.
        op: withNewItemId(op, id),
        ...(baseRevision ? { baseRevision } : {}),
        state: "open",
      };
    });
    await insertDrafts(db, drafts);
    return drafts;
  }

  return {
    edit: (request) =>
      serially(async () => {
        const draft = await newDraft(request.op, request.reason ?? "", request.baseRevision);
        const about = await aboutDraft(draft);
        const result = await applyOne(draft, false);
        await announce();
        return reported(draft, result, about);
      }),

    apply: (request) =>
      serially(async () => {
        const found = await readDrafts(db, request.draftIds);
        const anyway = new Set(request.applyAnyway ?? []);
        const results: ApplyResult[] = [];
        for (const missing of request.draftIds.filter((id) => !found.some((draft) => draft.id === id))) {
          results.push({ status: "skipped", draftId: missing, reason: `There's no draft ${missing}.` });
        }
        // Read again before each one: applying a create can rewrite later drafts in its batch.
        for (const { id } of found) {
          const [draft] = await readDrafts(db, [id]);
          if (draft) {
            const about = await aboutDraft(draft);
            results.push(reported(draft, await applyOne(draft, anyway.has(id)), about));
          }
        }
        await announce();
        return results;
      }),

    discard: (draftId) =>
      serially(async () => {
        const [draft] = await readDrafts(db, [draftId]);
        if (!draft) return { ok: false, status: 404, error: `There's no draft ${draftId}.` };
        if (draft.state === "applied") return { ok: false, status: 409, error: "This draft was already applied, so there's nothing to discard. Revert the change instead." };
        await updateDraft(db, draftId, { state: "discarded" });
        // Files no draft waits for any more are cleared away a day after they were added.
        await pruneAttachmentFiles(db, now()).catch((error: unknown) => log(`Couldn't clear away files nothing waits for: ${safeErrorText(error)}`));
        await announce();
        return { ok: true };
      }),

    revert: (changeId) =>
      serially(async () => {
        const change = await readAppliedChange(db, changeId);
        if (!change) return { ok: false, status: 404, error: `There's no applied change ${changeId}.` };
        const inverse = inverseOf(change);
        if (!inverse.revertible) return { ok: false, status: 409, error: inverse.reason };
        const draft = await newDraft(inverse.op, revertReason(inverse.reason), inverse.baseRevision);
        await announce();
        const items = new Map(change.after.item ? [[change.after.item.id, change.after.item]] : change.before.item ? [[change.before.item.id, change.before.item]] : []);
        return { ok: true, value: { draft, summary: draftLine(draft, { items }) } };
      }),

    decide: (pairId, decision) =>
      serially(async () => {
        const [aId = "", bId = ""] = pairId.split(DUPLICATE_PAIR_SEPARATOR);
        const ops: { op: DraftOp; reason: string }[] = [{ op: { kind: "duplicate-decision", pairId, decision }, reason: decision === "same" ? "Decided: the same work." : "Decided: not the same work." }];
        // A link the tools, this app or a waiting draft already have would only be there twice.
        const toLink = decision === "same" && !(await linkedAsDuplicates(aId, bId));
        const toolLink = toLink ? await toolDuplicateLink(aId, bId) : null;
        if (toLink && !toolLink) {
          const relation: Relation = { from: aId, to: bId, type: "duplicates", source: { system: "app", rawType: "duplicates" } };
          ops.push({ op: { kind: "local-link", relation }, reason: "The same work, so they're linked here." });
        }
        const drafts = await newBatch(ops, decision === "same" ? "Marked as the same work" : "Marked as not the same work");
        const results: ApplyResult[] = [];
        for (const draft of drafts) {
          const about = await aboutDraft(draft);
          results.push(reported(draft, await applyOne(draft, false), about));
        }
        let drafted: DuplicateDecisionResponse["drafted"];
        if (toolLink && results.every((result) => result.status === "applied")) {
          const draft = await newDraft({ kind: "add-link", relation: toolLink }, "The same work: the tool's own Duplicate link, for me to apply.");
          const focusId = itemToFocus(draft.op, { status: "skipped" });
          drafted = { draftId: draft.id, ...(await aboutDraft(draft)), ...(focusId ? { focusId } : {}) };
        }
        await announce();
        return { results, ...(drafted ? { drafted } : {}) };
      }),

    writable: () => Object.values(writers).map((writer) => ({ name: writer.connection, tool: writer.system })),
  };
}
