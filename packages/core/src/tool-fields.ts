/**
 * A tool's own fields (PLAN.md M35, "The catalog"): the fields a project has in Jira or Azure
 * DevOps beyond sluis's twelve, as each reader's readCatalog() lists them and the table
 * tool_fields keeps them, per tool, project and work item type. sluis's twelve stay out: the
 * mapping fills those, and a tool's field that fills one isn't kept a second time (choice 1).
 *
 * A field is known by its tool's own id, not its name (choice 2), so a rename keeps what hangs on
 * it: `customfield_10001` in Jira, `Custom.Team` in Azure DevOps. The same name in two tools is
 * two fields, each said with its tool (choice 3). Which calls give them: docs/notes/tool-fields.md.
 */
import { toolId } from "./ids";
import type { Source, ToolFieldValue } from "./schemas";

/**
 * What kind of value a field holds, as sluis reads it, whatever the tool calls it: a field's
 * agent goes by it (text and long text write; one of a list, a person and a work item choose;
 * several of a list, a number, a day and tags set), and so will the details' control. `other`
 * is a field sluis has no form for (a cascading select, an area path): shown as text, and not
 * changed from here.
 */
export type ToolFieldType = "text" | "longText" | "number" | "date" | "dateTime" | "yesNo" | "oneOf" | "severalOf" | "person" | "people" | "item" | "tags" | "other";

/** A value a field offers, by the tool's id for it and the name it shows. */
export interface ToolFieldOption {
  id: string;
  name: string;
}

export interface ToolField {
  source: Source;
  project: string;
  /** The work item type it's a field of, by the tool's own name: "Story", "User Story". */
  type: string;
  /** The tool's own id: `customfield_10001`, `components`, `Custom.Team`. */
  id: string;
  /** Its name in the tool, as the tool shows it. */
  name: string;
  fieldType: ToolFieldType;
  /** What the tool calls its type, as it says it ("option select", "picklistString"), for a check and a reader of the table. */
  toolType: string;
  /** The values it offers, in the tool's order; null when the tool gives none (free text, a number, a person). */
  options: ToolFieldOption[] | null;
  /** Whether sluis may draft a value for it: Jira's create screen offers `set` on it, Azure DevOps doesn't call it read only. */
  writable: boolean;
  /** Whether the tool asks for it on every item of the type. */
  required: boolean;
}

/**
 * A tool's field as the dictionary and an item's `fields` know it, by its tool, its connection
 * and its own id: `jira:work/customfield_10050`, `ado:azureDevOps/Custom.Team`. The same
 * number is another field on another site (ids.ts).
 */
export function toolFieldKey(source: Source, connection: string, id: string): string {
  return toolId(source, connection, id);
}

/** A value in words: a choice by its name, several by theirs, yes or no. */
export function toolFieldValueText(value: ToolFieldValue): string {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map((one) => (typeof one === "string" ? one : one.name)).join(", ");
  return typeof value === "object" ? value.name : String(value);
}

/** The fields of one project, read whole: they replace what was kept for it. A project that couldn't be read isn't in the catalog's list, and keeps what it had. */
export interface ProjectToolFields {
  source: Source;
  project: string;
  fields: ToolField[];
}
