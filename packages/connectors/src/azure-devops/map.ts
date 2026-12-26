/** Turns Azure DevOps work item responses into the domain model (PLAN.md section 8), with a project's own fields' values (M35). */
import {
  dayInTimeZone,
  personById,
  normalizeRelation,
  type ItemAttachment,
  type ItemComment,
  workItemSchema,
  type Kind,
  type PersonSighting,
  type Priority,
  type Relation,
  type RelationType,
  type SprintRef,
  type SprintSighting,
  type SyncedItem,
  type ItemStatus,
  type ToolField,
  type ToolFieldValue,
  toolId,
} from "@planner/core";
import { z } from "zod";
import type { AdoMapping } from "../config";
import { ownFieldValues } from "../own-fields";

/** The id of something of Azure DevOps' in a connection: a work item by its number, an iteration by its path, a board by its slug (core's ids.ts). */
export const adoId = (connection: string, own: string): string => toolId("azure-devops", connection, own);
import { htmlToMarkdown } from "./html";

const identitySchema = z.looseObject({
  displayName: z.string().nullish(),
  uniqueName: z.string().nullish(),
});

const relationSchema = z.looseObject({
  rel: z.string(),
  url: z.string(),
  attributes: z.looseObject({ comment: z.string().nullish() }).nullish(),
});

const adoWorkItemSchema = z.looseObject({
  id: z.number(),
  rev: z.number(),
  fields: z.looseObject({
    "System.TeamProject": z.string(),
    "System.WorkItemType": z.string(),
    "System.Title": z.string(),
    "System.State": z.string(),
    "System.CreatedDate": z.string(),
    "System.ChangedDate": z.string(),
    "System.Description": z.string().nullish(),
    "System.AssignedTo": identitySchema.nullish(),
    /** Who made the last change. Notifications leave out my own (docs/notes/notifications.md). */
    "System.ChangedBy": identitySchema.nullish(),
    "System.Tags": z.string().nullish(),
    "System.IterationPath": z.string().nullish(),
    "System.Parent": z.number().nullish(),
    "Microsoft.VSTS.Common.Priority": z.number().nullish(),
    "Microsoft.VSTS.Common.StackRank": z.number().nullish(),
    "Microsoft.VSTS.Common.BacklogPriority": z.number().nullish(),
    "Microsoft.VSTS.Scheduling.RemainingWork": z.number().nullish(),
    "Microsoft.VSTS.TCM.ReproSteps": z.string().nullish(),
  }),
  relations: z.array(relationSchema).nullish(),
  /** Which format each long text field was last saved in. HTML unless it says otherwise. */
  multilineFieldsFormat: z.record(z.string(), z.string()).nullish(),
});
type AdoWorkItem = z.output<typeof adoWorkItemSchema>;

/** The fields sluis reads for its own: the catalog leaves them out of a project's own fields (azure-devops/fields.ts). */
export const ADO_READ_FIELDS: readonly string[] = Object.keys(adoWorkItemSchema.shape.fields.shape);

/** What one project's process defines: which types we sync, and what their states mean. */
export interface AdoProjectMeta {
  kinds: ReadonlyMap<string, Kind>;
  /** Type name to state name to status. */
  states: ReadonlyMap<string, ReadonlyMap<string, ItemStatus>>;
}

export interface AdoMapContext {
  /** The connection the work item is read from, by its name: it's in the ids (core's ids.ts). */
  connection: string;
  org: string;
  mapping: AdoMapping;
  meta: AdoProjectMeta;
  /**
   * The status for a state its type doesn't list. Without it, such an item throws UnknownStateError. A state removed
   * from a process stays on the items that had it, so the reader sets this once a fresh process still lacks the state.
   */
  unlistedState?: ItemStatus;
  /** The project's own fields, as the catalog last kept them (own-fields.ts). Without them a work item has no `fields`. */
  own?: readonly ToolField[];
}

/**
 * Link types by reference name, with which end the verb starts from. "this" means
 * the item that reports the link. From Microsoft's link type reference:
 * - Successor (Dependency-Forward): the target finishes after this item, so this blocks it.
 * - Duplicate (Duplicate-Forward): the target is the duplicate of this item.
 * - Tested By (TestedBy-Forward): the target tests this item.
 */
const WORK_LINKS: Record<string, { type: RelationType; from: "this" | "target" }> = {
  "System.LinkTypes.Dependency-Forward": { type: "blocks", from: "this" },
  "System.LinkTypes.Dependency-Reverse": { type: "blocks", from: "target" },
  "System.LinkTypes.Related": { type: "relates", from: "this" },
  "System.LinkTypes.Duplicate-Forward": { type: "duplicates", from: "target" },
  "System.LinkTypes.Duplicate-Reverse": { type: "duplicates", from: "this" },
  "Microsoft.VSTS.Common.TestedBy-Forward": { type: "tests", from: "target" },
  "Microsoft.VSTS.Common.TestedBy-Reverse": { type: "tests", from: "this" },
};

export const PARENT_LINK = "System.LinkTypes.Hierarchy-Reverse";
const CHILD_LINK = "System.LinkTypes.Hierarchy-Forward";

/** Remote links point at another organization, whose ids would collide with ours. Test links point at types we don't sync. */
const NOT_MODELED = /^System\.LinkTypes\.Remote\.|^Microsoft\.VSTS\.TestCase\./;

const EMAIL = /^[^\s@#]+@[^\s@#]+$/;

function workItemIdFrom(url: string): string | undefined {
  return url.match(/\/workItems\/(\d+)$/i)?.[1];
}

const IDENTITY_FIELDS = ["System.AssignedTo", "System.CreatedBy", "System.ChangedBy"] as const;
export type AdoIdentityField = (typeof IDENTITY_FIELDS)[number];
export const ADO_IDENTITY_FIELDS: readonly AdoIdentityField[] = IDENTITY_FIELDS;

/** The person in one of a work item's identity fields, as the sync stores them: the same id an assignee gets. */
export function adoPersonIn(raw: unknown, field: AdoIdentityField): PersonSighting | undefined {
  const fields = z.looseObject({ fields: z.looseObject({ [field]: identitySchema.nullish() }) }).safeParse(raw);
  const identity = fields.success ? (fields.data.fields[field] as z.output<typeof identitySchema> | null | undefined) : undefined;
  return identity ? personOf(identity) : undefined;
}

/** An identity's uniqueName is usually the email, but can be DOMAIN\user or a guest's encoded address. */
function personOf(identity: z.output<typeof identitySchema>): PersonSighting | undefined {
  const uniqueName = identity.uniqueName?.trim();
  if (!uniqueName) return undefined;
  const name = identity.displayName ?? uniqueName;
  const email = EMAIL.test(uniqueName) ? uniqueName.toLowerCase() : undefined;
  return { id: email ?? `ado-user:${uniqueName}`, name, adoUniqueName: uniqueName };
}

/**
 * Iterations are identified by path: that's what a work item and a team's iteration
 * list have in common. An item on the root path isn't in a sprint.
 */
function sprintOf(connection: string, path: string | null | undefined): { ref: SprintRef; sighting: SprintSighting } | undefined {
  if (!path || !path.includes("\\")) return undefined;
  const name = path.split("\\").at(-1) ?? path;
  const id = adoId(connection, path);
  return { ref: { id, name }, sighting: { id, source: "azure-devops", name } };
}

/** Stack rank is a number; rank strings compare as text, so this pads it to keep the order. */
export function rankString(value: number): string {
  return value.toFixed(6).padStart(24, "0");
}

/** A long text as Markdown: its own text when Azure DevOps says it was saved so, turned from HTML otherwise. */
const markdownOf = (text: string | null | undefined, format: string | null | undefined): string | undefined =>
  format?.toLowerCase() === "markdown" ? text?.trim() || undefined : htmlToMarkdown(text);

function descriptionOf(item: AdoWorkItem): string | undefined {
  const read = (field: "System.Description" | "Microsoft.VSTS.TCM.ReproSteps") => markdownOf(item.fields[field], item.multilineFieldsFormat?.[field]);
  // Repro Steps first: it's what a bug's form shows, while its Description is hidden and can hold
  // something old. Other types don't have the field.
  return read("Microsoft.VSTS.TCM.ReproSteps") ?? read("System.Description");
}

/**
 * One of a work item's own fields' value, by the field's kind; undefined for a value of another
 * shape. A long text is Markdown when the item says it was saved so, HTML otherwise, as the
 * description is.
 */
function adoFieldValue(item: AdoWorkItem, connection: string): (field: ToolField, raw: unknown) => ToolFieldValue | undefined {
  return (field, raw) => {
    switch (field.fieldType) {
      case "text":
      case "other":
        return typeof raw === "string" || typeof raw === "number" ? String(raw) : undefined;
      case "longText":
        return typeof raw === "string" ? markdownOf(raw, item.multilineFieldsFormat?.[field.id]) : undefined;
      case "number":
        return typeof raw === "number" ? raw : undefined;
      case "date":
      case "dateTime":
        return typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? new Date(raw).toISOString() : undefined;
      case "yesNo":
        return typeof raw === "boolean" ? raw : undefined;
      case "oneOf":
        return typeof raw === "string" || typeof raw === "number" ? { id: String(raw), name: String(raw) } : undefined;
      case "severalOf":
      case "tags":
        return typeof raw === "string" ? raw.split(";").map((value) => value.trim()).filter(Boolean) : undefined;
      case "person":
      case "people": {
        const parsed = identitySchema.safeParse(raw);
        const person = parsed.success ? personOf(parsed.data) : undefined;
        if (!person) return undefined;
        const choice = { id: person.id, name: person.name };
        return field.fieldType === "people" ? [choice] : choice;
      }
      case "item":
        return typeof raw === "number" ? adoId(connection, String(raw)) : undefined;
    }
  };
}

function relationsOf(item: AdoWorkItem, connection: string): { relations: Relation[]; parentId?: string } {
  // A link is between two work items of one organization, so the other end is of this connection too.
  const self = adoId(connection, String(item.id));
  const relations: Relation[] = [];
  let parentId: string | undefined;

  for (const link of item.relations ?? []) {
    const comment = link.attributes?.comment ?? undefined;
    const source = { system: "azure-devops" as const, rawType: link.rel };

    if (link.rel === "Hyperlink" || link.rel === "ArtifactLink") {
      relations.push({ from: self, to: link.url, type: "link", ...(comment ? { comment } : {}), source });
      continue;
    }

    const target = workItemIdFrom(link.url);
    if (!target) continue;
    if (link.rel === PARENT_LINK) {
      parentId = adoId(connection, String(target));
      continue;
    }
    if (link.rel === CHILD_LINK || NOT_MODELED.test(link.rel)) continue;

    const known = WORK_LINKS[link.rel] ?? { type: "relates" as const, from: "this" as const };
    const other = adoId(connection, String(target));
    relations.push(
      normalizeRelation({
        from: known.from === "this" ? self : other,
        to: known.from === "this" ? other : self,
        type: known.type,
        ...(comment ? { comment } : {}),
        source,
      }),
    );
  }

  if (!parentId && item.fields["System.Parent"]) parentId = adoId(connection, String(item.fields["System.Parent"]));
  return { relations, ...(parentId ? { parentId } : {}) };
}

/** What Azure DevOps says about an attached file, in its AttachedFile relation (docs/notes/attachments.md). */
const attachedFileSchema = z.looseObject({
  name: z.string().nullish(),
  resourceSize: z.number().nullish(),
  resourceCreatedDate: z.string().nullish(),
  authorizedDate: z.string().nullish(),
});

/**
 * The files attached to a work item: its AttachedFile relations, oldest first. The relation's URL
 * opens the file for someone signed in to Azure DevOps; with fileName it keeps its name.
 */
function attachmentsOf(item: AdoWorkItem, itemId: string): ItemAttachment[] {
  const files = (item.relations ?? []).flatMap((link): ItemAttachment[] => {
    if (link.rel !== "AttachedFile") return [];
    const [address = link.url] = link.url.split("?");
    const guid = address.split("/").at(-1);
    if (!guid) return [];
    const attributes = attachedFileSchema.safeParse(link.attributes ?? {});
    const facts = attributes.success ? attributes.data : {};
    const name = facts.name?.trim() || guid;
    const created = facts.resourceCreatedDate ?? facts.authorizedDate;
    const createdAt = created && !Number.isNaN(Date.parse(created)) ? new Date(created).toISOString() : undefined;
    return [
      {
        id: `${itemId}/${guid}`,
        itemId,
        name,
        ...(typeof facts.resourceSize === "number" && facts.resourceSize >= 0 ? { size: Math.round(facts.resourceSize) } : {}),
        url: `${address}?fileName=${encodeURIComponent(name)}`,
        ...(createdAt ? { createdAt } : {}),
      },
    ];
  });
  return files.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
}

/** Why an item couldn't be mapped, because the project's process doesn't list its state. Reloading the process may fix it. */
export class UnknownStateError extends Error {
  override readonly name = "UnknownStateError";
}

/**
 * A planning date: the first of the fields that holds a moment, as the calendar day it is where the
 * dates are picked. Azure DevOps has no date-only field; a picked day is stored as its midnight
 * there, in UTC, so the text's own first ten characters are often the day before (docs/notes/dates.md).
 */
function dayOf(fields: Record<string, unknown>, names: readonly string[], timeZone: string): string | undefined {
  for (const name of names) {
    const value = fields[name];
    const day = typeof value === "string" ? dayInTimeZone(value, timeZone) : undefined;
    if (day) return day;
  }
  return undefined;
}

/**
 * Maps one raw Azure DevOps work item to our WorkItem. Gives null for a type we deliberately don't sync, such as
 * test cases. Throws a plain message when it can't be read.
 */
export function mapWorkItem(raw: unknown, context: AdoMapContext): SyncedItem | null {
  const item = adoWorkItemSchema.parse(raw);
  const { fields } = item;
  const { mapping, meta, org, connection } = context;
  const id = adoId(connection, String(item.id));

  const typeName = fields["System.WorkItemType"];
  const kind = meta.kinds.get(typeName);
  if (!kind) return null;

  const status = meta.states.get(typeName)?.get(fields["System.State"]) ?? context.unlistedState;
  if (!status) {
    throw new UnknownStateError(`Azure DevOps state "${fields["System.State"]}" isn't listed for ${typeName}.`);
  }

  const project = fields["System.TeamProject"];
  const assigneeIdentity = fields["System.AssignedTo"];
  const assignee = assigneeIdentity ? personOf(assigneeIdentity) : undefined;
  const changedByIdentity = fields["System.ChangedBy"];
  const changedBy = changedByIdentity ? personOf(changedByIdentity) : undefined;
  const sprint = sprintOf(connection, fields["System.IterationPath"]);
  const priority = fields["Microsoft.VSTS.Common.Priority"];
  const rank = fields["Microsoft.VSTS.Common.StackRank"] ?? fields["Microsoft.VSTS.Common.BacklogPriority"];
  const points = mapping.storyPointsField.map((field) => (fields as Record<string, unknown>)[field]).find((value) => typeof value === "number");
  const remaining = fields["Microsoft.VSTS.Scheduling.RemainingWork"];
  const description = descriptionOf(item);
  const startDate = dayOf(fields, [mapping.startDateField], mapping.timeZone);
  const endDate = dayOf(fields, mapping.endDateFields, mapping.timeZone);
  const { relations, parentId } = relationsOf(item, connection);
  const own = ownFieldValues(connection, context.own, typeName, fields, adoFieldValue(item, connection));
  const estimate = {
    ...(typeof points === "number" ? { points } : {}),
    ...(typeof remaining === "number" ? { remainingHours: remaining } : {}),
  };

  const workItem = workItemSchema.parse({
    id,
    kind,
    title: fields["System.Title"],
    ...(description ? { description } : {}),
    status,
    ...(parentId ? { parentId } : {}),
    ...(assignee ? { assignee: personById(assignee.id, assignee.name) } : {}),
    ...(priority === 1 || priority === 2 || priority === 3 || priority === 4 ? { priority: priority satisfies Priority } : {}),
    ...(sprint ? { sprint: sprint.ref } : {}),
    ...(typeof rank === "number" ? { rank: rankString(rank) } : {}),
    ...(Object.keys(estimate).length > 0 ? { estimate } : {}),
    labels: (fields["System.Tags"] ?? "")
      .split(";")
      .map((tag) => tag.trim())
      .filter(Boolean),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(own ? { fields: own } : {}),
    createdAt: new Date(fields["System.CreatedDate"]).toISOString(),
    updatedAt: new Date(fields["System.ChangedDate"]).toISOString(),
    source: {
      system: "azure-devops",
      project,
      externalId: String(item.id),
      url: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_workitems/edit/${item.id}`,
      type: typeName,
      state: fields["System.State"],
      revision: String(item.rev),
    },
  });

  return {
    workItem,
    relations,
    raw,
    people: assignee ? [assignee] : [],
    sprints: sprint ? [sprint.sighting] : [],
    ...(changedBy ? { changedBy: { id: changedBy.id, name: changedBy.name } } : {}),
    // The relations are always read with the item, so these are all its files.
    attachments: attachmentsOf(item, id),
  };
}

// ---------------------------------------------------------------------------
// Discussion
// ---------------------------------------------------------------------------

/**
 * GET …/workItems/{id}/comments (api-version 7.1-preview.4, docs/notes/comments.md). The
 * reference names a comment's id `id`, its own examples `commentId`: either is taken.
 */
export const adoCommentListSchema = z.looseObject({
  comments: z.array(
    z.looseObject({
      id: z.number().nullish(),
      commentId: z.number().nullish(),
      text: z.string().nullish(),
      format: z.string().nullish(),
      createdBy: identitySchema.nullish(),
      createdDate: z.string(),
      modifiedDate: z.string().nullish(),
      isDeleted: z.boolean().nullish(),
    }),
  ),
  continuationToken: z.string().nullish(),
});

/** How many comments an item has, from its fields, or undefined when the response didn't say. */
export function adoCommentCount(raw: unknown): number | undefined {
  const count = (raw as { fields?: Record<string, unknown> } | null)?.fields?.["System.CommentCount"];
  return typeof count === "number" ? count : undefined;
}

/** One page of an item's comments as the domain has them, oldest first, without deleted ones. */
export function mapAdoComments(list: z.output<typeof adoCommentListSchema>, itemId: string): ItemComment[] {
  return list.comments.flatMap((comment): ItemComment[] => {
    const id = comment.id ?? comment.commentId;
    if (id === null || id === undefined || comment.isDeleted) return [];
    const author = comment.createdBy ? personOf(comment.createdBy) : undefined;
    const name = comment.createdBy?.displayName ?? author?.name;
    // A comment is Markdown or HTML, as it says; HTML when it doesn't.
    const body = markdownOf(comment.text, comment.format) ?? "";
    const modified = comment.modifiedDate && comment.modifiedDate !== comment.createdDate ? new Date(comment.modifiedDate).toISOString() : undefined;
    return [
      {
        id: `${itemId}/${id}`,
        itemId,
        ...(name ? { author: { name, ...(author ? { id: author.id } : {}) } } : {}),
        body,
        createdAt: new Date(comment.createdDate).toISOString(),
        ...(modified ? { updatedAt: modified } : {}),
      },
    ];
  });
}
