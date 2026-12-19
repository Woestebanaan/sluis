/**
 * The internal port (8081), for the agent only (PLAN.md section 9): reads, and drafts
 * the agent proposes. Every route needs the `x-agent-token` header, which only the agent and
 * the app that started it hold.
 *
 * There is deliberately no route here that applies a change, edits an item, decides on
 * duplicates or starts a sync, and none may be added (CLAUDE.md, hard rules 1 and 3). Changing
 * a draft that waits is drafting too: it changes nothing until I apply it. Nor can the agent
 * subscribe a device or send a notification: it can only say that a turn ended unseen, and the
 * api decides from that turn's drafts (milestone 16). It reads the memories, what the agent knows
 * for its prompt and the fields' for a field's button and for `remember`, through what the api
 * hands it and never the file itself (hard rule 8: memories.jsonc is in the data folder), and
 * proposes a change to one, which waits for my click on the public
 * port as a draft waits for Apply: no route here saves, drops or removes one (M30). Only while I've
 * switched "Ask before saving a memory" off in the app's own window is a proposal saved as it
 * comes in, as the agent's. The security test in internal.test.ts lists the route table to keep
 * it that way. For a press of a field's agent it hands over the item and what the field takes,
 * and checks the value the model answered with by the check a draft gets; the suggestion becomes
 * a draft only at my click on Use, on the public port. For the title's and the description's
 * agent it hands over an item's text, when the chat runs a field's agent at many items; what
 * that run gives is drafted through the drafts route, as the agent's (hard rule 3). Nothing here imports the apply path or a
 * writer.
 *
 * The skills that are on (M29) are read here by their name, as their folder has them, and
 * `propose_skill` proposes a new one or a change to one the way a memory's is proposed: it waits for
 * my click on the public port, or is written at once while I've switched "Ask before saving a
 * skill" off. Where the folder is isn't said, and no route switches a skill on or takes one away.
 *
 * While terminals are switched on, the agent may propose one (M31): the proposal is kept, and
 * waits for my Start on the public port. It may ask to read one's screen (M33): the read waits
 * for my Allow this once on the public port, through the functions the api hands this port, and
 * the screen comes back with its secrets blanked out. Nothing here starts, stops, types in or
 * reads a terminal, or imports the code that reaches a cluster (CLAUDE.md, hard rules 8 and 9;
 * dependency-cruiser holds it).
 *
 * The MCP servers I added (M32): the agent gets the tools I switched on, each as I saw it, and
 * asks for a call of one, which the api checks at each call against the settings in use. It's
 * handed those two, and the release of a turn's hold, as functions: nothing here imports the
 * code that starts or calls a server (dependency-cruiser holds it), and no route adds a server,
 * looks at one or switches a tool on. What a tool of a server does is that server's (hard rule 3).
 *
 * sluis's own MCP server: the agent asks at each message to its MCP endpoint which of its tools
 * I switched off (`ai.mcp.sluisToolsOff`), and offers another MCP client and a terminal's program
 * the rest. Nothing here switches one.
 *
 * The agent reads sluis's own settings (M33): a section of the settings page as the page shows
 * it, with what sluis last found and keeps (agent-settings.ts). It's handed the settings' state
 * to read, never the store, so nothing here writes settings.jsonc, and no token is in what it
 * reads: a secret is said by its name. A change it proposes to one is checked, kept with the values
 * in use, and waits for my Apply on the public port (settings-routes.ts); no route here writes one.
 */
import { timingSafeEqual } from "node:crypto";
import {
  AGENT_SETTINGS_SECTIONS,
  checkSettingsProposal,
  DEFAULT_SETTINGS,
  proposalLineWords,
  readSettingsInputSchema,
  settingsProposalRequestSchema,
  TERMINAL_READ_POLL_MS,
  terminalsOn,
  terminalReadRequestSchema,
  type TerminalReadAnswer,
  type TerminalReadRequest,
  myIdsOf,
  AGENT_TOKEN_HEADER,
  agentDraftsRequestSchema,
  agentMcpCallSchema,
  agentQuerySchema,
  analyzeRequestSchema,
  countRequestSchema,
  draftEditSchema,
  AGENT_NAMES,
  agentNameSchema,
  FIELD_AGENTS,
  fieldAgentPressAt,
  fieldAgentPressIn,
  fieldAgentCalls,
  fieldAgentsIn,
  fieldCheckRequestSchema,
  fieldNameSchema,
  fieldPressSubjectSchema,
  fieldTextRequestSchema,
  isSuggestedField,
  isTempId,
  KNOWLEDGE,
  knowledgeIn,
  MemoriesFileError,
  memoryNameSchema,
  memoryProposalRequestSchema,
  mcpNotOnText,
  mcpReleaseSchema,
  NO_MEMORIES,
  type AgentName,
  type MemoriesAccess,
  queryOfAgent,
  QueryTextError,
  targetItemId,
  unseenTurnSchema,
  traverseRequestSchema,
  type AgentMcpAnswer,
  type AgentMcpCall,
  type AgentMcpTool,
  type AgentQuery,
  type Query,
  type SettingsValues,
  type SuggestedField,
  terminalProposalRequestSchema,
  skillProposalRequestSchema,
  SkillsFolderError,
  type AgentSkills,
  type SkillProposalResponse,
  type SkillRead,
  type SkillsAccess,
} from "@planner/core";
import {
  agentBatchNotice,
  agentCount,
  agentDrafts,
  agentItem,
  agentItemPairs,
  agentMeta,
  agentNames,
  agentQuery,
  agentTraverse,
  checkFieldValue,
  draftEntries,
  editDraftWith,
  listMemoryChangesToSee,
  notifyEvent,
  proposeMemoryChange,
  readAgentModel,
  readFieldPress,
  readWrittenFieldText,
  readTags,
  withoutAgentNoOps,
  safeErrorText,
  saveDrafts,
  type Clock,
  type Db,
  type SettingsKeys,
  proposeTerminal,
  proposeSettings,
  countSkillLoad,
  proposeSkillChange,
  readLookBack,
} from "@planner/db";
import { exceptionAttributes, log as defaultLog, traceRequests, type Meter, type Tracer } from "@planner/telemetry";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { z } from "zod";
import { readAgentSettings, type SettingsStateForAgent } from "./agent-settings";
import { newId } from "./ids";
import { jsonBody } from "./input";
import { SyncUnavailableError, type NotificationQueue, type ScanRequester } from "./jobs";

export interface InternalDeps {
  db: Db;
  tracer?: Tracer;
  meter?: Meter;
  /** AGENT_INTERNAL_TOKEN. */
  token: string;
  /**
   * What opens the chat model's key for /internal/settings/model (the "settings" key). The agent gets
   * the chat model's key from here and no other secret: no token of Jira or Azure DevOps
   * (CLAUDE.md, hard rule 3). The settings it reads name a secret, never hold one (M33).
   */
  keys?: SettingsKeys;
  /**
   * The settings in use, to read: who I am in the tools, the chat model, whether duplicate
   * detection is on. The agent's port never sees the settings file or its store, and nothing
   * here changes a setting. Without it, every setting is at its default.
   */
  values?: () => SettingsValues;
  /**
   * Where each setting's value is from, what waits for my yes and what's wrong in the file, to
   * read for `read_settings` (M33): the store's state, handed in, never the store itself.
   * Without it, every value counts as its default's and the file has nothing wrong.
   */
  settingsState?: () => SettingsStateForAgent;
  /** CONNECTORS_MODE=fixtures: the reading says the connections aren't used. */
  sampleData?: boolean;
  /**
   * The memories, which are a file in the data folder (packages/memories): read here, and
   * changed only by a proposal that comes in while I've switched asking off. Without it, every
   * memory is as sluis comes with it and a proposal is refused.
   */
  memories?: MemoriesAccess;
  /**
   * The skills, which are folders in the data folder (packages/skills; PLAN.md M29): those that
   * are on are read here, and one is written only by a proposal that comes in while I've
   * switched asking off. Where they are isn't said. Without it, the agent has none.
   */
  skills?: SkillsAccess;
  /** Queues the scan analyze_item asks for, and reads how it's going. Without it, analyze_item says the worker isn't there. */
  scans?: ScanRequester;
  /** How long analyze_item waits for its scan. */
  scanWaitMs?: number;
  clock?: Clock;
  log?: (message: string) => void;
  /** Queues the agent kind's notification. Without it, an unseen turn is noted and nothing is sent. */
  notifications?: NotificationQueue;
  /**
   * The MCP servers' tools that are on, and a call of one (PLAN.md M32): apps/api/src/mcp-servers'
   * own, handed in, since this port may not reach that part. Without it, the agent has none.
   */
  mcp?: {
    agentTools(): Promise<AgentMcpTool[]>;
    agentCall(call: AgentMcpCall, signal?: AbortSignal): Promise<AgentMcpAnswer>;
    release(holder: string): void;
  };
  /**
   * A terminal's screen, read once for each yes (PLAN.md M33): a read that waits for my click in
   * the app's own window, and the wait for it. apps/api/src/terminals' own, handed in as
   * functions, since this port may not reach that part (hard rules 8 and 9). Without it, a read
   * is refused.
   */
  terminalReads?: {
    ask(request: TerminalReadRequest): Promise<TerminalReadAnswer | { error: string; status: 404 | 409 }>;
    wait(id: string, ms: number, signal?: AbortSignal): Promise<TerminalReadAnswer | { error: string; status: 404 | 409 }>;
    cancel(id: string): void;
  };
  /** How long one wait for a read's answer holds, before it says it's still waiting. */
  terminalReadWaitMs?: number;
}

function requireAgentToken(expected: string): MiddlewareHandler {
  const want = Buffer.from(expected);
  return async (c, next) => {
    const got = Buffer.from(c.req.header(AGENT_TOKEN_HEADER) ?? "");
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      return c.json({ error: `This port is for the agent: send its token in ${AGENT_TOKEN_HEADER}.` }, 401);
    }
    return next();
  };
}

/** A scan takes about 10 seconds with the judge; when the chat model is busy, longer. */
const SCAN_WAIT_MS = 45_000;
const SCAN_POLL_MS = 500;

export function createInternalApp(deps: InternalDeps): Hono {
  const { db } = deps;
  const clock: Clock = deps.clock ?? { now: () => new Date(), newId: (prefix) => newId(prefix) };
  const log = deps.log ?? ((message: string) => defaultLog.info(message));
  if (deps.token.length < 16) throw new Error("AGENT_INTERNAL_TOKEN is too short to be safe. Use a random value of 32 bytes or more.");

  const values = deps.values ?? (() => DEFAULT_SETTINGS);
  const memories: MemoriesAccess = deps.memories ?? {
    read: () => Promise.resolve(NO_MEMORIES),
    update: () => Promise.reject(new MemoriesFileError("This api has no memories to change.")),
  };
  const skills: SkillsAccess = deps.skills ?? {
    list: () => Promise.resolve([]),
    read: () => Promise.resolve({ problem: "This api has no skills." }),
    change: () => Promise.reject(new SkillsFolderError("This api has no skills to change.")),
  };
  /** The skills that are on and can be used. */
  const skillsOn = async () => {
    const on = new Set(values()["ai.skills.on"]);
    return on.size === 0 ? [] : (await skills.list()).filter((skill) => on.has(skill.name) && !skill.problem);
  };
  /** A field's agent as the model is told of it: with whether fields have their agents at all. */
  const fieldAgent = async (field: AgentName) => fieldAgentPressIn(await memories.read(), field, values()["ai.memories.enabled"]);

  const app = new Hono();
  if (deps.tracer) app.use("*", traceRequests(deps.tracer, deps.meter));
  app.use("*", requireAgentToken(deps.token));

  // Who's asking ("me" in the agent's queries and its catalog) is whom the settings page names: the read tokens' owner, unless I chose someone.
  app.get("/internal/meta", async (c) => c.json(await agentMeta(db, myIdsOf(values()))));

  // The kinds of terminal, while terminals are on (PLAN.md M31): the agent then has the tool that proposes one. Their names and commands, never their secrets.
  app.get("/internal/terminal-kinds", (c) => {
    const settings = values();
    return c.json({ kinds: terminalsOn(settings) ? settings["terminals.kinds"].map((kind) => ({ name: kind.name, command: kind.command })) : null });
  });

  // sluis's own settings, a section of the page or a line for each (PLAN.md M33): read-only, with what sluis last found.
  app.get("/internal/settings", async (c) => {
    const asked = c.req.query("section");
    const section = asked === undefined ? undefined : readSettingsInputSchema.shape.section.safeParse(asked);
    if (section && !section.success) return c.json({ error: `There's no section ${asked} on the settings page. Ask for one of: ${AGENT_SETTINGS_SECTIONS.join(", ")}, or for none to see them all.` }, 400);
    return c.json(await readAgentSettings({ db, values, state: deps.settingsState, sampleData: deps.sampleData, now: () => clock.now() }, section?.data));
  });

  // A change to sluis's own settings the agent proposes (PLAN.md M33): checked as core says, kept with the values in use, and
  // left for my Apply on the public port. Nothing here writes a setting.
  app.post("/internal/settings/proposals", async (c) => {
    const body = await jsonBody(c, settingsProposalRequestSchema, "proposed change to the settings");
    if ("response" in body) return body.response;
    const checked = checkSettingsProposal(body.value.changes, values(), deps.settingsState?.().withoutFile ?? DEFAULT_SETTINGS, deps.settingsState?.().variables);
    if ("problem" in checked) return c.json({ error: checked.problem }, 400);
    const kept = await proposeSettings(db, { lines: checked.lines, reason: body.value.reason.trim(), threadId: body.value.threadId }, clock.now());
    if ("problem" in kept) return c.json({ error: kept.problem }, 409);
    return c.json({ id: kept.proposal.id, lines: kept.proposal.lines.map(proposalLineWords) });
  });

  // A terminal's screen, read once for each yes (PLAN.md M33). The read waits for my Allow this once
  // on the public port; the agent asks how it stands a minute at a time, and cancels it when its conversation was stopped.
  app.post("/internal/terminal-reads", async (c) => {
    const body = await jsonBody(c, terminalReadRequestSchema, "read of a terminal");
    if ("response" in body) return body.response;
    if (!deps.terminalReads) return c.json({ error: "sluis reads no terminal's screen here." }, 409);
    const asked = await deps.terminalReads.ask(body.value);
    return "error" in asked ? c.json({ error: asked.error }, asked.status) : c.json(asked);
  });
  app.post("/internal/terminal-reads/:id/wait", async (c) => {
    if (!deps.terminalReads) return c.json({ error: "sluis reads no terminal's screen here." }, 409);
    const answer = await deps.terminalReads.wait(c.req.param("id"), deps.terminalReadWaitMs ?? TERMINAL_READ_POLL_MS, c.req.raw.signal);
    return "error" in answer ? c.json({ error: answer.error }, answer.status) : c.json(answer);
  });
  app.post("/internal/terminal-reads/:id/cancel", (c) => {
    deps.terminalReads?.cancel(c.req.param("id"));
    return c.json({ cancelled: true });
  });

  // The tools of sluis's own MCP server I switched off, which its MCP endpoint doesn't offer: asked at each message to it.
  app.get("/internal/sluis-mcp-tools", (c) => c.json({ off: values()["ai.mcp.sluisToolsOff"] }));

  // The MCP servers' tools I switched on, each as I saw it, for the chat's and the fields' agents (M32).
  app.get("/internal/mcp-tools", async (c) => c.json({ tools: deps.mcp ? await deps.mcp.agentTools() : [] }));
  // A call of one, if it's on now. The call ends when the agent stops waiting for it (Stop, or its turn ended).
  app.post("/internal/mcp-calls", async (c) => {
    const body = await jsonBody(c, agentMcpCallSchema, "call");
    if ("response" in body) return body.response;
    if (!deps.mcp) return c.json({ text: mcpNotOnText(body.value.server, body.value.tool), failed: true });
    return c.json(await deps.mcp.agentCall(body.value, c.req.raw.signal));
  });
  // A turn or a press ended: the servers it held go to the next in line.
  app.post("/internal/mcp-holds/release", async (c) => {
    const body = await jsonBody(c, mcpReleaseSchema, "release");
    if ("response" in body) return body.response;
    deps.mcp?.release(body.value.holder);
    return c.json({ released: true });
  });

  // The chat model I set on the settings page (PLAN.md milestone 24): its address, its name, how
  // much it thinks and its key. The agent has no database, so it asks here before each answer.
  app.get("/internal/settings/model", async (c) => c.json(await readAgentModel(db, deps.keys ?? {}, values())));

  const memoryFieldOf = (c: Context) => {
    const field = fieldNameSchema.safeParse(c.req.param("field"));
    if (field.success) return { field: field.data };
    return { response: c.json({ error: `There's no field "${c.req.param("field")}" to have a memory. The fields are: ${fieldNameSchema.options.join(", ")}.` }, 404) };
  };

  /** The field of a press: one whose agent suggests a value. The two it writes have their own routes on the agent. */
  const suggestedFieldOf = (c: Context) => {
    const named = memoryFieldOf(c);
    if ("response" in named || isSuggestedField(named.field)) return named as { field: SuggestedField } | { response: Response };
    return { response: c.json({ error: `${FIELD_AGENTS[named.field].label}'s agent writes its text where the field is edited. It has no value to suggest.` }, 409) };
  };

  // A field's agent with its memory (PLAN.md M30): what that field's button says to the model,
  // whether fields have their agents at all (the setting "Field agents"), and the rules of the
  // memories it follows. The New item dialog's two agents too. Read only.
  app.get("/internal/memories/:field", async (c) => {
    const named = agentNameSchema.safeParse(c.req.param("field"));
    if (!named.success) return c.json({ error: `There's no field "${c.req.param("field")}" to have a memory. The fields are: ${AGENT_NAMES.join(", ")}.` }, 404);
    return c.json(await fieldAgent(named.data));
  });

  // What the agent knows, every field with its agent, and the agent's changes that want looking
  // at: for the chat's prompt and for `remember` to show. Read only.
  app.get("/internal/memories", async (c) => {
    const stored = await memories.read();
    return c.json({ agentsOn: values()["ai.memories.enabled"], knowledgeOn: values()["ai.memories.knowledge"], knowledge: knowledgeIn(stored), fields: fieldAgentsIn(stored), fromAgent: await listMemoryChangesToSee(db) });
  });

  // A press of a field's agent at a field I choose or set (PLAN.md M30): the field's agent, the
  // item as the details show it with what's drafted, what the field takes for it, and how many
  // model calls the press may take (the setting; left to sluis, more while the press is offered a
  // tool of an MCP server, PLAN.md M32). The item is one by its id, a draft item among
  // them, or one the New item dialog still holds, sent as it stands there. Read only.
  app.post("/internal/field-agents/:field/press", async (c) => {
    const named = suggestedFieldOf(c);
    if ("response" in named) return named.response;
    const body = await jsonBody(c, fieldPressSubjectSchema, "item");
    if ("response" in body) return body.response;
    const press = await readFieldPress(db, named.field, body.value);
    if (!press.ok) return c.json({ error: press.error }, press.status);
    const serverToolsOn = ((await deps.mcp?.agentTools()) ?? []).length > 0;
    // An unsaved item is the New item dialog's: its own agent for the field when it has one (PLAN.md M35), else the item's.
    const agent = fieldAgentPressAt(await memories.read(), named.field, "newItem" in body.value ? "newItem" : "item", values()["ai.memories.enabled"]);
    return c.json({ agent, ...press.value, calls: fieldAgentCalls(values()["ai.memories.fieldAgentCalls"], serverToolsOn) });
  });

  // What the title's or the description's agent writes from, for an item by its id: its title and
  // its whole description, as the drafts that wait leave them. For the chat's run of a field's
  // agent at many items (PLAN.md M30), which drafts what it writes through POST /internal/drafts
  // as any of the agent's drafts. Read only.
  app.post("/internal/field-agents/:field/text", async (c) => {
    const named = memoryFieldOf(c);
    if ("response" in named) return named.response;
    if (isSuggestedField(named.field)) return c.json({ error: `${FIELD_AGENTS[named.field].label}'s agent suggests a value: it's pressed through …/press, not given a text.` }, 409);
    const body = await jsonBody(c, fieldTextRequestSchema, "item");
    if ("response" in body) return body.response;
    const text = await readWrittenFieldText(db, named.field, body.value.itemId);
    if (!text.ok) return c.json({ error: text.error }, text.status);
    return c.json({ agent: await fieldAgent(named.field), ...text.value });
  });

  // Whether the field takes the value its agent answered with: the field's own check, then the
  // one a draft gets, so what I'm shown is something Use can draft. It drafts nothing itself.
  app.post("/internal/field-agents/:field/check", async (c) => {
    const named = suggestedFieldOf(c);
    if ("response" in named) return named.response;
    const body = await jsonBody(c, fieldCheckRequestSchema, "value");
    if ("response" in body) return body.response;
    const { value, ...subject } = body.value;
    const checked = await checkFieldValue(db, named.field, subject, value);
    if (!checked.ok) return c.json({ error: checked.error }, checked.status);
    return c.json(checked.value);
  });

  // A terminal the agent proposes (PLAN.md M31): kept, waiting for my Start on the public port.
  app.post("/internal/terminal-proposals", async (c) => {
    const body = await jsonBody(c, terminalProposalRequestSchema, "proposed terminal");
    if ("response" in body) return body.response;
    const settings = values();
    if (!terminalsOn(settings)) return c.json({ error: "Terminals are off, so there's no terminal to propose. They're on once the person switches a cluster on in Settings, under Terminals." }, 409);
    const kinds = settings["terminals.kinds"];
    const kind = kinds.find((one) => one.name.toLowerCase() === body.value.kind.toLowerCase());
    if (!kind) {
      return c.json({ error: kinds.length > 0 ? `There's no kind of terminal named ${body.value.kind}. The kinds are ${kinds.map((one) => one.name).join(", ")}.` : "No kind of terminal is set up: the person adds one in Settings, under Terminals." }, 404);
    }
    if (body.value.itemId && !(await agentItem(db, body.value.itemId))) {
      return c.json({ error: `There's no item ${body.value.itemId}. Search for it to find its id; ids look like jira:SHOP-14 or ado:1207.` }, 404);
    }
    const proposed = await proposeTerminal(db, { ...body.value, kind: kind.name }, clock.now());
    if ("problem" in proposed) return c.json({ error: proposed.problem }, 409);
    const { id, itemId } = proposed.proposal;
    return c.json({ id, kind: kind.name, ...(itemId ? { item: itemId } : {}) });
  });

  // A change the chat agent proposes to a memory: a field's, or what it knows itself (`knowledge`
  // in the field's place). It's kept as it's shown and waits for my click on the public port;
  // what can't be kept comes back as the problem in words, for the model to fix, and nothing is
  // kept of it. Saved here only while I've switched asking off.
  app.post("/internal/memories/:field/proposals", async (c) => {
    const named = memoryNameSchema.safeParse(c.req.param("field"));
    if (!named.success) {
      return c.json({ error: `There's no memory "${c.req.param("field")}". It's ${KNOWLEDGE} for what you know yourself, or a field: ${fieldNameSchema.options.join(", ")}.` }, 404);
    }
    const body = await jsonBody(c, memoryProposalRequestSchema, "change to a memory");
    if ("response" in body) return body.response;
    let proposed: Awaited<ReturnType<typeof proposeMemoryChange>>;
    try {
      proposed = await proposeMemoryChange(db, memories, named.data, body.value, values()["ai.memories.askBeforeSaving"], clock.now());
    } catch (error) {
      // The file wouldn't take it (it has a mistake in it): said as it is, for the model to pass on.
      if (error instanceof MemoriesFileError) return c.json({ error: `${error.message} Tell the person: it's theirs to fix, under Memories.` }, 409);
      throw error;
    }
    if ("problem" in proposed) return c.json({ error: proposed.problem }, 409);
    try {
      await notifyEvent(db, { type: "memories.changed" });
    } catch (error) {
      log(`Couldn't announce the agent's change to a memory: ${safeErrorText(error)}`);
    }
    const { id, field, label, words, status } = proposed.change;
    return c.json({ id, field, label, words, waits: status === "waiting" });
  });

  // The skills that are on, by name with when to use each (PLAN.md M29): for the chat's prompt, read at each turn.
  app.get("/internal/skills", async (c) => {
    const enabled = values()["ai.skills.enabled"];
    const on = enabled ? await skillsOn().catch((error: unknown) => {
      // A folder that can't be read leaves the agent without skills, not without an answer. Settings › AI › Skills says why.
      log(`The skills couldn't be read: ${safeErrorText(error)}`);
      return [];
    }) : [];
    return c.json({ enabled, asks: values()["ai.skills.askBeforeSaving"], skills: on.map(({ name, description }) => ({ name, description })) } satisfies AgentSkills);
  });

  // One of them: its instructions, or with ?file= another file of it. Never one that's off.
  // Counted as used, unless the agent only reads on in what it was given (?continued).
  app.get("/internal/skills/:name", async (c) => {
    const name = c.req.param("name");
    const there = values()["ai.skills.enabled"] ? await skillsOn() : [];
    const skill = there.find((one) => one.name === name);
    if (!skill) {
      return c.json({ error: `No skill ${name} is on.${there.length > 0 ? ` The skills that are on: ${there.map((one) => one.name).join(", ")}.` : " None is."} Only the person switches one on, in Settings, under AI, Skills.` }, 404);
    }
    const file = c.req.query("file");
    const read = await skills.read(name, file);
    if ("problem" in read) return c.json({ error: `${read.problem}${file && skill.files.length > 0 ? ` Its files: ${skill.files.join(", ")}.` : ""}` }, 404);
    if (!file && !c.req.query("continued")) {
      await countSkillLoad(db, name, clock.now());
      await announceSkills();
    }
    return c.json({ name, ...(file ? { file } : {}), text: read.text, files: skill.files } satisfies SkillRead);
  });

  const announceSkills = async () => {
    try {
      await notifyEvent(db, { type: "skills.changed" });
    } catch (error) {
      log(`Couldn't announce a change to the skills: ${safeErrorText(error)}`);
    }
  };

  // A skill the chat agent writes, or a change to one (`propose_skill`): kept as it's shown, waiting
  // for my click on the public port. Written here only while I've switched asking off. It's never
  // switched on here: which skills are on is a setting, which nothing on this port changes.
  app.post("/internal/skills/:name/proposals", async (c) => {
    const body = await jsonBody(c, skillProposalRequestSchema, "skill");
    if ("response" in body) return body.response;
    const settings = values();
    if (!settings["ai.skills.enabled"]) return c.json({ error: "Skills are switched off, so there's none to write. The person switches them on in Settings, under AI, Skills." }, 409);
    const name = c.req.param("name");
    let proposed: Awaited<ReturnType<typeof proposeSkillChange>>;
    try {
      proposed = await proposeSkillChange(db, skills, name, body.value, { ask: settings["ai.skills.askBeforeSaving"], on: settings["ai.skills.on"], now: clock.now() });
    } catch (error) {
      if (error instanceof SkillsFolderError) return c.json({ error: `${error.message} Tell the person: it's theirs to fix.` }, 409);
      throw error;
    }
    if ("problem" in proposed) return c.json({ error: proposed.problem }, 409);
    await announceSkills();
    const { id, op, status } = proposed.change;
    return c.json({ id, name, op: op.op, waits: status === "waiting", on: settings["ai.skills.on"].includes(name) } satisfies SkillProposalResponse);
  });

  // A conversation as a look back reads it, for /learn (PLAN.md M29, step 2): what I said and what the agent did.
  // What a tool answered stays here, only its length goes, or which kind of failure it was (core's look-back.ts).
  app.get("/internal/look-backs/:threadId", async (c) => {
    const chars = z.coerce.number().int().min(1).max(1_000_000).safeParse(c.req.query("chars"));
    if (!chars.success) return c.json({ error: "Say how much of the conversation fits, as ?chars=." }, 400);
    const found = await readLookBack(db, c.req.param("threadId"), chars.data);
    return found ? c.json(found) : c.json({ error: "There's no such conversation. It isn't saved yet, or it was deleted." }, 404);
  });

  /**
   * The agent's query as a Query: its `where`, written as text, read with every person and
   * sprint the sync has (PLAN.md M22, part 4). A text that isn't conditions comes back as the
   * problem in words, for the model to fix.
   */
  const queryOf = async (c: Context, input: AgentQuery): Promise<{ query: Query } | { response: Response }> => {
    try {
      return { query: queryOfAgent(input, input.where?.trim() ? await agentNames(db, myIdsOf(values())) : {}) };
    } catch (error) {
      if (!(error instanceof QueryTextError)) throw error;
      return { response: c.json({ error: `That where isn't right: ${error.message}` }, 400) };
    }
  };

  // The tags in use, so the agent reuses one instead of drafting a near duplicate (PLAN.md M17).
  app.get("/internal/tags", async (c) => c.json({ tags: await readTags(db) }));

  app.post("/internal/query", async (c) => {
    const body = await jsonBody(c, agentQuerySchema, "query");
    if ("response" in body) return body.response;
    const resolved = await queryOf(c, body.value);
    if ("response" in resolved) return resolved.response;
    return c.json(await agentQuery(db, resolved.query));
  });

  // count_work_items: how many items a query finds, in all and per group. A read like the query above.
  app.post("/internal/count", async (c) => {
    const body = await jsonBody(c, countRequestSchema, "count");
    if ("response" in body) return body.response;
    const resolved = await queryOf(c, body.value.query);
    if ("response" in resolved) return resolved.response;
    return c.json(await agentCount(db, { ...body.value, query: resolved.query }));
  });

  app.get("/internal/items/:id", async (c) => {
    const item = await agentItem(db, c.req.param("id"));
    // A draft item that's gone was discarded: there's nothing to search for.
    if (!item && isTempId(c.req.param("id"))) return c.json({ error: `There's no draft item ${c.req.param("id")}: its draft was discarded, or never made. list_drafts shows the drafts that wait.` }, 404);
    if (!item) return c.json({ error: `There's no item ${c.req.param("id")}. Search for it to find its id; ids look like jira:SHOP-14 or ado:1207.` }, 404);
    return c.json(item);
  });

  app.post("/internal/traverse", async (c) => {
    const body = await jsonBody(c, traverseRequestSchema, "traversal");
    if ("response" in body) return body.response;
    return c.json(await agentTraverse(db, body.value));
  });

  const duplicatesOff = (c: Context) =>
    c.json({ error: "Duplicate detection is turned off in this planner, so there are no possible duplicates to report. Say so, and don't guess duplicates from titles." }, 409);

  // analyze_item: a scan of the item, as Scan for duplicates does it, then its pairs. A scan reads
  // the items and asks the judge; it changes nothing in the tools and decides nothing.
  app.post("/internal/analyze", async (c) => {
    if (!values()["ai.duplicates.enabled"]) return duplicatesOff(c);
    const body = await jsonBody(c, analyzeRequestSchema, "request");
    if ("response" in body) return body.response;
    const { id } = body.value;
    if (!(await agentItemPairs(db, id))) return c.json({ error: `There's no item ${id}.` }, 404);
    if (!deps.scans) return c.json({ error: "The worker isn't connected to this planner's api, so it can't scan for duplicates. Say so." }, 503);
    let note: string | undefined;
    try {
      const asked = Date.now();
      await deps.scans.requestScan(id);
      const until = asked + (deps.scanWaitMs ?? SCAN_WAIT_MS);
      for (;;) {
        const scan = await deps.scans.scanStatus(id);
        const finished = scan.state === "done" || scan.state === "failed";
        if (finished && scan.finishedAt && Date.parse(scan.finishedAt) >= asked - 1_000) {
          if (scan.state === "failed") note = scan.problem ?? "The scan didn't finish.";
          break;
        }
        if (Date.now() > until) {
          note = "The scan is still running (the chat model may be busy). These are the pairs so far; ask again in a minute for the judge's verdicts.";
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, SCAN_POLL_MS));
      }
    } catch (error) {
      if (!(error instanceof SyncUnavailableError)) throw error;
      return c.json({ error: error.message }, 503);
    }
    return c.json({ candidates: (await agentItemPairs(db, id)) ?? [], ...(note ? { note } : {}) });
  });

  // The drafts that wait for me, to read. Applying or discarding them is mine, in the app.
  app.get("/internal/drafts", async (c) => {
    const itemId = c.req.query("item");
    return c.json(await agentDrafts(db, itemId ? { itemId } : {}));
  });

  // Drafts, with the agent as author. They change nothing until I apply them in the app.
  app.post("/internal/drafts", async (c) => {
    const body = await jsonBody(c, agentDraftsRequestSchema, "drafts");
    if ("response" in body) return body.response;
    const { batchId, threadId, summary, reason } = body.value;
    // Fields the model filled in with what the item already has change nothing, and aren't drafted.
    const ops = await withoutAgentNoOps(db, body.value.ops);
    const saved = await saveDrafts(db, { author: "agent", batchId, threadId, summary, drafts: ops.map((op) => ({ op, reason })) }, clock);
    if (!saved.ok) return c.json({ ok: false, problems: saved.problems });
    try {
      await notifyEvent(db, { type: "drafts.changed" });
    } catch (error) {
      log(`Couldn't announce the agent's drafts: ${safeErrorText(error)}`);
    }
    const { entries } = await draftEntries(db, saved.drafts);
    return c.json({ ok: true, batchId: saved.batchId, drafts: entries.map((entry) => ({ id: entry.id, summary: entry.summary })) });
  });

  // A change to a draft that waits, mine or the agent's: its fields, a new item's parent or type,
  // its reason. It keeps its author, and changes nothing until I apply it in the app.
  app.patch("/internal/drafts/:id", async (c) => {
    const body = await jsonBody(c, draftEditSchema, "change to a draft");
    if ("response" in body) return body.response;
    const edited = await editDraftWith(db, c.req.param("id"), body.value);
    if (!edited.ok) return c.json({ error: edited.error }, edited.status);
    try {
      await notifyEvent(db, { type: "drafts.changed" });
    } catch (error) {
      log(`Couldn't announce the agent's change to a draft: ${safeErrorText(error)}`);
    }
    const { entries } = await draftEntries(db, [edited.value]);
    const { op } = edited.value;
    const itemId = op.kind === "create" ? op.tempId : targetItemId(op);
    return c.json({ draft: { id: edited.value.id, summary: entries[0]?.summary ?? "", ...(itemId ? { itemId } : {}) } });
  });

  // A turn whose page went away before it ended: the agent finishes it anyway (milestone 16), then
  // says so here. If the turn left drafts that wait, the api queues the agent kind's notification,
  // its words from those drafts. One per turn.
  app.post("/internal/turns/unseen", async (c) => {
    const body = await jsonBody(c, unseenTurnSchema, "turn");
    if ("response" in body) return body.response;
    const { batchId, threadId } = body.value;
    const notice = await agentBatchNotice(db, batchId, threadId);
    if (!notice || !deps.notifications) return c.json({ notified: false });
    try {
      await deps.notifications.queueNotification({ kind: "agent", batchId, ...notice }, `agent:${batchId}`);
    } catch (error) {
      log(`Couldn't queue the notification for an agent turn: ${safeErrorText(error)}`);
      return c.json({ notified: false });
    }
    return c.json({ notified: true });
  });

  app.notFound((c) => c.json({ error: `Nothing here: ${c.req.method} ${c.req.path}. This port only reads and drafts.` }, 404));
  app.onError((error, c) => {
    const message = safeErrorText(error);
    defaultLog.error(`internal ${c.req.method} ${c.req.path} failed: ${message}`, exceptionAttributes(error, message));
    return c.json({ error: "Something went wrong on the server. Check the api's logs." }, 500);
  });
  return app;
}
