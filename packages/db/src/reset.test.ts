import { randomBytes } from "node:crypto";
import { RESET_PARTS, type DraftOp, type MappingFound } from "@planner/core";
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
import { createTestDb } from "./test-support";

const NOW = new Date("2026-12-08T10:00:00Z");
const keys = { settings: randomBytes(32), write: randomBytes(32) };
const CHAT = "http://localhost:8080/v1";
const found: MappingFound = { jira: { tool: "jira", at: NOW.toISOString(), problems: [], storyPoints: [{ id: "customfield_10016", name: "Story Points" }], sprint: [{ id: "customfield_10020", name: "Sprint" }], rank: [], startDate: [], boards: [] } };
const op: DraftOp = { kind: "update", itemId: "jira:jira/SHOP-1", fields: { title: "Clearer" } };

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  // Something in every part: synced items, a draft applied, duplicates, a chat, a job's run, and what the database keeps for the settings:
  // the secrets, what was found in the tools, a model's effort levels and what I said yes to.
  await seedSampleData(db);
  await db.insert(draftBatches).values({ id: "b1", author: "me" });
  await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op, state: "applied", appliedChangeId: "c1" });
  await db.insert(appliedChanges).values({ id: "c1", draftId: "d1", system: "jira", itemId: "jira:jira/SHOP-1", op });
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

  it("forgets the jobs' runs and nothing the settings keep: when they run is a line of settings.jsonc", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["jobs"], NOW);
    expect(await rowsIn(jobRuns)).toBe(0);
    expect(await secretNames()).toEqual(ALL_SECRETS);
    expect(await readSettingsRevision(db)).toBe(before);
  });

  it("takes every secret with Secrets, also one no setting names, which new keys need, and leaves what's kept for the settings", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["secrets"], NOW);
    expect(await rowsIn(appSecrets)).toBe(0);
    expect(await readFound(db)).toEqual({ mapping: found, me: { jira: "anna@example.com" } });
    expect(await readModelEfforts(db, CHAT, "qwen")).toEqual(["low", "high"]);
    expect(await confirmedSettings(db).read()).toEqual({ "connections.jira.address": "https://example.atlassian.net" });
    // Counted on, never back: what a process built from the settings is built again.
    expect(await readSettingsRevision(db)).toBe(before + 1);
  });

  it("takes what's kept under settings.jsonc with it: what was found in the tools, the models' levels and my yes to its lines; and leaves the secrets", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["settings"], NOW);
    expect(await readFound(db)).toEqual({ mapping: {}, me: {} });
    expect(await readModelEfforts(db, CHAT, "qwen")).toBeUndefined();
    expect(await confirmedSettings(db).read()).toEqual({});
    expect(await secretNames()).toEqual(ALL_SECRETS);
    expect(await readSettingsRevision(db)).toBe(before + 1);
  });

  it("knows every table: each is in a part, or is a setting", async () => {
    const parted = new Set(Object.values(RESET_TABLES).flatMap((tables) => tables.map((table) => getTableName(table))));
    // app_settings and app_secrets are emptied by key (settings.ts).
    const byKey = new Set(["app_settings", "app_secrets"]);
    const tables = await rowsOf<{ name: string }>(db, sql`select tablename as name from pg_tables where schemaname = 'public'`);
    expect(tables.length).toBeGreaterThan(10);
    for (const { name } of tables) expect([name, parted.has(name) || byKey.has(name)]).toEqual([name, true]);
    // And every part of the page does something here: with its tables, or by key. variables.jsonc is a file and nothing else.
    for (const part of RESET_PARTS) expect([part, Boolean(RESET_TABLES[part]) || part === "secrets" || part === "settings" || part === "variables"]).toEqual([part, true]);
  });
});
