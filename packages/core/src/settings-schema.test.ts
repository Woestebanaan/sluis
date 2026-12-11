import { describe, expect, it } from "vitest";
import { z } from "zod";
import { SETTINGS, type Setting, type SettingList } from "./settings-list";
import { settingsJsonSchema } from "./settings-schema";

type Properties = Record<string, Record<string, unknown>>;
const propertiesOf = (list: SettingList) => settingsJsonSchema(list).properties as Properties;

describe("settings.json's schema", () => {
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
    expect(Object.keys(properties)).toEqual(["$schema", ...Object.keys(SETTINGS)]);
    for (const [id, setting] of Object.entries(SETTINGS)) expect(properties[id], id).toMatchObject({ title: setting.title, description: setting.description });
    expect(properties["sync.changes.everyMinutes"]).toMatchObject({ type: "number", enum: [1, 2, 5, 10, 15, 30, 60], default: 2 });
    expect(properties["sync.full.at"]).toMatchObject({ type: "string", default: "02:00" });
    expect(properties["jira.address"]).toMatchObject({ type: "string", examples: ["https://your-site.atlassian.net"] });
    expect(properties["jira.address"]).not.toHaveProperty("default");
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

  it("keeps a setting's earlier name, marked as one to rename", () => {
    const list = {
      "paint.width": { section: "planning", title: "Width", description: "How wide.", schema: z.number().int().optional(), was: ["paint.size"] },
    } satisfies SettingList;
    expect(propertiesOf(list)["paint.size"]).toEqual({
      description: "This is called paint.width now. sluis still reads it; give it its new name.",
      type: "integer",
      minimum: Number.MIN_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER,
      deprecated: true,
      deprecationMessage: "This is called paint.width now. sluis still reads it; give it its new name.",
    });
  });
});
