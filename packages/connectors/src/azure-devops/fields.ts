/**
 * An Azure DevOps project's own fields for the catalog (PLAN.md M35, "The catalog"): each work
 * item type's fields with their allowed values, from
 * `GET {project}/_apis/wit/workitemtypes/{type}/fields?$expand=allowedValues`, joined by
 * reference name with the organization's field list (`GET _apis/wit/fields`), which alone says
 * a field's type and whether it's read only. sluis's twelve, what it reads for itself
 * (`ADO_READ_FIELDS`) and the bookkeeping Azure DevOps keeps on every item stay out. The calls:
 * docs/notes/tool-fields.md.
 */
import type { ToolField, ToolFieldType } from "@planner/core";
import { z } from "zod";
import type { AdoMapping } from "../config";
import { ADO_READ_FIELDS } from "./map";

/** The organization's fields, each with its type. */
export const orgFieldsSchema = z.looseObject({
  value: z.array(
    z.looseObject({
      referenceName: z.string(),
      name: z.string(),
      type: z.string().nullish(),
      readOnly: z.boolean().nullish(),
      isIdentity: z.boolean().nullish(),
      isPicklistSuggested: z.boolean().nullish(),
    }),
  ),
});
export type AdoOrgField = z.infer<typeof orgFieldsSchema>["value"][number];

/** One type's fields by reference name alone: which estimate field it has, and where its description goes. */
export const typeFieldsSchema = z.looseObject({ value: z.array(z.looseObject({ referenceName: z.string() })) });

/** One type's fields, with the values each allows. An identity field's values are people, not strings. */
export const typeFieldsWithValuesSchema = z.looseObject({
  value: z.array(
    z.looseObject({
      referenceName: z.string(),
      name: z.string(),
      alwaysRequired: z.boolean().nullish(),
      allowedValues: z.array(z.unknown()).nullish(),
    }),
  ),
});
type AdoTypeField = z.infer<typeof typeFieldsWithValuesSchema>["value"][number];

/** Kept on every item by Azure DevOps itself, or by sluis elsewhere (links, the board, the rank, the discussion): not a field of the dictionary. */
const KEPT_ELSEWHERE = new Set([
  "System.Id",
  "System.Rev",
  "System.History",
  "System.Watermark",
  "System.AuthorizedAs",
  "System.AuthorizedDate",
  "System.RevisedDate",
  "System.NodeName",
  "System.AreaId",
  "System.IterationId",
  "System.PersonId",
  "System.BoardColumn",
  "System.BoardColumnDone",
  "System.BoardLane",
  "System.CommentCount",
  "System.AttachedFileCount",
  "System.ExternalLinkCount",
  "System.HyperLinkCount",
  "System.RelatedLinkCount",
  "System.RemoteLinkCount",
]);

/** Also out: a board's own column fields, the area's and iteration's levels, and the types that hold nothing to show. */
const keptElsewhere = (field: string, type: string | null | undefined) =>
  KEPT_ELSEWHERE.has(field) || field.startsWith("WEF_") || /^System\.(Area|Iteration)Level\d+$/.test(field) || type === "history" || type === "guid";

/** What a field holds by its type in the organization's list. A suggested picklist takes other values too, so it's text or a number with suggestions. */
function adoFieldType(field: Pick<AdoOrgField, "type" | "isIdentity" | "isPicklistSuggested">): ToolFieldType {
  if (field.isIdentity) return "person";
  if (field.isPicklistSuggested) return field.type === "picklistString" ? "text" : "number";
  switch (field.type) {
    case "string":
      return "text";
    case "plainText":
    case "html":
      return "longText";
    case "integer":
    case "double":
      return "number";
    case "dateTime":
      return "dateTime";
    case "boolean":
      return "yesNo";
    case "identity":
      return "person";
    case "picklistString":
    case "picklistInteger":
    case "picklistDouble":
      return "oneOf";
    default:
      return "other";
  }
}

/**
 * One of a type's fields as a tool field, or null for one sluis keeps itself. A field with
 * allowed values is one of them (Azure DevOps' State, a picklist, a string field with a list);
 * an identity field's allowed values are people, so it has none.
 */
export function adoToolField(field: AdoTypeField, org: AdoOrgField | undefined, where: { project: string; type: string }, mapping: AdoMapping): ToolField | null {
  const id = field.referenceName;
  const ours = new Set([...ADO_READ_FIELDS, ...mapping.storyPointsField, mapping.startDateField, ...mapping.endDateFields]);
  if (ours.has(id) || keptElsewhere(id, org?.type)) return null;
  const values = (field.allowedValues ?? []).flatMap((value) => (typeof value === "string" || typeof value === "number" ? [String(value)] : []));
  const typed = adoFieldType(org ?? {});
  // A text or number field with a list is a choice of it (Reason, Severity); a suggested picklist takes others too, so it stays as it is.
  const fieldType = values.length > 0 && (typed === "text" || typed === "number") && !org?.isPicklistSuggested ? "oneOf" : typed;
  return {
    source: "azure-devops",
    project: where.project,
    type: where.type,
    id,
    name: field.name,
    fieldType,
    toolType: org?.type ?? "unknown",
    options: values.length > 0 && typed !== "person" ? values.map((value) => ({ id: value, name: value })) : null,
    writable: fieldType !== "other" && org !== undefined && !org.readOnly,
    required: field.alwaysRequired ?? false,
  };
}
