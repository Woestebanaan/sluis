/**
 * A project's own fields at the readers (PLAN.md M35, "The values"): whoever builds a reader hands
 * it a lookup of what the catalog last kept (`tool_fields`, read by the worker and the api, which
 * hold the database), and each map.ts turns an item's values by the field's kind. A reader
 * without the lookup reads no values, and its items have no `fields`.
 */
import { toolFieldKey, type ToolField, type ToolFieldValue } from "@planner/core";

/** A project's own fields, as the catalog last kept them: none when it hasn't read them yet. */
export type OwnFields = (project: string) => Promise<readonly ToolField[]>;

/** The same for any connection's project, by the connection's name, as the worker and the api hand it to the readers they build (readers.ts, the writers). */
export type ToolFieldsOf = (connection: string, project: string) => Promise<readonly ToolField[]>;

/** One connection's lookup, as its reader takes it. */
export const ownFieldsOf = (lookup: ToolFieldsOf | undefined, connection: { name: string }): { ownFields?: OwnFields } =>
  lookup ? { ownFields: (project) => lookup(connection.name, project) } : {};

/**
 * The values of one item's own fields, each under its key in the item's connection (core's
 * ids.ts): each field of its type with a value its kind takes. A
 * value of another shape, or an empty one, is left out. Undefined when the project's fields
 * weren't read yet, so a version stored then doesn't read as every field being emptied.
 */
export function ownFieldValues(
  connection: string,
  own: readonly ToolField[] | undefined,
  type: string,
  raw: Readonly<Record<string, unknown>>,
  valueOf: (field: ToolField, raw: unknown) => ToolFieldValue | undefined,
): Record<string, ToolFieldValue> | undefined {
  if (!own || own.length === 0) return undefined;
  const values: Record<string, ToolFieldValue> = {};
  for (const field of own) {
    if (field.type !== type) continue;
    const found = raw[field.id];
    const value = found === null || found === undefined ? undefined : valueOf(field, found);
    if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    values[toolFieldKey(field.source, connection, field.id)] = value;
  }
  return values;
}
