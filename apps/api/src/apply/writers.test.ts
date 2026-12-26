/**
 * The writers follow the settings (writers.ts, writersFromSettings; PLAN.md milestones 24, 26
 * and 28): which tools can be changed is what's connected there with a write token this process
 * can open, taken from the secret the setting names, now and after each change. Nothing here
 * calls a tool: a writer is only built.
 */
import { randomBytes } from "node:crypto";
import type { SettingId } from "@planner/core";
import { removeNamedSecret, saveNamedSecret, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { writersFromSettings } from "./writers";

const NOW = new Date("2026-12-04T09:00:00Z");
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
const ado = { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } satisfies Partial<Record<SettingId, unknown>>;
const mapping = { "mapping.azureDevOps.storyPointsField": "Microsoft.VSTS.Scheduling.StoryPoints" } satisfies Partial<Record<SettingId, unknown>>;

let db: Db;
let close: () => Promise<void>;
let said: string[];
let settings: ReturnType<typeof testSettings>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  said = [];
  settings = testSettings();
});

/** A write token that opens nothing, saved as Settings › Secrets saves one: for changing unless said otherwise. */
const saveToken = (name = "azure-devops.write", use: "read" | "write" = "write") => saveNamedSecret(db, keys, { name, use, value: "not-a-write-token" }, NOW);
afterEach(async () => {
  await close();
});

const following = (options: { keys?: SettingsKeys; env?: Record<string, string> } = {}) =>
  writersFromSettings({ db, keys: options.keys ?? keys, values: () => settings.values(), env: options.env ?? {}, say: (line) => void said.push(line) });

describe("the writers follow the settings", () => {
  it("changes nothing while nothing is connected", async () => {
    const { writers, follow, sampleData } = following();
    await follow();
    expect(writers).toEqual({});
    expect(sampleData()).toBe(false);
    expect(said).toEqual(["Changes go to: nowhere: no tool is connected with a write token."]);
  });

  it("builds a tool's writer once it has a write token and a mapping, and drops it with the connection", async () => {
    const { writers, follow } = following();
    settings.set(ado);
    await saveToken();
    await follow();
    // A write token alone isn't enough: the writer needs the tool's fields.
    expect(writers.azureDevOps).toBeUndefined();
    expect(said.join("\n")).toMatch(/Azure DevOps has a write token, but it can't be changed from here yet/);

    settings.set(mapping);
    await follow();
    expect(writers.azureDevOps).toBeDefined();
    expect(writers.jira).toBeUndefined();
    expect(said.at(-1)).toBe("Changes go to: Azure DevOps.");

    // The organization's line taken out of the file: the tool isn't connected any more.
    settings.set({ "connections.azureDevOps.organization": undefined });
    await follow();
    expect(writers).toEqual({});
    expect(said.at(-1)).toBe("Changes go to: nowhere: no tool is connected with a write token.");
  });

  it("builds the writer of a connection under a name of my own from its own write token, and says it by what it's called (M40)", async () => {
    const { writers, follow } = following();
    settings.set({ "connections.ops.tool": "azure-devops", "connections.ops.title": "Ops", "connections.ops.organization": "example", "connections.ops.projects": ["Phoenix"], "mapping.ops.storyPointsField": "Microsoft.VSTS.Scheduling.StoryPoints" });
    // The tool's own secret isn't this connection's.
    await saveToken("azure-devops.write");
    await follow();
    expect(writers).toEqual({});
    expect(said.join("\n")).toMatch(/Ops has no write token, so its items are read-only here\. Save one in Settings, under Secrets, as ops\.write, for changing/);

    await saveToken("ops.write");
    await follow();
    expect(writers.ops?.system).toBe("azure-devops");
    expect(Object.keys(writers)).toEqual(["ops"]);
    expect(said.at(-1)).toBe("Changes go to: Ops.");
  });

  it("builds a writer for each connection of one tool, each from its own write token and mapping (several of one tool)", async () => {
    const { writers, follow } = following();
    settings.set({ ...ado, ...mapping, "connections.ops.tool": "azure-devops", "connections.ops.title": "Ops", "connections.ops.organization": "other", "connections.ops.projects": ["Griffin"], "mapping.ops.storyPointsField": "Custom.Size" });
    await saveToken();
    await follow();
    // The first has its token; the second says what it needs, and is read-only until then.
    expect(Object.keys(writers)).toEqual(["azureDevOps"]);
    expect(said.join("\n")).toMatch(/Ops has no write token, so its items are read-only here\. Save one in Settings, under Secrets, as ops\.write, for changing/);
    await saveToken("ops.write");
    await follow();
    expect(Object.keys(writers).sort()).toEqual(["azureDevOps", "ops"]);
    expect(writers.ops).not.toBe(writers.azureDevOps);
    expect(said.at(-1)).toBe("Changes go to: Azure DevOps, Ops.");
    // One taken out leaves the other with its writer.
    settings.set({ "connections.ops.organization": undefined });
    await follow();
    expect(Object.keys(writers)).toEqual(["azureDevOps"]);
    expect(said.at(-1)).toBe("Changes go to: Azure DevOps.");
  });

  it("builds GitHub's writer from its Projects and a write token alone: its mapping has its answers without a look (PLAN.md M34)", async () => {
    const { writers, follow } = following();
    settings.set({ "connections.github.projects": ["acme/1"] });
    await follow();
    expect(writers).toEqual({});
    expect(said.join("\n")).toMatch(/GitHub has no write token, so its items are read-only here\. Save one in Settings, under Secrets, as github\.write, for changing/);

    // The read token is no token to change with.
    await saveToken("github.read", "read");
    await follow();
    expect(writers.github).toBeUndefined();

    await saveToken("github.write");
    await follow();
    expect(writers.github?.system).toBe("github");
    expect(said.at(-1)).toBe("Changes go to: GitHub.");
    expect(said.join("\n")).not.toContain("not-a-write-token");
  });

  it("takes the write token from the secret the setting names, and has none once that secret is gone", async () => {
    const { writers, follow } = following();
    settings.set({ ...ado, ...mapping, "connections.azureDevOps.writeToken": "${secret:work.ado.write}" });
    // The name the setting had to start with is saved too, and isn't the one that counts.
    await saveToken("work.ado.write");
    await follow();
    expect(writers.azureDevOps).toBeDefined();

    await removeNamedSecret(db, "work.ado.write", NOW);
    await saveToken("azure-devops.write");
    await follow();
    expect(writers).toEqual({});
    expect(said.join("\n")).toMatch(/Azure DevOps has no write token, so its items are read-only here\. Save one in Settings, under Secrets, as work\.ado\.write, for changing/);
  });

  it("builds no writer from a secret saved for reading, which the jobs could open, and says what to do", async () => {
    settings.set({ ...ado, ...mapping });
    await saveToken("azure-devops.write", "read");
    const { writers, follow } = following();
    await follow();
    expect(writers).toEqual({});
    expect(said.join("\n")).toMatch(/Azure DevOps's write token is the secret azure-devops\.write, which is saved for reading, and it's needed for changing/);
    expect(said.join("\n")).not.toContain("not-a-write-token");
  });

  it("keeps the same object, so the applier that holds it follows too, and says where changes go only when that changed", async () => {
    const { writers, follow } = following();
    settings.set({ ...ado, ...mapping });
    await saveToken();
    await Promise.all([follow(), follow(), follow()]);
    expect(writers.azureDevOps).toBeDefined();
    expect(said).toEqual(["Changes go to: Azure DevOps."]);
  });

  it("builds no writer without the write tokens' key, and says the token can't be opened", async () => {
    settings.set({ ...ado, ...mapping });
    await saveToken();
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
