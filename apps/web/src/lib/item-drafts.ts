/**
 * Editing an item in the full site's details, draft first (PLAN.md, M14). Every change goes into
 * a draft that waits, and nothing reaches the tool until I apply them from the details' header.
 *
 * - The item's fields, its description and its parent go into the drafts that wait for the item
 *   (POST /api/items/:id/draft), so my edits to one item are one draft.
 * - Moving another item under it, or one of its children out, is that child's parent, drafted
 *   the same way into the child's drafts.
 * - Adding or removing a link is a draft of its own; keeping what the tool has discards it.
 * - A draft item, which a create draft makes, has nothing in the tool yet: its fields, its
 *   description, its parent, its tool, project and type, and the files it carries change in its
 *   own create draft (PATCH /api/drafts/:id), until it's applied. Nothing can go under it or
 *   link to it yet.
 *
 * Edits go one at a time, in the order I made them, so a second quick one plans from what the
 * first left.
 */
import {
  draftedFields,
  isWaitingDraft,
  type AttachmentFile,
  type DraftOp,
  type DraftOpInput,
  type DraftRow,
  type DraftTarget,
  type EditableFields,
  type FieldName,
  type ItemDetail,
  type ViewItem,
  type WorkItem,
} from "@planner/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { api } from "./api";
import { useChanges } from "./changes";
import { fieldsForTarget, rememberChoice, targetWith } from "./new-item";
import { useMeta } from "./queries";
import { errorMessage } from "./format";

type CreateOp = Extract<DraftOp, { kind: "create" }>;

/** How a field that goes is named, when a draft item moves somewhere it doesn't fit. */
const FIELD_WORDS: Partial<Record<FieldName, string>> = { state: "state", assigneeId: "assignee", sprintId: "sprint or iteration", parentId: "parent" };

/** A draft item's fields with these set; an empty value is left out, since a new item starts empty. */
function withCreateFields(fields: CreateOp["fields"], change: EditableFields): CreateOp["fields"] {
  const next: Record<string, unknown> = { ...fields };
  for (const [key, value] of Object.entries(change)) {
    const empty = value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    if (key === "title" && empty) continue;
    if (empty) delete next[key];
    else next[key] = value;
  }
  return next as CreateOp["fields"];
}

/** A waiting draft in an item's details, with what it changes. */
export type ItemDraftRow = DraftRow & { op: DraftOp };

export interface ItemDrafts {
  /** The item as the tool has it. */
  item: ViewItem;
  /** The item as the drafts that wait would leave it. */
  drafted: ViewItem;
  /** For each field a draft sets, the draft whose value the item ends up with. */
  byField: ReadonlyMap<FieldName, ItemDraftRow>;
  /** Every draft that waits in the details: the item's own, its children's parents and its links. */
  waiting: readonly ItemDraftRow[];
  /** Sets fields in the drafts. Resolves false when it wasn't saved; a toast says why. */
  set: (fields: EditableFields, reason?: string) => Promise<boolean>;
  /** Takes fields out of every draft, so the item keeps what the tool has. */
  keep: (...fields: FieldName[]) => Promise<boolean>;
  /** The same for another item, such as a child's parent, in that item's drafts. */
  setOn: (other: WorkItem, fields: EditableFields) => Promise<boolean>;
  keepOn: (other: WorkItem, ...fields: FieldName[]) => Promise<boolean>;
  /** Drafts a change of its own, such as a link. */
  add: (op: DraftOpInput) => Promise<boolean>;
  /** Discards a draft, such as a drafted link, so the tool keeps what it has. */
  discard: (draftId: string) => Promise<boolean>;
  /**
   * Only for a draft item: moves it to another tool, project or type. The others follow as far
   * as they can, and fields that don't fit there go. The next new item starts there too.
   */
  setTarget?: (change: Partial<DraftTarget>) => Promise<boolean>;
  /** Only for a draft item: changes the files its create draft carries, which go to the tool once it's created. */
  setFiles?: (change: (files: readonly AttachmentFile[]) => AttachmentFile[]) => Promise<boolean>;
  /** A draft item: everything about it is drafted, so nothing is outlined, and there's no tool's value to keep. */
  newItem: boolean;
  /** A draft is saving: its buttons are off. */
  busy: boolean;
}

export function useItemDrafts(detail: ItemDetail): ItemDrafts {
  const { refresh } = useChanges();
  const { data: meta } = useMeta();
  const { item } = detail;
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [pending, setPending] = useState(0);
  // A draft item's own create draft, while it waits to be applied.
  const create = useMemo(
    () => detail.drafts.find((draft): draft is ItemDraftRow & { op: CreateOp } => draft.op?.kind === "create" && draft.op.tempId === item.id && isWaitingDraft(draft)),
    [detail.drafts, item.id],
  );
  const waiting = useMemo(() => (create ? [] : detail.drafts.filter((draft): draft is ItemDraftRow => draft.op !== undefined && isWaitingDraft(draft))), [detail.drafts, create]);
  const byField = useMemo(() => (create ? new Map<FieldName, ItemDraftRow>() : draftedFields(item, waiting)), [create, item, waiting]);
  // The create draft as it is now: an edit queued behind another starts from what that one left,
  // not from what the details showed when it was made.
  const latest = useRef<CreateOp | undefined>(create?.op);
  useEffect(() => {
    latest.current = create?.op;
  }, [create?.op]);

  /** Runs one change after the ones before it, then shows what the api has now. */
  const run = useCallback(
    (task: () => Promise<unknown>) => {
      setPending((count) => count + 1);
      const next = queue.current.then(async () => {
        try {
          await task();
          await refresh();
          return true;
        } catch (error) {
          toast.add({
            type: "error",
            title: "The draft wasn't saved",
            description: errorMessage(error),
            timeout: 0,
            priority: "high",
          });
          return false;
        } finally {
          setPending((count) => count - 1);
        }
      });
      queue.current = next;
      return next;
    },
    [refresh],
  );

  const edit = useCallback(
    (target: WorkItem, body: { fields?: EditableFields; keep?: FieldName[]; reason?: string }) =>
      run(() => api.editItemFields(target.id, { ...body, baseRevision: target.source.revision })),
    [run],
  );

  /** Changes the draft item's create draft, from what it is now. */
  const editCreate = useCallback(
    (change: (op: CreateOp) => CreateOp | null) =>
      run(async () => {
        const op = latest.current;
        if (!create || !op) throw new Error("This draft item was applied or discarded, so it can't change here any more.");
        const next = change(op);
        if (!next) return;
        const saved = await api.editDraft(create.id, { op: next });
        if (saved.op.kind === "create") latest.current = saved.op;
      }),
    [run, create],
  );

  const setTarget = useCallback(
    (change: Partial<DraftTarget>) =>
      editCreate((op) => {
        const target = targetWith(meta, op.target, change);
        if (target.system === op.target.system && target.project === op.target.project && target.type === op.target.type) return null;
        const parentKind = op.fields.parentId ? detail.linked.find((other) => other.id === op.fields.parentId)?.kind : undefined;
        const fields = fieldsForTarget(meta, op.fields, op.target, target, parentKind);
        const gone = (Object.keys(op.fields) as FieldName[]).filter((key) => !(key in fields)).map((key) => FIELD_WORDS[key] ?? key);
        rememberChoice(target);
        if (gone.length > 0) {
          const list = gone.length === 1 ? gone[0] : `${gone.slice(0, -1).join(", ")} and ${gone.at(-1)}`;
          toast.add({ type: "info", title: `Its ${list} didn't fit there`, description: `So the draft leaves ${gone.length === 1 ? "it" : "them"} out. Choose again in its details.`, timeout: 8_000, priority: "low" });
        }
        return { ...op, target, fields };
      }),
    [editCreate, meta, detail.linked],
  );

  const setFiles = useCallback(
    (change: (files: readonly AttachmentFile[]) => AttachmentFile[]) =>
      editCreate(({ attachments, ...op }) => {
        const files = change(attachments ?? []);
        return files.length > 0 ? { ...op, attachments: files } : op;
      }),
    [editCreate],
  );

  return {
    item,
    drafted: detail.drafted ?? item,
    byField,
    waiting,
    set: useCallback(
      (fields, reason) =>
        create ? editCreate((op) => ({ ...op, fields: withCreateFields(op.fields, fields) })) : edit(item, { fields, ...(reason?.trim() ? { reason: reason.trim() } : {}) }),
      [create, editCreate, edit, item],
    ),
    keep: useCallback(
      (...fields) =>
        create
          ? editCreate((op) => ({ ...op, fields: withCreateFields(op.fields, Object.fromEntries(fields.map((field) => [field, null])) as EditableFields) }))
          : edit(item, { keep: fields }),
      [create, editCreate, edit, item],
    ),
    setOn: useCallback((other, fields) => edit(other, { fields }), [edit]),
    keepOn: useCallback((other, ...fields) => edit(other, { keep: fields }), [edit]),
    add: useCallback((op) => run(() => api.createDrafts({ drafts: [{ op }] })), [run]),
    discard: useCallback((draftId) => run(() => api.discardDraft(draftId)), [run]),
    ...(create ? { setTarget, setFiles } : {}),
    newItem: create !== undefined,
    busy: pending > 0,
  };
}
