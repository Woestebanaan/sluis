/**
 * settings.jsonc's JSON Schema, made from the list of settings (PLAN.md milestone 28), so an
 * editor completes ids and values, shows what each setting does and underlines what's wrong.
 * sluis writes it beside the file as settings.schema.json; docs/settings.schema.json is the same,
 * held to the list by this file's test.
 *
 * Draft-07, which every editor's JSON support reads. A few words in it are VS Code's own and
 * ignored elsewhere: `allowComments` and `allowTrailingCommas` (the file is JSON with comments),
 * `enumDescriptions` (what each value of a choice means), `deprecationMessage`, and
 * `patternErrorMessage` and `defaultSnippets`, for a setting that names a secret: what to write
 * there in place of a token, and `${secret:name}` offered with the cursor on the name.
 *
 * A text with a pattern of its own (an address, a time) also takes one that names a variable,
 * `${variable:name}` (variables.ts), which is filled in before sluis checks it.
 *
 * A check written in code (a time zone that exists, say) has no place in a schema, so the schema
 * allows a little more than sluis takes; what sluis says when it reads the file is what counts.
 *
 * A connection's setting is a property inside the list of connections, where the file has it
 * (settings-file-shape.ts; M40, choice 3). Under its id as a line of its own it's still taken,
 * and marked as one to move there.
 */
import { z } from "zod";
import { SOURCE_LABELS } from "./board";
import { connectionSettingsOf, mappingSettingsOf, OWN_CONNECTIONS, SETTINGS_TO_START } from "./connection-settings";
import { settingFilePath, settingFilePlaceWords } from "./settings-file-shape";
import type { Setting, SettingList } from "./settings-list";

const DRAFT = "http://json-schema.org/draft-07/schema#";

/**
 * What an editor offers where a secret's name belongs: "${secret:name}" with the cursor on the
 * name. The body is a snippet: `^` has it put in as written, quotes and all, and `\$` is a `$`
 * that isn't a snippet's own (docs/notes/settings-json-schema.md).
 */
const SECRET_SNIPPET = { label: "${secret:name}", description: "A secret from Settings, under Secrets, by its name.", body: '^"\\${secret:${1:name}}"' };

/** What an editor says under a token typed where a secret's name belongs. */
const SECRET_ONLY = "Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file.";

/** A setting's pattern, or a text that names a variable. */
const orVariable = (pattern: string): string => `(?:${pattern})|\\$\\{variable:[A-Za-z0-9]`;

/** One setting's value: its check as a schema, with its default when it has one. */
function valueSchema(setting: Setting): Record<string, unknown> {
  // "input": what may be written in the file, before it's tidied. A part with no JSON Schema of its own allows anything.
  const { $schema: _draft, ...shape } = z.toJSONSchema(setting.schema, { target: "draft-07", io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return !setting.secret && typeof shape.pattern === "string" ? { ...shape, pattern: orVariable(shape.pattern) } : shape;
}

interface ObjectSchema {
  type: "object";
  properties: Record<string, unknown>;
  additionalProperties: false;
}

/** The list of connections: each connection by its name, with its settings inside and its mapping's under "mapping". */
const listSchema = (): ObjectSchema & { title: string; description: string } => ({
  title: "Connections",
  description:
    "The places sluis reads and changes, each under its name. Inside a connection are its own settings, and under \"mapping\" what sluis guessed wrong in that tool. A token is never written here: a connection names a secret, as ${secret:name}.",
  type: "object",
  properties: {},
  additionalProperties: false,
});

/**
 * `anyOther`: the settings of one connection each, under any name: what an object of the file
 * that holds lines (the list of connections) takes under a name the list doesn't have, so a
 * connection under a name of my own is checked as one of its tool.
 */
export function settingsJsonSchema(list: SettingList, anyOther: readonly SettingList[] = []): Record<string, unknown> {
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
      ...(setting.secret ? { patternErrorMessage: SECRET_ONLY, defaultSnippets: [SECRET_SNIPPET] } : {}),
    };
    for (const old of setting.was ?? []) {
      const renamed = `This is called ${id} now. sluis still reads it; Rename them, at the top of Settings, gives it its new name.`;
      properties[old] = { description: renamed, ...shape, deprecated: true, deprecationMessage: renamed };
    }
    // A connection's setting is written inside the list of connections; as a line of its own it's the earlier way.
    const [root, ...inside] = settingFilePath(id);
    if (root === undefined || inside.length === 0) continue;
    const own = properties[id];
    const moved = `This is written inside ${JSON.stringify(root)} now: ${settingFilePlaceWords(id)}. sluis still reads it here; Rename them, at the top of Settings, moves it there.`;
    properties[id] = { description: moved, ...shape, deprecated: true, deprecationMessage: moved };
    let holder = (properties[root] ??= listSchema()) as ObjectSchema;
    for (const key of inside.slice(0, -1)) holder = (holder.properties[key] ??= { type: "object", properties: {}, additionalProperties: false }) as ObjectSchema;
    holder.properties[inside.at(-1) ?? ""] = own;
  }
  // What a holder takes under another name: one of these, each said apart by a line it has to have.
  const others = new Map<string, unknown[]>();
  for (const one of anyOther) {
    for (const [root, held] of Object.entries(settingsJsonSchema(one).properties as Record<string, { properties?: Record<string, ObjectSchema> }>)) {
      const [shape] = Object.values(held.properties ?? {});
      const told = Object.entries(shape?.properties ?? {}).filter(([, line]) => Object.hasOwn(line as object, "const")).map(([name]) => name);
      if (shape && told.length > 0) others.set(root, [...(others.get(root) ?? []), { ...shape, required: told }]);
    }
  }
  for (const [root, shapes] of others) if (properties[root]) (properties[root] as { additionalProperties: unknown }).additionalProperties = { oneOf: shapes };
  return {
    $schema: DRAFT,
    title: "sluis settings",
    description:
      "What sluis reads, asks and does on its own, except its tokens and keys: those are saved in the app, on Settings under Secrets, and this file only names one, as ${secret:name}. A text can name a variable, as ${variable:name}: sluis's own and yours are listed on Settings, under Variables. Only what differs from the defaults needs a line. A line sluis can't use is said on its Settings page, and the rest of the file still counts.",
    type: "object",
    allowComments: true,
    allowTrailingCommas: true,
    properties,
    additionalProperties: false,
  };
}

/** A connection under a name of my own, of each tool: what the file's list of connections takes beside the ones it names. */
const ANY_CONNECTION: readonly SettingList[] = OWN_CONNECTIONS.map(({ tool }) => {
  const ref = { name: "name", tool, title: SOURCE_LABELS[tool] };
  return { ...connectionSettingsOf(ref), ...mappingSettingsOf(ref) };
});

/** settings.jsonc's schema as sluis writes it beside the file: each tool's connection under its own name, and one of each tool under any other. */
export const settingsSchemaOfToday = (): Record<string, unknown> => settingsJsonSchema(SETTINGS_TO_START, ANY_CONNECTION);
