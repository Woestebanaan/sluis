import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { adoMappingSchema, plannerEventSchema, PLANNER_EVENTS_CHANNEL } from "@planner/core";
import { readMapping, saveAdoMapping, type Connection } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { bringMappingFile } from "./mapping-file";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});
afterEach(async () => {
  await connection.close();
});

const NOW = new Date(Date.UTC(2030, 0, 1));
const example = fileURLToPath(new URL("../../../config/mapping.example.yaml", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "planner-mapping-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("an earlier installation's mapping.yaml", () => {
  it("is brought to the settings page when no mapping is saved there, and every open page hears", async () => {
    const heard: string[] = [];
    await connection.listen(PLANNER_EVENTS_CHANNEL, (payload) => heard.push(plannerEventSchema.parse(JSON.parse(payload)).type));
    expect(await bringMappingFile(db(), example, NOW)).toBe(true);
    const mapping = await readMapping(db());
    expect(mapping.jira).toMatchObject({ storyPointsField: "customfield_10016", sprintField: "customfield_10020" });
    expect(mapping.azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
    await expect.poll(() => heard).toContain("settings.changed");
  });

  it("is left alone once a mapping is saved: the page counts, the file doesn't", async () => {
    const mine = adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.Effort" });
    await saveAdoMapping(db(), { fields: mine }, NOW);
    expect(await bringMappingFile(db(), example, NOW)).toBe(false);
    expect(await readMapping(db())).toEqual({ azureDevOps: mine, jiraBoards: [] });
  });

  it("is nothing to bring when no file is named, or the named one isn't there", async () => {
    expect(await bringMappingFile(db(), undefined, NOW)).toBe(false);
    expect(await bringMappingFile(db(), "", NOW)).toBe(false);
    expect(await bringMappingFile(db(), join(dir, "not-there.yaml"), NOW)).toBe(false);
    expect(await readMapping(db())).toEqual({ jiraBoards: [] });
  });

  it("never stops the start: a file that isn't a mapping is said so and skipped", async () => {
    const broken = join(dir, "broken.yaml");
    writeFileSync(broken, "jira: [");
    expect(await bringMappingFile(db(), broken, NOW)).toBe(false);
    const wrong = join(dir, "wrong.yaml");
    writeFileSync(wrong, "jira: { sprintFeild: customfield_10020 }\n");
    expect(await bringMappingFile(db(), wrong, NOW)).toBe(false);
    expect(await readMapping(db())).toEqual({ jiraBoards: [] });
  });
});
