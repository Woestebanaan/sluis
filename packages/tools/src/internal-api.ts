/**
 * The agent's way to the api: its internal port, with the agent's token (PLAN.md
 * section 9). Only the routes that read, draft and propose a change to a field's memory exist
 * there, so this client can't do anything else either. It never holds a Jira or Azure DevOps
 * token (CLAUDE.md, hard rule 3).
 */
import {
  agentSettingsReadingSchema,
  settingsProposalResponseSchema,
  TERMINAL_READ_POLL_MS,
  terminalReadAnswerSchema,
  type TerminalReadAnswer,
  type TerminalReadRequest,
  type SettingsProposalRequest,
  type SettingsProposalResponse,
  type AgentSettingsReading,
  type AgentSettingsSection,
  agentMcpAnswerSchema,
  agentMcpToolsSchema,
  sluisMcpToolsOffSchema,
  agentModelSchema,
  type AgentModel,
  AGENT_TOKEN_HEADER,
  agentDraftEditResponseSchema,
  agentDraftListSchema,
  agentDraftsResponseSchema,
  agentMetaSchema,
  agentQueryResponseSchema,
  agentSkillsSchema,
  compactItemSchema,
  countResponseSchema,
  duplicatesResponseSchema,
  fieldAgentPressSchema,
  fieldAgentsResponseSchema,
  fieldCheckSchema,
  fieldPressSchema,
  type FieldPressSubject,
  type MemoryName,
  fieldTextSchema,
  type FieldText,
  memoryProposalResponseSchema,
  skillProposalResponseSchema,
  lookBackSchema,
  type LookBack,
  skillReadSchema,
  tagsInUseSchema,
  terminalKindsSchema,
  terminalProposalResponseSchema,
  traverseResponseSchema,
  unseenTurnResponseSchema,
  type AgentMcpAnswer,
  type AgentMcpCall,
  type AgentMcpTool,
  type AgentDraftEditResponse,
  type AgentDraftList,
  type AgentDraftsRequest,
  type AgentDraftsResponse,
  type AgentMeta,
  type AgentQuery,
  type AgentQueryResponse,
  type AgentSkills,
  type SkillProposalRequest,
  type SkillProposalResponse,
  type SkillRead,
  type CompactItem,
  type CountRequest,
  type CountResponse,
  type DraftEdit,
  type DuplicatesResponse,
  type FieldAgentPress,
  type FieldAgentsResponse,
  type FieldCheck,
  type AgentName,
  type FieldPress,
  type MemoryProposalRequest,
  type MemoryProposalResponse,
  type SuggestedField,
  type TerminalKinds,
  type TerminalProposalRequest,
  type TerminalProposalResponse,
  type TagsInUse,
  type TraverseRequest,
  type TraverseResponse,
  type UnseenTurn,
} from "@planner/core";
import { z } from "zod";

/** What went wrong, in words the model can act on. The tools hand it back instead of throwing. */
export interface ApiProblem {
  error: string;
}

/** A problem with the status the api gave it: none when the api didn't answer at all. For what the agent's app asks itself, not for a tool. */
export interface ApiRefusal extends ApiProblem {
  status?: number;
}

export interface InternalApi {
  meta(): Promise<AgentMeta>;
  /**
   * The chat model the settings page names (PLAN.md milestone 24), or none. Not a tool: the agent
   * asks before each answer which model to call. Throws when the api doesn't answer.
   */
  model(): Promise<AgentModel>;
  /**
   * A field's agent with its memory (PLAN.md M30): what that field's button says to the model,
   * with the rules of the memories it follows. The New item dialog's two agents too.
   * Not a tool, and read only: the agent's app asks before the button's model call. Throws when
   * the api doesn't answer.
   */
  fieldAgent(field: AgentName): Promise<FieldAgentPress>;
  /**
   * A press of a field's agent at a field the person chooses or sets (PLAN.md M30): the field's
   * agent, the item as the details show it, what the field takes for it, and how many model calls
   * the press may take. Not a tool: the agent's app asks before the press's first model call.
   */
  fieldPress(field: SuggestedField, item: FieldPressSubject): Promise<{ value: FieldPress } | ApiRefusal>;
  /**
   * What the title's or the description's agent writes from: the field's agent, and an item's
   * title and whole description as drafted. For the chat's run of a field's agent at many items.
   * Not a tool: run_field_agent asks it before each item.
   */
  fieldText(field: "title" | "description", itemId: string): Promise<{ value: FieldText } | ApiRefusal>;
  /** Whether the field takes the value its agent answered with, by the check a draft gets. It drafts nothing. Not a tool either. */
  checkFieldValue(field: SuggestedField, item: FieldPressSubject, value: unknown): Promise<{ value: FieldCheck } | ApiRefusal>;
  /** What the agent knows, every field with its agent and memory, and the agent's changes that want looking at (PLAN.md M30: the chat's prompt, and `remember`). */
  memories(): Promise<FieldAgentsResponse | ApiProblem>;
  /**
   * Proposes a change to a memory: a field's, or what the agent knows (`knowledge`). It waits for the person's click in the app, unless
   * they switched asking off: the answer says which. What can't be kept comes back as the problem.
   */
  proposeMemoryChange(memory: MemoryName, request: MemoryProposalRequest): Promise<MemoryProposalResponse | ApiProblem>;
  /** Whether the person has the agent use skills, and those that are on (PLAN.md M29). None, and not used, when the api can't say. Asked at each turn. */
  skills(): Promise<AgentSkills>;
  /** A skill that's on: its instructions, or another file of it. `continued`: only reading on in what it was given, or reading it to change it, so it isn't counted as used. */
  skill(name: string, options?: { file?: string; continued?: boolean }): Promise<SkillRead | ApiProblem>;
  /** Proposes a new skill or a change to one. It waits for the person's click in the app, unless they switched asking off: the answer says which. */
  proposeSkillChange(name: string, request: SkillProposalRequest): Promise<SkillProposalResponse | ApiProblem>;
  /** A conversation as a look back reads it, at most `maxChars` of it (PLAN.md M29): what the person said and what the agent did, never what a tool answered. Not a tool. */
  lookBack(threadId: string, maxChars: number): Promise<{ value: LookBack } | ApiRefusal>;
  /** The kinds of terminal, while terminals are on; null while they're off, or when the api can't say (PLAN.md M31). Asked at each turn. */
  terminalKinds(): Promise<TerminalKinds["kinds"]>;
  /** Proposes a terminal (PLAN.md M31). It waits for the person's Start in the app; nothing starts here. */
  proposeTerminal(request: TerminalProposalRequest): Promise<TerminalProposalResponse | ApiProblem>;
  /** sluis's own settings (PLAN.md M33): one section of the settings page, or a line for each with what's wrong in it. Reads only. */
  readSettings(section?: AgentSettingsSection): Promise<AgentSettingsReading | ApiProblem>;
  /** Keeps a change to sluis's settings for the person's Apply (PLAN.md M33): it changes no setting. */
  proposeSettings(request: SettingsProposalRequest): Promise<SettingsProposalResponse | ApiProblem>;
  /** Asks to read a terminal's screen: the read waits for the person's click in the app's own window (PLAN.md M33). */
  askTerminalRead(request: TerminalReadRequest): Promise<TerminalReadAnswer | ApiProblem>;
  /** How that read stands: answered, or still waiting after a while. Ends early when `signal` does. */
  waitTerminalRead(id: string, signal?: AbortSignal): Promise<TerminalReadAnswer | ApiProblem>;
  /** The conversation was stopped while the read waited: it's cancelled. */
  cancelTerminalRead(id: string): Promise<void>;
  /** `where` goes as the text the model wrote: the api reads it, with every person and sprint it knows. */
  query(query: AgentQuery): Promise<AgentQueryResponse | ApiProblem>;
  /** How many items a query finds, in all and per group: counted over every item, not the 50 rows a query returns. */
  count(request: CountRequest): Promise<CountResponse | ApiProblem>;
  item(id: string): Promise<CompactItem | ApiProblem>;
  traverse(request: TraverseRequest): Promise<TraverseResponse | ApiProblem>;
  /** Scans one item for duplicates and waits for the judge: up to about 45 seconds when the chat model is busy. */
  analyze(id: string): Promise<DuplicatesResponse | ApiProblem>;
  /** The tags in use, most used first (PLAN.md M17). */
  tags(): Promise<TagsInUse | ApiProblem>;
  /** The drafts that wait, or only those about one item. */
  drafts(itemId?: string): Promise<AgentDraftList | ApiProblem>;
  proposeDrafts(request: AgentDraftsRequest): Promise<AgentDraftsResponse | ApiProblem>;
  /** Changes a draft that waits; it still waits for the person to apply it. */
  editDraft(id: string, edit: DraftEdit): Promise<AgentDraftEditResponse | ApiProblem>;
  /**
   * Says that a turn whose page went away has ended. The api decides from the turn's drafts
   * whether I get a notification. Not a tool: the agent's app calls it, never the model.
   */
  turnUnseen(turn: UnseenTurn): Promise<{ notified: boolean } | ApiProblem>;
  /**
   * The tools of the MCP servers that are on, each as I saw it (PLAN.md M32). None when the api
   * can't say. Not a tool: the agent asks at each turn and press, and makes tools of them.
   */
  mcpTools(): Promise<AgentMcpTool[]>;
  /** A call of one of those, which the api checks is still on. Ends when `signal` does: Stop, or the turn ended. */
  mcpCall(call: AgentMcpCall, signal?: AbortSignal): Promise<AgentMcpAnswer | ApiProblem>;
  /** A turn or a press ended: the servers it held go to the next in line. Not a tool. */
  mcpRelease(holder: string): Promise<void>;
  /**
   * The tools of sluis's own MCP server that are switched off, which its endpoint doesn't offer;
   * null when the api can't say. Not a tool: the MCP endpoint asks at each message.
   */
  sluisToolsOff(): Promise<string[] | null>;
}

export interface InternalApiOptions {
  /** API_INTERNAL_URL, for example http://127.0.0.1:8781. */
  baseUrl: string;
  /** AGENT_INTERNAL_TOKEN. */
  token: string;
  fetch?: typeof fetch;
  /** How long one call may take. */
  timeoutMs?: number;
}

const errorSchema = z.object({ error: z.string() });

/** A scan with the judge takes about 10 s, more while the chat model is busy; the api gives up waiting at 45 s. */
const ANALYZE_WAIT_MS = 50_000;

/**
 * A call of an MCP server's tool: the wait for a server another question holds (60 s), a start
 * (up to 120 s, a first npx downloads its package) and the call itself (60 s), and a little more.
 */
const MCP_CALL_WAIT_MS = 250_000;

export function createInternalApi(options: InternalApiOptions): InternalApi {
  const base = options.baseUrl.replace(/\/+$/, "");
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;

  /** One request: what the api answered, or what went wrong, with the api's status when it's the api that said no. */
  async function ask<T>(method: "GET" | "POST" | "PATCH", path: string, schema: z.ZodType<T>, body?: unknown, waitMs = timeoutMs, stop?: AbortSignal): Promise<{ value: T } | ApiRefusal> {
    let response: Response;
    try {
      response = await send(`${base}${path}`, {
        method,
        // OpenTelemetry's fetch instrumentation adds `traceparent`, so the api's span joins the agent's trace.
        headers: { [AGENT_TOKEN_HEADER]: options.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: stop ? AbortSignal.any([AbortSignal.timeout(waitMs), stop]) : AbortSignal.timeout(waitMs),
      });
    } catch {
      if (stop?.aborted) return { error: "Stopped." };
      return { error: "The planner's api didn't answer. Say so, and don't guess what it would have said." };
    }
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const problem = errorSchema.safeParse(json);
      return { error: problem.success ? problem.data.error : `The planner's api answered ${response.status}.`, status: response.status };
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? { value: parsed.data } : { error: "The planner's api answered in a shape this agent doesn't know. It may be newer than the agent." };
  }

  /** The same for a tool, which hands a problem to the model in its words and nothing else. */
  async function call<T>(method: "GET" | "POST" | "PATCH", path: string, schema: z.ZodType<T>, body?: unknown, waitMs = timeoutMs): Promise<T | ApiProblem> {
    const answer = await ask(method, path, schema, body, waitMs);
    return "value" in answer ? answer.value : { error: answer.error };
  }

  return {
    async meta() {
      const result = await call("GET", "/internal/meta", agentMetaSchema);
      if ("error" in result) throw new Error(result.error);
      return result;
    },
    async model() {
      const result = await call("GET", "/internal/settings/model", agentModelSchema);
      if ("error" in result) throw new Error(result.error);
      return result;
    },
    async fieldAgent(field) {
      const result = await call("GET", `/internal/memories/${encodeURIComponent(field)}`, fieldAgentPressSchema);
      if ("error" in result) throw new Error(result.error);
      return result;
    },
    fieldPress: (field, item) => ask("POST", `/internal/field-agents/${encodeURIComponent(field)}/press`, fieldPressSchema, item),
    fieldText: (field, itemId) => ask("POST", `/internal/field-agents/${encodeURIComponent(field)}/text`, fieldTextSchema, { itemId }),
    checkFieldValue: (field, item, value) => ask("POST", `/internal/field-agents/${encodeURIComponent(field)}/check`, fieldCheckSchema, { ...item, value }),
    memories: () => call("GET", "/internal/memories", fieldAgentsResponseSchema),
    proposeMemoryChange: (field, request) => call("POST", `/internal/memories/${encodeURIComponent(field)}/proposals`, memoryProposalResponseSchema, request),
    async skills() {
      const result = await call("GET", "/internal/skills", agentSkillsSchema);
      return "error" in result ? { enabled: false, asks: true, skills: [] } : result;
    },
    skill: (name, { file, continued } = {}) => {
      const query = new URLSearchParams({ ...(file ? { file } : {}), ...(continued ? { continued: "yes" } : {}) }).toString();
      return call("GET", `/internal/skills/${encodeURIComponent(name)}${query ? `?${query}` : ""}`, skillReadSchema);
    },
    proposeSkillChange: (name, request) => call("POST", `/internal/skills/${encodeURIComponent(name)}/proposals`, skillProposalResponseSchema, request),
    lookBack: (threadId, maxChars) => ask("GET", `/internal/look-backs/${encodeURIComponent(threadId)}?chars=${maxChars}`, lookBackSchema),
    async terminalKinds() {
      const result = await call("GET", "/internal/terminal-kinds", terminalKindsSchema);
      return "error" in result ? null : result.kinds;
    },
    proposeTerminal: (request) => call("POST", "/internal/terminal-proposals", terminalProposalResponseSchema, request),
    readSettings: (section) => call("GET", `/internal/settings${section ? `?section=${encodeURIComponent(section)}` : ""}`, agentSettingsReadingSchema),
    proposeSettings: (request) => call("POST", "/internal/settings/proposals", settingsProposalResponseSchema, request),
    askTerminalRead: (request) => call("POST", "/internal/terminal-reads", terminalReadAnswerSchema, request),
    async waitTerminalRead(id, signal) {
      const answer = await ask("POST", `/internal/terminal-reads/${encodeURIComponent(id)}/wait`, terminalReadAnswerSchema, undefined, TERMINAL_READ_POLL_MS + 15_000, signal);
      return "value" in answer ? answer.value : { error: answer.error };
    },
    async cancelTerminalRead(id) {
      await ask("POST", `/internal/terminal-reads/${encodeURIComponent(id)}/cancel`, z.unknown());
    },
    query: (query) => call("POST", "/internal/query", agentQueryResponseSchema, query),
    count: (request) => call("POST", "/internal/count", countResponseSchema, request),
    item: (id) => call("GET", `/internal/items/${encodeURIComponent(id)}`, compactItemSchema),
    traverse: (request) => call("POST", "/internal/traverse", traverseResponseSchema, request),
    // The api waits up to 45 s for the scan; this waits a little longer for its answer.
    analyze: (id) => call("POST", "/internal/analyze", duplicatesResponseSchema, { id }, Math.max(timeoutMs, ANALYZE_WAIT_MS)),
    tags: () => call("GET", "/internal/tags", tagsInUseSchema),
    drafts: (itemId) => call("GET", `/internal/drafts${itemId ? `?item=${encodeURIComponent(itemId)}` : ""}`, agentDraftListSchema),
    proposeDrafts: (request) => call("POST", "/internal/drafts", agentDraftsResponseSchema, request),
    editDraft: (id, change) => call("PATCH", `/internal/drafts/${encodeURIComponent(id)}`, agentDraftEditResponseSchema, change),
    turnUnseen: (turn) => call("POST", "/internal/turns/unseen", unseenTurnResponseSchema, turn),
    async mcpTools() {
      const result = await call("GET", "/internal/mcp-tools", agentMcpToolsSchema);
      return "error" in result ? [] : result.tools;
    },
    async mcpCall(request, signal) {
      const answer = await ask("POST", "/internal/mcp-calls", agentMcpAnswerSchema, request, MCP_CALL_WAIT_MS, signal);
      return "value" in answer ? answer.value : { error: answer.error };
    },
    async mcpRelease(holder) {
      await ask("POST", "/internal/mcp-holds/release", z.unknown(), { holder });
    },
    async sluisToolsOff() {
      const result = await call("GET", "/internal/sluis-mcp-tools", sluisMcpToolsOffSchema);
      return "error" in result ? null : result.off;
    },
  };
}
