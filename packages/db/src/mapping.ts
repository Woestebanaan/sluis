/** Converts between database rows and the domain model. */
import { draftSchema, emailFromPersonId, type Draft, type Person, type Relation, type ViewItem, type WorkItem } from "@planner/core";
import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import type { drafts, relations, workItems } from "./schema";

export type WorkItemInsert = InferInsertModel<typeof workItems>;
export type RelationInsert = InferInsertModel<typeof relations>;

/** The id column of a link row: the same link always gets the same id. */
export function linkRowId(relation: Relation): string {
  return `${relation.from}|${relation.type}|${relation.to}|${relation.source.system}`;
}

export function relationToRow(relation: Relation): RelationInsert {
  return {
    id: linkRowId(relation),
    fromId: relation.from,
    toId: relation.to,
    type: relation.type,
    sourceSystem: relation.source.system,
    rawType: relation.source.rawType,
    linkId: relation.source.linkId ?? null,
    comment: relation.comment ?? null,
  };
}

export function rowToRelation(row: {
  fromId: string;
  toId: string;
  type: string;
  sourceSystem: string;
  rawType: string;
  linkId: string | null;
  comment: string | null;
}): Relation {
  return {
    from: row.fromId,
    to: row.toId,
    type: row.type as Relation["type"],
    ...(row.comment !== null ? { comment: row.comment } : {}),
    source: {
      system: row.sourceSystem as Relation["source"]["system"],
      rawType: row.rawType,
      ...(row.linkId !== null ? { linkId: row.linkId } : {}),
    },
  };
}

export function itemToRow(item: WorkItem): WorkItemInsert {
  return {
    id: item.id,
    source: item.source.system,
    project: item.source.project,
    externalId: item.source.externalId,
    url: item.source.url,
    kind: item.kind,
    type: item.source.type,
    title: item.title,
    description: item.description ?? null,
    status: item.status,
    state: item.source.state,
    parentId: item.parentId ?? null,
    assigneeId: item.assignee?.id ?? null,
    priority: item.priority ?? null,
    sprintId: item.sprint?.id ?? null,
    rank: item.rank ?? null,
    labels: item.labels,
    points: item.estimate?.points ?? null,
    remainingHours: item.estimate?.remainingHours ?? null,
    startDate: item.startDate ?? null,
    endDate: item.endDate ?? null,
    fields: item.fields ?? null,
    createdAt: new Date(item.createdAt),
    updatedAt: new Date(item.updatedAt),
    revision: item.source.revision,
  };
}

/** A work_items row with its assignee and sprint names joined on. */
export interface ItemRow
  extends Omit<InferSelectModel<typeof workItems>, "raw" | "fields" | "search" | "syncedAt" | "removedAt" | "rankKey" | "treeParent" | "path" | "topId" | "doneAbove" | "boardId" | "boardColumn"> {
  assigneeName: string | null;
  sprintName: string | null;
  /** The sprint's first and last day ("2026-11-02"), when a reader joins them on (itemColumns does). */
  sprintStart?: string | null;
  sprintEnd?: string | null;
}

/** A view's item without its description: views show titles, and the details read the item whole. */
export const withoutDescription = ({ description: _description, ...item }: ViewItem): ViewItem => item;

export function personFromRow(id: string, name: string): Person {
  const email = emailFromPersonId(id);
  return { id, name, ...(email ? { email } : {}) };
}

export function rowToItem(row: ItemRow): WorkItem {
  const estimate = {
    ...(row.points !== null ? { points: row.points } : {}),
    ...(row.remainingHours !== null ? { remainingHours: row.remainingHours } : {}),
  };
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    ...(row.description !== null ? { description: row.description } : {}),
    status: row.status,
    ...(row.parentId !== null ? { parentId: row.parentId } : {}),
    // A sync can see an assignee or sprint before its table is refreshed. Show the id until then.
    ...(row.assigneeId !== null ? { assignee: personFromRow(row.assigneeId, row.assigneeName ?? row.assigneeId) } : {}),
    ...(row.priority !== null ? { priority: row.priority } : {}),
    ...(row.sprintId !== null
      ? { sprint: { id: row.sprintId, name: row.sprintName ?? row.sprintId, ...(row.sprintStart ? { start: row.sprintStart } : {}), ...(row.sprintEnd ? { end: row.sprintEnd } : {}) } }
      : {}),
    ...(row.rank !== null ? { rank: row.rank } : {}),
    ...(Object.keys(estimate).length > 0 ? { estimate } : {}),
    labels: row.labels,
    ...(row.startDate !== null ? { startDate: row.startDate } : {}),
    ...(row.endDate !== null ? { endDate: row.endDate } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    source: {
      system: row.source,
      project: row.project,
      externalId: row.externalId,
      url: row.url,
      type: row.type,
      state: row.state,
      revision: row.revision,
    },
  };
}

/** Validates what comes back, so a draft stored in an older shape fails here and not later. */
export function rowToDraft(row: InferSelectModel<typeof drafts>): Draft {
  return draftSchema.parse({
    id: row.id,
    batchId: row.batchId,
    author: row.author,
    createdAt: row.createdAt.toISOString(),
    reason: row.reason,
    op: row.op,
    ...(row.baseRevision !== null ? { baseRevision: row.baseRevision } : {}),
    state: row.state,
    ...(row.error !== null ? { error: row.error } : {}),
    ...(row.appliedChangeId !== null ? { appliedChangeId: row.appliedChangeId } : {}),
  });
}
