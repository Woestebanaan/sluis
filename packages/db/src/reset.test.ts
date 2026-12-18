import { randomBytes } from "node:crypto";
import { DEFAULT_SETTINGS, RESET_PARTS, secretsResetBy, settingsResetBy, type DraftOp, type MappingFound } from "@planner/core";
import { count, getTableName, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listChats, saveChat } from "./chats";
import type { Db } from "./client";
import { startJobRun } from "./jobs";
import { rowsOf } from "./raw";
import { RESET_TABLES, resetData } from "./reset";
import { appliedChanges, appSecrets, draftBatches, drafts, duplicateCandidates, jobRuns, workItems, workItemVersions } from "./schema";
import { seedSampleData } from "./seed";
import { confirmedSettings, listSecrets, readFound, readModelEfforts, readSettingsRevision, saveDetectedMe, saveMappingFound, saveModelEfforts, saveNamedSecret } from "./settings";
import { createTestDb, testSettings } from "./test-support";

const NOW = new Date("2026-12-08T10:00:00Z");
const keys = { settings: randomBytes(32), write: randomBytes(32) };
const CHAT = "http://localhost:8080/v1";
const found: MappingFound = { jira: { at: NOW.toISOString(), problems: [], storyPoints: [{ id: "customfield_10016", name: "Story Points" }], sprint: [{ id: "customfield_10020", name: "Sprint" }], rank: [], startDate: [], boards: [] } };
const op: DraftOp = { kind: "update", itemId: "jira:SHOP-1", fields: { title: "Clearer" } };

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  // Something in every part: synced items, a draft applied, duplicates, a chat, a job's run, and what the database keeps for the settings:
  // the secrets, what was found in the tools, a model's effort levels and what I said yes to.
  await seedSampleData(db);
  await db.insert(draftBatches).values({ id: "b1", author: "me" });
  await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op, state: "applied", appliedChangeId: "c1" });
  await db.insert(appliedChanges).values({ id: "c1", draftId: "d1", system: "jira", itemId: "jira:SHOP-1", op });
  await saveChat(db, "one", { title: "First", messages: [] }, NOW);
  await startJobRun(db, "sync.poll", NOW);
  await saveNamedSecret(db, keys, { name: "jira.read", use: "read", value: "not-a-token-1" }, NOW);
  await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "not-a-token-2" }, NOW);
  await saveNamedSecret(db, keys, { name: "chat.key", use: "read", value: "not-a-key" }, NOW);
  await saveNamedSecret(db, keys, { name: "spare", use: "read", value: "not-a-token-3" }, NOW);
  await saveMappingFound(db, found, NOW);
  await saveDetectedMe(db, "jira", "anna@example.com", NOW);
  await saveModelEfforts(db, CHAT, "qwen", ["low", "high"], NOW);
  await confirmedSettings(db, () => NOW).write({ "connections.jira.address": "https://example.atlassian.net" });
});
afterEach(async () => {
  await close();
});

const rowsIn = async (table: PgTable) => (await db.select({ n: count() }).from(table))[0]?.n ?? 0;
const secretNames = async () => (await listSecrets(db)).map((secret) => secret.name);
const ALL_SECRETS = ["chat.key", "jira.read", "jira.write", "spare"];

describe("resetData", () => {
  it("empties the parts it's given and leaves the rest as it was", async () => {
    expect(await rowsIn(workItems)).toBeGreaterThan(0);
    expect(await rowsIn(duplicateCandidates)).toBeGreaterThan(0);
    const before = await readSettingsRevision(db);

    await resetData(db, ["chats", "duplicates"], NOW);
    expect(await listChats(db)).toEqual([]);
    expect(await rowsIn(duplicateCandidates)).toBe(0);
    expect(await rowsIn(workItems)).toBeGreaterThan(0);
    expect(await rowsIn(drafts)).toBe(1);
    // Nothing the database keeps for the settings is touched, so nothing built from them is built again.
    expect(await secretNames()).toEqual(ALL_SECRETS);
    expect(await readFound(db)).toEqual({ mapping: found, me: { jira: "anna@example.com" } });
    expect(await confirmedSettings(db).read()).toEqual({ "connections.jira.address": "https://example.atlassian.net" });
    expect(await readSettingsRevision(db)).toBe(before);
  });

  it("empties the synced tables whole, sync state too, so a tool still connected is read in full again", async () => {
    await resetData(db, ["items"], NOW);
    for (const table of RESET_TABLES.items ?? []) expect([getTableName(table), await rowsIn(table)]).toEqual([getTableName(table), 0]);
    expect(await rowsIn(workItemVersions)).toBe(0);
    // Drafts are mine, not the sync's: they stay until I reset them.
    expect([await rowsIn(drafts), await rowsIn(appliedChanges)]).toEqual([1, 1]);
    expect(await secretNames()).toEqual(ALL_SECRETS);
  });

  it("empties the drafts with the history of what was applied", async () => {
    await resetData(db, ["drafts"], NOW);
    expect([await rowsIn(drafts), await rowsIn(appliedChanges), await rowsIn(draftBatches)]).toEqual([0, 0, 0]);
  });

  it("forgets the jobs' runs: when they run is a line of settings.jsonc, which isn't the database's to put back", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["jobs"], NOW, secretsResetBy(["jobs"], DEFAULT_SETTINGS));
    expect(await rowsIn(jobRuns)).toBe(0);
    expect(await secretNames()).toEqual(ALL_SECRETS);
    expect(await readSettingsRevision(db)).toBe(before);
  });

  it("takes what was found in the tools and the tokens the connections name with the connections, and leaves AI", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["connections"], NOW, secretsResetBy(["connections"], DEFAULT_SETTINGS));
    expect(await readFound(db)).toEqual({ mapping: {}, me: {} });
    expect(await secretNames()).toEqual(["chat.key", "spare"]);
    expect(await readModelEfforts(db, CHAT, "qwen")).toEqual(["low", "high"]);
    // Counted on, never back: what a process built from the settings is built again.
    expect(await readSettingsRevision(db)).toBe(before + 1);
  });

  it("takes the secret a setting names, also one of my own naming, and no other", async () => {
    const mine = testSettings({ "connections.jira.readToken": "${secret:spare}" }).values();
    await resetData(db, ["connections"], NOW, secretsResetBy(["connections"], mine));
    // jira.read is no setting's any more, so it's mine to remove under Secrets.
    expect(await secretNames()).toEqual(["chat.key", "jira.read"]);
  });

  it("takes my yes to the settings that are reset, so a line the file keeps waits to be asked about, and leaves any other yes", async () => {
    await confirmedSettings(db, () => NOW).write({ "connections.jira.address": "https://example.atlassian.net", "mapping.jira.rankField": "customfield_10100", "ai.chat.address": "http://localhost:9931/v1" });
    await resetData(db, ["connections"], NOW, [], settingsResetBy(["connections"]));
    expect(await confirmedSettings(db).read()).toEqual({ "ai.chat.address": "http://localhost:9931/v1" });

    // The jobs' settings decide nothing a yes is asked for: the rest stays as it is.
    await resetData(db, ["jobs"], NOW, [], settingsResetBy(["jobs"]));
    expect(await confirmedSettings(db).read()).toEqual({ "ai.chat.address": "http://localhost:9931/v1" });
  });

  it("takes no secret along when it's told of none", async () => {
    await resetData(db, ["connections"], NOW);
    expect(await secretNames()).toEqual(ALL_SECRETS);
    expect(await readFound(db)).toEqual({ mapping: {}, me: {} });
  });

  it("takes the models' keys and the effort levels their servers named with AI, and leaves the connections", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["ai"], NOW, secretsResetBy(["ai"], DEFAULT_SETTINGS));
    expect(await secretNames()).toEqual(["jira.read", "jira.write", "spare"]);
    expect(await readModelEfforts(db, CHAT, "qwen")).toBeUndefined();
    expect(await readFound(db)).toEqual({ mapping: found, me: { jira: "anna@example.com" } });
    expect(await readSettingsRevision(db)).toBe(before + 1);
  });

  it("leaves no secret at all with the connections and AI, which new keys need", async () => {
    await resetData(db, ["connections", "ai", "keys"], NOW, secretsResetBy(["connections", "ai", "keys"], DEFAULT_SETTINGS));
    // Also the one no setting names: none could be opened with the new keys.
    expect(await rowsIn(appSecrets)).toBe(0);
    expect(await readFound(db)).toEqual({ mapping: {}, me: {} });
    expect(await readModelEfforts(db, CHAT, "qwen")).toBeUndefined();
  });

  it("knows every table: each is in a part, or is a setting", async () => {
    const parted = new Set(Object.values(RESET_TABLES).flatMap((tables) => tables.map((table) => getTableName(table))));
    // app_settings and app_secrets are emptied by key (settings.ts).
    const byKey = new Set(["app_settings", "app_secrets"]);
    const tables = await rowsOf<{ name: string }>(db, sql`select tablename as name from pg_tables where schemaname = 'public'`);
    expect(tables.length).toBeGreaterThan(10);
    for (const { name } of tables) expect([name, parted.has(name) || byKey.has(name)]).toEqual([name, true]);
    // And every part of the page does something here, except new keys, which are the data folder's.
    for (const part of RESET_PARTS) if (part !== "keys") expect([part, Boolean(RESET_TABLES[part]) || part === "connections" || part === "ai"]).toEqual([part, true]);
  });
});
