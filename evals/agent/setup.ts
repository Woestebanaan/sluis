/**
 * What the evals that ask the chat model start from (PLAN.md section 14; run.ts, fields.ts,
 * field-memories.ts, learning.ts): the model the environment names, a path as it was typed, the
 * cases to keep, and, for the two that run on the sample data, that data in an in-memory database
 * and the api's internal port in this process, with the agent's way to it. The sample data has
 * Jira's and Azure DevOps' items; `githubProject` puts a GitHub Project beside it (PLAN.md M34).
 */
import { resolve } from "node:path";
import { AGENT_TOKEN_HEADER, DEFAULT_SETTINGS, SOURCE_SLOT, type BoardSnapshot, type Kind, type SettingsValues, type StatusCategory, type SyncedItem } from "@planner/core";
import { rebuildTags, replacePlacements, saveBoards, saveSprintsAndTypes, saveTypes, seedSampleData, upsertSyncedItems, type Db } from "@planner/db";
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

/** The sample data in a database in memory, with the sprints the end-to-end tests also use; with `github`, the GitHub Project beside it. */
export async function sampleData(github = false) {
  const { db, close } = await createTestDb();
  await seedSampleData(db);
  if (github) await githubProject(db);
  await saveSprintsAndTypes(db, SOURCE_SLOT.jira, {
    types: [],
    sprints: [
      { id: "jira:jira/37", source: "jira", name: "Sprint 37", state: "active" },
      { id: "jira:jira/38", source: "jira", name: "Sprint 38", state: "future" },
    ],
  });
  await saveSprintsAndTypes(db, SOURCE_SLOT["azure-devops"], {
    types: [],
    sprints: [
      { id: "ado:azureDevOps/Phoenix\\Sprint 12", source: "azure-devops", name: "Sprint 12", state: "active" },
      { id: "ado:azureDevOps/Phoenix\\Sprint 13", source: "azure-devops", name: "Sprint 13", state: "future" },
    ],
  });
  return { db, close };
}

/** The GitHub Project an eval can have beside the sample data, and the repository its issues are in. */
const GITHUB_PROJECT = "acme/1";
const GITHUB_REPOSITORY = "acme/storefront";
/** Its Status options, which are its board's columns and its issues' states, as GitHub's reader stores them (packages/connectors/src/github). */
const GITHUB_STATES: { name: string; category: StatusCategory }[] = [
  { name: "Todo", category: "todo" },
  { name: "In Progress", category: "in_progress" },
  { name: "Done", category: "done" },
];

/** One issue of it, as the reader hands an issue to the sync: its Status as its state, its labels, and Sanne by her login when it's hers. */
function githubIssue(number: number, [type, kind]: readonly [string, Kind], title: string, state: string, extra: { labels?: string[]; mine?: boolean; description?: string } = {}): SyncedItem {
  const changed = new Date(Date.UTC(2026, 0, 31, 12) - number * 60 * 60 * 1000).toISOString();
  const sanne = { id: "sanne@example.com", name: "Sanne de Vries", githubLogin: "sanne-dv" };
  return {
    workItem: {
      id: `gh:${GITHUB_REPOSITORY}#${number}`,
      kind,
      title,
      ...(extra.description ? { description: extra.description } : {}),
      status: GITHUB_STATES.find((option) => option.name === state)!.category,
      ...(extra.mine ? { assignee: { id: sanne.id, name: sanne.name, email: sanne.id } } : {}),
      rank: String(number).padStart(6, "0"),
      labels: extra.labels ?? [],
      createdAt: "2026-01-01T12:00:00.000Z",
      updatedAt: changed,
      source: { system: "github", project: GITHUB_PROJECT, externalId: `${GITHUB_REPOSITORY}#${number}`, url: `https://github.com/${GITHUB_REPOSITORY}/issues/${number}`, type, state, revision: changed },
    },
    relations: [],
    raw: {},
    people: extra.mine ? [sanne] : [],
    sprints: [],
  };
}

/** The Project's four issues. #18 is the same work as the sample data's #1207, for the duplicates eval. */
const GITHUB_ISSUES: SyncedItem[] = [
  githubIssue(9, ["Task", "task"], "Write down the release steps", "Done"),
  githubIssue(12, ["Bug", "bug"], "Cart total is wrong after removing an item", "In Progress", { labels: ["bug", "cart"], mine: true, description: "Remove an item from the cart: the total still counts it until the page is loaded again." }),
  githubIssue(15, ["Feature", "feature"], "Dark mode for the order history", "Todo", { labels: ["ux"] }),
  githubIssue(18, ["Task", "task"], "Retry a failed card payment automatically", "Todo", { labels: ["payments"], description: "When a card payment fails, try it again by itself before telling the customer." }),
];

/**
 * Puts a GitHub Project beside what's in `db`, as a first read of one leaves it: its types, each
 * with the Project's Status options as its states, its board, its issues on that board, and
 * their labels among the tags in use. The sample data itself has no GitHub items (the pretend
 * tool has no GitHub side yet), so an eval that needs one adds this.
 */
export async function githubProject(db: Db): Promise<void> {
  const board: BoardSnapshot = {
    id: `gh:${GITHUB_PROJECT}`,
    source: "github",
    name: "Storefront",
    config: { tool: "github", project: GITHUB_PROJECT, field: { id: "3", name: "Status" }, columns: GITHUB_STATES.map((option, index) => ({ ...option, optionId: `option-${index + 1}` })), url: "https://github.com/orgs/acme/projects/1" },
  };
  const kinds = [["Bug", "bug"], ["Feature", "feature"], ["Task", "task"], ["Issue", "task"]] as const;
  await saveTypes(db, SOURCE_SLOT.github, kinds.map(([name, kind]) => ({ source: "github" as const, project: GITHUB_PROJECT, name, kind, states: [...GITHUB_STATES, { name: "No Status", category: "todo" as const }] })));
  await saveBoards(db, SOURCE_SLOT.github, [board], { complete: true });
  await upsertSyncedItems(db, GITHUB_ISSUES, new Date(Date.UTC(2026, 0, 31, 12)), "full");
  await replacePlacements(db, board.id, GITHUB_ISSUES.map(({ workItem }) => ({ itemId: workItem.id, boardId: board.id, column: workItem.source.state })));
  await rebuildTags(db);
}

/** Settings with a chat model: the eval's own, LLM_BASE_URL and LLM_MODEL, unless they name one already. */
function withChatModel(values: SettingsValues): SettingsValues {
  if (values["ai.chat.address"] && values["ai.chat.model"]) return values;
  return { ...values, "ai.chat.address": process.env.LLM_BASE_URL || "http://127.0.0.1:8080/v1", "ai.chat.model": process.env.LLM_MODEL || "eval" };
}

/** The token of the internal port an eval makes. It opens nothing outside this process. */
const TOKEN = "eval-agent-token-not-a-secret";

const notHere = (what: string) => () => Promise.reject(new Error(`An eval has no ${what}.`));

/**
 * The api's internal port on `db`, in this process, and the agent's way to it. `parts` is what
 * the eval is about: its settings, memories, skills, MCP servers' tools, a terminal's screen.
 * The rest is there and reaches nothing: no key, every setting as sluis comes with it but a chat model, memories
 * kept in memory, no skill, no MCP server's tool, no terminal to read, and no job queue, so
 * analyze_item says the worker isn't there and an unseen turn sends nothing.
 */
export function apiOn(db: Db, parts: Partial<Omit<InternalDeps, "db" | "token">> = {}): InternalApi {
  const { values = () => DEFAULT_SETTINGS, ...rest } = parts;
  const internal = createInternalApp({
    db,
    token: TOKEN,
    log: () => {},
    keys: {},
    // An eval asks a model, so its settings name one: while none is named AI is off, and the port answers nothing (CLAUDE.md, hard rule 10).
    values: () => withChatModel(values()),
    // Every value as the eval's settings give it, and nothing wrong in a file (M33).
    settingsState: () => ({ from: {}, held: {}, problems: [], withoutFile: DEFAULT_SETTINGS }),
    sampleData: false,
    memories: memoriesInMemory(),
    skills: { list: async () => [], read: async () => ({ problem: "An eval has no skills unless its case gives them." }), change: notHere("skills folder") },
    scans: { requestScan: () => Promise.reject(new SyncUnavailableError("The worker isn't connected to this planner's api, so it can't scan for duplicates. Say so.")), scanStatus: async () => ({ state: "none" }) },
    notifications: { queueNotification: notHere("job queue") },
    mcp: { agentTools: async () => [], agentCall: notHere("MCP server"), release: () => {} },
    terminalReads: { ask: async () => ({ error: "An eval has no terminal unless its case gives a screen.", status: 404 }), wait: async () => ({ error: "An eval has no terminal unless its case gives a screen.", status: 404 }), cancel: () => {} },
    ...rest,
  });
  return createInternalApi({
    baseUrl: "http://internal",
    token: TOKEN,
    fetch: (input, init) => Promise.resolve(internal.request(String(input).replace("http://internal", ""), { ...init, headers: { ...(init?.headers as Record<string, string>), [AGENT_TOKEN_HEADER]: TOKEN } })),
  });
}
