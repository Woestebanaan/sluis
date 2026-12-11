import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { adoMappingSchema, jiraMappingSchema, NO_AI, type AdoConnection, type AdoFound, type JiraConnection, type JiraFound } from "@planner/core";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Connection } from "./client";
import { MIGRATIONS_FOLDER } from "./migrations-folder";
import { appSecrets, appSettings, workItems } from "./schema";
import { openSecret, sealSecret, type SettingsKeys } from "./secrets";
import { seedSampleData } from "./seed";
import {
  importMapping,
  listSecrets,
  readMapping,
  readMappingFound,
  readMe,
  readMyIds,
  saveChosenMe,
  saveDetectedMe,
  readAgentModel,
  readConnections,
  readModelAccess,
  readModelEfforts,
  readAiSettings,
  readSettingsRevision,
  readSettingsView,
  readToolAccess,
  removeConnection,
  removeNamedSecret,
  saveNamedSecret,
  saveAdoConnection,
  saveAdoMapping,
  saveJiraConnection,
  saveJiraMapping,
  saveMappingFound,
  saveModelEfforts,
  saveAiSettings,
  SettingsError,
} from "./settings";
import { createTestDb } from "./test-support";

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

const jira: JiraConnection = { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: "2027-03-01", writeTokenExpiresAt: null };
const ado: AdoConnection = { org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null };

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

  it("are listed by name with what they're for and when they were saved, never with their value", async () => {
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "a-secret-value" }, at);
    await saveNamedSecret(db(), keys, { name: "apply.token", use: "write", value: "another-secret-value" }, at);
    const listed = await listSecrets(db());
    expect(listed).toEqual([
      { name: "apply.token", use: "write", savedAt: "2026-12-11T10:00:00.000Z" },
      { name: "my-token", use: "read", savedAt: "2026-12-11T10:00:00.000Z" },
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

  it("are the same secrets the forms save: a read token saved by its name is the one the sync reads with", async () => {
    await saveJiraConnection(db(), keys, jira, at);
    await saveNamedSecret(db(), keys, { name: "jira.read", use: "read", value: "saved-on-the-secrets-page" }, at);
    expect((await readToolAccess(db(), keys, "read")).jira?.token).toBe("saved-on-the-secrets-page");
    expect((await readSettingsView(db(), keys, { sampleData: false })).jira).toMatchObject({ readToken: true, writeToken: false });
  });

  it("never serve the other use: a write token saved for reading isn't changed with, and it says what to do", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1" }, at);
    await saveNamedSecret(db(), keys, { name: "jira.write", use: "read", value: "sealed-with-the-jobs-key" }, at);
    const access = await readToolAccess(db(), keys, "write");
    expect(JSON.stringify(access)).not.toContain("sealed-with-the-jobs-key");
    expect(JSON.stringify(access)).toContain("is saved for reading, and it's needed for changing. Save it again in Settings, under Secrets, for changing.");
  });

  it("replace what's there under the name, and count as a change of the settings", async () => {
    const before = await readSettingsRevision(db());
    await saveNamedSecret(db(), keys, { name: "my-token", use: "read", value: "first" }, at);
    await saveNamedSecret(db(), keys, { name: "my-token", use: "write", value: "second" }, new Date("2026-12-12T10:00:00Z"));
    expect(await listSecrets(db())).toEqual([{ name: "my-token", use: "write", savedAt: "2026-12-12T10:00:00.000Z" }]);
    expect(await readSettingsRevision(db())).toBe(before + 2);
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
    await expect(saveNamedSecret(db(), { settings: keys.settings! }, { name: "apply.token", use: "write", value: "write-me" }, at)).rejects.toThrow(
      "The secret apply.token can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.",
    );
    expect(await listSecrets(db())).toEqual([]);
  });
});

describe("the connections", () => {
  it("are none until I save one", async () => {
    expect(await readConnections(db())).toEqual({ jira: null, azureDevOps: null });
    expect(await readToolAccess(db(), keys, "read")).toEqual({ mapping: { jiraBoards: [] }, mappingFound: {}, problems: [] });
    expect(await readSettingsRevision(db())).toBe(0);
  });

  it("keep a token sealed, and hand it only to the side that needs it", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1", writeToken: "write-1" }, NOW);

    const rows = await db().select().from(appSecrets);
    expect(rows.map((row) => [row.name, row.key]).sort()).toEqual([["jira.read", "settings"], ["jira.write", "write"]]);
    expect(JSON.stringify(rows)).not.toMatch(/read-1|write-1/);

    expect(await readToolAccess(db(), keys, "read")).toMatchObject({ jira: { baseUrl: jira.baseUrl, email: jira.email, projects: ["SHOP"], token: "read-1" }, problems: [] });
    expect((await readToolAccess(db(), keys, "write")).jira?.token).toBe("write-1");
  });

  it("never tell the page a token: only that one is saved", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1" }, NOW);
    const view = await readSettingsView(db(), keys, { sampleData: false });
    expect(view.jira).toEqual({ ...jira, readToken: true, writeToken: false });
    expect(view.canSave).toEqual({ tokens: true, writeTokens: true });
    expect(JSON.stringify(view)).not.toContain("read-1");
  });

  it("the worker can't open a write token", async () => {
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1", writeToken: "write-1" }, NOW);
    expect((await readToolAccess(db(), workerKeys, "read")).azureDevOps?.token).toBe("read-1");
    const write = await readToolAccess(db(), workerKeys, "write");
    expect(write.azureDevOps).toEqual({ org: "example", projects: ["Phoenix"] });
    expect(write.problems[0]).toMatch(/Azure DevOps's write token is saved, but this part of sluis has no key to open it/);
  });

  it("say which token is missing and where to add it", async () => {
    await saveJiraConnection(db(), keys, jira, NOW);
    expect((await readToolAccess(db(), keys, "read")).problems).toEqual(["Jira has no read token, so nothing can be read from it. Add one in Settings, under Connections."]);
    expect((await readToolAccess(db(), keys, "write")).problems[0]).toMatch(/read-only here/);
  });

  it("say so when a token was sealed with a key that has since changed", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1" }, NOW);
    const access = await readToolAccess(db(), { settings: randomBytes(32) }, "read");
    expect(access.jira).not.toHaveProperty("token");
    expect(access.problems[0]).toMatch(/sealed with another key than this data folder's.*Save it again in Settings, under Connections/);
  });

  it("keep a saved token when I save the connection without one, and remove it on null", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1", writeToken: "write-1" }, NOW);
    await saveJiraConnection(db(), keys, { ...jira, projects: ["SHOP", "PAY"], writeToken: null }, NOW);
    expect((await readToolAccess(db(), keys, "read")).jira).toMatchObject({ projects: ["SHOP", "PAY"], token: "read-1" });
    expect((await readToolAccess(db(), keys, "write")).jira).not.toHaveProperty("token");
  });

  it("save nothing when the api has no key to seal a token with", async () => {
    await expect(saveJiraConnection(db(), {}, { ...jira, readToken: "read-1" }, NOW)).rejects.toThrow(/has no key to seal it with. Start sluis again/);
    await expect(saveJiraConnection(db(), workerKeys, { ...jira, writeToken: "write-1" }, NOW)).rejects.toThrow(SettingsError);
    expect(await readConnections(db())).toEqual({ jira: null, azureDevOps: null });
    expect(await readSettingsRevision(db())).toBe(0);
    // Without a token there's nothing to seal, so the rest saves.
    await saveJiraConnection(db(), {}, jira, NOW);
    expect((await readConnections(db())).jira).toEqual(jira);
  });

  it("go with their tokens when I remove them", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1", writeToken: "write-1" }, NOW);
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-2" }, NOW);
    await removeConnection(db(), "jira", NOW);
    expect(await readConnections(db())).toEqual({ jira: null, azureDevOps: ado });
    expect((await db().select({ name: appSecrets.name }).from(appSecrets)).map((row) => row.name)).toEqual(["azure-devops.read"]);
  });

  it("count every change", async () => {
    await saveJiraConnection(db(), keys, jira, NOW);
    await saveAiSettings(db(), keys, { ...NO_AI, duplicates: true }, NOW);
    await removeConnection(db(), "jira", NOW);
    expect(await readSettingsRevision(db())).toBe(3);
  });

  it("refuse another Azure DevOps organization while the first one's items are stored", async () => {
    await saveAdoConnection(db(), keys, ado, NOW);
    await saveAdoConnection(db(), keys, { ...ado, org: "other" }, NOW);
    await saveAdoConnection(db(), keys, { ...ado, org: "example" }, NOW);
    await seedSampleData(db());
    const items = (await db().select({ id: workItems.id }).from(workItems)).filter((item) => item.id.startsWith("ado:")).length;
    expect(items).toBeGreaterThan(0);
    await expect(saveAdoConnection(db(), keys, { ...ado, org: "other" }, NOW)).rejects.toThrow(new RegExp(`holds ${items} work items read from the organization "example".*start with a new, empty database`));
    expect((await readConnections(db())).azureDevOps?.org).toBe("example");
    // The same organization, written another way or with other projects, is no switch.
    await saveAdoConnection(db(), keys, { ...ado, org: "Example", projects: ["Phoenix", "Atlas"] }, NOW);
    expect((await readConnections(db())).azureDevOps?.projects).toEqual(["Phoenix", "Atlas"]);
  });
});

describe("AI and its models", () => {
  const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low" as const, judgeEffort: "off" as const };

  it("is off, with no models and duplicate detection off, until I save it", async () => {
    expect(await readAiSettings(db())).toEqual(NO_AI);
    expect(await readAgentModel(db(), keys)).toEqual({ chat: null });
    expect(await readModelAccess(db(), keys)).toEqual({ ...NO_AI, problems: [] });
  });

  it("give the worker and the agent the chat model with its key, and the page only that a key is saved", async () => {
    await saveAiSettings(db(), keys, { enabled: true, chat: { ...chat, apiKey: "llama-key" }, embeddings: { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b" }, duplicates: true }, NOW);
    expect(await readModelAccess(db(), workerKeys)).toEqual({ enabled: true, chat, embeddings: { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b" }, duplicates: true, chatKey: "llama-key", problems: [] });
    expect(await readAgentModel(db(), keys)).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "low", apiKey: "llama-key" } });
    const view = await readSettingsView(db(), keys, { sampleData: true });
    expect(view.ai.enabled).toBe(true);
    expect(view.ai.chat).toEqual({ ...chat, apiKey: true });
    expect(view.sampleData).toBe(true);
    expect(JSON.stringify(view)).not.toContain("llama-key");
  });

  it("work without a key, for a server that asks for none", async () => {
    await saveAiSettings(db(), {}, { enabled: true, chat, embeddings: null, duplicates: false }, NOW);
    expect(await readAgentModel(db(), {})).toEqual({ chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: "low" } });
  });

  it("turned off, give the agent no model, and keep the models and their keys for when it's on again", async () => {
    await saveAiSettings(db(), keys, { enabled: false, chat: { ...chat, apiKey: "llama-key" }, embeddings: null, duplicates: true }, NOW);
    expect(await readAgentModel(db(), keys)).toEqual({ chat: null });
    expect(await readModelAccess(db(), workerKeys)).toMatchObject({ enabled: false, chat, chatKey: "llama-key" });
    expect((await readSettingsView(db(), keys, { sampleData: false })).ai).toMatchObject({ enabled: false, chat: { ...chat, apiKey: true } });
    await saveAiSettings(db(), keys, { enabled: true, chat, embeddings: null, duplicates: true }, NOW);
    expect(await readAgentModel(db(), keys)).toMatchObject({ chat: { model: chat.model, apiKey: "llama-key" } });
  });

  it("can't be turned on without a chat model", async () => {
    await expect(saveAiSettings(db(), keys, { enabled: true, chat: null, embeddings: null, duplicates: false }, NOW)).rejects.toThrow(/AI needs a chat model.*Nothing was saved\./);
    expect(await readAiSettings(db())).toEqual(NO_AI);
  });

  it("move from the row the Models section saved, on while it named a chat model, as the agent was then", async () => {
    const migration = await readFile(join(MIGRATIONS_FOLDER, "0024_ai_settings.sql"), "utf8");
    const old = (value: unknown) => db().insert(appSettings).values({ key: "models", value, updatedAt: NOW });
    await old({ chat, embeddings: null, duplicates: true });
    await db().execute(sql.raw(migration));
    expect(await readAiSettings(db())).toEqual({ enabled: true, chat, embeddings: null, duplicates: true });
    expect((await db().select().from(appSettings)).map((row) => row.key)).not.toContain("models");

    // Without a chat model it was no agent, so AI starts off.
    await db().delete(appSettings);
    await old({ chat: null, embeddings: null, duplicates: false });
    await db().execute(sql.raw(migration));
    expect(await readAiSettings(db())).toEqual(NO_AI);
  });

  it("keep a key for the embeddings server too: opened for the worker, only \"saved\" for the page, and never the agent's", async () => {
    const embeddings = { baseUrl: "https://api.example.com/v1", model: "text-embedding-3-small" };
    await saveAiSettings(db(), keys, { enabled: true, chat: { ...chat, apiKey: "llama-key" }, embeddings: { ...embeddings, apiKey: "embeddings-key" }, duplicates: true }, NOW);
    expect(await readAiSettings(db())).toEqual({ enabled: true, chat, embeddings, duplicates: true });
    expect(await readModelAccess(db(), workerKeys)).toEqual({ enabled: true, chat, embeddings, duplicates: true, chatKey: "llama-key", embeddingsKey: "embeddings-key", problems: [] });
    expect(JSON.stringify(await readAgentModel(db(), keys))).not.toContain("embeddings-key");
    const view = await readSettingsView(db(), keys, { sampleData: false });
    expect(view.ai.embeddings).toEqual({ ...embeddings, apiKey: true });
    expect(JSON.stringify(view)).not.toContain("embeddings-key");
    // Sealed, as every secret is.
    expect(JSON.stringify(await db().select().from(appSecrets))).not.toContain("embeddings-key");

    // Saved again without a key, the key stays; without the embeddings model, it goes, and the chat model's stays.
    await saveAiSettings(db(), keys, { enabled: true, chat, embeddings, duplicates: true }, NOW);
    expect((await readModelAccess(db(), workerKeys)).embeddingsKey).toBe("embeddings-key");
    await saveAiSettings(db(), keys, { enabled: true, chat, embeddings: null, duplicates: true }, NOW);
    expect((await db().select().from(appSecrets)).map((row) => row.name)).toEqual(["chat.key"]);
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

  it("drop the key with the chat model", async () => {
    await saveAiSettings(db(), keys, { enabled: true, chat: { ...chat, apiKey: "llama-key" }, embeddings: null, duplicates: false }, NOW);
    await saveAiSettings(db(), keys, { enabled: false, chat: null, embeddings: null, duplicates: false }, NOW);
    expect(await db().select().from(appSecrets)).toEqual([]);
  });
});

describe("who I am in each tool", () => {
  it("is nobody until the sync asked, then the read token's owner, then whom I chose instead", async () => {
    expect(await readMyIds(db())).toEqual([]);
    expect((await readSettingsView(db(), keys, { sampleData: false })).me).toEqual({ jira: { chosen: null, detected: null }, azureDevOps: { chosen: null, detected: null } });

    await saveDetectedMe(db(), "azure-devops", "sanne@example.com", NOW);
    await saveDetectedMe(db(), "jira", null, NOW);
    expect(await readMyIds(db())).toEqual(["sanne@example.com"]);
    expect(await readMe(db())).toEqual({ jira: { chosen: null, detected: null }, azureDevOps: { chosen: null, detected: "sanne@example.com" } });

    await saveChosenMe(db(), "azure-devops", "tom@example.com", NOW);
    expect(await readMyIds(db())).toEqual(["tom@example.com"]);
    // A later sync finds the token's owner again: my choice stays.
    await saveDetectedMe(db(), "azure-devops", "sanne@example.com", NOW);
    expect((await readSettingsView(db(), keys, { sampleData: false })).me.azureDevOps).toEqual({ chosen: "tom@example.com", detected: "sanne@example.com" });

    await saveChosenMe(db(), "azure-devops", null, NOW);
    expect(await readMyIds(db())).toEqual(["sanne@example.com"]);
  });

  it("goes with the connection when I remove it", async () => {
    await saveAdoConnection(db(), keys, ado, NOW);
    await saveDetectedMe(db(), "azure-devops", "sanne@example.com", NOW);
    await saveDetectedMe(db(), "jira", "sanne@example.com", NOW);
    await removeConnection(db(), "azure-devops", NOW);
    expect(await readMe(db())).toEqual({ jira: { chosen: null, detected: "sanne@example.com" }, azureDevOps: { chosen: null } });
  });
});

describe("the mapping", () => {
  const AT = "2030-01-01T00:00:00.000Z";
  const jiraFields = jiraMappingSchema.parse({ storyPointsField: "customfield_10016", sprintField: "customfield_10020", kinds: { Bug: "bug" } });
  const adoFields = adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.Effort", boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] });
  const jiraFound: JiraFound = {
    at: AT,
    problems: [],
    storyPoints: [{ id: "customfield_10028", name: "Story Points" }],
    sprint: [{ id: "customfield_10020", name: "Sprint" }],
    rank: [],
    startDate: [],
    boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }],
  };
  const adoFound: AdoFound = { at: AT, problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints"], boards: [] };

  it("is none until a tool's part is saved, and each tool's part is saved by itself", async () => {
    expect(await readMapping(db())).toEqual({ jiraBoards: [] });
    await saveJiraMapping(db(), { fields: jiraFields, boards: [43, 43, 57] }, NOW);
    expect(await readMapping(db())).toEqual({ jira: jiraFields, jiraBoards: [43, 57] });
    await saveAdoMapping(db(), { fields: adoFields }, NOW);
    expect(await readMapping(db())).toEqual({ jira: jiraFields, azureDevOps: adoFields, jiraBoards: [43, 57] });
    // Jira's part again leaves Azure DevOps's as it is.
    await saveJiraMapping(db(), { fields: { ...jiraFields, startDateField: "customfield_10015" }, boards: [] }, NOW);
    expect(await readMapping(db())).toEqual({ jira: { ...jiraFields, startDateField: "customfield_10015" }, azureDevOps: adoFields, jiraBoards: [] });
  });

  it("is what readers and writers are built from, so saving it counts as a change of the settings", async () => {
    const before = await readSettingsRevision(db());
    await saveAdoMapping(db(), { fields: adoFields }, NOW);
    expect(await readSettingsRevision(db())).toBe(before + 1);
    expect((await readToolAccess(db(), workerKeys, "read")).mapping).toEqual({ azureDevOps: adoFields, jiraBoards: [] });
    expect((await readToolAccess(db(), keys, "write")).mapping?.azureDevOps).toEqual(adoFields);
  });

  it("shows on the settings page with what the worker found to pick from", async () => {
    await saveJiraMapping(db(), { fields: jiraFields, boards: [43] }, NOW);
    await saveMappingFound(db(), { jira: jiraFound }, NOW);
    const view = await readSettingsView(db(), keys, { sampleData: false });
    expect(view.mapping).toEqual({ jira: jiraFields, jiraBoards: [43] });
    expect(view.mappingFound).toEqual({ jira: jiraFound });
  });

  it("gets a missing part filled in from what the worker found, which then counts as a change", async () => {
    const before = await readSettingsRevision(db());
    expect(await saveMappingFound(db(), { jira: jiraFound, azureDevOps: adoFound }, NOW)).toEqual(["jira", "azureDevOps"]);
    const mapping = await readMapping(db());
    expect(mapping.jira).toMatchObject({ storyPointsField: "customfield_10028", sprintField: "customfield_10020", kinds: { Bug: "bug" } });
    expect(mapping.azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
    expect(mapping.jiraBoards).toEqual([]);
    expect(await readSettingsRevision(db())).toBe(before + 1);
  });

  it("keeps a part I saved whatever the worker finds later, and a later look changes nothing readers are built from", async () => {
    await saveJiraMapping(db(), { fields: jiraFields, boards: [43] }, NOW);
    const before = await readSettingsRevision(db());
    expect(await saveMappingFound(db(), { jira: jiraFound }, NOW)).toEqual([]);
    expect((await readMapping(db())).jira).toEqual(jiraFields);
    expect(await readSettingsRevision(db())).toBe(before);
    // A look in one tool keeps what was found in the other.
    await saveMappingFound(db(), { azureDevOps: { ...adoFound, storyPoints: [], problems: ["Read project Phoenix: refused."] } }, NOW);
    expect(await readMappingFound(db())).toEqual({ jira: jiraFound, azureDevOps: { ...adoFound, storyPoints: [], problems: ["Read project Phoenix: refused."] } });
    expect((await readMapping(db())).azureDevOps).toBeUndefined();
  });

  it("takes a mapping from a file once, when none is saved yet, and never over what's saved", async () => {
    const fromFile = { jira: jiraFields, azureDevOps: adoFields, jiraBoards: [42] };
    const before = await readSettingsRevision(db());
    expect(await importMapping(db(), fromFile, NOW)).toBe(true);
    expect(await readMapping(db())).toEqual(fromFile);
    expect(await readSettingsRevision(db())).toBe(before + 1);

    await saveJiraMapping(db(), { fields: jiraFields, boards: [43] }, NOW);
    expect(await importMapping(db(), fromFile, NOW)).toBe(false);
    expect((await readMapping(db())).jiraBoards).toEqual([43]);
  });

  it("goes with its tool's connection: another site has other field ids", async () => {
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-1" }, NOW);
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-2" }, NOW);
    await saveJiraMapping(db(), { fields: jiraFields, boards: [43] }, NOW);
    await saveAdoMapping(db(), { fields: adoFields }, NOW);
    await saveMappingFound(db(), { jira: jiraFound, azureDevOps: adoFound }, NOW);

    await removeConnection(db(), "jira", NOW);
    expect(await readMapping(db())).toEqual({ azureDevOps: adoFields, jiraBoards: [] });
    expect(await readMappingFound(db())).toEqual({ azureDevOps: adoFound });
  });

  it("reads as none when what's stored isn't a mapping any more", async () => {
    await importMapping(db(), { jira: { storyPointsField: "x" }, jiraBoards: [] } as never, NOW);
    expect(await readMapping(db())).toEqual({ jiraBoards: [] });
  });
});
