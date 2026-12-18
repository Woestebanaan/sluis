/**
 * `pnpm eval:learning`: does a look back at a conversation keep what's worth keeping, and only
 * that (PLAN.md M29, step 2)? It looks back at each conversation in learning.yaml as /learn does,
 * on the chat model at LLM_BASE_URL, and prints a pass rate.
 *
 *   LLM_BASE_URL=http://127.0.0.1:18091/v1 LLM_MODEL=qwen4-35b-a3b pnpm eval:learning -- --runs 3
 *
 * Options: --runs <n> (default 3), --only id,id, --effort <level> (default LLM_REASONING_EFFORT,
 * then low), --context N for the model's context in tokens (default what its server says),
 * --cases <file>, --out results.json, which keeps what each run proposed, and --then after.yaml.
 *
 * --then answers what a pass here doesn't: whether what was kept helps. A case's `then` is a
 * question for a new conversation; the file gets it as cases of `pnpm eval:agent`, once without
 * what the look back kept and once for each run with it, to ask with
 * `pnpm eval:agent -- --cases after.yaml`. A lesson helps where the ones with it pass and the
 * one without doesn't.
 *
 * It runs the agent's own look back (apps/agent/src/look-back.ts): its prompt, its tools, its
 * four model calls at most. The api is played here: the conversation is the case's, given as
 * the api gives it (core's conversationSaid), a proposed skill is answered by core's rules as
 * the api answers it, and what's proposed is only noted. No database is opened, and the model is
 * the only thing reached.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { conversationSaid, fieldAgentsOf, lookBackChars, memoryLabel, type MemoryProposalRequest, type SkillProposalRequest } from "@planner/core";
import type { InternalApi } from "@planner/tools";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { askContext, contextSource } from "../../apps/agent/src/context";
import { effortSchema } from "../../apps/agent/src/env";
import { lookBack } from "../../apps/agent/src/look-back";
import { llamaAdapter } from "../../apps/agent/src/model";
import { casesAfter, checkProposals, knowledgeOfCase, learningCasesSchema, messagesOf, skillAfter, type Checked, type LearningCase, type Proposed } from "./learning-checks";

const { values } = parseArgs({
  // pnpm passes its "--" on.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    effort: { type: "string" },
    context: { type: "string" },
    out: { type: "string" },
    then: { type: "string" },
    cases: { type: "string", default: new URL("./learning.yaml", import.meta.url).pathname },
  },
});

const baseUrl = process.env.LLM_BASE_URL;
const model = process.env.LLM_MODEL;
if (!baseUrl || !model) {
  console.error("Set LLM_BASE_URL and LLM_MODEL to the chat model, for example LLM_BASE_URL=http://127.0.0.1:8080/v1 for a llama-server on this machine, and LLM_API_KEY to its key if it asks for one.");
  process.exit(1);
}
const runs = z.coerce.number().int().min(1).max(20).parse(values.runs);
const reasoningEffort = effortSchema.parse(values.effort ?? process.env.LLM_REASONING_EFFORT ?? "low");
const only = values.only ? new Set(values.only.split(",")) : undefined;
// pnpm runs this in evals/agent; a path is meant from where the command was typed.
const fromHere = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);
const cases = learningCasesSchema.parse(parse(readFileSync(fromHere(values.cases), "utf8"))).filter((one) => !only || only.has(one.id));
const apiKey = process.env.LLM_API_KEY || undefined;
const adapter = llamaAdapter(baseUrl, model, { apiKey });
const givenContext = values.context ? z.coerce.number().int().min(4_096).parse(values.context) : undefined;
// As the agent asks it: what the server says, and CONTEXT_WHEN_UNSAID while it doesn't.
const context = givenContext ? () => Promise.resolve(givenContext) : contextSource(() => askContext({ baseUrl, model, apiKey }));

/** The api, played: the case's conversation, its memories and skills, and the proposals noted. */
function apiFor(one: LearningCase, proposed: Proposed[]): InternalApi {
  const messages = messagesOf(one);
  const skills = new Map(one.given.skills.map((skill) => [skill.name, skill]));
  const notUsed = () => Promise.reject(new Error("A look back doesn't call this."));
  return new Proxy(
    {
      lookBack: async (threadId: string, maxChars: number) => ({ value: { threadId, title: one.title, said: conversationSaid(messages, maxChars), proposed: [] } }),
      memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowledgeOfCase(one), fields: fieldAgentsOf([]), fromAgent: [] }),
      skills: async () => ({ enabled: true, asks: true, skills: [...skills.values()].map(({ name, description }) => ({ name, description })) }),
      skill: async (name: string) => {
        const skill = skills.get(name);
        return skill ? { name, text: skill.instructions.trim(), files: [] } : { error: `No skill ${name} is on.` };
      },
      proposeMemoryChange: async (field: Parameters<InternalApi["proposeMemoryChange"]>[0], request: MemoryProposalRequest) => {
        proposed.push({ kind: "memory", name: field, words: `${request.action}: ${request.text ?? ""}`, ...(request.action === "add" && request.text ? { kept: { sentence: request.text } } : {}) });
        return { id: `mch_${proposed.length}`, field, label: memoryLabel(field), words: request.text ?? "", waits: true };
      },
      proposeSkillChange: async (name: string, request: SkillProposalRequest) => {
        const after = skillAfter(one, name, request);
        if ("problem" in after) return { error: after.problem };
        const words = [request.description, request.instructions, "find" in request ? request.find : undefined, "replace" in request ? request.replace : undefined].filter(Boolean).join("\n");
        proposed.push({ kind: "skill", name, words: `${request.action} ${name}: ${words}`, kept: { skill: after.next } });
        return { id: `skc_${proposed.length}`, name, op: request.action, waits: true, on: false };
      },
    } as unknown as InternalApi,
    { get: (target, key) => (key in target ? target[key as keyof typeof target] : notUsed) },
  );
}

interface Result {
  id: string;
  run: number;
  ms: number;
  proposed: Proposed[];
  calls: number;
  checked: Checked;
  error?: string;
}

const results: Result[] = [];
for (const one of cases) {
  for (let run = 1; run <= runs; run += 1) {
    const proposed: Proposed[] = [];
    let calls = 0;
    const started = Date.now();
    try {
      await lookBack(apiFor(one, proposed), { adapter, reasoningEffort, context }, { threadId: `eval-${one.id}`, onToolCall: () => void (calls += 1) });
      results.push({ id: one.id, run, ms: Date.now() - started, proposed, calls, checked: checkProposals(proposed, one.expect) });
    } catch (thrown) {
      const error = thrown instanceof Error ? thrown.message : String(thrown);
      results.push({ id: one.id, run, ms: Date.now() - started, proposed, calls, checked: { ok: false, why: error }, error });
    }
    const last = results.at(-1)!;
    console.log(`${last.checked.ok ? "pass" : "FAIL"}  ${one.id} #${run}  ${(last.ms / 1000).toFixed(1)}s  ${last.proposed.length} proposed${last.checked.why ? `: ${last.checked.why}` : ""}`);
  }
}

const passed = results.filter((result) => result.checked.ok).length;
console.log(`\n${passed} of ${results.length} passed (${Math.round((passed / Math.max(1, results.length)) * 100)}%), ${cases.length} conversations × ${runs}, at ${lookBackChars(await context()).toLocaleString("en-US")} characters at most of a conversation.`);
if (values.out) writeFileSync(fromHere(values.out), `${JSON.stringify({ model, reasoningEffort, contextTokens: await context(), results }, null, 2)}\n`);
if (values.then) {
  const after = cases.flatMap((one) => casesAfter(one, results.filter((result) => result.id === one.id).map((result) => result.proposed)));
  writeFileSync(fromHere(values.then), stringify(after));
  console.log(`\n${after.length} questions to ask afterwards are in ${values.then}: pnpm eval:agent -- --cases ${values.then}`);
}
