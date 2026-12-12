/**
 * `pnpm eval:memories`: does what a field's memory keeps in mind change what the chat model
 * writes (PLAN.md M30)? It writes titles and descriptions for the made-up descriptions in
 * field-memories.yaml, each without a memory (what the two buttons did before M30) and with
 * the memories listed there, and says of each memory how often it was followed, and whether
 * what the field's task asks still held as often as without one (writing-checks.ts).
 *
 *   LLM_BASE_URL=http://127.0.0.1:18091/v1 LLM_MODEL=qwen3.8-27b pnpm eval:memories -- --runs 3 --out results.json
 *
 * Options: --runs <n> (default 3: the model writes at temperature 1, so one text says little),
 * --field title|description, --only <memory ids>, --cases <file>, and --out results.json,
 * which keeps every text written.
 *
 * It writes as the app does: the memory is made by the rules a change goes through
 * (changeFieldMemory), the prompt is fieldMemoryPrompt's, and the call is the agent's own
 * (apps/agent/src/writing.ts). Nothing is read from or sent to Jira or Azure DevOps, and no
 * database is opened: the model is the only thing reached.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { changeFieldMemory, fieldAgentOf, fieldMemoryPrompt } from "@planner/core";
import { parse } from "yaml";
import { z } from "zod";
import { llamaAdapter } from "../../apps/agent/src/model";
import { improveDescription, suggestTitle } from "../../apps/agent/src/writing";
import { descriptionKept, expectSchema, followed, titleKept, type Checked, type Expect, type Language } from "./writing-checks";

const fieldSchema = z.enum(["title", "description"]);
type Field = z.infer<typeof fieldSchema>;

const casesSchema = z.strictObject({
  inputs: z.array(z.strictObject({ id: z.string().min(1), language: z.enum(["nl", "en"]), text: z.string().min(1) })).min(1),
  memories: z.array(
    z.strictObject({
      id: z.string().min(1),
      field: fieldSchema,
      entries: z.array(z.string().min(1)).min(1),
      cases: z.array(z.strictObject({ inputs: z.array(z.string()).min(1), expect: expectSchema })).min(1),
    }),
  ),
});

const { values } = parseArgs({
  // pnpm passes its "--" on.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    runs: { type: "string", default: "3" },
    field: { type: "string" },
    only: { type: "string" },
    out: { type: "string" },
    cases: { type: "string", default: new URL("./field-memories.yaml", import.meta.url).pathname },
  },
});

const baseUrl = process.env.LLM_BASE_URL;
const model = process.env.LLM_MODEL;
if (!baseUrl || !model) {
  console.error("Set LLM_BASE_URL and LLM_MODEL to the chat model, for example LLM_BASE_URL=http://127.0.0.1:8080/v1 for a llama-server on this machine, and LLM_API_KEY to its key if it asks for one.");
  process.exit(1);
}
const runs = z.coerce.number().int().min(1).max(20).parse(values.runs);
const fields = values.field ? [fieldSchema.parse(values.field)] : fieldSchema.options;
const only = values.only ? new Set(values.only.split(",")) : undefined;
// pnpm runs this in evals/agent; a path is meant from where the command was typed.
const fromHere = (path: string) => resolve(process.env.INIT_CWD ?? process.cwd(), path);
const cases = casesSchema.parse(parse(readFileSync(fromHere(values.cases), "utf8")));
const inputs = new Map(cases.inputs.map((input) => [input.id, input]));
const memories = cases.memories.filter((memory) => fields.includes(memory.field) && (!only || only.has(memory.id)));
for (const memory of memories) for (const one of memory.cases) for (const id of one.inputs) if (!inputs.has(id)) throw new Error(`Memory ${memory.id} names an input that isn't there: ${id}.`);

const adapter = llamaAdapter(baseUrl, model, { apiKey: process.env.LLM_API_KEY || undefined });

/** What the field's button says to the model with these entries kept in mind: none is the prompt it had before M30. */
function promptOf(field: Field, entries: readonly string[]): string {
  let ids = 0;
  const changed = entries.length === 0 ? { stored: null } : changeFieldMemory(field, null, { entries: entries.map((text) => ({ text })) }, "me", new Date(), () => `mem_eval${(ids += 1)}`);
  if ("problem" in changed) throw new Error(`The memory's entries aren't kept as they are: ${changed.problem}`);
  const memory = fieldAgentOf(field, changed.stored).memory;
  if (!memory) throw new Error(`${field} has no memory to write from.`);
  return fieldMemoryPrompt(memory);
}

interface Written {
  field: Field;
  /** The memory's id, or null for none. */
  memory: string | null;
  input: string;
  run: number;
  ms: number;
  text?: string;
  error?: string;
  /** Whether the memory was followed; missing without a memory. */
  followed?: Checked;
  /** Whether the field's task still holds. */
  kept?: Checked;
}

async function write(field: Field, memory: { id: string; entries: string[] } | null, input: { id: string; text: string; language: Language }, expect: Expect | null, run: number): Promise<Written> {
  const prompt = promptOf(field, memory?.entries ?? []);
  const started = Date.now();
  const base = { field, memory: memory?.id ?? null, input: input.id, run };
  try {
    const text = field === "title" ? await suggestTitle(adapter, prompt, input.text) : await improveDescription(adapter, prompt, input.text);
    // The language the task keeps, unless the memory asks for another.
    const language = expect?.language ?? input.language;
    return {
      ...base,
      ms: Date.now() - started,
      text,
      ...(expect ? { followed: followed(text, expect) } : {}),
      kept: field === "title" ? titleKept(text, language) : descriptionKept(input.text, text, language),
    };
  } catch (thrown) {
    return { ...base, ms: Date.now() - started, error: thrown instanceof Error ? thrown.message : String(thrown) };
  }
}

const oneLine = (text: string, length: number) => text.replace(/\s+/g, " ").slice(0, length);
const say = (written: Written) => {
  const problems = [...(written.followed?.failures.map((failure) => `not followed: ${failure}`) ?? []), ...(written.kept?.failures.map((failure) => `task: ${failure}`) ?? [])];
  const unsure = [...(written.followed?.unsure ?? []), ...(written.kept?.unsure ?? [])];
  const mark = written.error ? "ERROR" : problems.length > 0 ? "FAIL " : unsure.length > 0 ? "?    " : "ok   ";
  console.log(`${mark} ${(written.memory ?? "no memory").padEnd(32)} ${written.input.padEnd(12)} ${(written.ms / 1000).toFixed(1).padStart(5)} s  ${oneLine(written.error ?? written.text ?? "", written.field === "title" ? 110 : 70)}`);
  for (const problem of problems) console.log(`        ${problem}`);
  for (const what of new Set(unsure)) console.log(`        can't tell: ${what}`);
};

console.log(`Field memories: ${memories.length} memories on ${cases.inputs.length} descriptions, ${runs} runs each, model ${model}.\n`);
const results: Written[] = [];
for (let run = 1; run <= runs; run++) {
  for (const field of fields) {
    console.log(`Run ${run}, ${field}`);
    // Without a memory unless one memory alone was asked for.
    if (!only) {
      for (const input of cases.inputs) {
        const written = await write(field, null, input, null, run);
        results.push(written);
        say(written);
      }
    }
    for (const memory of memories.filter((one) => one.field === field)) {
      for (const one of memory.cases) {
        for (const id of one.inputs) {
          const written = await write(field, memory, inputs.get(id)!, one.expect, run);
          results.push(written);
          say(written);
        }
      }
    }
  }
}

/** "11 of 12", with what couldn't be told and what the model didn't answer said apart. */
function tally(rows: Written[], pick: (row: Written) => Checked | undefined): string {
  const answered = rows.filter((row) => !row.error && pick(row));
  const unsure = answered.filter((row) => pick(row)!.failures.length === 0 && pick(row)!.unsure.length > 0).length;
  const right = answered.filter((row) => pick(row)!.failures.length === 0 && pick(row)!.unsure.length === 0).length;
  const errors = rows.length - rows.filter((row) => !row.error).length;
  return `${right} of ${answered.length - unsure}${unsure > 0 ? ` (${unsure} can't tell)` : ""}${errors > 0 ? ` (${errors} without an answer)` : ""}`;
}

/** What went wrong and how often, by kind: "12 words, at most 10" and "11 words, at most 10" are one kind. */
function kinds(rows: Written[], pick: (row: Written) => Checked | undefined): string {
  const counts = new Map<string, number>();
  for (const row of rows) for (const failure of pick(row)?.failures ?? []) {
    const kind = failure.replace(/^lost .*/, "lost a fact").replace(/^\d[\d.]*\s/, "");
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => `${kind} (${count})`).join("; ") || "nothing";
}

console.log("");
for (const field of fields) {
  const of = results.filter((row) => row.field === field);
  if (of.length === 0) continue;
  console.log(`${field}`);
  const without = of.filter((row) => row.memory === null);
  if (without.length > 0) console.log(`  ${"no memory".padEnd(34)} ${"".padEnd(24)} task kept ${tally(without, (row) => row.kept)}`);
  for (const memory of memories.filter((one) => one.field === field)) {
    const rows = of.filter((row) => row.memory === memory.id);
    console.log(`  ${memory.id.padEnd(34)} ${`followed ${tally(rows, (row) => row.followed)}`.padEnd(24)} task kept ${tally(rows, (row) => row.kept)}`);
  }
  const withOne = of.filter((row) => row.memory !== null);
  if (withOne.length > 0) console.log(`  ${"with a memory, in all".padEnd(34)} ${`followed ${tally(withOne, (row) => row.followed)}`.padEnd(24)} task kept ${tally(withOne, (row) => row.kept)}`);
  if (without.length > 0) console.log(`  off the task without a memory: ${kinds(without, (row) => row.kept)}`);
  if (withOne.length > 0) console.log(`  off the task with one: ${kinds(withOne, (row) => row.kept)}`);
  const seconds = of.map((row) => row.ms / 1000).sort((a, b) => a - b);
  console.log(`  median ${(seconds[Math.floor(seconds.length / 2)] ?? 0).toFixed(1)} s a text, slowest ${(seconds.at(-1) ?? 0).toFixed(1)} s`);
}
if (values.out) writeFileSync(fromHere(values.out), JSON.stringify({ model, runs, results }, null, 2));
