import { randomBytes } from "node:crypto";
import type { McpToolSeen } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { listMcpCalls, MCP_CALL_SENT_MAX, readMcpLooks, readMcpToolsSeen, recordMcpCall, saveMcpLook, saveMcpToolsSeen } from "./mcp-calls";
import { resetData } from "./reset";
import type { SettingsKeys } from "./secrets";
import { readMcpServerSecrets, saveNamedSecret } from "./settings";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const NOW = new Date("2026-12-14T10:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const NAVIGATE = { server: "playwright", tool: "browser_navigate", by: "chat", threadId: "t1", input: { url: "https://example.com" }, ms: 812.4, outcome: { answerChars: 431 } } as const;

describe("the calls the agents made to an MCP server", () => {
  it("are kept with what was sent and how it went, newest first, and never what came back", async () => {
    const first = await recordMcpCall(db, NAVIGATE, NOW);
    expect(first).toEqual({
      id: expect.stringMatching(/^mcl_/),
      at: NOW.toISOString(),
      server: "playwright",
      tool: "browser_navigate",
      by: "chat",
      threadId: "t1",
      itemId: null,
      field: null,
      sent: '{"url":"https://example.com"}',
      ms: 812,
      answerChars: 431,
      problem: null,
    });
    await recordMcpCall(db, { server: "searxng", tool: "web_search", by: "field", itemId: "jira:jira/SHOP-14", field: "labels", input: { query: "checkout" }, ms: 60_000, outcome: { problem: "It took longer than 60 seconds." } }, new Date(NOW.getTime() + 1000));
    const calls = await listMcpCalls(db);
    expect(calls.map((call) => [call.server, call.by, call.itemId, call.field, call.answerChars, call.problem])).toEqual([
      ["searxng", "field", "jira:jira/SHOP-14", "labels", null, "It took longer than 60 seconds."],
      ["playwright", "chat", null, null, 431, null],
    ]);
  });

  it("keep what was sent cut to a size", async () => {
    const call = await recordMcpCall(db, { ...NAVIGATE, tool: "browser_type", input: { text: "x".repeat(MCP_CALL_SENT_MAX * 2) } }, NOW);
    expect(call.sent).toHaveLength(MCP_CALL_SENT_MAX);
    expect(call.sent.endsWith("…")).toBe(true);
  });

  it("are cleared away after 30 days, when a newer one is kept", async () => {
    await recordMcpCall(db, NAVIGATE, new Date(NOW.getTime() - 31 * DAY));
    await recordMcpCall(db, NAVIGATE, new Date(NOW.getTime() - 29 * DAY));
    expect(await listMcpCalls(db)).toHaveLength(2);
    await recordMcpCall(db, NAVIGATE, NOW);
    expect((await listMcpCalls(db)).map((call) => call.at)).toEqual([NOW.toISOString(), new Date(NOW.getTime() - 29 * DAY).toISOString()]);
  });

  it("go with the conversations when they're reset", async () => {
    await recordMcpCall(db, NAVIGATE, NOW);
    await resetData(db, ["chats"], NOW);
    expect(await listMcpCalls(db)).toEqual([]);
  });
});

describe("what I saw of each tool I switched on", () => {
  const navigate: McpToolSeen = { description: "Navigate to a URL", inputSchema: { type: "object", properties: { url: { type: "string" } } }, size: 210, seenAt: NOW.toISOString() };
  const find: McpToolSeen = { description: "Find text on the page", inputSchema: { type: "object" }, readOnly: true, size: 180, seenAt: NOW.toISOString() };

  it("is kept by server and tool, a server's in place of what was kept of it", async () => {
    expect(await readMcpToolsSeen(db)).toEqual({});
    await saveMcpToolsSeen(db, "playwright", { browser_navigate: navigate, browser_find: find }, NOW);
    await saveMcpToolsSeen(db, "searxng", { web_search: find }, NOW);
    await saveMcpToolsSeen(db, "playwright", { browser_find: find }, NOW);
    expect(await readMcpToolsSeen(db)).toEqual({ playwright: { browser_find: find }, searxng: { web_search: find } });
  });

  it("forgets a server whose tools are all off", async () => {
    await saveMcpToolsSeen(db, "playwright", { browser_navigate: navigate }, NOW);
    await saveMcpToolsSeen(db, "playwright", {}, NOW);
    expect(await readMcpToolsSeen(db)).toEqual({});
  });
});

describe("the last look at a server", () => {
  const look = { at: NOW.toISOString(), tools: [{ name: "browser_navigate", description: "Navigate to a URL", inputSchema: { type: "object" }, size: 210 }], server: { name: "Playwright", version: "0.0.87" } };

  it("is kept by server, in place of the one before, and forgotten when there's none", async () => {
    expect(await readMcpLooks(db)).toEqual({});
    await saveMcpLook(db, "playwright", { ...look, tools: [] }, NOW);
    await saveMcpLook(db, "playwright", look, NOW);
    await saveMcpLook(db, "searxng", { at: NOW.toISOString(), tools: [] }, NOW);
    expect(await readMcpLooks(db)).toEqual({ playwright: look, searxng: { at: NOW.toISOString(), tools: [] } });
    await saveMcpLook(db, "searxng", undefined, NOW);
    expect(Object.keys(await readMcpLooks(db))).toEqual(["playwright"]);
  });
});

describe("a server's secrets", () => {
  const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
  // Made up: no test holds a token.
  const save = (name: string, use: "read" | "write", value: string) => saveNamedSecret(db, keys, { name, use, value }, NOW);

  it("are opened when they're saved for reading, and never one saved for changing", async () => {
    await save("brave", "read", "made-up-brave-key");
    await save("jira.write", "write", "made-up-write-token");
    const { values, problems } = await readMcpServerSecrets(db, { settings: keys.settings! }, ["brave", "jira.write", "gone", "brave"]);
    expect([...values]).toEqual([["brave", "made-up-brave-key"]]);
    expect(problems).toEqual([
      "The secret jira.write is saved for changing, and an MCP server gets only one saved for reading. Save it again in Settings, under Secrets, for reading.",
      "No secret is saved as gone. Save it in Settings, under Secrets, for reading.",
    ]);
  });

  it("aren't opened without the key for them", async () => {
    await save("brave", "read", "made-up-brave-key");
    const { values, problems } = await readMcpServerSecrets(db, {}, ["brave"]);
    expect(values.size).toBe(0);
    expect(problems).toEqual(["The secret brave is saved, but this part of sluis has no key to open it."]);
  });
});
