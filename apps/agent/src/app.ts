/**
 * The agent's routes on :8090 (PLAN.md section 14):
 * - POST /agent/chat: the chat panel. A turn goes on when
 *   its page goes away, and the api hears when it ends unseen (turns.ts); POST /agent/chat/stop
 *   is Stop. In a conversation a field's agent started with a question (PLAN.md M30) the turn
 *   has one part of the prompt and one tool more, suggest_field, which hands the field a value
 *   to show and drafts nothing; no other turn has them. Every turn can run a field's agent at
 *   many items (run_field_agent), whose presses are made here on the turn's model
 *   (field-runs.ts) and whose values are drafted, as the agent's.
 * - POST /agent/chat/title and /agent/chat/description: a title for a new item from its
 *   description, and a description improved in its wording, for the agent buttons (writing.ts).
 *   They read and draft nothing. What each says to the model is that field's memory, read from
 *   the api before the call (PLAN.md M30). While that memory says its agent may ask first, the
 *   answer can be one question in place of the text.
 * - POST /agent/field: the agent's button at a field I choose or set, such as Priority
 *   (field.ts). It reads what the chat reads and answers with a value the api checked, a
 *   question, or nothing to suggest; the page shows it, and it drafts nothing.
 * - POST /agent/learn: /learn in the message box (look-back.ts, PLAN.md M29). It looks back at a
 *   conversation and answers with what it proposed to keep: memories and skills, never a draft.
 * - /agent/mcp: the same tools over MCP (Streamable HTTP), but those I switched off in Settings.
 *
 * Every route answers only the app that started the agent, which sends the internal token (auth.ts).
 *
 * The agent drafts and never changes a work item. It reaches the api's internal port with its token,
 * which reads, drafts and keeps what it proposes to remember (memories, skills), and has no Jira or Azure DevOps token (CLAUDE.md, hard rule 3).
 */
import { chat, chatParamsFromRequest, maxIterations, toServerSentEventsResponse, type AnyTextAdapter } from "@tanstack/ai";
import { agentTools, mcpServerTools, serverTools, showViewDef, skillsGiven, suggestFieldTool, type InternalApi } from "@planner/tools";
import { agentQueryOf, chatIdSchema, CONTEXT_WHEN_UNSAID, earlierResultChars, MCP_TERMINAL_HEADER, MCP_TOOLS_HEADER, mcpDraftsSummary, mcpToolsAllowed, sluisToolsOn, descriptionImprovementRequestSchema, FIELD_AGENTS, FIELD_AGENTS_OFF, fieldAgentOff, fieldMemoryPrompt, FIELD_QUESTION_PROMPT, fieldPressRequestSchema, isSuggestedField, newDescriptionRequestSchema, pressedMemory, QueryTextError, resultMaxChars, showViewInputSchema, skillsPrompt, titleSuggestionRequestSchema, viewOpened, viewPath, viewSpecFromInput, type AgentMeta, type AgentSkills } from "@planner/core";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { log, traceRequests, type Meter, type Tracer } from "@planner/telemetry";
import { Hono } from "hono";
import type { z } from "zod";
import { requireAppToken } from "./auth";
import { FieldPressError, pressField } from "./field";
import { fieldAgentRunner } from "./field-runs";
import type { AgentEnv } from "./env";
import { clearedLine, compactingResults, withoutCompactionEvents } from "./compaction";
import { answerOnLastStep, roomOf } from "./last-step";
import { refusedInputInWords } from "./refused-input";
import { createMcpHandler } from "./mcp";
import { withEarlierResultsShortened } from "./earlier-results";
import { lookBack, LookBackError } from "./look-back";
import { AI_OFF, chatModelOptions, keepServerToolSchemas, type ChatModelInUse, type ModelSource } from "./model";
import { systemPrompt } from "./prompt";
import { fieldQuestionOf, namedSkillsOf, withQuestionNotes } from "./notes";
import { improveDescription, suggestTitle, writeDescription, WritingError } from "./writing";

/** The agents whose button writes text, each with its own route here. */
type WritingAgent = "title" | "description" | "newTitle" | "newDescription";
import { logToolCall, toolCallTracing, type ToolCallRecord } from "./tracing";
import { turnOf } from "./turn";
import { keepRunning, RunningTurns } from "./turns";

/**
 * The most model calls one turn makes, however much room the model's context leaves: against a
 * model that keeps calling. How many it gets before that follows from the context (last-step.ts):
 * search, look closer, draft, fix the draft, open a view, read a page and the one it links to,
 * answer. The last one only answers.
 */
export const MAX_ITERATIONS = 20;

/** The catalog for the system prompt changes only when a sync does. */
const META_TTL_MS = 5 * 60_000;

export interface AgentDeps {
  env: Pick<AgentEnv, "api" | "appUrl">;
  /** Traces requests, model calls and every tool call when OpenTelemetry is on, and measures them. */
  tracer?: Tracer;
  meter?: Meter;
  api: InternalApi;
  /** The chat model that answers: the one the settings page names (settingsModel in model.ts). */
  model: ModelSource;
  now?: () => number;
  onToolCall?: (call: ToolCallRecord) => void;
  /** The turns running now. For tests; otherwise each app keeps its own. */
  turns?: RunningTurns;
}

/** Why a route can't call the chat model: AI is off or the field's agent is (409), or the api that knows didn't answer (503). */
class NoChatModelError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 503,
  ) {
    super(message);
  }
}

export function createAgentApp(deps: AgentDeps): Hono {
  const now = deps.now ?? Date.now;
  let cached: { meta: AgentMeta; at: number } | undefined;
  const meta = async () => {
    if (cached && now() - cached.at < META_TTL_MS) return cached.meta;
    cached = { meta: await deps.api.meta(), at: now() };
    return cached.meta;
  };

  const turns = deps.turns ?? new RunningTurns();
  const tracing = { ...(deps.tracer ? { tracer: deps.tracer } : {}), ...(deps.meter ? { meter: deps.meter } : {}) };
  const app = new Hono();
  if (deps.tracer) app.use("*", traceRequests(deps.tracer, deps.meter));
  app.use("*", requireAppToken(deps.env.api.token));

  app.post("/agent/chat", async (c) => {
    let params: Awaited<ReturnType<typeof chatParamsFromRequest>>;
    try {
      params = await chatParamsFromRequest(c.req.raw);
    } catch (thrown) {
      if (thrown instanceof Response) return thrown;
      throw thrown;
    }
    let asked: [AgentMeta, Awaited<ReturnType<InternalApi["terminalKinds"]>>, Awaited<ReturnType<InternalApi["memories"]>>, Awaited<ReturnType<InternalApi["mcpTools"]>>, AgentSkills];
    try {
      // The kinds of terminal, asked at each turn as the model is, so a switch reaches the next question: only while terminals are on is there a tool that proposes one (PLAN.md M31).
      // The memories too, read at each turn: what the agent knows and the fields' rules, so a sentence I saved counts at the next question (PLAN.md M30).
      // And the MCP servers' tools that are on, each as I saw it (M32): none when the api can't say.
      // And the skills that are on (M29): none, and no tool for them, when the api can't say.
      asked = await Promise.all([meta(), deps.api.terminalKinds(), deps.api.memories(), deps.api.mcpTools(), deps.api.skills()]);
    } catch {
      return c.json({ error: "The agent can't reach the planner's api right now. Try again in a minute." }, 503);
    }
    let model: Awaited<ReturnType<ModelSource>>;
    try {
      model = await deps.model();
    } catch {
      return c.json({ error: "The agent can't reach the planner's api right now. Try again in a minute." }, 503);
    }
    if (!model) return c.json({ error: AI_OFF }, 409);
    const [known, kinds, memories, onServers, skills] = asked;
    // The model's context, as its server says it (kept a while): how much of an earlier question's result goes back, and how many skills the model is told of.
    const contextTokens = (await model.context?.()) ?? CONTEXT_WHEN_UNSAID;
    // The day in UTC: around midnight it can be a day off from the person's own. Without the memories when the api couldn't say: the turn goes on.
    const prompt = systemPrompt(known, new Date(now()).toISOString().slice(0, 10), kinds, "error" in memories ? null : memories, onServers.length > 0, skillsPrompt(skills, contextTokens));
    const turn = turnOf(params.threadId, params.messages);
    // run_field_agent presses a field's agent here, on this turn's model, and drafts what it gives (field-runs.ts).
    const fieldAgents = fieldAgentRunner({ api: deps.api, adapter: model.adapter, context: model.context, compaction: model.compaction, today: () => new Date(now()).toISOString().slice(0, 10), onToolCall: deps.onToolCall ?? logToolCall, ...tracing });
    // A conversation a field's agent started with a question (PLAN.md M30): it has one part of the
    // prompt and one tool more, suggest_field. Every other conversation sends what it sent.
    const fieldQuestion = fieldQuestionOf(params.messages) !== null;
    // The MCP servers' tools come after sluis's own, in a fixed order, with their own schemas on the way out. The turn holds a server from its first call to its end.
    // A result is cut at its share of the model's context, and shorter where less room is left.
    keepServerToolSchemas(onServers);
    const room = roomOf(model.context);
    const external = mcpServerTools(deps.api, onServers, { holder: turn.batchId, by: "chat", threadId: params.threadId }, { resultChars: room.resultChars });
    const abortController = new AbortController();
    const tracked = turns.start(params.threadId, abortController);
    const stream = chat({
      adapter: model.adapter,
      // What I had on screen, the memory the conversation is about and a skill I named go in front of each question that carries them. The turn above reads the question without them.
      // And a server's result from an earlier question goes back shortened, to a hundredth of the context (M32).
      messages: withQuestionNotes(withEarlierResultsShortened(params.messages, earlierResultChars(contextTokens)), resultMaxChars(contextTokens)),
      threadId: params.threadId,
      ...(params.runId ? { runId: params.runId } : {}),
      ...(params.parentRunId ? { parentRunId: params.parentRunId } : {}),
      ...(params.resume ? { resume: params.resume } : {}),
      // One prompt, its parts a blank line apart: the adapter would join two with a single newline.
      systemPrompts: [fieldQuestion ? `${prompt}\n\n${FIELD_QUESTION_PROMPT}` : prompt],
      // Only the agent's own tools. Tools a request declares are ignored, so a request can't add any.
      tools: [...agentTools(deps.api, turn, fieldAgents, { terminals: kinds !== null, ...(skills.enabled ? { skills: { given: skillsGiven(params.messages, namedSkillsOf(params.messages)), resultChars: room.resultChars } } : {}) }), ...(fieldQuestion ? [suggestFieldTool(deps.api)] : []), ...external],
      agentLoopStrategy: maxIterations(MAX_ITERATIONS),
      modelOptions: chatModelOptions(model.reasoningEffort),
      // Older tool results are cleared from what the model is sent as the conversation nears the model's context, unless the setting says not to, and first, so the last step counts what's left. The last model call answers without tools: the one the model's context leaves no more room after, or the last of MAX_ITERATIONS. A refused call names the field at fault. Spans for the chat, each model call and each tool call: never the prompt or the answer (captureContent is off).
      middleware: [...(model.compaction === false ? [] : [compactingResults(model.context, (info) => log.info(clearedLine(info, contextTokens)))]), answerOnLastStep({ calls: MAX_ITERATIONS, room, serverTools: onServers }), refusedInputInWords(), toolCallTracing(deps.onToolCall ?? logToolCall), ...(deps.tracer ? [otelMiddleware({ tracer: deps.tracer, ...(deps.meter ? { meter: deps.meter } : {}), captureContent: false })] : [])],
      abortController,
    });
    // Compaction's own events stay here: they carry messages the window has already.
    const kept = keepRunning(withoutCompactionEvents(stream), {
      onUnseen: tracked.unseen,
      onEnd: async ({ unseen, error }) => {
        tracked.end();
        // The servers this turn held go to the next in line.
        if (external.length > 0) await deps.api.mcpRelease(turn.batchId).catch(() => undefined);
        if (!unseen || tracked.stopped()) return;
        // The api reads the turn's drafts and decides whether I hear about them.
        const reported = await deps.api.turnUnseen({ batchId: turn.batchId, threadId: params.threadId });
        if ("error" in reported) log.warn(`A turn ended after its page went away, and the api didn't take the news: ${reported.error}`);
        else log.info(`A turn ended after its page went away${error ? ", with an error" : ""}${reported.notified ? "; its drafts get a notification" : "; it left no drafts"}.`);
      },
    });
    // A controller of its own: the page going away cancels the response, not the turn.
    return toServerSentEventsResponse(kept, { abortController: new AbortController() });
  });

  // Stop. Without it a turn would go on, as it does when its page goes away.
  app.post("/agent/chat/stop", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const threadId = chatIdSchema.safeParse((body as { threadId?: unknown } | undefined)?.threadId);
    if (!threadId.success) return c.json({ error: "Send the conversation to stop as { threadId }." }, 400);
    return c.json({ stopped: turns.stop(threadId.data) });
  });

  /** A writing route: its input checked, the model's text back, or what went wrong in words. */
  const writingRoute = <I>(path: string, schema: z.ZodType<I>, run: (input: I) => Promise<Record<string, string>>) =>
    app.post(path, async (c) => {
      const body: unknown = await c.req.json().catch(() => undefined);
      const parsed = schema.safeParse(body);
      if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Send the description as { description }." }, 400);
      try {
        return c.json(await run(parsed.data));
      } catch (error) {
        if (error instanceof NoChatModelError) return c.json({ error: error.message }, error.status);
        if (!(error instanceof WritingError)) throw error;
        log.warn(`${path} failed: ${error.message}`);
        return c.json({ error: error.message }, error.status);
      }
    });
  /** The chat model for a route other than the chat, or why there's none, as that route's answer. */
  const routeModel = async (): Promise<ChatModelInUse> => {
    const model = await deps.model().catch(() => {
      throw new NoChatModelError("The agent can't reach the planner's api right now. Try again in a minute.", 503);
    });
    if (!model) throw new NoChatModelError(AI_OFF, 409);
    return model;
  };
  /** The model for a writing route. */
  const writingModel = async (): Promise<AnyTextAdapter> => (await routeModel()).adapter;
  /**
   * What a field's button says to the model first: its memory's task, and after it what the
   * memory keeps in mind (PLAN.md M30). Read from the api each time, so a change counts at the
   * next press. A field whose agent is off, by its memory or by the setting for all of them, has
   * no button on the page; asked anyway, this says so.
   */
  const writingPrompt = async (field: WritingAgent): Promise<{ prompt: string; mayAsk: boolean }> => {
    const agent = await deps.api.fieldAgent(field).catch(() => {
      throw new NoChatModelError("The agent can't reach the planner's api right now. Try again in a minute.", 503);
    });
    if (!agent.agentsOn) throw new NoChatModelError(FIELD_AGENTS_OFF, 409);
    const memory = pressedMemory(agent);
    if (!memory?.on) throw new NoChatModelError(fieldAgentOff(agent.label), 409);
    // With May ask first, a sentence after the task says it may; without, the request is what it was.
    // What it keeps in mind is the rules of the memories it follows, then its own.
    return { prompt: fieldMemoryPrompt(memory), mayAsk: memory.mayAsk };
  };
  writingRoute("/agent/chat/title", titleSuggestionRequestSchema, async ({ description, asked }) => {
    const model = await writingModel();
    const { prompt, mayAsk } = await writingPrompt("title");
    return suggestTitle(model, prompt, description, { ...tracing, mayAsk, ...(asked?.length ? { asked } : {}) });
  });
  writingRoute("/agent/chat/description", descriptionImprovementRequestSchema, async ({ description, asked }) => {
    const model = await writingModel();
    const { prompt, mayAsk } = await writingPrompt("description");
    return improveDescription(model, prompt, description, { ...tracing, mayAsk, ...(asked?.length ? { asked } : {}) });
  });
  // The New item dialog's own two (PLAN.md M30, "New item's agents"): a title from the description, as the item's
  // Title does but by its own memory, and a first description from the title and what I noted.
  writingRoute("/agent/chat/new-title", titleSuggestionRequestSchema, async ({ description, asked }) => {
    const model = await writingModel();
    const { prompt, mayAsk } = await writingPrompt("newTitle");
    return suggestTitle(model, prompt, description, { ...tracing, mayAsk, ...(asked?.length ? { asked } : {}) });
  });
  writingRoute("/agent/chat/new-description", newDescriptionRequestSchema, async ({ title, notes, asked }) => {
    const model = await writingModel();
    const { prompt, mayAsk } = await writingPrompt("newDescription");
    return writeDescription(model, prompt, { title, notes }, { ...tracing, mayAsk, ...(asked?.length ? { asked } : {}) });
  });

  // The agent's button at a field I choose or set (PLAN.md M30, field.ts): it reads, and answers
  // with a value the api checked, a question, or nothing to suggest. It drafts nothing.
  app.post("/agent/field", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const parsed = fieldPressRequestSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: "Send the field and the item as { field, itemId }, or { field, newItem } for an item that isn't saved yet." }, 400);
    const { field, asked, ...item } = parsed.data;
    const label = FIELD_AGENTS[field].label;
    if (!isSuggestedField(field)) return c.json({ error: `${label}'s agent writes its text where the field is edited. It has no value to suggest.` }, 409);
    try {
      const model = await routeModel();
      const press = await deps.api.fieldPress(field, item);
      if (!("value" in press)) throw new FieldPressError(press.status === undefined ? "The agent can't reach the planner's api right now. Try again in a minute." : press.error, press.status === undefined ? 503 : 409);
      const { agent } = press.value;
      if (!agent.agentsOn) throw new FieldPressError(FIELD_AGENTS_OFF, 409);
      if (!agent.memory) throw new FieldPressError(`${label} has no agent yet. Give it one with the + at the field, or under Memories, in the menu on the left.`, 409);
      if (!agent.memory.on) throw new FieldPressError(fieldAgentOff(label), 409);
      // The day in UTC, as the chat's prompt has it.
      return c.json(await pressField(model.adapter, deps.api, field, item, press.value, pressedMemory(agent) ?? agent.memory, { today: new Date(now()).toISOString().slice(0, 10), onToolCall: deps.onToolCall ?? logToolCall, ...(asked?.length ? { asked } : {}), ...(model.context ? { context: model.context } : {}), ...(model.compaction === false ? { compaction: false } : {}), ...tracing }));
    } catch (error) {
      if (!(error instanceof NoChatModelError) && !(error instanceof FieldPressError)) throw error;
      if (error instanceof FieldPressError && error.status !== 409) log.warn(`/agent/field failed for ${field}: ${error.message}`);
      return c.json({ error: error.message }, error.status);
    }
  });

  // /learn in the message box (PLAN.md M29, step 2; look-back.ts): looks back at a conversation that's
  // saved, and answers with what it proposed to keep. Stop stops it, as it does an answer there.
  app.post("/agent/learn", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const threadId = chatIdSchema.safeParse((body as { threadId?: unknown } | undefined)?.threadId);
    if (!threadId.success) return c.json({ error: "Send the conversation to look back at as { threadId }." }, 400);
    const abortController = new AbortController();
    const tracked = turns.start(threadId.data, abortController);
    try {
      const model = await routeModel();
      return c.json(await lookBack(deps.api, model, { threadId: threadId.data, signal: abortController.signal, onToolCall: deps.onToolCall ?? logToolCall, ...tracing }));
    } catch (error) {
      if (!(error instanceof NoChatModelError) && !(error instanceof LookBackError)) throw error;
      if (error instanceof LookBackError && error.status !== 404) log.warn(`/agent/learn failed: ${error.message}`);
      return c.json({ error: error.message }, error.status);
    } finally {
      tracked.end();
    }
  });

  const mcp = createMcpHandler({
    ...(deps.tracer ? { tracer: deps.tracer } : {}),
    // A terminal's program says which terminal it is, through sluis: its drafts say so (PLAN.md M31).
    tools: (request) => serverTools(deps.api, { batchId: `bat_mcp_${now().toString(36)}`, summary: mcpDraftsSummary(request.headers.get(MCP_TERMINAL_HEADER)) }),
    // And which tools it may reach: those I didn't switch off in Settings, asked at each message, and for a terminal's only those ticked for it, which sluis's relay names.
    allowed: async (request) => {
      const ticked = mcpToolsAllowed(request.headers.get(MCP_TOOLS_HEADER));
      const off = await deps.api.sluisToolsOff();
      // The api can't say which are off: none, rather than one I switched off.
      if (off === null) {
        log.warn("/agent/mcp offers no tools: the api didn't say which of them are switched off.");
        return new Set<string>();
      }
      return new Set(sluisToolsOn(off).filter((tool) => !ticked || ticked.has(tool)));
    },
    showView: async (input) => {
      // A where is read with the names the catalog has; an id works for anyone it doesn't.
      const catalog = await meta();
      const parsed = showViewInputSchema.parse(input);
      let spec;
      try {
        spec = viewSpecFromInput(parsed, { projects: catalog.projects.map((project) => project.key), people: catalog.people, sprints: catalog.sprints, me: catalog.me });
      } catch (error) {
        if (!(error instanceof QueryTextError)) throw error;
        return { error: `That where isn't right: ${error.message}` };
      }
      const path = viewPath(spec);
      // How many items the link's view shows, as the browser tells the model in the chat. Left out when the api can't say.
      const [found, everything] = await Promise.all([deps.api.count({ query: agentQueryOf(spec.query) }), deps.api.count({})]);
      const count = "error" in found || "error" in everything ? undefined : { items: found.totalItems, all: everything.totalItems };
      return { opened: false, url: deps.env.appUrl ? `${deps.env.appUrl}${path}` : path, ...viewOpened(parsed, count) };
    },
    showViewDefinition: showViewDef,
  });
  app.all("/agent/mcp", (c) => mcp(c.req.raw));

  app.notFound((c) => c.json({ error: `Nothing here: ${c.req.method} ${c.req.path}.` }, 404));
  app.onError((error, c) => {
    log.error(`${c.req.method} ${c.req.path} failed: ${error instanceof Error ? error.message : String(error)}`);
    return c.json({ error: "Something went wrong in the agent. Check its logs." }, 500);
  });
  return app;
}
