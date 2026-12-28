import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DEFAULT_SETTINGS, myIdsOf, NO_AI, type SettingId, type SettingsValues, type ToolAccess, type Source, type FoundOf } from "@planner/core";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import { MIGRATIONS_FOLDER } from "./migrations-folder";
import { appSecrets, appSettings, people, workItems } from "./schema";
import { openSecret, sealSecret, type SettingsKeys } from "./secrets";
import { seedSampleData } from "./seed";
import {
  confirmedSettings,
  forgetFound,
  forgetModelEfforts,
  forgetSettings,
  fromSettings,
  isKnownPerson,
  listSecrets,
  readAgentModel,
  readFound,
  readFoundSettings,
  readMappingFound,
  readModelAccess,
  readModelContext,
  readModelEfforts,
  readSettingsRevision,
  readToolAccess,
  removeNamedSecret,
  saveDetectedMe,
  saveMappingFound,
  saveModelContext,
  saveModelEfforts,
  saveNamedSecret,
  saveSecretDay,
  SettingsError,
  storedItemsOf,
} from "./settings";
import { createTestDb, testSettings } from "./test-support";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});

afterEach(async () => {
  await connection.close();
});

const NOW = new Date(Date.UTC(2030, 0, 1));
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
/** What the worker holds: no key for the write tokens. */
const workerKeys: SettingsKeys = { settings: keys.settings! };

/** The settings in use for a settings.jsonc with these lines. */
const valuesOf = (lines: Partial<Record<SettingId, unknown>> = {}): SettingsValues => testSettings(lines).values();
/** Where a tool's connection is and its token, of those an access has: without the connection's name and what it's called. Undefined when the tool has none. */
/** Where a tool's connection is and its token, without its name, its mapping and what was found in it. */
function of(access: ToolAccess, tool: Source) {
  const one = access.connections.find((connection) => connection.tool === tool);
  if (!one) return undefined;
  const { name: _name, title: _title, tool: _tool, mapping: _mapping, found: _found, ...place } = one;
  return place;
}
const mappingIn = (access: ToolAccess, tool: Source) => access.connections.find((connection) => connection.tool === tool)?.mapping;
const JIRA = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] } as const;
const ADO = { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } as const;
/** Saves a secret for reading, or for changing. The values are made up: no test holds a token. */
const secret = (name: string, use: "read" | "write", value: string, expiresAt?: string | null) => saveNamedSecret(db(), keys, { name, use, value, ...(expiresAt === undefined ? {} : { expiresAt }) }, NOW);
const settingKeys = async () => (await db().select({ key: appSettings.key }).from(appSettings)).map((row) => row.key).sort();

const AT = "2030-01-01T00:00:00.000Z";
const jiraFound: FoundOf<"jira"> = {
  tool: "jira",
  at: AT,
  problems: [],
  storyPoints: [{ id: "customfield_10028", name: "Story Points" }],
  sprint: [{ id: "customfield_10020", name: "Sprint" }],
  rank: [],
  startDate: [],
  boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }],
};
const adoFound: FoundOf<"azure-devops"> = { tool: "azure-devops", at: AT, problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints"], boards: [] };

describe("sealing", () => {
  it("opens with the key and the name it was sealed with, and with nothing else", () => {
    const box = sealSecret(keys.settings!, "jira.read", "token-1");
    expect(box.sealed).not.toContain("token-1");
    expect(openSecret(keys.settings!, "jira.read", box)).toBe("token-1");
    expect(openSecret(keys.write!, "jira.read", box)).toBeUndefined();
    expect(openSecret(keys.settings!, "azure-devops.read", box)).toBeUndefined();
    expect(openSecret(keys.settings!, "jira.read", { ...box, sealed: "AAAA" })).toBeUndefined();
  });

  it("seals the same value differently each time", () => {
    expect(sealSecret(keys.settings!, "jira.read", "token-1")).not.toEqual(sealSecret(keys.settings!, "jira.read", "token-1"));
  });
});

describe("secrets by name", () => {
  const at = new Date("2026-12-11T10:00:00Z");

  it("are none until one is saved", async () => {
    expect(await listSecrets(db())).toEqual([]);
  });

  it("are listed by name with what they're for, when they were saved and the day they run out, never with their value", async () => {
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "a-secret-value", expiresAt: "2027-03-01" }, at);
    await saveNamedSecret(db(), keys, { name: "apply.token", use: "write", value: "another-secret-value" }, at);
    const listed = await listSecrets(db());
    expect(listed).toEqual([
      { name: "apply.token", use: "write", savedAt: "2026-12-11T10:00:00.000Z", expiresAt: null },
      { name: "my-token", use: "read", savedAt: "2026-12-11T10:00:00.000Z", expiresAt: "2027-03-01" },
    ]);
    const stored = JSON.stringify(await db().select().from(appSecrets));
    expect(stored).not.toContain("a-secret-value");
    expect(stored).not.toContain("another-secret-value");
  });

  it("seal one for changing with the key the jobs are never handed", async () => {
    await saveNamedSecret(db(), keys, { name: "apply.token", use: "write", value: "write-me" }, at);
    const [row] = await db().select().from(appSecrets);
    expect(row?.key).toBe("write");
    expect(openSecret(keys.write!, "apply.token", row!)).toBe("write-me");
    expect(openSecret(keys.settings!, "apply.token", row!)).toBeUndefined();
  });

  it("replace what's there under the name, its day too, and count as a change of the settings", async () => {
    const before = await readSettingsRevision(db());
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "first", expiresAt: "2027-03-01" }, at);
    // A new token has a new day: saved without one, the old day doesn't stay.
    await saveNamedSecret(db(), keys, { name: "my-token", use: "write", value: "second" }, new Date("2026-12-12T10:00:00Z"));
    expect(await listSecrets(db())).toEqual([{ name: "my-token", use: "write", savedAt: "2026-12-12T10:00:00.000Z", expiresAt: null }]);
    expect(await readSettingsRevision(db())).toBe(before + 2);
  });

  it("take another day, or none, without the secret being saved again", async () => {
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "first" }, at);
    const before = await readSettingsRevision(db());
    expect(await saveSecretDay(db(), "my-token", "2027-06-30")).toBe(true);
    expect(await listSecrets(db())).toEqual([{ name: "my-token", use: "read", savedAt: "2026-12-11T10:00:00.000Z", expiresAt: "2027-06-30" }]);
    // The value is the one saved, and nothing built from the settings is built again for a day.
    const [row] = await db().select().from(appSecrets);
    expect(openSecret(keys.settings!, "my-token", row!)).toBe("first");
    expect(await readSettingsRevision(db())).toBe(before);

    expect(await saveSecretDay(db(), "my-token", null)).toBe(true);
    expect((await listSecrets(db()))[0]?.expiresAt).toBeNull();
    expect(await saveSecretDay(db(), "no-such-secret", "2027-06-30")).toBe(false);
    expect(await listSecrets(db())).toHaveLength(1);
  });

  it("go when they're removed, which says whether there was one", async () => {
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "first" }, at);
    const before = await readSettingsRevision(db());
    expect(await removeNamedSecret(db(), "my-token", at)).toBe(true);
    expect(await removeNamedSecret(db(), "my-token", at)).toBe(false);
    expect(await listSecrets(db())).toEqual([]);
    expect(await readSettingsRevision(db())).toBe(before + 1);
  });

  it("aren't saved without the key their use needs", async () => {
    await expect(saveNamedSecret(db(), workerKeys, { name: "apply.token", use: "write", value: "write-me" }, at)).rejects.toThrow(
      "The secret apply.token can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.",
    );
    await expect(saveNamedSecret(db(), {}, { name: "my-token", use: "read", value: "first" }, at)).rejects.toThrow(SettingsError);
    expect(await listSecrets(db())).toEqual([]);
    expect(await readSettingsRevision(db())).toBe(0);
  });
});

describe("the tools with their tokens", () => {
  it("are none until a tool is connected in the settings", async () => {
    expect(await readToolAccess(db(), keys, DEFAULT_SETTINGS, "read")).toEqual({ connections: [], problems: [] });
    // A saved token alone connects nothing, and isn't opened.
    await secret("jira.read", "read", "read-1");
    expect(await readToolAccess(db(), keys, DEFAULT_SETTINGS, "read")).toEqual({ connections: [], problems: [] });
  });

  it("take each token from the secret its setting names, sealed, and hand it only to the side that needs it", async () => {
    await secret("jira.read", "read", "read-1");
    await secret("jira.write", "write", "write-1");
    const rows = await db().select().from(appSecrets);
    expect(rows.map((row) => [row.name, row.key]).sort()).toEqual([["jira.read", "settings"], ["jira.write", "write"]]);
    expect(JSON.stringify(rows)).not.toMatch(/read-1|write-1/);

    expect(await readToolAccess(db(), keys, valuesOf(JIRA), "read")).toEqual({
      connections: [{ name: "jira", title: "Jira", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], token: "read-1", mapping: { jiraBoards: [] } }],
      problems: [],
    });
    const write = await readToolAccess(db(), keys, valuesOf(JIRA), "write");
    expect(of(write, "jira")?.token).toBe("write-1");
    expect(JSON.stringify(write)).not.toContain("read-1");
  });

  it("take a token from a secret of my own naming once the setting names it", async () => {
    await secret("jira.read", "read", "the-usual-one");
    await secret("work-laptop", "read", "mine");
    const jira = await readToolAccess(db(), keys, valuesOf({ ...JIRA, "connections.jira.readToken": "${secret:work-laptop}" }), "read");
    expect(of(jira, "jira")?.token).toBe("mine");
    expect(JSON.stringify(jira)).not.toContain("the-usual-one");

    // One secret may serve both tools, when both settings name it.
    const both = await readToolAccess(db(), keys, valuesOf({ ...JIRA, ...ADO, "connections.jira.readToken": "${secret:work-laptop}", "connections.azureDevOps.readToken": "${secret:work-laptop}" }), "read");
    expect([of(both, "jira")?.token, of(both, "azure-devops")?.token, both.problems]).toEqual(["mine", "mine", []]);
  });

  it("never take a token to change with from a secret the jobs can open, and say what to do", async () => {
    await secret("jira.read", "read", "read-1");
    await secret("jira.write", "read", "sealed-with-the-jobs-key");
    const access = await readToolAccess(db(), keys, valuesOf(JIRA), "write");
    expect(of(access, "jira")).toEqual({ baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"] });
    expect(JSON.stringify(access)).not.toContain("sealed-with-the-jobs-key");
    expect(access.problems).toEqual(["Jira's write token is the secret jira.write, which is saved for reading, and it's needed for changing. Save it again in Settings, under Secrets, for changing."]);

    // Nor when a line of settings.jsonc names the read token as the one to change with.
    const named = await readToolAccess(db(), keys, valuesOf({ ...JIRA, "connections.jira.writeToken": "${secret:jira.read}" }), "write");
    expect(of(named, "jira")).not.toHaveProperty("token");
    expect(named.problems).toEqual(["Jira's write token is the secret jira.read, which is saved for reading, and it's needed for changing. Save it again in Settings, under Secrets, for changing."]);
  });

  it("take GitHub's read token as any other, and its write token only on the side that changes the tools (PLAN.md M34)", async () => {
    const github = { "connections.github.projects": ["acme/1"] } as const;
    const without = await readToolAccess(db(), keys, valuesOf(github), "read");
    expect(of(without, "github")).toEqual({ projects: ["acme/1"] });
    expect(without.problems).toEqual(["GitHub has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as github.read."]);

    await secret("github.read", "read", "read-1");
    const read = await readToolAccess(db(), keys, valuesOf(github), "read");
    expect(of(read, "github")).toEqual({ projects: ["acme/1"], token: "read-1" });
    expect(mappingIn(read, "github")?.github).toEqual({ kinds: {}, statuses: {} });
    expect(read.problems).toEqual([]);

    // The side that changes the tools never gets the read token, and says what's missing until a write token is saved.
    const write = await readToolAccess(db(), keys, valuesOf(github), "write");
    expect(of(write, "github")).toEqual({ projects: ["acme/1"] });
    expect(write.problems).toEqual(["GitHub has no write token, so its items are read-only here. Save one in Settings, under Secrets, as github.write, for changing, to change them from the app."]);
    expect(JSON.stringify(write)).not.toContain("read-1");

    await secret("github.write", "write", "write-1");
    expect(of(await readToolAccess(db(), keys, valuesOf(github), "write"), "github")).toEqual({ projects: ["acme/1"], token: "write-1" });
    // The jobs' side still reads with its own token, and never sees the one for changing.
    expect(JSON.stringify(await readToolAccess(db(), keys, valuesOf(github), "read"))).not.toContain("write-1");
  });

  it("never take a token to read with from a secret saved for changing, though this side could open it", async () => {
    await secret("jira.read", "write", "sealed-with-the-write-key");
    const access = await readToolAccess(db(), keys, valuesOf(JIRA), "read");
    expect(of(access, "jira")).not.toHaveProperty("token");
    expect(JSON.stringify(access)).not.toContain("sealed-with-the-write-key");
    expect(access.problems).toEqual(["Jira's read token is the secret jira.read, which is saved for changing, and it's needed for reading. Save it again in Settings, under Secrets, for reading."]);
  });

  it("the worker can't open a write token, whichever setting names it", async () => {
    await secret("azure-devops.read", "read", "read-1");
    await secret("azure-devops.write", "write", "write-1");
    expect(of(await readToolAccess(db(), workerKeys, valuesOf(ADO), "read"), "azure-devops")?.token).toBe("read-1");
    const write = await readToolAccess(db(), workerKeys, valuesOf(ADO), "write");
    expect(of(write, "azure-devops")).toEqual({ org: "example", projects: ["Phoenix"] });
    expect(write.problems).toEqual(["Azure DevOps's write token is saved, but this part of sluis has no key to open it."]);

    // A line of settings.jsonc that names the write token as the one to read with gets the jobs nothing.
    const read = await readToolAccess(db(), workerKeys, valuesOf({ ...ADO, "connections.azureDevOps.readToken": "${secret:azure-devops.write}" }), "read");
    expect(of(read, "azure-devops")).toEqual({ org: "example", projects: ["Phoenix"] });
    expect(JSON.stringify(read)).not.toContain("write-1");
    expect(read.problems).toEqual(["Azure DevOps's read token is the secret azure-devops.write, which is saved for changing, and it's needed for reading. Save it again in Settings, under Secrets, for reading."]);
  });

  it("take a connection under a name of my own with its own secrets, and say it by what it's called (M40)", async () => {
    const work = { "connections.work.tool": "jira", "connections.work.title": "Work", "connections.work.address": "https://example.atlassian.net", "connections.work.email": "me@example.com", "connections.work.projects": ["SHOP"] };
    const without = await readToolAccess(db(), keys, valuesOf(work), "read");
    expect(without.connections).toEqual([{ name: "work", title: "Work", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], mapping: { jiraBoards: [] } }]);
    expect(without.problems).toEqual(["Work has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as work.read."]);
    // Jira's own secret isn't this connection's: it reads with the one under its own name.
    await secret("jira.read", "read", "the-tool's-own");
    await secret("work.read", "read", "work-1");
    const read = await readToolAccess(db(), keys, valuesOf(work), "read");
    expect(read.connections.map((one) => [one.name, one.token])).toEqual([["work", "work-1"]]);
    expect(JSON.stringify(read)).not.toContain("the-tool's-own");
    expect((await readToolAccess(db(), keys, valuesOf(work), "write")).problems).toEqual(["Work has no write token, so its items are read-only here. Save one in Settings, under Secrets, as work.write, for changing, to change them from the app."]);
  });

  it("say which token is missing, and under which name to save it", async () => {
    expect((await readToolAccess(db(), keys, valuesOf(JIRA), "read")).problems).toEqual(["Jira has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as jira.read."]);
    expect((await readToolAccess(db(), keys, valuesOf({ ...ADO, "connections.azureDevOps.writeToken": "${secret:work-ado}" }), "write")).problems).toEqual([
      "Azure DevOps has no write token, so its items are read-only here. Save one in Settings, under Secrets, as work-ado, for changing, to change them from the app.",
    ]);
  });

  it("say so when a token was sealed with a key that has since changed", async () => {
    await secret("jira.read", "read", "read-1");
    const access = await readToolAccess(db(), { settings: randomBytes(32) }, valuesOf(JIRA), "read");
    expect(of(access, "jira")).not.toHaveProperty("token");
    expect(access.problems).toEqual(["Jira's read token (the secret jira.read) was sealed with another key than this data folder's, so it can't be opened. Save it again in Settings, under Secrets."]);
  });

  it("say what a connection I began still needs, and leave that tool out", async () => {
    await secret("jira.read", "read", "read-1");
    const access = await readToolAccess(db(), keys, valuesOf({ "connections.jira.address": JIRA["connections.jira.address"], ...ADO }), "read");
    expect(of(access, "jira")).toBeUndefined();
    expect(JSON.stringify(access)).not.toContain("read-1");
    expect(access.problems).toEqual([
      "Jira isn't connected yet: it still needs the account's email and a project. Add them in Settings, under Connections.",
      "Azure DevOps has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as azure-devops.read.",
    ]);
  });

  it("come each with the mapping its own lines make, and with what was found in it", async () => {
    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    await secret("jira.read", "read", "read-1");
    const settings = testSettings({ ...JIRA, ...ADO, "mapping.azureDevOps.storyPointsField": "Microsoft.VSTS.Scheduling.Effort", "mapping.jira.boards": [43, 57] }, db());
    const before = await readToolAccess(db(), workerKeys, settings.values(), "read");
    expect(mappingIn(before, "azure-devops")).toEqual({ azureDevOps: expect.objectContaining({ storyPointsField: ["Microsoft.VSTS.Scheduling.Effort"], timeZone: "Europe/Amsterdam" }), jiraBoards: [] });
    expect(mappingIn(before, "jira")).toEqual({ jiraBoards: [43, 57] });
    expect(before.connections.map((one) => [one.name, one.found])).toEqual([
      ["jira", jiraFound],
      ["azureDevOps", undefined],
    ]);

    // Once what was found is the layer under the file, Jira has a part too, for reading and for changing alike.
    await settings.refound();
    const jiraPart = { storyPointsField: "customfield_10028", sprintField: "customfield_10020", rankField: "customfield_10019", kinds: { Bug: "bug" }, priorities: {} };
    expect(mappingIn(await readToolAccess(db(), workerKeys, settings.values(), "read"), "jira")?.jira).toEqual(jiraPart);
    expect(mappingIn(await readToolAccess(db(), keys, settings.values(), "write"), "jira")?.jira).toEqual(jiraPart);
  });

  it("are every connection of a tool, each with its own token, mapping and what was found (M40)", async () => {
    const WORK = { "connections.work.tool": "jira", "connections.work.title": "Work", "connections.work.address": "https://work.atlassian.net", "connections.work.email": "me@work.example", "connections.work.projects": ["OPS"] } as const;
    await secret("jira.read", "read", "read-here");
    await secret("work.read", "read", "read-at-work");
    await secret("work.write", "write", "write-at-work");
    await saveMappingFound(db(), { jira: jiraFound, work: { ...jiraFound, sprint: [{ id: "customfield_10301", name: "Sprint" }] } }, NOW);
    const settings = testSettings({ ...JIRA, ...WORK }, db());
    await settings.refound();

    const read = await readToolAccess(db(), workerKeys, settings.values(), "read");
    expect(read.connections.map((one) => [one.name, one.title, one.token, one.mapping.jira?.sprintField, one.found?.tool])).toEqual([
      ["jira", "Jira", "read-here", "customfield_10020", "jira"],
      ["work", "Work", "read-at-work", "customfield_10301", "jira"],
    ]);
    expect(read.problems).toEqual([]);
    // The side that changes the tools gets each connection's own write token, and says which has none.
    const write = await readToolAccess(db(), keys, settings.values(), "write");
    expect(write.connections.map((one) => [one.name, one.token])).toEqual([
      ["jira", undefined],
      ["work", "write-at-work"],
    ]);
    expect(JSON.stringify(write)).not.toMatch(/read-here|read-at-work/);
    expect(write.problems).toEqual([expect.stringMatching(/^Jira has no write token/)]);
  });
});

describe("AI and its models", () => {
  const CHAT = { "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen3.8-27b" } as const;
  const EMBEDDINGS = { "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "qwen3-embedding-0.6b" } as const;
  const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low", judgeEffort: "off" };
  const embeddings = { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b" };

  it("is off, with no models and duplicate detection off, until the settings say otherwise", async () => {
    expect(await readAgentModel(db(), keys, DEFAULT_SETTINGS)).toEqual({ chat: null });
    expect(await readModelAccess(db(), keys, DEFAULT_SETTINGS)).toEqual({ ...NO_AI, problems: [] });
  });

  it("give the worker and the agent the chat model with its key, from the secret the setting names", async () => {
    await secret("chat.key", "read", "llama-key");
    const values = valuesOf({ ...CHAT, ...EMBEDDINGS, "ai.duplicates.enabled": true });
    expect(await readModelAccess(db(), workerKeys, values)).toEqual({ chat, embeddings, duplicates: true, chatKey: "llama-key", problems: [] });
    expect(await readAgentModel(db(), keys, values)).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "low", compaction: true, apiKey: "llama-key" } });
  });

  it("take a key from a secret of my own naming once the setting names it", async () => {
    await secret("chat.key", "read", "the-usual-one");
    await secret("openrouter", "read", "mine");
    const values = valuesOf({ ...CHAT, "ai.chat.key": "${secret:openrouter}", "ai.chat.effort": "high" });
    expect((await readModelAccess(db(), workerKeys, values)).chatKey).toBe("mine");
    expect(await readAgentModel(db(), keys, values)).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "high", compaction: true, apiKey: "mine" } });
  });

  it("work without a key, for a server that asks for none", async () => {
    const values = valuesOf(CHAT);
    expect(await readAgentModel(db(), {}, values)).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "low", compaction: true } });
    // Compaction goes along as the setting says.
    expect((await readAgentModel(db(), {}, valuesOf({ ...CHAT, "ai.chat.compaction": false }))).chat).toMatchObject({ compaction: false });
    expect(await readModelAccess(db(), {}, values)).toEqual({ chat, embeddings: null, duplicates: false, problems: [] });
  });

  it("give the agent its model as soon as the chat model's address and name are both set: nothing else turns AI on", async () => {
    await secret("chat.key", "read", "llama-key");
    const settings = testSettings({ "ai.chat.address": chat.baseUrl, "ai.duplicates.enabled": true });
    expect(await readAgentModel(db(), keys, settings.values())).toEqual({ chat: null });
    settings.set({ "ai.chat.model": chat.model });
    expect(await readAgentModel(db(), keys, settings.values())).toMatchObject({ chat: { model: chat.model, apiKey: "llama-key" } });
  });

  it("give the agent no model while only its name is set, or only an embeddings model", async () => {
    await secret("chat.key", "read", "llama-key");
    expect(await readAgentModel(db(), keys, valuesOf({ "ai.chat.model": chat.model }))).toEqual({ chat: null });
    expect(await readAgentModel(db(), keys, valuesOf(EMBEDDINGS))).toEqual({ chat: null });
  });

  it("keep a key for the embeddings server too: opened for the worker, and never the agent's", async () => {
    await secret("chat.key", "read", "llama-key");
    await secret("embeddings.key", "read", "embeddings-key");
    const values = valuesOf({ ...CHAT, ...EMBEDDINGS, "ai.duplicates.enabled": true });
    expect(await readModelAccess(db(), workerKeys, values)).toEqual({ chat, embeddings, duplicates: true, chatKey: "llama-key", embeddingsKey: "embeddings-key", problems: [] });
    expect(JSON.stringify(await readAgentModel(db(), keys, values))).not.toContain("embeddings-key");
    // Sealed, as every secret is.
    expect(JSON.stringify(await db().select().from(appSecrets))).not.toMatch(/llama-key|embeddings-key/);
  });

  it("open no key for a model that isn't set", async () => {
    await secret("chat.key", "read", "llama-key");
    await secret("embeddings.key", "read", "embeddings-key");
    const access = await readModelAccess(db(), workerKeys, valuesOf(CHAT));
    expect(access).toEqual({ chat, embeddings: null, duplicates: false, chatKey: "llama-key", problems: [] });
    expect(JSON.stringify(await readModelAccess(db(), workerKeys, DEFAULT_SETTINGS))).not.toMatch(/llama-key|embeddings-key/);
  });

  it("don't use a key that's saved for changing or sealed with another key, and say so", async () => {
    await secret("chat.key", "write", "sealed-with-the-write-key");
    await secret("embeddings.key", "read", "embeddings-key");
    const values = valuesOf({ ...CHAT, ...EMBEDDINGS });
    const access = await readModelAccess(db(), { settings: randomBytes(32), write: keys.write! }, values);
    expect(access).not.toHaveProperty("chatKey");
    expect(access).not.toHaveProperty("embeddingsKey");
    expect(access.problems).toEqual([
      "The chat model's key is the secret chat.key, which is saved for changing, and it's needed for reading. Save it again in Settings, under Secrets, for reading.",
      "The embeddings model's key (the secret embeddings.key) was sealed with another key than this data folder's, so it can't be opened. Save it again in Settings, under Secrets.",
    ]);
    // The agent is asked without a key rather than with one that isn't its.
    expect(await readAgentModel(db(), keys, values)).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "low", compaction: true } });
  });

  it("keep the effort levels a server named, by address and model, the newest twenty, without telling the jobs", async () => {
    const revision = await readSettingsRevision(db());
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toBeUndefined();
    await saveModelEfforts(db(), "http://localhost:8080/v1", "qwen4", ["low", "high", "xhigh"], NOW);
    await saveModelEfforts(db(), "http://localhost:8080/v1", "none", [], NOW);
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toEqual(["low", "high", "xhigh"]);
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "none")).toEqual([]);
    expect(await readModelEfforts(db(), "http://localhost:9090/v1", "qwen4")).toBeUndefined();
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "constructor")).toBeUndefined();
    for (let index = 0; index < 25; index++) await saveModelEfforts(db(), "http://localhost:8080/v1", `m${index}`, ["low"], new Date(NOW.getTime() + (index + 1) * 1000));
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toBeUndefined();
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "m4")).toBeUndefined();
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "m5")).toEqual(["low"]);
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "m24")).toEqual(["low"]);
    expect(await readSettingsRevision(db())).toBe(revision);
  });

  it("forget every level a server named when AI is reset", async () => {
    await saveModelEfforts(db(), "http://localhost:8080/v1", "qwen4", ["low", "high"], NOW);
    await saveModelContext(db(), "http://localhost:8080/v1", "qwen4", 131_072, NOW);
    expect(await readModelContext(db(), "http://localhost:8080/v1", "qwen4")).toBe(131_072);
    expect(await readModelContext(db(), "http://localhost:9090/v1", "qwen4")).toBeUndefined();
    await forgetModelEfforts(db(), NOW);
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toBeUndefined();
    expect(await readModelContext(db(), "http://localhost:8080/v1", "qwen4")).toBeUndefined();
  });
});

describe("what sluis found in the tools", () => {
  it("is nothing until the worker looked, and then each tool's by itself", async () => {
    expect(await readMappingFound(db())).toEqual({});
    expect(await readFound(db())).toEqual({ mapping: {}, me: {} });
    expect(await readFoundSettings(db())).toEqual({});

    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    await saveMappingFound(db(), { azureDevOps: adoFound }, NOW);
    expect(await readMappingFound(db())).toEqual({ jira: jiraFound, azureDevOps: adoFound });
    // A later look in one tool takes the place of that tool's, and keeps the other's.
    const refused = { ...adoFound, storyPoints: [], problems: ["Read project Phoenix: refused."] };
    await saveMappingFound(db(), { azureDevOps: refused }, NOW);
    expect(await readMappingFound(db())).toEqual({ jira: jiraFound, azureDevOps: refused });
  });

  it("keeps whom each read token belongs to, and that a tool didn't say", async () => {
    await saveDetectedMe(db(), "azureDevOps", "sanne@example.com", NOW);
    await saveDetectedMe(db(), "jira", null, NOW);
    expect((await readFound(db())).me).toEqual({ azureDevOps: "sanne@example.com", jira: null });
    await saveDetectedMe(db(), "jira", "sanne@example.org", NOW);
    expect((await readFound(db())).me).toEqual({ azureDevOps: "sanne@example.com", jira: "sanne@example.org" });
  });

  it("counts as a change of the settings: the layer under the file is made of it", async () => {
    const before = await readSettingsRevision(db());
    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    await saveDetectedMe(db(), "jira", "sanne@example.com", NOW);
    await forgetFound(db(), "jira", NOW);
    expect(await readSettingsRevision(db())).toBe(before + 3);
  });

  it("is the layer under settings.jsonc, by setting: a line of mine counts over it", async () => {
    await saveMappingFound(db(), { jira: jiraFound, azureDevOps: adoFound }, NOW);
    await saveDetectedMe(db(), "azureDevOps", "sanne@example.com", NOW);
    await saveDetectedMe(db(), "jira", null, NOW);
    expect(await readFoundSettings(db())).toEqual({
      "mapping.jira.storyPointsField": "customfield_10028",
      "mapping.jira.sprintField": "customfield_10020",
      "mapping.jira.kinds": { Bug: "bug" },
      "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"],
      "mapping.azureDevOps.kinds": { Bug: "bug" },
      "connections.azureDevOps.me": "sanne@example.com",
    });

    const settings = testSettings({ "mapping.jira.sprintField": "customfield_10099" }, db());
    expect(settings.values()["mapping.jira.storyPointsField"]).toBeUndefined();
    await settings.refound();
    expect(settings.values()).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.sprintField": "customfield_10099" });
    expect(myIdsOf(settings.values())).toEqual(["sanne@example.com"]);
    expect(settings.revision()).toBe(1);
  });

  it("is forgotten for a tool whose site changed, with whose its read token is, and kept for the other", async () => {
    await saveMappingFound(db(), { jira: jiraFound, azureDevOps: adoFound }, NOW);
    await saveDetectedMe(db(), "jira", "sanne@example.org", NOW);
    await saveDetectedMe(db(), "azureDevOps", "sanne@example.com", NOW);
    await forgetFound(db(), "jira", NOW);
    expect(await readFound(db())).toEqual({ mapping: { azureDevOps: adoFound }, me: { azureDevOps: "sanne@example.com" } });
    await forgetFound(db(), "azureDevOps", NOW);
    expect(await readFound(db())).toEqual({ mapping: {}, me: {} });
    // Forgetting where nothing was found is no trouble.
    await forgetFound(db(), "jira", NOW);
    expect(await readFoundSettings(db())).toEqual({});
  });

  it("reads as nothing found when what's stored isn't what it reads any more", async () => {
    await db().insert(appSettings).values([
      { key: "mapping-found", value: { jira: { storyPoints: "customfield_10016" } }, updatedAt: NOW },
      { key: "me-found", value: { jira: 7 }, updatedAt: NOW },
    ]);
    expect(await readMappingFound(db())).toEqual({});
    expect(await readFound(db())).toEqual({ mapping: {}, me: {} });
  });

  it("knows the people the sync has seen, and how many of a tool's items are stored", async () => {
    expect(await storedItemsOf(db(), "azureDevOps")).toBe(0);
    expect(await isKnownPerson(db(), "sanne@example.com")).toBe(false);
    await seedSampleData(db());
    const sources = (await db().select({ source: workItems.source }).from(workItems)).map((item) => item.source);
    const ofAdo = sources.filter((source) => source === "azure-devops").length;
    expect(ofAdo).toBeGreaterThan(0);
    expect(await storedItemsOf(db(), "azureDevOps")).toBe(ofAdo);
    expect(await storedItemsOf(db(), "jira")).toBe(sources.length - ofAdo);
    const [someone] = await db().select({ id: people.id }).from(people).limit(1);
    expect(await isKnownPerson(db(), someone!.id)).toBe(true);
    expect(await isKnownPerson(db(), "nobody-the-sync-saw@example.com")).toBe(false);
  });
});

describe("the restricted settings I said yes to", () => {
  it("are none until some are kept, then the last ones kept, whole", async () => {
    const kept = confirmedSettings(db(), () => NOW);
    expect(await kept.read()).toEqual({});
    await kept.write({ "connections.jira.address": "https://example.atlassian.net", "mapping.jira.kinds": { Bug: "bug" } });
    expect(await kept.read()).toEqual({ "connections.jira.address": "https://example.atlassian.net", "mapping.jira.kinds": { Bug: "bug" } });
    await kept.write({ "connections.azureDevOps.organization": "example" });
    expect(await kept.read()).toEqual({ "connections.azureDevOps.organization": "example" });
    // Another one opened on the same database reads the same: that's how the next start knows.
    expect(await confirmedSettings(db()).read()).toEqual({ "connections.azureDevOps.organization": "example" });
  });

  it("are kept in the database, at the time it's told, and are no change of what's built from the settings", async () => {
    await confirmedSettings(db(), () => NOW).write({ "connections.jira.address": "https://example.atlassian.net" });
    const [row] = await db().select().from(appSettings).where(eq(appSettings.key, "settings-confirmed"));
    expect(row).toMatchObject({ value: { "connections.jira.address": "https://example.atlassian.net" }, updatedAt: NOW });
    // The store counts a setting that came into use itself; a yes alone builds nothing again.
    expect(await readSettingsRevision(db())).toBe(0);
  });

  it("read as none when what's stored isn't what it reads", async () => {
    await db().insert(appSettings).values({ key: "settings-confirmed", value: "everything", updatedAt: NOW });
    expect(await confirmedSettings(db()).read()).toEqual({});
  });
});

describe("what a process built from the settings", () => {
  it("starts at no change on a database nobody set up", async () => {
    expect(await readSettingsRevision(db())).toBe(0);
    await db().insert(appSettings).values({ key: "settings-revision", value: "seven", updatedAt: NOW });
    expect(await readSettingsRevision(db())).toBe(0);
  });

  it("is built on first use, and again only after a setting, a secret or what was found changed", async () => {
    const settings = testSettings({}, db());
    let builds = 0;
    const built = fromSettings(db(), settings, () => Promise.resolve((builds += 1)));
    expect([await built(), await built()]).toEqual([1, 1]);

    settings.set({ "planning.days": "working" });
    expect([await built(), await built()]).toEqual([2, 2]);
    await secret("jira.read", "read", "read-1");
    expect(await built()).toBe(3);
    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    expect(await built()).toBe(4);
    await removeNamedSecret(db(), "jira.read", NOW);
    expect(await built()).toBe(5);

    // Nothing is built from a secret's day, a model's effort levels or what I said yes to.
    await secret("chat.key", "read", "llama-key");
    expect(await built()).toBe(6);
    await saveSecretDay(db(), "chat.key", "2027-03-01");
    await saveModelEfforts(db(), "http://localhost:8080/v1", "qwen4", ["low"], NOW);
    await confirmedSettings(db()).write({ "connections.jira.address": "https://example.atlassian.net" });
    expect(await built()).toBe(6);
  });

  it("isn't kept when building it failed: the next use tries again", async () => {
    let fails = true;
    const built = fromSettings(db(), testSettings(), () => (fails ? Promise.reject(new Error("the tool refused the token")) : Promise.resolve("built")));
    await expect(built()).rejects.toThrow("the tool refused the token");
    fails = false;
    expect(await built()).toBe("built");
  });
});

describe("what a reset forgets of the settings", () => {
  const fill = async () => {
    await secret("jira.read", "read", "read-1");
    await secret("chat.key", "read", "llama-key");
    await secret("spare", "write", "write-1");
    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    await saveDetectedMe(db(), "jira", "sanne@example.com", NOW);
    await saveModelEfforts(db(), "http://localhost:8080/v1", "qwen4", ["low"], NOW);
  };
  const names = async () => (await listSecrets(db())).map((one) => one.name);

  it("is nothing when neither the secrets nor settings.jsonc are reset", async () => {
    await fill();
    const before = await readSettingsRevision(db());
    await forgetSettings(db(), { secrets: false, settings: false }, NOW);
    expect(await names()).toEqual(["chat.key", "jira.read", "spare"]);
    expect(await readSettingsRevision(db())).toBe(before);
  });

  it("is every secret with the secrets, and what's kept under settings.jsonc with it, each without the other", async () => {
    await fill();
    const before = await readSettingsRevision(db());
    await forgetSettings(db(), { secrets: true, settings: false }, NOW);
    expect(await names()).toEqual([]);
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toEqual(["low"]);
    expect(await readSettingsRevision(db())).toBe(before + 1);

    await fill();
    await confirmedSettings(db(), () => NOW).write({ "ai.chat.address": "http://localhost:9931/v1" });
    await forgetSettings(db(), { secrets: false, settings: true }, NOW);
    expect(await names()).toEqual(["chat.key", "jira.read", "spare"]);
    expect(await readFound(db())).toEqual({ mapping: {}, me: {} });
    expect(await readModelEfforts(db(), "http://localhost:8080/v1", "qwen4")).toBeUndefined();
    expect(await confirmedSettings(db()).read()).toEqual({});
  });

  it("is everything but the count of changes with both", async () => {
    await fill();
    const before = await readSettingsRevision(db());
    await forgetSettings(db(), { secrets: true, settings: true }, NOW);
    expect(await names()).toEqual([]);
    expect(await settingKeys()).toEqual(["settings-revision"]);
    expect(await readSettingsRevision(db())).toBe(before + 1);
  });
});

describe("the move to settings.jsonc", () => {
  it("drops what Settings kept in the database before, and keeps the secrets and what sluis found (0026)", async () => {
    const statements = (await readFile(join(MIGRATIONS_FOLDER, "0026_settings_file.sql"), "utf8")).split("--> statement-breakpoint");
    expect(statements[0]).toContain('ALTER TABLE "app_secrets" ADD COLUMN "expires_at" date');
    const forget = statements.at(-1)!;
    expect(forget).toContain('DELETE FROM "app_settings"');

    // A database as the forms left it: the settings' rows, the found things and a secret under its usual name.
    await secret("jira.read", "read", "read-1", "2027-03-01");
    const old = ["jira", "azure-devops", "ai", "me", "mapping", "job-schedules", "notifications"];
    const stays = ["mapping-found", "model-efforts"];
    await db().insert(appSettings).values([...old, ...stays].map((key) => ({ key, value: {}, updatedAt: NOW })));
    await db().execute(sql.raw(forget));

    expect(await settingKeys()).toEqual(["mapping-found", "model-efforts", "settings-revision"]);
    expect(await readSettingsRevision(db())).toBe(1);
    expect(await listSecrets(db())).toEqual([{ name: "jira.read", use: "read", savedAt: NOW.toISOString(), expiresAt: "2027-03-01" }]);
    // And the token still opens for the setting that names it to start with.
    expect(of(await readToolAccess(db(), keys, valuesOf(JIRA), "read"), "jira")?.token).toBe("read-1");
  });

  it("comes after the move of the Models section's row to AI (0024), which still reads a database from before", async () => {
    const migration = await readFile(join(MIGRATIONS_FOLDER, "0024_ai_settings.sql"), "utf8");
    const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low", judgeEffort: "off" };
    await db().insert(appSettings).values({ key: "models", value: { chat, embeddings: null, duplicates: true }, updatedAt: NOW });
    await db().execute(sql.raw(migration));
    const rows = await db().select().from(appSettings);
    expect(rows.map((row) => [row.key, row.value])).toEqual([["ai", { enabled: true, chat, embeddings: null, duplicates: true }]]);
  });
});
