/**
 * What the evals that ask the chat model start from (PLAN.md section 14; run.ts, fields.ts,
 * field-memories.ts, learning.ts): the model the environment names, a path as it was typed, the
 * cases to keep, and, for the two that run on the sample data, that data in an in-memory database
 * and the api's internal port in this process, with the agent's way to it.
 */
import { resolve } from "node:path";
import { AGENT_TOKEN_HEADER, DEFAULT_SETTINGS } from "@planner/core";
import { saveSprintsAndTypes, seedSampleData, type Db } from "@planner/db";
import { memoriesInMemory } from "@planner/memories";
import { createTestDb } from "@planner/db/test-support";
import { createInternalApi, type InternalApi } from "@planner/tools";
import { llamaAdapter } from "../../apps/agent/src/model";
import { createInternalApp, type InternalDeps } from "../../apps/api/src/internal";
import { SyncUnavailableError } from "../../apps/api/src/jobs";

export interface ChatModel {
  baseUrl: string;
  model: string;
  apiKey: string | undefined;
  adapter: ReturnType<typeof llamaAdapter>;
}

/** The chat model LLM_BASE_URL and LLM_MODEL name. Without them it says what to set and stops, unless the run can do without one (`needed` false). */
export function chatModel(needed?: true): ChatModel;
export function chatModel(needed: boolean): ChatModel | undefined;
export function chatModel(needed = true): ChatModel | undefined {
  const baseUrl = process.env.LLM_BASE_URL;
  const model = process.env.LLM_MODEL;
  if (baseUrl && model) {
    const apiKey = process.env.LLM_API_KEY || undefined;
    return { baseUrl, model, apiKey, adapter: llamaAdapter(baseUrl, model, { apiKey }) };
  }
  if (!needed) return undefined;
  console.error("Set LLM_BASE_URL and LLM_MODEL to the chat model, for example LLM_BASE_URL=http://127.0.0.1:8080/v1 for a llama-server on this machine, and LLM_API_KEY to its key if it asks for one.");
  process.exit(1);
}

/** pnpm runs an eval in evals/agent; a path is meant from where the command was typed. */
export const fromHere = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);

/** --only id,id: the cases to keep, or all of them without it. */
export const onlyThese = (only: string | undefined) => (only ? new Set(only.split(",")) : undefined);

/** The sample data in a database in memory, with the sprints the end-to-end tests also use. */
export async function sampleData() {
  const { db, close } = await createTestDb();
  await seedSampleData(db);
  await saveSprintsAndTypes(db, {
    types: [],
    sprints: [
      { id: "jira:37", source: "jira", name: "Sprint 37", state: "active" },
      { id: "jira:38", source: "jira", name: "Sprint 38", state: "future" },
      { id: "ado:Phoenix\\Sprint 12", source: "azure-devops", name: "Sprint 12", state: "active" },
      { id: "ado:Phoenix\\Sprint 13", source: "azure-devops", name: "Sprint 13", state: "future" },
    ],
  });
  return { db, close };
}

/** The token of the internal port an eval makes. It opens nothing outside this process. */
const TOKEN = "eval-agent-token-not-a-secret";

const notHere = (what: string) => () => Promise.reject(new Error(`An eval has no ${what}.`));

/**
 * The api's internal port on `db`, in this process, and the agent's way to it. `parts` is what
 * the eval is about: its settings, memories, skills, MCP servers' tools, a terminal's screen.
 * The rest is there and reaches nothing: no key, every setting as sluis comes with it, memories
 * kept in memory, no skill, no MCP server's tool, no terminal to read, and no job queue, so
 * analyze_item says the worker isn't there and an unseen turn sends nothing.
 */
export function apiOn(db: Db, parts: Partial<Omit<InternalDeps, "db" | "token">> = {}): InternalApi {
  const internal = createInternalApp({
    db,
    token: TOKEN,
    log: () => {},
    keys: {},
    values: () => DEFAULT_SETTINGS,
    // Every value as the eval's settings give it, and nothing wrong in a file (M33).
    settingsState: () => ({ from: {}, held: {}, problems: [], withoutFile: DEFAULT_SETTINGS }),
    sampleData: false,
    memories: memoriesInMemory(),
    skills: { list: async () => [], read: async () => ({ problem: "An eval has no skills unless its case gives them." }), change: notHere("skills folder") },
    scans: { requestScan: () => Promise.reject(new SyncUnavailableError("The worker isn't connected to this planner's api, so it can't scan for duplicates. Say so.")), scanStatus: async () => ({ state: "none" }) },
    notifications: { queueNotification: notHere("job queue") },
    mcp: { agentTools: async () => [], agentCall: notHere("MCP server"), release: () => {} },
    terminalReads: { ask: async () => ({ error: "An eval has no terminal unless its case gives a screen.", status: 404 }), wait: async () => ({ error: "An eval has no terminal unless its case gives a screen.", status: 404 }), cancel: () => {} },
    ...parts,
  });
  return createInternalApi({
    baseUrl: "http://internal",
    token: TOKEN,
    fetch: (input, init) => Promise.resolve(internal.request(String(input).replace("http://internal", ""), { ...init, headers: { ...(init?.headers as Record<string, string>), [AGENT_TOKEN_HEADER]: TOKEN } })),
  });
}
