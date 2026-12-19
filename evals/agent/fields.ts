/**
 * `pnpm eval:fields`: presses a field's agent at items of the sample data, for the fields I
 * choose or set (PLAN.md M30, "The agent's button at a field I choose or set"), and says how
 * often the answer was right: a value the field takes on the first try, what the memory keeps
 * in mind followed, and a question or nothing where there's nothing to go on (fields.yaml,
 * field-checks.ts).
 *
 *   LLM_BASE_URL=http://127.0.0.1:18091/v1 LLM_MODEL=qwen4-35b-a3b pnpm eval:fields -- --runs 3 --out results.json
 *
 * Options: --runs <n> (default 1), --only id,id, --cases <file>, --calls <n> (the setting
 * `ai.memories.fieldAgentCalls` for every case that names none), --today <day> (default 2026-02-04, a
 * day in the sample data's own weeks, so its sprints and dates aren't long past), --context <n>
 * (the model's context in tokens; left out, what its server says, as the agent asks it),
 * --no-compaction (the setting `ai.chat.compaction` off), --show (prints what's said to the model
 * for each case, and calls nothing), and --out results.json, which keeps every answer.
 *
 * A case with `browser: true` has Playwright MCP's tools on, playing back the recorded pages
 * (browser.ts; PLAN.md M32), as the chat's eval has them: a press may read a page an item points at.
 *
 * The press runs as in the app: the api's internal port in this process on an in-memory
 * database with the sample data, the field's memory saved by the rules a change of mine goes
 * through, and the agent's own press (apps/agent/src/field.ts) with its reads and its check.
 * Nothing reaches Jira or Azure DevOps: there are no writers here, and a press drafts nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { AGENT_TOKEN_HEADER, CONTEXT_WHEN_UNSAID, FIELD_AGENTS, fieldAgentCalls, mcpResultText, fieldPressMessage, fieldPressPrompt, isSuggestedField, resolveSettings, SETTINGS, type FieldPressResponse, type FieldPressSubject } from "@planner/core";
import { editItemFields, saveSprintsAndTypes, seedSampleData } from "@planner/db";
import { memoriesInMemory, saveFieldMemory } from "@planner/memories";
import { createTestDb } from "@planner/db/test-support";
import { createInternalApi } from "@planner/tools";
import { sql } from "drizzle-orm";
import { parse } from "yaml";
import { z } from "zod";
import { createInternalApp } from "../../apps/api/src/internal";
import { askContext, contextSource } from "../../apps/agent/src/context";
import { FieldPressError, pressField } from "../../apps/agent/src/field";
import { llamaAdapter } from "../../apps/agent/src/model";
import { browserTools, scriptedBrowser } from "./browser";
import { checkPress, fieldCaseSchema, type FieldCase } from "./field-checks";

const { values } = parseArgs({
  // pnpm passes its "--" on.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    runs: { type: "string", default: "1" },
    only: { type: "string" },
    out: { type: "string" },
    show: { type: "boolean", default: false },
    calls: { type: "string" },
    context: { type: "string" },
    "no-compaction": { type: "boolean", default: false },
    today: { type: "string", default: "2026-02-04" },
    cases: { type: "string", default: new URL("./fields.yaml", import.meta.url).pathname },
  },
});

const baseUrl = process.env.LLM_BASE_URL;
const model = process.env.LLM_MODEL;
if (!values.show && (!baseUrl || !model)) {
  console.error("Set LLM_BASE_URL and LLM_MODEL to the chat model, for example LLM_BASE_URL=http://127.0.0.1:8080/v1 for a llama-server on this machine, and LLM_API_KEY to its key if it asks for one.");
  process.exit(1);
}
const runs = z.coerce.number().int().min(1).max(20).parse(values.runs);
const only = values.only ? new Set(values.only.split(",")) : undefined;
// pnpm runs this in evals/agent; a path is meant from where the command was typed.
const fromHere = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);
const cases = z.array(fieldCaseSchema).parse(parse(readFileSync(fromHere(values.cases), "utf8"))).filter((one) => !only || only.has(one.id));

// The sample data, with the sprints the chat's evals and the end-to-end tests also use.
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
let calls: number | undefined;
const settings = () => resolveSettings(SETTINGS, { file: { "connections.jira.me": "sanne@example.com", "connections.azureDevOps.me": "sanne@example.com", ...(calls ? { "ai.memories.fieldAgentCalls": calls } : {}) } }).values;
// The memories of a run, in memory: no file is made.
const memories = memoriesInMemory();
/** The browser of the case being pressed, while it's on: a new one for each press, on no page. */
let browser: ReturnType<typeof scriptedBrowser> | null = null;
const internal = createInternalApp({
  db,
  token: TOKEN,
  values: settings,
  memories,
  log: () => {},
  // As apps/api/src/mcp-servers gives them: the tools that are on, and a call's answer cut and framed.
  mcp: {
    agentTools: () => Promise.resolve(browser ? browserTools : []),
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
const adapter = baseUrl && model ? llamaAdapter(baseUrl, model, { apiKey: process.env.LLM_API_KEY || undefined }) : undefined;
const today = z.iso.date().parse(values.today);
const callsForAll = values.calls ? z.coerce.number().int().parse(values.calls) : undefined;
const givenContext = values.context ? z.coerce.number().int().min(4_096).max(1_048_576).parse(values.context) : undefined;
const context = givenContext || !baseUrl || !model ? () => Promise.resolve(givenContext ?? CONTEXT_WHEN_UNSAID) : contextSource(() => askContext({ baseUrl, model, apiKey: process.env.LLM_API_KEY || undefined }));

let ids = 0;
const clock = { now: () => new Date(), newId: (prefix: string) => `${prefix}_eval${(ids += 1)}` };

interface Pressed {
  id: string;
  run: number;
  ms: number;
  failures: string[];
  press?: FieldPressResponse;
  error?: string;
}

async function press(one: FieldCase, run: number): Promise<Pressed> {
  const { id, field } = one;
  const item: FieldPressSubject = one.newItem ? { newItem: one.newItem } : { itemId: one.item ?? "" };
  if (!isSuggestedField(field)) throw new Error(`Case ${id}: ${field} is a field its agent writes; pnpm eval:memories measures those.`);
  await db.execute(sql.raw("TRUNCATE draft_batches, drafts CASCADE"));
  await db.execute(sql.raw("TRUNCATE memory_changes"));
  await memories.clear();
  ids = 0;
  calls = one.calls ?? callsForAll;
  // The press asks for the servers' tools that are on, and keeps their schemas itself (field.ts).
  browser = one.browser ? scriptedBrowser() : null;
  const kept = await saveFieldMemory(memories, field, { task: one.task ?? FIELD_AGENTS[field].task, entries: one.keeps.map((text) => ({ text })) }, "me", clock.now());
  if ("problem" in kept) throw new Error(`Case ${id}: its memory can't be kept. ${kept.problem}`);
  if (one.drafted && "itemId" in item) {
    const drafted = await editItemFields(db, item.itemId, { fields: one.drafted }, clock);
    if (!drafted.ok) throw new Error(`Case ${id}: its draft doesn't fit the sample data. ${drafted.error}`);
  }
  const read = await api.fieldPress(field, item);
  if (!("value" in read)) throw new Error(`Case ${id}: ${read.error}`);
  const memory = read.value.agent.memory;
  if (!memory) throw new Error(`Case ${id}: ${field} has no memory to press with.`);
  if (values.show || !adapter) {
    console.log(`--- ${id}\n${fieldPressPrompt(field, memory)}\n\n${fieldPressMessage(field, read.value, today, one.asked)}\n`);
    return { id, run, ms: 0, failures: [] };
  }
  const labels = read.value.item.labels;
  const started = Date.now();
  const reads: string[] = [];
  try {
    const pressed = await pressField(adapter, api, field, item, read.value, memory, {
      today,
      onToolCall: (call) => void reads.push(call.tool),
      context,
      ...(values["no-compaction"] ? { compaction: false } : {}),
      ...(one.asked ? { asked: one.asked } : {}),
    });
    return { id, run, ms: Date.now() - started, press: pressed, failures: checkPress(one, { answer: pressed.answer, reads: pressed.reads }, { labels }) };
  } catch (thrown) {
    // With what was wrong with the model's two answers, where the press gave up on them.
    const error = thrown instanceof FieldPressError && thrown.detail ? `${thrown.message} (${thrown.detail})` : thrown instanceof Error ? thrown.message : String(thrown);
    return { id, run, ms: Date.now() - started, error, failures: checkPress(one, { error, reads }, { labels }) };
  }
}

const shown = (pressed: Pressed): string => {
  const answer = pressed.press?.answer;
  if (!answer) return pressed.error ?? "";
  return answer.kind === "value" ? `${answer.shown}  (${answer.reason})` : answer.kind === "question" ? `asks: ${answer.question}` : `nothing: ${answer.why}`;
};

if (!values.show) {
  const tokens = await context();
  console.log(
    `Field agents: ${cases.length} cases, ${runs} ${runs === 1 ? "run" : "runs"} each, model ${model}, at most ${callsForAll ?? `${fieldAgentCalls("auto", false)} (${fieldAgentCalls("auto", true)} with a browser)`} model calls a press unless a case says otherwise, a context of ${tokens.toLocaleString("en-US")} tokens${givenContext ? " (given)" : ""}${values["no-compaction"] ? ", compaction off" : ""}.\n`,
  );
}
const results: Pressed[] = [];
for (let run = 1; run <= runs; run++) {
  for (const one of cases) {
    const pressed = await press(one, run);
    results.push(pressed);
    if (values.show) continue;
    const took = pressed.press ? `${pressed.press.calls} calls${pressed.press.sentBack ? ", sent back once" : ""}${pressed.press.reads.length > 0 ? `, read ${pressed.press.reads.join(", ")}` : ""}` : "";
    console.log(`${pressed.failures.length === 0 ? "pass" : "FAIL"}  ${one.id.padEnd(30)} ${(pressed.ms / 1000).toFixed(1).padStart(5)} s  ${shown(pressed).replace(/\s+/g, " ").slice(0, 150)}`);
    if (took) console.log(`      ${took}`);
    for (const failure of pressed.failures) console.log(`      ${failure}`);
  }
}

if (!values.show) {
  const passed = results.filter((one) => one.failures.length === 0).length;
  const answered = results.filter((one) => one.press);
  const valuesGiven = answered.filter((one) => one.press?.answer.kind === "value");
  const sentBack = answered.filter((one) => one.press?.sentBack).length;
  const seconds = results.map((one) => one.ms / 1000).sort((a, b) => a - b);
  const callCounts = answered.map((one) => one.press?.calls ?? 0).sort((a, b) => a - b);
  console.log(`\nPassed ${passed} of ${results.length} (${Math.round((passed / Math.max(results.length, 1)) * 100)}%).`);
  console.log(`Answers: ${valuesGiven.length} values, ${answered.filter((one) => one.press?.answer.kind === "question").length} questions, ${answered.filter((one) => one.press?.answer.kind === "nothing").length} with nothing to suggest, ${results.length - answered.length} without an answer.`);
  console.log(`A value sent back once: ${sentBack} of ${answered.length} presses.`);
  console.log(`Median ${(seconds[Math.floor(seconds.length / 2)] ?? 0).toFixed(1)} s a press, slowest ${(seconds.at(-1) ?? 0).toFixed(1)} s. Model calls: median ${callCounts[Math.floor(callCounts.length / 2)] ?? 0}, most ${callCounts.at(-1) ?? 0}.`);
  if (values.out) writeFileSync(fromHere(values.out), JSON.stringify({ model, runs, passed, total: results.length, results }, null, 2));
}
await close();
