import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isInConnectionsList, settingFilePath } from "./settings-file-shape";
import { SETTINGS_TO_START as SETTINGS } from "./connection-settings";
import type { Setting, SettingList } from "./settings-list";
import { settingsJsonSchema, settingsSchemaOfToday } from "./settings-schema";

type Properties = Record<string, Record<string, unknown>>;
const propertiesOf = (list: SettingList) => settingsJsonSchema(list).properties as Properties;
/** A setting's own entry, where it's written: a property of the file, or of what holds it inside the list of connections. */
const entryOf = (properties: Properties, id: string): Record<string, unknown> | undefined =>
  settingFilePath(id).reduce<Record<string, unknown> | undefined>((holder, key) => (holder?.properties as Properties | undefined)?.[key], { properties });

describe("settings.jsonc's schema", () => {
  it("is what docs/settings.schema.json shows: a change of the file's shape is one made on purpose", async () => {
    await expect(`${JSON.stringify(settingsSchemaOfToday(), null, 2)}\n`).toMatchFileSnapshot("../../../docs/settings.schema.json");
  });

  it("is draft-07, of one object with comments allowed, and flags a line that's no setting", () => {
    expect(settingsJsonSchema(SETTINGS)).toMatchObject({
      $schema: "http://json-schema.org/draft-07/schema#",
      type: "object",
      allowComments: true,
      allowTrailingCommas: true,
      additionalProperties: false,
    });
  });

  it("has every setting with its title, its description and its default, and the file's own $schema line", () => {
    const properties = propertiesOf(SETTINGS);
    // Each setting's id, and after it the ids it had before, which an editor marks as ones to rename; the list of connections after the first setting that's written inside it.
    const first = Object.keys(SETTINGS).find(isInConnectionsList);
    expect(Object.keys(properties)).toEqual(["$schema", ...Object.entries<Setting>(SETTINGS).flatMap(([id, setting]) => [id, ...(setting.was ?? []), ...(id === first ? ["connections"] : [])])]);
    for (const [id, setting] of Object.entries(SETTINGS)) expect(entryOf(properties, id), id).toMatchObject({ title: setting.title, description: setting.description });
    expect(properties["jobs.syncChanges.everyMinutes"]).toMatchObject({ type: "number", enum: [1, 2, 5, 10, 15, 30, 60], default: 2 });
    expect(properties["jobs.fullSync.at"]).toMatchObject({ type: "string", default: "02:00" });
    expect(entryOf(properties, "connections.jira.address")).toMatchObject({ type: "string", examples: ["https://your-site.atlassian.net"] });
    expect(entryOf(properties, "connections.jira.address")).not.toHaveProperty("default");
  });

  it("has a connection's settings inside the list of connections, its mapping's under mapping, and nothing else there (M40, choice 3)", () => {
    const properties = propertiesOf(SETTINGS);
    const list = properties.connections as { type: string; additionalProperties: boolean; properties: Record<string, { additionalProperties: boolean; properties: Properties }> };
    expect(list).toMatchObject({ title: "Connections", type: "object", additionalProperties: false });
    expect(Object.keys(list.properties)).toEqual(["azureDevOps", "github", "jira"]);
    expect(list.properties.jira).toMatchObject({ type: "object", additionalProperties: false });
    expect(Object.keys(list.properties.jira?.properties ?? {})).toEqual(["tool", "title", "address", "email", "projects", "readToken", "writeToken", "me", "mapping"]);
    expect(list.properties.jira?.properties.mapping).toMatchObject({ type: "object", additionalProperties: false });
    expect(Object.keys((list.properties.jira?.properties.mapping?.properties ?? {}) as object)).toEqual(Object.keys(SETTINGS).filter((id) => id.startsWith("mapping.jira.")).map((id) => id.slice("mapping.jira.".length)));
    // As a line of its own it's the earlier way: still taken, and marked as one to move.
    expect(properties["connections.jira.address"]).toMatchObject({
      type: "string",
      deprecated: true,
      deprecationMessage: 'This is written inside "connections" now: "connections" › "jira" › "address". sluis still reads it here; Rename them, at the top of Settings, moves it there.',
    });
    expect(properties["connections.jira.address"]).not.toHaveProperty("title");
  });

  it("takes a connection under a name of my own, as one of the tool its tool line says (M40)", () => {
    const list = (settingsSchemaOfToday().properties as Properties).connections as unknown as { properties: Record<string, unknown>; additionalProperties: { oneOf: { required: string[]; properties: Properties }[] } };
    // The three under their tools' own names are named; any other name is one of the three kinds, told apart by its tool.
    expect(Object.keys(list.properties)).toEqual(["azureDevOps", "github", "jira"]);
    expect(list.additionalProperties.oneOf.map((one) => [one.required, (one.properties.tool as { const?: unknown }).const])).toEqual([
      [["tool"], "azure-devops"],
      [["tool"], "github"],
      [["tool"], "jira"],
    ]);
    const jira = list.additionalProperties.oneOf[2];
    expect((jira?.properties.readToken as { default?: unknown }).default).toBe("${secret:name.read}");
    expect(Object.keys(jira?.properties ?? {})).toEqual(["tool", "title", "address", "email", "projects", "readToken", "writeToken", "me", "mapping"]);
    // Without the list of other connections, a name the list doesn't have is refused.
    expect((propertiesOf(SETTINGS).connections as { additionalProperties: unknown }).additionalProperties).toBe(false);
  });

  it("describes what may be written, before it's tidied", () => {
    // One field or a list of them, which is read as a list.
    expect(entryOf(propertiesOf(SETTINGS), "mapping.azureDevOps.storyPointsField")?.anyOf).toHaveLength(2);
  });

  it("says what each value of a choice means, in the choice's order, and leaves none out", () => {
    const properties = propertiesOf(SETTINGS);
    expect(properties["planning.days"]).toMatchObject({
      enum: ["calendar", "working"],
      enumDescriptions: ["Every day counts, weekends too.", "Monday to Friday. Holidays aren't known, so they count as working days."],
    });
    const withChoices = Object.entries<Setting>(SETTINGS).filter(([, setting]) => setting.choices);
    expect(withChoices.map(([id]) => id)).toEqual(["mapping.azureDevOps.resolvedStatus", "planning.days"]);
    for (const [id, setting] of withChoices) {
      const said = entryOf(properties, id)?.enumDescriptions as string[];
      expect(said, id).toHaveLength((entryOf(properties, id)?.enum as unknown[]).length);
      expect([...said].sort(), id).toEqual(Object.values(setting.choices ?? {}).sort());
    }
  });

  it("lets a setting that names a secret take only ${secret:name}, and has the editor say so and offer it", () => {
    const properties = propertiesOf(SETTINGS);
    const secrets = Object.entries(SETTINGS).filter(([, setting]) => "secret" in setting);
    expect(secrets).toHaveLength(8);
    for (const [id] of secrets) {
      const entry = entryOf(properties, id) as { type: string; pattern: string; default: string; patternErrorMessage: string; defaultSnippets: { body: string }[] };
      expect(entry.type, id).toBe("string");
      const pattern = new RegExp(entry.pattern);
      expect(pattern.test(entry.default), id).toBe(true);
      expect(pattern.test("${secret:my-own.token_2}"), id).toBe(true);
      for (const not of ["ATATT3xFfGF0", "${secret:}", "${env:TOKEN}", "x ${secret:a}", ""]) expect(pattern.test(not), `${id}: ${not}`).toBe(false);
      expect(entry.patternErrorMessage, id).toBe("Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file.");
      // Put in as written (^), quotes and all; \$ is a dollar that isn't the snippet's own, and the name is where the cursor lands.
      expect(entry.defaultSnippets, id).toEqual([{ label: "${secret:name}", description: "A secret from Settings, under Secrets, by its name.", body: '^"\\${secret:${1:name}}"' }]);
    }
    // No other setting has either word.
    for (const [id, entry] of Object.entries(properties)) if (!secrets.some(([secret]) => secret === id)) expect(entry, id).not.toHaveProperty("patternErrorMessage");
  });

  it("keeps a setting's earlier name, marked as one to rename", () => {
    const list = {
      "paint.width": { title: "Width", description: "How wide.", schema: z.number().int().optional(), was: ["paint.size"] },
    } satisfies SettingList;
    expect(propertiesOf(list)["paint.size"]).toEqual({
      description: "This is called paint.width now. sluis still reads it; Rename them, at the top of Settings, gives it its new name.",
      type: "integer",
      minimum: Number.MIN_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER,
      deprecated: true,
      deprecationMessage: "This is called paint.width now. sluis still reads it; Rename them, at the top of Settings, gives it its new name.",
    });
  });
});
