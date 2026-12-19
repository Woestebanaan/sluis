import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SETTINGS, type Setting, type SettingList } from "./settings-list";
import { settingsJsonSchema } from "./settings-schema";

type Properties = Record<string, Record<string, unknown>>;
const propertiesOf = (list: SettingList) => settingsJsonSchema(list).properties as Properties;

describe("settings.jsonc's schema", () => {
  it("is what docs/settings.schema.json shows: a change of the file's shape is one made on purpose", async () => {
    await expect(`${JSON.stringify(settingsJsonSchema(SETTINGS), null, 2)}\n`).toMatchFileSnapshot("../../../docs/settings.schema.json");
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
    // Each setting's id, and after it the ids it had before, which an editor marks as ones to rename.
    expect(Object.keys(properties)).toEqual(["$schema", ...Object.entries<Setting>(SETTINGS).flatMap(([id, setting]) => [id, ...(setting.was ?? [])])]);
    for (const [id, setting] of Object.entries(SETTINGS)) expect(properties[id], id).toMatchObject({ title: setting.title, description: setting.description });
    expect(properties["jobs.syncChanges.everyMinutes"]).toMatchObject({ type: "number", enum: [1, 2, 5, 10, 15, 30, 60], default: 2 });
    expect(properties["jobs.fullSync.at"]).toMatchObject({ type: "string", default: "02:00" });
    expect(properties["connections.jira.address"]).toMatchObject({ type: "string", examples: ["https://your-site.atlassian.net"] });
    expect(properties["connections.jira.address"]).not.toHaveProperty("default");
  });

  it("describes what may be written, before it's tidied", () => {
    // One field or a list of them, which is read as a list.
    expect(propertiesOf(SETTINGS)["mapping.azureDevOps.storyPointsField"]?.anyOf).toHaveLength(2);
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
      const said = properties[id]?.enumDescriptions as string[];
      expect(said, id).toHaveLength((properties[id]?.enum as unknown[]).length);
      expect([...said].sort(), id).toEqual(Object.values(setting.choices ?? {}).sort());
    }
  });

  it("lets a setting that names a secret take only ${secret:name}, and has the editor say so and offer it", () => {
    const properties = propertiesOf(SETTINGS);
    const secrets = Object.entries(SETTINGS).filter(([, setting]) => "secret" in setting);
    expect(secrets).toHaveLength(6);
    for (const [id] of secrets) {
      const entry = properties[id] as { type: string; pattern: string; default: string; patternErrorMessage: string; defaultSnippets: { body: string }[] };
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
