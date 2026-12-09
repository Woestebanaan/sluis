import { randomBytes } from "node:crypto";
import { NO_AI, NOBODY, RESET_PARTS, type DraftOp } from "@planner/core";
import { count, eq, getTableName, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listChats, saveChat } from "./chats";
import type { Db } from "./client";
import { readJobSchedules, saveJobSchedules, startJobRun } from "./jobs";
import { rowsOf } from "./raw";
import { RESET_TABLES, resetData } from "./reset";
import { appliedChanges, appSecrets, appSettings, draftBatches, drafts, duplicateCandidates, jobRuns, workItems, workItemVersions } from "./schema";
import { seedSampleData } from "./seed";
import { readAiSettings, readConnections, readMe, readSettingsRevision, saveAiSettings, saveChosenMe, saveJiraConnection } from "./settings";
import { createTestDb } from "./test-support";

const NOW = new Date("2026-12-08T10:00:00Z");
const keys = { settings: randomBytes(32), write: randomBytes(32) };
const jira = { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: null, writeTokenExpiresAt: null };
const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low" as const, judgeEffort: "off" as const };
const op: DraftOp = { kind: "update", itemId: "jira:SHOP-1", fields: { title: "Clearer" } };

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  // Something in every part: synced items, a draft applied, duplicates, a chat, a job's run and schedule, the settings with their secrets.
  await seedSampleData(db);
  await db.insert(draftBatches).values({ id: "b1", author: "me" });
  await db.insert(drafts).values({ id: "d1", batchId: "b1", author: "me", reason: "", op, state: "applied", appliedChangeId: "c1" });
  await db.insert(appliedChanges).values({ id: "c1", draftId: "d1", system: "jira", itemId: "jira:SHOP-1", op });
  await saveChat(db, "one", { title: "First", messages: [] }, NOW);
  await startJobRun(db, "sync.poll", NOW);
  await saveJobSchedules(db, await readJobSchedules(db), NOW);
  await saveJiraConnection(db, keys, { ...jira, readToken: "read-1", writeToken: "write-1" }, NOW);
  await saveAiSettings(db, keys, { enabled: true, chat: { ...chat, apiKey: "chat-1" }, embeddings: null, duplicates: true }, NOW);
  await saveChosenMe(db, "jira", "anna@example.com", NOW);
});
afterEach(async () => {
  await close();
});

const rowsIn = async (table: PgTable) => (await db.select({ n: count() }).from(table))[0]?.n ?? 0;
const schedulesSaved = async () => (await db.select().from(appSettings).where(eq(appSettings.key, "job-schedules"))).length > 0;

describe("resetData", () => {
  it("empties the parts it's given and leaves the rest as it was", async () => {
    expect(await rowsIn(workItems)).toBeGreaterThan(0);
    expect(await rowsIn(duplicateCandidates)).toBeGreaterThan(0);

    await resetData(db, ["chats", "duplicates"], NOW);
    expect(await listChats(db)).toEqual([]);
    expect(await rowsIn(duplicateCandidates)).toBe(0);
    expect(await rowsIn(workItems)).toBeGreaterThan(0);
    expect(await rowsIn(drafts)).toBe(1);
    expect((await readConnections(db)).jira).not.toBeNull();
  });

  it("empties the synced tables whole, sync state too, so a tool still connected is read in full again", async () => {
    await resetData(db, ["items"], NOW);
    for (const table of RESET_TABLES.items ?? []) expect([getTableName(table), await rowsIn(table)]).toEqual([getTableName(table), 0]);
    expect(await rowsIn(workItemVersions)).toBe(0);
    // Drafts are mine, not the sync's: they stay until I reset them.
    expect([await rowsIn(drafts), await rowsIn(appliedChanges)]).toEqual([1, 1]);
    expect((await readConnections(db)).jira).not.toBeNull();
  });

  it("empties the drafts with the history of what was applied", async () => {
    await resetData(db, ["drafts"], NOW);
    expect([await rowsIn(drafts), await rowsIn(appliedChanges), await rowsIn(draftBatches)]).toEqual([0, 0, 0]);
  });

  it("forgets a job's runs and puts its schedule back to the usual", async () => {
    await resetData(db, ["jobs"], NOW);
    expect(await rowsIn(jobRuns)).toBe(0);
    expect(await schedulesSaved()).toBe(false);
  });

  it("takes the connections with their tokens and who I am, and leaves AI", async () => {
    const before = await readSettingsRevision(db);
    await resetData(db, ["connections"], NOW);
    expect(await readConnections(db)).toEqual({ jira: null, azureDevOps: null });
    expect((await readMe(db)).jira).toEqual(NOBODY);
    expect((await db.select({ name: appSecrets.name }).from(appSecrets)).map((row) => row.name)).toEqual(["chat.key"]);
    expect((await readAiSettings(db)).chat?.model).toBe("qwen3.8-27b");
    // Counted on, never back: what a process built from the settings is built again.
    expect(await readSettingsRevision(db)).toBe(before + 1);
  });

  it("leaves no secret at all with the connections and AI, which new keys need", async () => {
    await resetData(db, ["connections", "ai", "keys"], NOW);
    expect(await rowsIn(appSecrets)).toBe(0);
    expect(await readAiSettings(db)).toEqual(NO_AI);
    expect(await schedulesSaved()).toBe(true);
  });

  it("knows every table: each is in a part, or is a setting", async () => {
    const parted = new Set(Object.values(RESET_TABLES).flatMap((tables) => tables.map((table) => getTableName(table))));
    // app_settings and app_secrets are emptied by key (settings.ts, jobs.ts).
    const byKey = new Set(["app_settings", "app_secrets"]);
    const tables = await rowsOf<{ name: string }>(db, sql`select tablename as name from pg_tables where schemaname = 'public'`);
    expect(tables.length).toBeGreaterThan(10);
    for (const { name } of tables) expect([name, parted.has(name) || byKey.has(name)]).toEqual([name, true]);
    // And every part of the page does something here, except new keys, which are the data folder's.
    for (const part of RESET_PARTS) if (part !== "keys") expect([part, Boolean(RESET_TABLES[part]) || part === "connections" || part === "ai"]).toEqual([part, true]);
  });
});
