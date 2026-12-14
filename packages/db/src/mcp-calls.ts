/**
 * The calls the chat's and the fields' agents made to the MCP servers I added (PLAN.md M32, "And
 * a call is kept"), and what I saw of each tool I switched on (core's McpToolSeen), which is what
 * the model reads of it from then on.
 *
 * A call's row says when, for which conversation or press, the server, the tool and what was
 * sent, cut to MCP_CALL_SENT_MAX characters, with how long it took and how much came back, or
 * why it failed. Never what came back. Rows older than MCP_CALLS_KEPT_DAYS are cleared away when
 * a call is written, as old attachment files are when one is saved: no job reaches this table.
 *
 * What I saw is one row of app_settings ("mcp-tools-seen"), as what sluis found in the tools is:
 * by server, then by tool.
 */
import { randomUUID } from "node:crypto";
import { MCP_CALLS_KEPT_DAYS, mcpToolsSeenSchema, type McpCallBy, type McpToolSeen, type McpToolsSeen } from "@planner/core";
import { desc, eq, lt } from "drizzle-orm";
import type { Db } from "./client";
import { appSettings, mcpCalls } from "./schema";

/** How much of what was sent a call's row keeps. */
export const MCP_CALL_SENT_MAX = 4000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A call as the agents' side reports it, once it's done. */
export interface McpCallDone {
  server: string;
  tool: string;
  by: McpCallBy;
  threadId?: string;
  itemId?: string;
  field?: string;
  /** What was sent: the tool's input. */
  input: unknown;
  ms: number;
  /** How many characters came back, or why it failed. */
  outcome: { answerChars: number } | { problem: string };
}

/** A call as the page lists it. */
export interface McpCallRow {
  id: string;
  at: string;
  server: string;
  tool: string;
  by: McpCallBy;
  threadId: string | null;
  itemId: string | null;
  field: string | null;
  sent: string;
  ms: number;
  answerChars: number | null;
  problem: string | null;
}

/** What was sent, as JSON, cut to what a row keeps. */
function sentOf(input: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(input ?? {}) ?? "{}";
  } catch {
    text = "(what was sent can't be written as JSON)";
  }
  return text.length > MCP_CALL_SENT_MAX ? `${text.slice(0, MCP_CALL_SENT_MAX - 1)}…` : text;
}

/** Keeps a call, and clears away the ones older than MCP_CALLS_KEPT_DAYS. */
export async function recordMcpCall(db: Db, call: McpCallDone, now: Date): Promise<McpCallRow> {
  const [row] = await db
    .insert(mcpCalls)
    .values({
      id: `mcl_${randomUUID()}`,
      at: now,
      server: call.server,
      tool: call.tool,
      by: call.by,
      threadId: call.threadId ?? null,
      itemId: call.itemId ?? null,
      field: call.field ?? null,
      sent: sentOf(call.input),
      ms: Math.max(0, Math.round(call.ms)),
      answerChars: "answerChars" in call.outcome ? call.outcome.answerChars : null,
      problem: "problem" in call.outcome ? call.outcome.problem : null,
    })
    .returning();
  await db.delete(mcpCalls).where(lt(mcpCalls.at, new Date(now.getTime() - MCP_CALLS_KEPT_DAYS * DAY_MS)));
  return rowOf(row!);
}

const rowOf = (row: typeof mcpCalls.$inferSelect): McpCallRow => ({ ...row, at: row.at.toISOString() });

/** The calls kept, newest first. */
export async function listMcpCalls(db: Db, limit = 200): Promise<McpCallRow[]> {
  const rows = await db.select().from(mcpCalls).orderBy(desc(mcpCalls.at), desc(mcpCalls.id)).limit(limit);
  return rows.map(rowOf);
}

// ---------------------------------------------------------------------------
// What I saw of each tool
// ---------------------------------------------------------------------------

const SEEN = "mcp-tools-seen";

/** What I saw of each tool I switched on, by server and tool. Nothing for a server I didn't switch one on of. */
export async function readMcpToolsSeen(db: Db): Promise<McpToolsSeen> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, SEEN));
  const parsed = mcpToolsSeenSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : {};
}

/**
 * What I saw of a server's tools, in place of what was kept of it: the tools that are on after
 * my switch, each as it was when I switched it on. An empty set forgets the server.
 */
export async function saveMcpToolsSeen(db: Db, server: string, tools: Readonly<Record<string, McpToolSeen>>, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const seen = await readMcpToolsSeen(tx);
    const { [server]: _before, ...others } = seen;
    const value: McpToolsSeen = Object.keys(tools).length > 0 ? { ...others, [server]: { ...tools } } : others;
    await tx.insert(appSettings).values({ key: SEEN, value, updatedAt: now }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
  });
}
