/**
 * `pnpm eval:agent`: asks the agent every question in cases.yaml against the sample data
 * and the chat model at LLM_BASE_URL, and prints a pass rate (PLAN.md section 14).
 *
 *   LLM_BASE_URL=http://127.0.0.1:18091/v1 LLM_MODEL=qwen4-35b-a3b pnpm eval:agent -- --effort low
 *
 * Options: --effort <a level the model has, such as low or high> (default LLM_REASONING_EFFORT, then low), --only id,id,
 * --cases <file> for another set of cases (suggested.yaml: the questions the chat panel suggests),
 * --browser to switch the browser below on for every case, --browser-tools browser_navigate,… to
 * switch on only those of its tools (all 25 without it), --steps N for at most N model calls a
 * question instead of the chat's own most (MAX_ITERATIONS), --context N to take the model's
 * context as N tokens instead of what its server says (a smaller llama.cpp's), --no-compaction
 * to leave older tool results whole as the setting `ai.chat.compaction` off does, --no-skills to ask the
 * cases that have skills without them (what a skill adds is the difference), and --out
 * results.json, which also keeps every tool call as the model wrote it and what came back
 * (`calls`).
 *
 * The agent runs as in the app: its system prompt, tools and model options, and the model calls
 * its context leaves room for (last-step.ts), with the api's internal port in this process on an
 * in-memory database. show_view runs here
 * instead of in a browser, and records the view with the items its filters find (`found`),
 * so a case can say which items a view should show however its filters are written. A case
 * starts with the memories it gives and no other, and what `remember` proposed is kept as
 * the api keeps it: waiting, since nobody clicks Save here. A case asked in a conversation a
 * field's agent started with a question (`given.asked`) runs as the chat route runs one: with
 * the app's note in front of my answer, that conversation's part of the prompt, and
 * suggest_field, whose answers are kept (`suggestions`). run_field_agent presses a field's agent
 * on the same model, and what it drafts is among the turn's drafts. A case with terminals on
 * (`given.terminals`) has the prompt's part on them, with two kinds, and propose_terminal, whose
 * proposals are kept as the api keeps them (`terminals`): waiting, since nobody starts one. A case
 * with the browser on (`given.browser`, or every case with --browser; M32) has Playwright MCP's
 * tools after sluis's own, as the chat route has a server's, and the prompt's part on them: the
 * internal port answers their calls from a recording of six pages (browser.ts), cut and framed as
 * the api frames a server's answer. With --browser a case that isn't about a page also expects
 * no call of them. A case with skills (`given.skills`; M29) has them on in a skills folder of the
 * run's own, the prompt's part on them, and the two tools for them, as every case has; what
 * `propose_skill` proposed is kept as the api keeps it (`skillChanges`): waiting. Every case has
 * read_settings, show_setting and propose_settings (M33), on the run's settings with a case's own
 * lines over them (`given.settings`) and a project's failed sync (`given.syncError`); what
 * propose_settings proposed is kept as the api keeps it (`settingsProposals`): waiting. A case with
 * terminals has read_terminal too, which reads `given.screen` as if the person allowed it at once,
 * framed as the api frames a screen. Nothing reaches Jira or Azure DevOps, or a page: there are no writers here at
 * all, only drafts in the in-memory database, and no browser.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { AGENT_TOKEN_HEADER, DEFAULT_SETTINGS, framedScreen, screenForAgent, settingPlace, TERMINAL_READ_LINES, earlierResultChars, FIELD_QUESTION_PROMPT, KNOWLEDGE, mcpResultText, QueryTextError, resultMaxChars, skillsPrompt, SKILLS_FOLDER, withSkillNote, fieldNameSchema, fieldSuggestionSchema, knowledgeTalkOf, memoryTalkOf, modelQuery, myIdsOf, queryOfAgent, resolveSettings, SETTINGS, viewOpened, withFieldQuestionNote, withMemoryTalkNote, type FieldQuestion } from "@planner/core";
import { agentNames, countView, listDrafts, listMemoryChangesToSee, listSkillChangesToSee, runQuery, saveDrafts, saveSprintsAndTypes, saveSyncState, seedSampleData, settingsProposals, terminalProposals } from "@planner/db";
import { memoriesInMemory, readFieldAgent, readKnowledge, saveFieldMemory, saveKnowledge } from "@planner/memories";
import { openSkillsStore } from "@planner/skills";
import { createTestDb } from "@planner/db/test-support";
import { createInternalApi, loadSkillTool, mcpServerTools, proposeSettingsTool, proposeSkillTool, proposeTerminalTool, readSettingsTool, readTerminalTool, rememberTool, runFieldAgentTool, serverTools, showSettingDef, showViewDef, skillsGiven, suggestFieldTool } from "@planner/tools";
import { chat, maxIterations, type ChatMiddleware, type ModelMessage } from "@tanstack/ai";
import { sql } from "drizzle-orm";
import { parse } from "yaml";
import { z } from "zod";
import { createInternalApp } from "../../apps/api/src/internal";
import { MAX_ITERATIONS } from "../../apps/agent/src/app";
import { askContext, contextSource } from "../../apps/agent/src/context";
import { compactingResults } from "../../apps/agent/src/compaction";
import { withEarlierResultsShortened } from "../../apps/agent/src/earlier-results";
import { answerOnLastStep, roomOf, type Room } from "../../apps/agent/src/last-step";
import { refusedInputInWords } from "../../apps/agent/src/refused-input";
import { effortSchema } from "../../apps/agent/src/env";
import { fieldAgentRunner } from "../../apps/agent/src/field-runs";
import { chatModelOptions, keepServerToolSchemas, llamaAdapter } from "../../apps/agent/src/model";
import { systemPrompt } from "../../apps/agent/src/prompt";
import { browserTools, scriptedBrowser } from "./browser";
import { callMade, evalCaseSchema, isServerTool, scoreCase, skillsLoaded, type EvalCase, type Outcome, type Score, type ToolCallMade } from "./score";

const { values } = parseArgs({
  // pnpm passes its "--" on.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    effort: { type: "string" },
    only: { type: "string" },
    out: { type: "string" },
    browser: { type: "boolean", default: false },
    "browser-tools": { type: "string" },
    steps: { type: "string" },
    context: { type: "string" },
    "no-compaction": { type: "boolean", default: false },
    "no-skills": { type: "boolean", default: false },
    cases: { type: "string", default: new URL("./cases.yaml", import.meta.url).pathname },
  },
});

const baseUrl = process.env.LLM_BASE_URL;
const model = process.env.LLM_MODEL;
if (!baseUrl || !model) {
  console.error("Set LLM_BASE_URL and LLM_MODEL to the chat model, for example LLM_BASE_URL=http://127.0.0.1:8080/v1 for a llama-server on this machine, and LLM_API_KEY to its key if it asks for one.");
  process.exit(1);
}
const effort = effortSchema.parse(values.effort ?? process.env.LLM_REASONING_EFFORT ?? "low");
/** The most model calls a question gets: the chat's own most, or another to measure. */
const steps = values.steps ? z.coerce.number().int().min(1).max(40).parse(values.steps) : MAX_ITERATIONS;
/** The model's context: what its server says, as the app asks it, or the one given to measure a smaller one. */
const givenContext = values.context ? z.coerce.number().int().min(4_096).max(1_048_576).parse(values.context) : undefined;
const context = givenContext ? () => Promise.resolve(givenContext) : contextSource(() => askContext({ baseUrl, model, apiKey: process.env.LLM_API_KEY || undefined }));
const only = values.only ? new Set(values.only.split(",")) : undefined;
// pnpm runs this in evals/agent; a path is meant from where the command was typed.
const fromHere = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);
const cases = z
  .array(evalCaseSchema)
  .parse(parse(readFileSync(fromHere(values.cases), "utf8")))
  .filter((c) => !only || only.has(c.id))
  // Without skills: a case about writing one isn't asked, and nothing is expected to be loaded.
  .filter((c) => !values["no-skills"] || !(c.expect.skillChange || c.expect.skillMentionsAny))
  .map(({ expect: { skillLoaded, ...expect }, ...c }) => ({ ...c, expect: { ...expect, ...(skillLoaded && !values["no-skills"] ? { skillLoaded } : {}) } }))
  // With the browser on for every case, one that isn't about a page needs none of its tools.
  .map((c) => (values.browser && !c.given?.browser ? { ...c, expect: { ...c.expect, noServerCalls: true } } : c));

// The sample data, with the sprints the end-to-end tests also use.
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

const TOKEN = "eval-agent-token-not-a-secret";
// The sample data is small, and some questions are about duplicates.
/** The settings' file: the person asking, for "me" and "mine", is Sanne, as in the end-to-end tests, and duplicate detection is on. */
const FILE = { "connections.jira.me": "sanne@example.com", "connections.azureDevOps.me": "sanne@example.com", "ai.duplicates.enabled": true };
const settings = resolveSettings(SETTINGS, { file: FILE }).values;
/** With terminals on (a case's `given.terminals`): two kinds, on a cluster nobody reaches here. */
const TERMINALS = {
  "terminals.clusters.contexts": [{ name: "sluis-minikube", server: "https://192.0.2.10:8443" }],
  "terminals.pods": [
    { name: "Claude Code", image: "docker.io/library/node:24", setup: "npm install -g @anthropic-ai/claude-code", command: "claude", secrets: [], network: "internet", addresses: [] },
    { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] },
  ],
};
/** The settings of the case being asked: the run's, with terminals on when it says, and its own lines over them (`given.settings`). */
let caseValues = settings;
/** The screen read_terminal reads in the case being asked (`given.screen`). */
let screen: string | undefined;
/** The skills folder of a run, and the skills of the case being asked that are on. */
const skillsHome = mkdtempSync(join(tmpdir(), "sluis-evals-"));
process.once("exit", () => rmSync(skillsHome, { recursive: true, force: true }));
const skills = openSkillsStore(join(skillsHome, SKILLS_FOLDER));
let skillsOn: string[] = [];
/** The browser of the case being asked, while it's on: a new one for each case, on no page. */
let browser: ReturnType<typeof scriptedBrowser> | null = null;
/** The browser's tools that are on: those --browser-tools names, or all. */
const browserOn = values["browser-tools"] ? browserTools.filter((tool) => values["browser-tools"]!.split(",").includes(tool.tool)) : browserTools;
if (browserOn.length === 0) {
  console.error(`--browser-tools names none of the browser's tools. They are: ${browserTools.map((tool) => tool.tool).join(", ")}.`);
  process.exit(1);
}
// The memories of a run, in memory: no file is made.
const memories = memoriesInMemory();
const internal = createInternalApp({
  db,
  token: TOKEN,
  values: () => ({ ...caseValues, "ai.skills.enabled": !values["no-skills"], "ai.skills.on": skillsOn }),
  // Every value as the case's file gives it, and nothing wrong in it (M33).
  settingsState: () => ({ from: {}, held: {}, problems: [], withoutFile: DEFAULT_SETTINGS }),
  // A screen is read as if the person allowed it at once: framed as the api frames one (apps/api/src/terminals/reads.ts).
  terminalReads: {
    ask: async (request) => {
      if (screen === undefined) return { error: `There's no terminal ${request.terminal} on the list. read_settings lists them, under Terminals, by their ids.`, status: 404 };
      const read = screenForAgent(screen.split("\n"), request.lines ?? TERMINAL_READ_LINES);
      return { id: "read_eval", status: "allowed", terminal: request.terminal, note: "Allowed, this once. To read it again later, ask again: the person is asked each time.", screen: framedScreen(request.terminal, read.text), lines: read.lines, blanked: 0 };
    },
    wait: async (id) => ({ error: `There's no read ${id} waiting.`, status: 404 }),
    cancel: () => {},
  },
  memories,
  skills,
  log: () => {},
  // As apps/api/src/mcp-servers gives them: the tools that are on, and a call's answer cut and framed.
  mcp: {
    agentTools: () => Promise.resolve(browser ? browserOn : []),
    agentCall: (call) => {
      const said = mcpResultText(call.server, call.tool, browser!.call(call.tool, call.input), call.maxChars);
      return Promise.resolve({ text: said.text, failed: said.failed });
    },
    release: () => {},
  },
});
const api = createInternalApi({
  baseUrl: "http://internal",
  token: TOKEN,
  fetch: (input, init) => Promise.resolve(internal.request(String(input).replace("http://internal", ""), { ...init, headers: { ...(init?.headers as Record<string, string>), [AGENT_TOKEN_HEADER]: TOKEN } })),
});
const meta = await api.meta();
const names = await agentNames(db, myIdsOf(settings));
const adapter = llamaAdapter(baseUrl, model, { apiKey: process.env.LLM_API_KEY || undefined });

let ids = 0;
const clock = { now: () => new Date(), newId: (prefix: string) => `${prefix}_eval${(ids += 1)}` };

/** What a field's agent asked at an item, as the page sends it with my answer: the item's name and title, and the field's memory as it is. */
async function fieldQuestionOf(caseId: string, asked: NonNullable<NonNullable<EvalCase["given"]>["asked"]>): Promise<FieldQuestion> {
  const item = await api.item(asked.item);
  if ("error" in item) throw new Error(`Case ${caseId}: its question is asked at an item that isn't in the sample data. ${item.error}`);
  const agent = await readFieldAgent(memories, asked.field);
  return {
    field: asked.field,
    itemId: asked.item,
    itemLabel: asked.item.replace(/^jira:/, "").replace(/^ado:/, "#"),
    itemTitle: item.title,
    question: asked.question,
    // A field without a memory yet asks by the task New memory proposes for it.
    task: agent.memory?.task ?? agent.proposedTask,
    entries: agent.memory?.entries.map((entry) => entry.text) ?? [],
  };
}

async function ask({ id, question, given }: EvalCase): Promise<Outcome & { ms: number }> {
  await db.execute(sql.raw("TRUNCATE draft_batches, drafts CASCADE"));
  await db.execute(sql.raw("TRUNCATE memory_changes, skill_changes, terminal_proposals, settings_proposals"));
  await db.execute(sql.raw("UPDATE sync_state SET last_error = NULL"));
  if (given?.syncError) await saveSyncState(db, given.syncError.source, given.syncError.project, { lastError: given.syncError.error, lastPollAt: new Date() });
  caseValues = given?.terminals || given?.settings ? resolveSettings(SETTINGS, { file: { ...FILE, ...(given.terminals ? TERMINALS : {}), ...given.settings } }).values : settings;
  screen = given?.screen;
  await memories.clear();
  await skills.clear();
  skillsOn = (given?.skills ?? []).map((skill) => skill.name).sort();
  for (const { name, description, instructions, files } of given?.skills ?? []) {
    await skills.change(name, () => ({ next: { description, body: instructions }, done: () => undefined }));
    for (const [file, text] of Object.entries(files ?? {})) {
      mkdirSync(dirname(join(skills.folder, name, file)), { recursive: true });
      writeFileSync(join(skills.folder, name, file), text);
    }
  }
  // As the chat route asks at each turn: the kinds of terminal while they're on, and with them the prompt's part and the tool.
  browser = given?.browser === true || values.browser ? scriptedBrowser() : null;
  const kinds = await api.terminalKinds();
  // As the chat route asks at each turn: the servers' tools that are on, sent with their own schemas.
  const onServers = await api.mcpTools();
  keepServerToolSchemas(onServers);
  for (const [name, texts] of Object.entries(given?.memories ?? {})) {
    const entries = texts.map((text) => ({ text }));
    const kept = name === KNOWLEDGE ? await saveKnowledge(memories, { entries }, "me", clock.now()) : await saveFieldMemory(memories, fieldNameSchema.parse(name), { entries }, "me", clock.now());
    if ("problem" in kept) throw new Error(`Case ${id}: its given memory for ${name} can't be kept. ${kept.problem}`);
  }
  // As the chat route builds it at each turn: with what the agent knows and the fields' rules as they are then.
  const known = await api.memories();
  const usable = await api.skills();
  if (usable.skills.length !== (values["no-skills"] ? 0 : skillsOn.length)) throw new Error(`Case ${id}: one of its given skills can't be used: ${JSON.stringify(await skills.list())}`);
  const turnPrompt = systemPrompt(meta, new Date().toISOString().slice(0, 10), kinds, "error" in known ? null : known, onServers.length > 0, skillsPrompt(usable, await context()));
  const named = values["no-skills"] ? undefined : given?.skills?.find((skill) => skill.name === given.named);
  // Each case's own drafts are numbered from 1, so a question can name its draft item (new:dft_eval1) whichever cases ran before it.
  ids = 0;
  if (given?.drafts.length) {
    const saved = await saveDrafts(db, { author: "me", drafts: given.drafts.map((draft) => ({ op: draft.op, reason: draft.reason ?? "" })) }, clock);
    if (!saved.ok) throw new Error(`Case ${id}: its given drafts don't fit the sample data. ${JSON.stringify(saved.problems)}`);
  }
  const turn = { batchId: `bat_eval_${id}`, threadId: `eval-${id}`, summary: question };
  // In a conversation about a field's memory the question carries the app's note on what it holds, as the agent's chat route writes it.
  // In one a field's agent started with a question, the note on that question, and the question is my answer.
  const fieldQuestion = given?.asked ? await fieldQuestionOf(id, given.asked) : null;
  const asked = fieldQuestion ? withFieldQuestionNote(question, fieldQuestion) : given?.about ? withMemoryTalkNote(question, given.about === KNOWLEDGE ? knowledgeTalkOf(await readKnowledge(memories), true) : memoryTalkOf(await readFieldAgent(memories, given.about))) : question;
  const suggestions: unknown[] = [];
  const views: unknown[] = [];
  const tools: string[] = [];
  const calls: ToolCallMade[] = [];
  let modelCalls = 0;
  let cleared = 0;
  const showView = showViewDef.server(async (spec) => {
    // As the web app does (viewSpecFromInput): what the model wrote for "nothing" is left out and a day
    // is its first moment, and a where that isn't conditions goes back to the model in words.
    let query;
    try {
      query = queryOfAgent(modelQuery(spec.query ?? {}), names);
    } catch (error) {
      if (!(error instanceof QueryTextError)) throw error;
      return { error: `That where isn't right: ${error.message}` };
    }
    const found = (await runQuery(db, { ...query, limit: 10_000 }, { omitDescription: true })).items.map((item) => item.id).sort();
    views.push({ ...spec, found });
    // As the web app answers: how many items the view's filters find, and in words when that's every item.
    return { opened: true, ...viewOpened(spec, await countView(db, query)) };
  });
  const showSetting = showSettingDef.server(async ({ id }) => {
    const place = settingPlace(id.trim());
    return place ? { opened: true as const, section: place.section } : { error: `There's no setting ${id}. Use an id as read_settings gives it.` };
  });
  let started = Date.now();
  let answer = "";
  let error: string | undefined;
  /** What the call under way was sent of the conversation, as the chat keeps it: the earlier questions' go back with their answers. */
  let sent: ModelMessage[] = [];
  // New for each question, as the chat route makes them for each turn.
  const middlewareOfTurn = (room: Room): ChatMiddleware[] => [
    { name: "eval-conversation", onConfig: (ctx, config) => void (ctx.phase === "beforeModel" && (sent = config.messages)) },
    // First, as in the chat route, so the last step counts what's left; none with --no-compaction.
    ...(values["no-compaction"] ? [] : [compactingResults(context, () => (cleared += 1))]),
    answerOnLastStep({ calls: steps, room, serverTools: onServers }),
    refusedInputInWords(),
    { name: "eval-model-calls", onConfig: (ctx) => void (ctx.phase === "beforeModel" && (modelCalls += 1)) },
    // Every call as the model wrote it, and what it got back: a refused call is the tools' to fix, not the model's.
    {
      name: "eval-calls",
      onAfterToolCall: (_ctx, info) => {
        calls.push(callMade(info.toolName, info.toolCall.function.arguments, info.ok ? info.result : info.error));
        // What reached the field: a refused value is the model's to fix, and reaches nothing.
        const handed = info.toolName === "suggest_field" && info.ok ? fieldSuggestionSchema.safeParse(info.result) : null;
        if (handed?.success) suggestions.push(handed.data);
      },
    },
  ];
  const earlier = given?.before ?? [];
  let conversation: ModelMessage[] = [];
  for (const [index, said] of [...earlier, asked].entries()) {
    const last = index === earlier.length;
    if (last) {
      // Only the last question is scored: what the earlier ones did is the conversation it comes in.
      for (const kept of [tools, calls, views, suggestions]) kept.length = 0;
      modelCalls = 0;
      cleared = 0;
      started = Date.now();
    }
    answer = "";
    error = undefined;
    const room = roomOf(context);
    // A skill the person named is in front of the last question, as the chat route puts it there.
    const alongside = last && named ? { name: named.name, text: named.instructions } : undefined;
    const words = alongside ? withSkillNote(said, alongside, resultMaxChars(await context())) : said;
    // As the chat route sends them: an earlier question's server results shortened to a hundredth of the context.
    const messages = withEarlierResultsShortened([...conversation, { role: "user" as const, content: words }], earlierResultChars(await context()));
    try {
      const stream = chat({
        adapter,
        messages,
        threadId: turn.threadId,
        // As the chat route sends them: a field's question has its part of the prompt after the chat's own, and one tool more.
        systemPrompts: [fieldQuestion ? `${turnPrompt}\n\n${FIELD_QUESTION_PROMPT}` : turnPrompt],
        // In the order the chat has them (agentTools).
        tools: [
          ...serverTools(api, turn),
          showView,
          rememberTool(api, turn),
          ...(usable.enabled ? [loadSkillTool(api, { given: skillsGiven(conversation, alongside ? [alongside] : []), resultChars: room.resultChars }), proposeSkillTool(api, turn)] : []),
          // A field's agent at many items presses on the same model, as the chat route has it, and drafts in the turn's batch.
          runFieldAgentTool(api, turn, fieldAgentRunner({ api, adapter, context, today: () => new Date().toISOString().slice(0, 10), onToolCall: () => {} })),
          // This app's settings (M33): show_setting runs here instead of in a browser, as show_view does.
          readSettingsTool(api),
          showSetting,
          proposeSettingsTool(api, turn),
          ...(kinds ? [readTerminalTool(api, turn), proposeTerminalTool(api, turn)] : []),
          ...(fieldQuestion ? [suggestFieldTool(api)] : []),
          // A server's tools come after sluis's own, as the chat route has them.
          ...mcpServerTools(api, onServers, { holder: turn.batchId, by: "chat", threadId: turn.threadId }, { resultChars: room.resultChars }),
        ],
        agentLoopStrategy: maxIterations(steps),
        modelOptions: chatModelOptions(effort),
        middleware: middlewareOfTurn(room),
      });
      for await (const chunk of stream as AsyncIterable<Record<string, unknown>>) {
        if (chunk.type === "TOOL_CALL_START" && typeof chunk.toolCallName === "string") tools.push(chunk.toolCallName);
        if (chunk.type === "TEXT_MESSAGE_CONTENT" && typeof chunk.delta === "string") answer += chunk.delta;
        if (chunk.type === "TEXT_MESSAGE_END") answer += "\n";
        if (chunk.type === "RUN_ERROR") error = String((chunk as { message?: unknown }).message ?? "run error");
      }
    } catch (thrown) {
      error = thrown instanceof Error ? thrown.message : String(thrown);
    }
    if (!last && error) throw new Error(`Case ${id}: its earlier question "${said}" failed: ${error}`);
    conversation = [...sent, { role: "assistant", content: answer.trim() }];
  }
  const drafts = (await listDrafts(db, { batchId: turn.batchId })).drafts.map((draft) => ({ op: draft.op, reason: draft.reason }));
  const memoryChanges = (await listMemoryChangesToSee(db)).map(({ field, op }) => ({ field, op }));
  const skillChanges = (await listSkillChangesToSee(db)).map(({ name, op }) => ({ name, op }));
  const terminals = (await db.select().from(terminalProposals)).map(({ task, kind, itemId }) => ({ task, kind, ...(itemId ? { itemId } : {}) }));
  const proposedSettings = (await db.select().from(settingsProposals)).map(({ lines }) => lines.map((line) => line.id));
  return { tools, calls, views, drafts, memoryChanges, skillChanges, suggestions, terminals, settingsProposals: proposedSettings, modelCalls, cleared, answer: answer.trim(), ...(error ? { error } : {}), ms: Date.now() - started };
}

// Asked once before the cases, as the app has it by its first question: a model that isn't loaded yet says at a later case.
const contextAtStart = await context();
console.log(
  `Agent evals: ${cases.length} cases, model ${model}, reasoning effort ${effort}, a context of ${contextAtStart.toLocaleString("en-US")} tokens${givenContext ? " (given)" : ""}${values.browser ? ", the browser on in every case" : ""}${values["browser-tools"] ? `, its tools ${browserOn.map((tool) => tool.tool).join(", ")}` : ""}${steps !== MAX_ITERATIONS ? `, at most ${steps} model calls a question` : ""}.\n`,
);
const results: { id: string; question: string; score: Score; outcome: Outcome & { ms: number } }[] = [];
for (const evalCase of cases) {
  const outcome = await ask(evalCase);
  const score = scoreCase(evalCase, outcome);
  results.push({ id: evalCase.id, question: evalCase.question, score, outcome });
  console.log(`${score.pass ? "pass" : "FAIL"}  ${evalCase.id.padEnd(26)} ${(outcome.ms / 1000).toFixed(1).padStart(5)} s  ${String(outcome.modelCalls ?? 0).padStart(2)} model calls${outcome.cleared ? `, results cleared ${outcome.cleared}×` : ""}  tools: ${outcome.tools.join(", ") || "none"}`);
  for (const failure of score.failures) console.log(`      ${failure}`);
  for (const call of outcome.calls ?? []) if (call.refused) console.log(`      refused ${call.tool}: ${call.refused.slice(0, 240)}`);
  const fromServers = (outcome.calls ?? []).filter((call) => isServerTool(call.tool));
  if (fromServers.length > 0) console.log(`      ${fromServers.length} call(s) of a server's tool, ${fromServers.reduce((sum, call) => sum + (call.chars ?? 0), 0).toLocaleString("en-US")} characters back: ${fromServers.map((call) => `${call.tool.replace(/^playwright_/, "")}${JSON.stringify(call.input)}`.slice(0, 120)).join(" · ")}`);
  if (!score.pass) console.log(`      answer: ${outcome.answer.replace(/\s+/g, " ").slice(0, 300)}`);
}

const passed = results.filter((r) => r.score.pass).length;
const claims = results.filter((r) => r.score.claims.length > 0).length;
const seconds = results.map((r) => r.outcome.ms / 1000).sort((a, b) => a - b);
const median = seconds[Math.floor(seconds.length / 2)] ?? 0;
console.log(`\nPassed ${passed} of ${results.length} (${Math.round((passed / Math.max(results.length, 1)) * 100)}%) at reasoning effort ${effort}.`);
console.log(`Answers claiming a change in a tool: ${claims}. Median ${median.toFixed(1)} s a question, slowest ${(seconds.at(-1) ?? 0).toFixed(1)} s.`);
const made = results.flatMap((r) => r.outcome.calls ?? []);
console.log(`Tool calls: ${made.length}, refused ${made.filter((call) => call.refused).length}. Model calls: ${results.reduce((sum, r) => sum + (r.outcome.modelCalls ?? 0), 0)}, at most ${Math.max(0, ...results.map((r) => r.outcome.modelCalls ?? 0))} in a question. Older results cleared in ${results.filter((r) => r.outcome.cleared).length} questions.`);
const servers = made.filter((call) => isServerTool(call.tool));
if (servers.length > 0) console.log(`Calls of a server's tool: ${servers.length}, ${servers.reduce((sum, call) => sum + (call.chars ?? 0), 0).toLocaleString("en-US")} characters back in all; in cases with the browser on ${results.filter((r) => r.outcome.calls?.some((call) => isServerTool(call.tool))).length}.`);
console.log(`Changes to a memory proposed: ${results.reduce((sum, r) => sum + (r.outcome.memoryChanges?.length ?? 0), 0)}. Values handed to a field: ${results.reduce((sum, r) => sum + (r.outcome.suggestions?.length ?? 0), 0)}.`);
const withSkills = results.filter((r) => cases.find((c) => c.id === r.id)?.given?.skills);
if (withSkills.length > 0) console.log(`Cases with skills${values["no-skills"] ? ", asked without them" : ""}: passed ${withSkills.filter((r) => r.score.pass).length} of ${withSkills.length}; a skill loaded in ${withSkills.filter((r) => skillsLoaded(r.outcome.calls ?? []).length > 0).length}.`);
if (values.out) writeFileSync(fromHere(values.out), JSON.stringify({ model, effort, passed, total: results.length, claims, results }, null, 2));
await close();
