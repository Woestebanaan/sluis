/**
 * A Jira project's own fields for the catalog (PLAN.md M35, "The catalog"): each issue type's
 * create screen, from `GET /rest/api/3/issue/createmeta/{project}/issuetypes/{id}`, turned into
 * core's ToolField. sluis's twelve and what it keeps elsewhere (links, comments, files, rank, the
 * estimate) stay out: they're what `jiraFieldList` reads. The calls, what they need and what they
 * can't see: docs/notes/tool-fields.md.
 */
import type { ToolField, ToolFieldOption, ToolFieldType } from "@planner/core";
import { z } from "zod";
import type { JiraMapping } from "../config";
import { jiraFieldList } from "./map";

/** A page of the types a project's issues can be created as. The spec names the list either way. */
export const createMetaTypesSchema = z.looseObject({
  issueTypes: z.array(z.looseObject({ id: z.string(), name: z.string() })).nullish(),
  createMetaIssueType: z.array(z.looseObject({ id: z.string(), name: z.string() })).nullish(),
  startAt: z.number().nullish(),
  total: z.number().nullish(),
});

const allowedValueSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).nullish(),
  value: z.string().nullish(),
  name: z.string().nullish(),
});

const createMetaFieldSchema = z.looseObject({
  fieldId: z.string().nullish(),
  key: z.string().nullish(),
  name: z.string(),
  required: z.boolean().nullish(),
  schema: z
    .looseObject({ type: z.string().nullish(), items: z.string().nullish(), custom: z.string().nullish(), system: z.string().nullish() })
    .nullish(),
  allowedValues: z.array(z.unknown()).nullish(),
  operations: z.array(z.string()).nullish(),
});
export type JiraCreateMetaField = z.infer<typeof createMetaFieldSchema>;

/** A page of one type's create screen. The spec names the list `fields`, and `results` too. */
export const createMetaFieldsSchema = z.looseObject({
  fields: z.array(createMetaFieldSchema).nullish(),
  results: z.array(createMetaFieldSchema).nullish(),
  startAt: z.number().nullish(),
  total: z.number().nullish(),
});

/** Shown on the create screen, kept elsewhere by sluis or by Jira itself: not a field of the dictionary. */
const KEPT_ELSEWHERE = new Set(["timetracking", "worklog", "issuelinks", "attachment", "comment", "project", "issuetype", "subtasks"]);

const CUSTOM = "com.atlassian.jira.plugin.system.customfieldtypes:";
/** Jira's own custom field types, by what they hold. A custom type not listed goes by its `schema.type`. */
const CUSTOM_TYPES: Record<string, ToolFieldType> = {
  [`${CUSTOM}textfield`]: "text",
  [`${CUSTOM}url`]: "text",
  [`${CUSTOM}textarea`]: "longText",
  [`${CUSTOM}float`]: "number",
  [`${CUSTOM}datepicker`]: "date",
  [`${CUSTOM}datetime`]: "dateTime",
  [`${CUSTOM}select`]: "oneOf",
  [`${CUSTOM}radiobuttons`]: "oneOf",
  [`${CUSTOM}multiselect`]: "severalOf",
  [`${CUSTOM}multicheckboxes`]: "severalOf",
  [`${CUSTOM}userpicker`]: "person",
  [`${CUSTOM}multiuserpicker`]: "people",
  [`${CUSTOM}labels`]: "tags",
  [`${CUSTOM}cascadingselect`]: "other",
};

/** Jira's own fields that hold more than their `schema.type` says: in API 3 these are documents, like the description. */
const SYSTEM_TYPES: Record<string, ToolFieldType> = { environment: "longText" };

/** What a field holds by its `schema`: the custom type or Jira's own field first, then the type and what an array holds. */
function jiraFieldType(schema: JiraCreateMetaField["schema"]): ToolFieldType {
  const known = (schema?.custom ? CUSTOM_TYPES[schema.custom] : undefined) ?? (schema?.system ? SYSTEM_TYPES[schema.system] : undefined);
  if (known) return known;
  const type = schema?.type ?? "";
  if (type === "array") {
    switch (schema?.items) {
      case "string":
        return "tags";
      case "user":
        return "people";
      case "option":
      case "version":
      case "component":
        return "severalOf";
      default:
        return "other";
    }
  }
  switch (type) {
    case "string":
      return "text";
    case "number":
      return "number";
    case "date":
      return "date";
    case "datetime":
      return "dateTime";
    case "user":
      return "person";
    case "option":
    case "priority":
    case "resolution":
    case "securitylevel":
    case "version":
    case "component":
      return "oneOf";
    case "issuelink":
      return "item";
    default:
      return "other";
  }
}

/** An allowed value as an option: an option has a `value`, a version or a component a `name`. */
function optionOf(raw: unknown): ToolFieldOption | null {
  const parsed = allowedValueSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { id, value, name } = parsed.data;
  const shown = value ?? name;
  return id === null || id === undefined || !shown ? null : { id: String(id), name: shown };
}

/**
 * One field of a type's create screen as a tool field, or null for one of sluis's twelve or one
 * it keeps elsewhere. It may be drafted when the screen offers `set` on it and sluis has a form
 * for its kind.
 */
export function jiraToolField(meta: JiraCreateMetaField, where: { project: string; type: string }, mapping: JiraMapping): ToolField | null {
  const id = meta.fieldId ?? meta.key;
  if (!id || KEPT_ELSEWHERE.has(id) || jiraFieldList(mapping).includes(id)) return null;
  const fieldType = jiraFieldType(meta.schema);
  const options = meta.allowedValues ? meta.allowedValues.flatMap((value) => optionOf(value) ?? []) : [];
  return {
    source: "jira",
    project: where.project,
    type: where.type,
    id,
    name: meta.name,
    fieldType,
    toolType: [meta.schema?.type ?? "unknown", meta.schema?.items, meta.schema?.custom?.replace(CUSTOM, "")].filter(Boolean).join(" "),
    options: options.length > 0 ? options : null,
    writable: fieldType !== "other" && (meta.operations ?? []).includes("set"),
    required: meta.required ?? false,
  };
}
