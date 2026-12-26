/** Turns Jira's issue responses into the domain model (PLAN.md section 8), with a project's own fields' values (M35). */
import {
  personById,
  isDay,
  normalizeRelation,
  SETTINGS_MAPPING,
  workItemSchema,
  type Kind,
  type PersonSighting,
  type Priority,
  type Relation,
  type RelationType,
  type SprintRef,
  type SprintSighting,
  type StatusCategory,
  type ItemAttachment,
  type ItemComment,
  type SyncedItem,
  type ToolField,
  type ToolFieldValue,
  toolId,
} from "@planner/core";
import { ownFieldValues } from "../own-fields";

/** The id of something of Jira's in a connection: an issue by its key, a sprint and a board by their number (core's ids.ts). */
export const jiraId = (connection: string, own: string): string => toolId("jira", connection, own);
import { sprintStateOf } from "../reader";
import { z } from "zod";
import type { JiraMapping } from "../config";
import { adfToMarkdown } from "./adf";

const statusSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  statusCategory: z.looseObject({ key: z.string() }),
});

const userSchema = z.looseObject({
  accountId: z.string(),
  displayName: z.string().nullish(),
  /** Null when the person's privacy settings hide it. */
  emailAddress: z.string().nullish(),
});

const linkSchema = z.looseObject({
  id: z.string(),
  type: z.looseObject({ name: z.string() }),
  inwardIssue: z.looseObject({ key: z.string() }).nullish(),
  outwardIssue: z.looseObject({ key: z.string() }).nullish(),
});

export const jiraIssueSchema = z.looseObject({
  id: z.string(),
  key: z.string(),
  fields: z.looseObject({
    summary: z.string(),
    description: z.unknown().optional(),
    status: statusSchema,
    issuetype: z.looseObject({
      name: z.string(),
      subtask: z.boolean().nullish(),
      hierarchyLevel: z.number().nullish(),
    }),
    project: z.looseObject({ key: z.string() }),
    parent: z.looseObject({ key: z.string() }).nullish(),
    assignee: userSchema.nullish(),
    priority: z.looseObject({ name: z.string() }).nullish(),
    labels: z.array(z.string()).nullish(),
    created: z.string(),
    updated: z.string(),
    issuelinks: z.array(linkSchema).nullish(),
    /** Remaining estimate in seconds. */
    timeestimate: z.number().nullish(),
    comment: z.lazy(() => jiraCommentPageSchema).nullish(),
    attachment: z.lazy(() => z.array(jiraAttachmentSchema)).nullish(),
  }),
});

/**
 * An attached file, as the issue's `attachment` field and POST …/issue/{key}/attachments give it
 * (docs/notes/attachments.md). `content` opens the file for someone signed in to Jira.
 */
export const jiraAttachmentSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).transform(String),
  filename: z.string(),
  author: userSchema.nullish(),
  created: z.string().nullish(),
  size: z.number().nullish(),
  mimeType: z.string().nullish(),
  content: z.string(),
});

/** Files as the domain has them, oldest first. */
function mapJiraAttachments(files: readonly z.output<typeof jiraAttachmentSchema>[], itemId: string): ItemAttachment[] {
  return files
    .map((file): ItemAttachment => {
      const author = file.author ? personOf(file.author) : undefined;
      return {
        id: `${itemId}/${file.id}`,
        itemId,
        name: file.filename,
        ...(typeof file.size === "number" && file.size >= 0 ? { size: Math.round(file.size) } : {}),
        ...(file.mimeType ? { mimeType: file.mimeType } : {}),
        url: file.content,
        ...(author ? { author: { id: author.id, name: author.name } } : {}),
        ...(file.created ? { createdAt: jiraTimestamp(file.created) } : {}),
      };
    })
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
}

const jiraCommentSchema = z.looseObject({
  id: z.string(),
  author: userSchema.nullish(),
  body: z.unknown().optional(),
  created: z.string(),
  updated: z.string().nullish(),
});

/** A page of an issue's comments: the issue's `comment` field, or GET …/issue/{key}/comment. */
export const jiraCommentPageSchema = z.looseObject({
  comments: z.array(jiraCommentSchema),
  startAt: z.number().nullish(),
  maxResults: z.number().nullish(),
  total: z.number().nullish(),
});

/** Comments as the domain has them, oldest first. */
export function mapJiraComments(comments: z.output<typeof jiraCommentSchema>[], itemId: string): ItemComment[] {
  return comments.map((comment): ItemComment => {
    const author = comment.author ? personOf(comment.author) : undefined;
    const created = jiraTimestamp(comment.created);
    const updated = comment.updated ? jiraTimestamp(comment.updated) : undefined;
    return {
      id: `${itemId}/${comment.id}`,
      itemId,
      ...(author ? { author: { id: author.id, name: author.name } } : {}),
      body: adfToMarkdown(comment.body) ?? "",
      createdAt: created,
      ...(updated && updated !== created ? { updatedAt: updated } : {}),
    };
  });
}

/** Whether an issue's `comment` field holds fewer comments than it has, so the rest has to be read. */
export function jiraCommentsIncomplete(raw: unknown): boolean {
  const page = jiraIssueSchema.safeParse(raw);
  const comment = page.success ? page.data.fields.comment : undefined;
  return Boolean(comment && typeof comment.total === "number" && comment.total > comment.comments.length);
}

const sprintFieldSchema = z.array(
  z.looseObject({
    id: z.number(),
    name: z.string(),
    state: z.string().nullish(),
    startDate: z.string().nullish(),
    endDate: z.string().nullish(),
  }),
);

/** The fields an item is read with. Everything mapped below needs to be listed here. */
export function jiraFieldList(mapping: JiraMapping): string[] {
  return [
    "summary",
    "description",
    "status",
    "issuetype",
    "project",
    "parent",
    "assignee",
    "priority",
    "labels",
    "created",
    "updated",
    "issuelinks",
    "timeestimate",
    // The discussion comes along with the issue (docs/notes/comments.md).
    "comment",
    // And its files (docs/notes/attachments.md).
    "attachment",
    mapping.storyPointsField,
    mapping.sprintField,
    mapping.rankField,
    // Planning dates (PLAN.md M20): the due date is Jira's own, the start a custom field.
    "duedate",
    ...(mapping.startDateField ? [mapping.startDateField] : []),
  ];
}

const LINK_TYPES: Record<string, RelationType> = {
  Blocks: "blocks",
  Duplicate: "duplicates",
  Relates: "relates",
  Cloners: "clones",
};

const STATUS_CATEGORIES: Record<string, StatusCategory> = {
  new: "todo",
  indeterminate: "in_progress",
  done: "done",
};

/** The default scheme, plus names older sites still use. The mapping can add to these. */
const PRIORITIES: Record<string, Priority> = {
  Highest: 1,
  Blocker: 1,
  Critical: 1,
  High: 2,
  Major: 2,
  Medium: 3,
  Low: 4,
  Lowest: 4,
  Minor: 4,
  Trivial: 4,
};

/** Jira writes "+0100"; ISO 8601 as our schema reads it wants "+01:00". Converts to UTC either way. */
export function jiraTimestamp(value: string): string {
  const iso = value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const time = Date.parse(iso);
  if (Number.isNaN(time)) throw new Error(`"${value}" isn't a date`);
  return new Date(time).toISOString();
}

export function statusCategoryOf(key: string): StatusCategory {
  return STATUS_CATEGORIES[key] ?? "todo";
}

export function kindOf(type: { name: string; subtask?: boolean | null; hierarchyLevel?: number | null }, mapping: JiraMapping): Kind {
  const override = mapping.kinds[type.name];
  if (override) return override;
  if (type.subtask || type.hierarchyLevel === -1) return "task";
  // Premium sites can add levels above epic. Our model has nothing higher, so they read as epics.
  if ((type.hierarchyLevel ?? 0) >= 1) return "epic";
  return "story";
}

/** A user as Jira sends one anywhere, such as /myself, as the person the sync stores: the same id an assignee gets. */
export function jiraPerson(raw: unknown): PersonSighting {
  return personOf(userSchema.parse(raw));
}

function personOf(user: z.output<typeof userSchema>): PersonSighting {
  const email = user.emailAddress?.trim().toLowerCase();
  return {
    id: email || `jira-account:${user.accountId}`,
    name: user.displayName ?? user.accountId,
    jiraAccountId: user.accountId,
  };
}

/** An issue can be in several sprints: the active one wins, then the next planned, then the latest finished. */
function pickSprint(sprints: z.output<typeof sprintFieldSchema>) {
  const byState = (state: string) => sprints.filter((sprint) => sprint.state?.toLowerCase() === state);
  return byState("active")[0] ?? byState("future")[0] ?? byState("closed").at(-1) ?? sprints.at(-1);
}

export function sprintSighting(sprint: z.output<typeof sprintFieldSchema>[number], connection: string): SprintSighting {
  return {
    id: jiraId(connection, String(sprint.id)),
    source: "jira",
    name: sprint.name,
    ...(sprint.startDate ? { start: jiraTimestamp(sprint.startDate) } : {}),
    ...(sprint.endDate ? { end: jiraTimestamp(sprint.endDate) } : {}),
    ...sprintStateOf(sprint.state),
  };
}

/**
 * The linked issue sits on the side the verb points at. Jira's docs: label an
 * `outwardIssue` with the type's outward text, so on A, `outwardIssue: B` with
 * "Blocks" reads "A blocks B". Types we don't model become `relates`.
 */
function mapLink(key: string, link: z.output<typeof linkSchema>, connection: string): Relation | undefined {
  const type = LINK_TYPES[link.type.name] ?? "relates";
  const self = jiraId(connection, key);
  // A link is between two issues of one site, so the other end is of this connection too.
  const ends = link.outwardIssue
    ? { from: self, to: jiraId(connection, link.outwardIssue.key) }
    : link.inwardIssue
      ? { from: jiraId(connection, link.inwardIssue.key), to: self }
      : undefined;
  if (!ends) return undefined;
  return normalizeRelation({
    ...ends,
    type,
    source: { system: "jira", rawType: link.type.name, linkId: link.id },
  });
}

export interface JiraMapContext {
  /** The connection the issue is read from, by its name: it's in the ids (core's ids.ts). */
  connection: string;
  /** Where people open issues: https://example.atlassian.net, also when API calls go through the gateway. */
  siteUrl: string;
  mapping: JiraMapping;
  /** The project's own fields, as the catalog last kept them (own-fields.ts). Without them an issue has no `fields`. */
  own?: readonly ToolField[];
}

const choiceSchema = z.looseObject({ id: z.union([z.string(), z.number()]), value: z.string().nullish(), name: z.string().nullish() });
const cascadeSchema = z.looseObject({ value: z.string(), child: z.looseObject({ value: z.string() }).nullish() });

/** An option by its `value`, a version or a component by its `name`. */
function choiceOf(raw: unknown): { id: string; name: string } | undefined {
  const parsed = choiceSchema.safeParse(raw);
  const name = parsed.success ? (parsed.data.value ?? parsed.data.name) : undefined;
  return parsed.success && name ? { id: String(parsed.data.id), name } : undefined;
}

function personChoiceOf(raw: unknown): { id: string; name: string } | undefined {
  const parsed = userSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const person = personOf(parsed.data);
  return { id: person.id, name: person.name };
}

const listOf = <T>(raw: unknown, one: (value: unknown) => T | undefined): T[] | undefined => (Array.isArray(raw) ? raw.flatMap((value) => one(value) ?? []) : undefined);

/** One of an issue's own fields' value, by the field's kind; undefined for a value of another shape. */
const jiraFieldValue = (connection: string) => (field: ToolField, raw: unknown): ToolFieldValue | undefined => {
  switch (field.fieldType) {
    case "text":
      return typeof raw === "string" ? raw : undefined;
    case "longText":
      return typeof raw === "string" ? raw : adfToMarkdown(raw);
    case "number":
      return typeof raw === "number" ? raw : undefined;
    case "date":
      return typeof raw === "string" && isDay(raw.slice(0, 10)) ? raw.slice(0, 10) : undefined;
    case "dateTime":
      return typeof raw === "string" && !Number.isNaN(Date.parse(raw.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))) ? jiraTimestamp(raw) : undefined;
    case "yesNo":
      return typeof raw === "boolean" ? raw : undefined;
    case "oneOf":
      return choiceOf(raw);
    case "severalOf":
      return listOf(raw, choiceOf);
    case "person":
      return personChoiceOf(raw);
    case "people":
      return listOf(raw, personChoiceOf);
    case "item": {
      const parsed = z.looseObject({ key: z.string() }).safeParse(raw);
      return parsed.success ? jiraId(connection, parsed.data.key) : undefined;
    }
    case "tags":
      return listOf(raw, (value) => (typeof value === "string" ? value : undefined));
    case "other": {
      // A cascading select as "Europe › Netherlands", anything else that's plain as it is.
      const cascade = cascadeSchema.safeParse(raw);
      if (cascade.success) return cascade.data.child ? `${cascade.data.value} › ${cascade.data.child.value}` : cascade.data.value;
      return typeof raw === "string" || typeof raw === "number" ? String(raw) : choiceOf(raw)?.name;
    }
  }
}

/** Maps one raw issue. Throws a plain message when it can't be read, naming the field but not its value. */
export function mapIssue(raw: unknown, context: JiraMapContext): SyncedItem {
  const issue = jiraIssueSchema.parse(raw);
  const { fields } = issue;
  const { mapping, siteUrl, connection } = context;
  const id = jiraId(connection, issue.key);
  const extra = fields as Record<string, unknown>;

  const assignee = fields.assignee ? personOf(fields.assignee) : undefined;

  let sprint: SprintRef | undefined;
  const sprints: SprintSighting[] = [];
  const sprintValue = extra[mapping.sprintField];
  if (sprintValue !== undefined && sprintValue !== null) {
    const parsed = sprintFieldSchema.safeParse(sprintValue);
    if (!parsed.success) {
      throw new Error(`Field ${mapping.sprintField} doesn't hold sprints. Pick Jira's sprint field on ${SETTINGS_MAPPING}.`);
    }
    sprints.push(...parsed.data.map((one) => sprintSighting(one, connection)));
    const picked = pickSprint(parsed.data);
    if (picked) sprint = { id: jiraId(connection, String(picked.id)), name: picked.name };
  }

  const points = extra[mapping.storyPointsField];
  const rank = extra[mapping.rankField];
  const priorities = { ...PRIORITIES, ...mapping.priorities };
  const priority = fields.priority ? priorities[fields.priority.name] : undefined;
  const description = adfToMarkdown(fields.description);
  const estimate = {
    ...(typeof points === "number" ? { points } : {}),
    ...(typeof fields.timeestimate === "number" ? { remainingHours: fields.timeestimate / 3600 } : {}),
  };
  const updatedAt = jiraTimestamp(fields.updated);
  // Jira keeps these as plain days. A date-time field named by mistake still gives its day as written.
  const dayOf = (value: unknown) => (typeof value === "string" && isDay(value.slice(0, 10)) ? value.slice(0, 10) : undefined);
  const startDate = mapping.startDateField ? dayOf(extra[mapping.startDateField]) : undefined;
  const endDate = dayOf(extra.duedate);
  const own = ownFieldValues(connection, context.own, fields.issuetype.name, extra, jiraFieldValue(connection));

  const workItem = workItemSchema.parse({
    id,
    kind: kindOf(fields.issuetype, mapping),
    title: fields.summary,
    ...(description ? { description } : {}),
    status: statusCategoryOf(fields.status.statusCategory.key),
    ...(fields.parent ? { parentId: jiraId(connection, fields.parent.key) } : {}),
    ...(assignee ? { assignee: personById(assignee.id, assignee.name) } : {}),
    ...(priority ? { priority } : {}),
    ...(sprint ? { sprint } : {}),
    ...(typeof rank === "string" && rank ? { rank } : {}),
    ...(Object.keys(estimate).length > 0 ? { estimate } : {}),
    labels: fields.labels ?? [],
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(own ? { fields: own } : {}),
    createdAt: jiraTimestamp(fields.created),
    updatedAt,
    source: {
      system: "jira",
      project: fields.project.key,
      externalId: issue.key,
      url: `${siteUrl.replace(/\/+$/, "")}/browse/${issue.key}`,
      type: fields.issuetype.name,
      state: fields.status.name,
      revision: updatedAt,
    },
  });

  return {
    workItem,
    relations: (fields.issuelinks ?? []).flatMap((link) => mapLink(issue.key, link, connection) ?? []),
    raw,
    people: assignee ? [assignee] : [],
    sprints,
    // Only when the read asked for it: otherwise the stored discussion stays.
    ...(fields.comment ? { comments: mapJiraComments(fields.comment.comments, id) } : {}),
    // The same for its files: an issue read without the field keeps the stored ones.
    ...(fields.attachment ? { attachments: mapJiraAttachments(fields.attachment, id) } : {}),
  };
}
