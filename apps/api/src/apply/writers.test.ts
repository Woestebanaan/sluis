/**
 * The writers follow the settings page (writers.ts, writersFromSettings; PLAN.md milestones 24
 * and 26): which tools can be changed is what's connected there with a write token this process
 * can open, now and after each change. Nothing here calls a tool: a writer is only built.
 */
import { randomBytes } from "node:crypto";
import { adoMappingSchema } from "@planner/core";
import { removeConnection, saveAdoConnection, saveAdoMapping, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writersFromSettings } from "./writers";

const NOW = new Date("2026-12-04T09:00:00Z");
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
const ado = { org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null };
const mapping = { fields: adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints" }) };

let db: Db;
let close: () => Promise<void>;
let said: string[];

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  said = [];
});
afterEach(async () => {
  await close();
});

const following = (options: { keys?: SettingsKeys; env?: Record<string, string> } = {}) =>
  writersFromSettings({ db, keys: options.keys ?? keys, env: options.env ?? {}, say: (line) => void said.push(line) });

describe("the writers follow the settings page", () => {
  it("changes nothing while nothing is connected", async () => {
    const { writers, follow, sampleData } = following();
    await follow();
    expect(writers).toEqual({});
    expect(sampleData()).toBe(false);
    expect(said).toEqual(["Changes go to: nowhere: no tool is connected with a write token."]);
  });

  it("builds a tool's writer once it has a write token and a mapping, and drops it with the connection", async () => {
    const { writers, follow } = following();
    await saveAdoConnection(db, keys, { ...ado, writeToken: "write-1" }, NOW);
    await follow();
    // A write token alone isn't enough: the writer needs the tool's fields.
    expect(writers["azure-devops"]).toBeUndefined();
    expect(said.join("\n")).toMatch(/Azure DevOps has a write token, but it can't be changed from here yet/);

    await saveAdoMapping(db, mapping, NOW);
    await follow();
    expect(writers["azure-devops"]).toBeDefined();
    expect(writers.jira).toBeUndefined();
    expect(said.at(-1)).toBe("Changes go to: Azure DevOps.");

    await removeConnection(db, "azure-devops", NOW);
    await follow();
    expect(writers).toEqual({});
    expect(said.at(-1)).toBe("Changes go to: nowhere: no tool is connected with a write token.");
  });

  it("keeps the same object, so the applier that holds it follows too, and says where changes go only when that changed", async () => {
    const { writers, follow } = following();
    await saveAdoConnection(db, keys, { ...ado, writeToken: "write-1" }, NOW);
    await saveAdoMapping(db, mapping, NOW);
    await Promise.all([follow(), follow(), follow()]);
    expect(writers["azure-devops"]).toBeDefined();
    expect(said).toEqual(["Changes go to: Azure DevOps."]);
  });

  it("builds no writer without the write tokens' key, and says the token can't be opened", async () => {
    await saveAdoConnection(db, keys, { ...ado, writeToken: "write-1" }, NOW);
    await saveAdoMapping(db, mapping, NOW);
    // What the jobs are handed: the first key alone.
    const { writers, follow } = following({ keys: { settings: keys.settings! } });
    await follow();
    expect(writers).toEqual({});
    expect(said[0]).toMatch(/Azure DevOps's write token is saved, but this part of sluis has no key to open it/);
    expect(said.at(-1)).toBe("Changes go to: nowhere: no tool is connected with a write token.");
  });

  it("sends changes to the pretend tools on sample data, built once so they keep what was changed", async () => {
    const { writers, follow, sampleData } = following({ env: { CONNECTORS_MODE: "fixtures" } });
    await follow();
    expect(sampleData()).toBe(true);
    const first = writers.jira;
    expect(first).toBeDefined();
    await follow();
    expect(writers.jira).toBe(first);
    expect(said.at(-1)).toBe("Changes go to: a pretend tool in memory.");
  });
});
