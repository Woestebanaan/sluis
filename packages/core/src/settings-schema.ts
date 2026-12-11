/**
 * settings.json's JSON Schema, made from the list of settings (PLAN.md milestone 28), so an
 * editor completes ids and values, shows what each setting does and underlines what's wrong.
 * sluis writes it beside the file as settings.schema.json; docs/settings.schema.json is the same,
 * held to the list by this file's test.
 *
 * Draft-07, which every editor's JSON support reads. A few words in it are VS Code's own and
 * ignored elsewhere: `allowComments` and `allowTrailingCommas` (the file is JSON with comments),
 * `enumDescriptions` (what each value of a choice means) and `deprecationMessage`.
 *
 * A check written in code (a time zone that exists, say) has no place in a schema, so the schema
 * allows a little more than sluis takes; what sluis says when it reads the file is what counts.
 */
import { z } from "zod";
import type { Setting, SettingList } from "./settings-list";

const DRAFT = "http://json-schema.org/draft-07/schema#";

/** One setting's value: its check as a schema, with its default when it has one. */
function valueSchema(setting: Setting): Record<string, unknown> {
  // "input": what may be written in the file, before it's tidied. A part with no JSON Schema of its own allows anything.
  const { $schema: _draft, ...shape } = z.toJSONSchema(setting.schema, { target: "draft-07", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return shape;
}

export function settingsJsonSchema(list: SettingList): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    $schema: { type: "string", description: "Where this file's schema is, so an editor can complete and check it. sluis writes ./settings.schema.json beside the file." },
  };
  for (const [id, setting] of Object.entries(list)) {
    const shape = valueSchema(setting);
    const choices = setting.choices;
    properties[id] = {
      title: setting.title,
      description: setting.description,
      ...shape,
      ...(setting.examples ? { examples: setting.examples } : {}),
      ...(choices && Array.isArray(shape.enum) ? { enumDescriptions: shape.enum.map((value) => choices[String(value)] ?? "") } : {}),
    };
    for (const old of setting.was ?? []) {
      const renamed = `This is called ${id} now. sluis still reads it; give it its new name.`;
      properties[old] = { description: renamed, ...shape, deprecated: true, deprecationMessage: renamed };
    }
  }
  return {
    $schema: DRAFT,
    title: "sluis settings",
    description:
      "What sluis reads, asks and does on its own, except its tokens and keys: those are saved in the app and are never in this file. Only what differs from the defaults needs a line. A line sluis can't use is said on its Settings page, and the rest of the file still counts.",
    type: "object",
    allowComments: true,
    allowTrailingCommas: true,
    properties,
    additionalProperties: false,
  };
}
