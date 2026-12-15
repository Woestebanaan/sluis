/**
 * The presses of the chat's run of a field's agent at many items (PLAN.md M30, "A field's agent at
 * many items"): `run_field_agent` (packages/tools) asks for the field's agent once, and presses
 * it here at item after item, where the model calls are. Each press is the one that field's
 * button makes:
 *
 * - the title's and the description's write from the item's description, as drafted, with their
 *   memory as the prompt and nothing else (writing.ts): the request is the button's own;
 * - any other field's reads what the chat reads and answers with a value the api checked, a
 *   question, or nothing to suggest (field.ts).
 *
 * Nothing here drafts: the tool drafts what a press gave, as the agent's (CLAUDE.md, hard rule 3).
 */
import type { AnyTextAdapter } from "@tanstack/ai";
import { FIELD_AGENTS, FIELD_AGENTS_OFF, descriptionImprovementRequestSchema, fieldAgentOff, fieldMemoryPrompt, isSuggestedField, pressedMemory, titleSuggestionRequestSchema, type FieldMemory, type FieldName, type SuggestedField } from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import type { FieldAgentRunner, FieldRunAnswer, InternalApi } from "@planner/tools";
import type { ContextSource } from "./context";
import { FieldPressError, pressField } from "./field";
import type { ToolCallRecord } from "./tracing";
import { improveDescription, suggestTitle, WritingError } from "./writing";

const API_AWAY = "The agent can't reach the planner's api right now. Try again in a minute.";

export interface FieldRunnerDeps {
  api: InternalApi;
  /** The chat model of the turn that runs it, and its context. */
  adapter: AnyTextAdapter;
  context?: ContextSource | undefined;
  /** Whether older results are cleared as a press nears the context (`ai.chat.compaction`). Left out: on. */
  compaction?: boolean | undefined;
  /** The day it is, as 2026-11-24, for a field that takes a day. */
  today: () => string;
  onToolCall?: (call: ToolCallRecord) => void;
  tracer?: Tracer;
  meter?: Meter;
}

/** What failed at one item, as the run counts it: away when the model or the api didn't answer in time. */
const failed = (error: string, away = false): FieldRunAnswer => ({ kind: "failed", error, ...(away ? { away: true } : {}) });

/** A field's agent for the chat's run, ready once its memory says it's there and on. */
export function fieldAgentRunner(deps: FieldRunnerDeps): FieldAgentRunner {
  const tracing = { ...(deps.tracer ? { tracer: deps.tracer } : {}), ...(deps.meter ? { meter: deps.meter } : {}) };

  return async (field) => {
    const { label } = FIELD_AGENTS[field];
    const agent = await deps.api.fieldAgent(field).catch(() => null);
    if (!agent) return { error: API_AWAY };
    if (!agent.agentsOn) return { error: FIELD_AGENTS_OFF };
    if (!agent.memory) return { error: `${label} has no agent yet, so there's nothing to run. Tell the person: they give it one with the + at the field, or ask you to propose what it should do.` };
    if (!agent.memory.on) return { error: fieldAgentOff(label) };
    return isSuggestedField(field) ? { press: (itemId, signal) => pressSuggested(field, itemId, signal) } : { press: writer(field, pressedMemory(agent) ?? agent.memory) };
  };

  /** The title's or the description's press: one model call on its memory, from the item's description as drafted. */
  function writer(field: Exclude<FieldName, SuggestedField>, memory: FieldMemory) {
    const prompt = fieldMemoryPrompt(memory);
    return async (itemId: string, signal?: AbortSignal): Promise<FieldRunAnswer> => {
      const text = await deps.api.fieldText(field, itemId);
      if (!("value" in text)) return failed(text.status === undefined ? API_AWAY : text.error, text.status === undefined);
      const { title, description } = text.value;
      // What the button's own route takes: a description that's missing or too long is said in its words.
      const request = (field === "title" ? titleSuggestionRequestSchema : descriptionImprovementRequestSchema).safeParse({ description });
      if (!request.success) return { kind: "nothing", why: request.error.issues[0]?.message ?? "Its description can't be used." };
      const options = { ...tracing, mayAsk: memory.mayAsk, ...(signal ? { signal } : {}) };
      try {
        if (field === "title") {
          const written = await suggestTitle(deps.adapter, prompt, request.data.description, options);
          if ("question" in written) return { kind: "question", question: written.question };
          if (written.title === title.trim()) return { kind: "nothing", why: "The title it wrote is the one the item has." };
          return { kind: "value", fields: { title: written.title }, shown: written.title, reason: "" };
        }
        const written = await improveDescription(deps.adapter, prompt, request.data.description, options);
        if ("question" in written) return { kind: "question", question: written.question };
        if (written.description === request.data.description) return { kind: "nothing", why: "Its wording needs no change." };
        return { kind: "value", fields: { description: written.description }, shown: "an improved description", reason: "" };
      } catch (error) {
        if (error instanceof WritingError) return failed(error.message, error.away);
        throw error;
      }
    };
  }

  /** Any other field's press, as its button makes it: the api hands over the item, the model reads and answers, the api checks. */
  async function pressSuggested(field: SuggestedField, itemId: string, signal?: AbortSignal): Promise<FieldRunAnswer> {
    const press = await deps.api.fieldPress(field, { itemId });
    if (!("value" in press)) return failed(press.status === undefined ? API_AWAY : press.error, press.status === undefined);
    // The memory as it is at this item: a change meanwhile counts from here on, as at the button.
    const memory = pressedMemory(press.value.agent);
    if (!memory?.on) return failed(fieldAgentOff(FIELD_AGENTS[field].label));
    try {
      const { answer } = await pressField(deps.adapter, deps.api, field, { itemId }, press.value, memory, {
        today: deps.today(),
        ...(deps.context ? { context: deps.context } : {}),
        ...(deps.compaction === false ? { compaction: false } : {}),
        ...tracing,
        ...(deps.onToolCall ? { onToolCall: deps.onToolCall } : {}),
        ...(signal ? { signal } : {}),
      });
      return answer;
    } catch (error) {
      if (error instanceof FieldPressError) return failed(error.message, error.status === 503 || error.status === 504);
      throw error;
    }
  }
}
