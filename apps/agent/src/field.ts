/**
 * A press of a field's agent at a field I choose or set, such as Priority (PLAN.md M30, "The
 * agent's button does the field's task"): POST /agent/field.
 *
 * - It's said the field's memory, the item as the details show it and what the field takes
 *   (core's field-suggestions.ts; the api hands them over, since this process has no database).
 *   The item is named by its id, or sent as it stands in the New item dialog while it isn't
 *   saved; either way this process passes it on to the api and keeps nothing of it. What an
 *   earlier press asked and the person answered under the field is said with it.
 * - It may read what the chat reads of items and tags (fieldAgentTools), and call the tools of
 *   the MCP servers I switched on, after those (M32): it has no tool that drafts, proposes or
 *   remembers. The press holds a server from its first call to its end, then gives it back.
 * - Its answer is one of three in a form the model's server holds it to (TanStack AI's
 *   `outputSchema`, as the duplicate judge's): a value, a question, or nothing to suggest.
 * - A value is checked by the api with the check a draft gets. One the field doesn't take goes
 *   back once, with what's wrong, and so does an answer that left out what its kind needs (a
 *   value without its reason, nothing to suggest without a why). After a second value the field
 *   doesn't take, the press says it couldn't; a reason that's still missing is let be.
 *
 * It suggests and never drafts: the value goes back to the page, where it becomes a draft at my
 * click on Use. One press makes at most as many model calls as the setting says: its reading
 * gets two fewer, so the answer and one more for a value sent back always fit. Its reading also
 * ends where the model's context leaves no room for another round, as a question's does
 * (last-step.ts, PLAN.md M32), with older results cleared first while the setting
 * `ai.chat.compaction` is on (compaction.ts). It gets 20 seconds a call: 60 at the 3 calls it
 * has by itself, 100 at the 5 it has while a tool of an MCP server is on (core's `fieldAgentCalls`).
 */
import { randomUUID } from "node:crypto";
import { chat, maxIterations, type AnyTextAdapter, type ChatMiddleware, type ModelMessage } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import {
  FIELD_AGENTS,
  alreadyHas,
  fieldPressMessage,
  fieldPressPrompt,
  fieldRetryMessage,
  modelFieldAnswerSchema,
  shortReason,
  type FieldAnswer,
  type FieldMemory,
  type FieldAsked,
  type FieldPress,
  type FieldPressSubject,
  type FieldPressResponse,
  type ModelFieldAnswer,
  type SuggestedField,
} from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import { fieldAgentTools, mcpServerTools, type InternalApi } from "@planner/tools";
import { compactingResults } from "./compaction";
import type { ContextSource } from "./context";
import { answerOnLastStep, roomOf } from "./last-step";
import { chatModelOptions, keepServerToolSchemas } from "./model";
import { SERVER_TOOLS } from "./prompt";
import { refusedInputInWords } from "./refused-input";
import { toolCallTracing, type ToolCallRecord } from "./tracing";

/**
 * When a press gives up, for each model call it may make. A model that has to load first takes
 * about 12 s before its first word; a press on a model that's ready was measured at a few seconds
 * (docs/notes/memories.md), and a page a browser reads takes a few more. 60 s at 3 calls, as
 * when it was one number.
 */
const FIELD_MS_PER_CALL = 20_000;

/** How long a press of `calls` model calls has before it gives up. */
export const pressTimeoutMs = (calls: number): number => calls * FIELD_MS_PER_CALL;

/** The calls a press keeps for after its reading: the answer in its form, and one for a value sent back. */
const CALLS_AFTER_READING = 2;

export class FieldPressError extends Error {
  constructor(
    message: string,
    readonly status: 409 | 502 | 503 | 504,
    /** What was wrong with the model's two answers, for the eval. It can quote a value, so it's neither logged nor sent to the page. */
    readonly detail?: string,
  ) {
    super(message);
  }
}

export interface FieldPressOptions {
  /** The day it is, as 2026-11-24, for a field that takes a day. */
  today: string;
  timeoutMs?: number;
  /** A span for each model call and each read, without what was sent or answered (captureContent is off). */
  tracer?: Tracer;
  meter?: Meter;
  onToolCall?: (call: ToolCallRecord) => void;
  /** What an earlier press at this item asked and the person answered under the field. */
  asked?: FieldAsked;
  /** Stops the press, as the chat's Stop does a run of a field's agent at many items. */
  signal?: AbortSignal;
  /** The model's context, which sets how much of a server's result it reads and how far it reads (context.ts). */
  context?: ContextSource;
  /** Whether older results are cleared as the reading nears the context (`ai.chat.compaction`). Left out: on. */
  compaction?: boolean;
}

/** `form`: the answer left out what its kind needs. Without it, the value isn't one the field takes. */
type Settled = { answer: FieldAnswer } | { problem: string; form?: true };

/**
 * One press: the answer for the page, with how many model calls and which reads it took.
 * `memory` is the field's, already known to be there and on.
 */
export async function pressField(
  adapter: AnyTextAdapter,
  api: InternalApi,
  field: SuggestedField,
  item: FieldPressSubject,
  press: FieldPress,
  memory: Pick<FieldMemory, "task" | "entries">,
  options: FieldPressOptions,
): Promise<FieldPressResponse> {
  const label = FIELD_AGENTS[field].label;
  const couldnt = (first: string, then: string) =>
    new FieldPressError(`${label}'s agent couldn't come up with a value the field takes. Try again, or choose one yourself.`, 502, `first: ${first} Then: ${then}`);
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), options.timeoutMs ?? pressTimeoutMs(press.calls));
  const stop = () => abortController.abort();
  if (options.signal?.aborted) stop();
  options.signal?.addEventListener("abort", stop, { once: true });

  const reads: string[] = [];
  let calls = 0;
  /** What the model was sent for its answer: the question, and what it read. A value sent back goes after it. */
  let conversation: ModelMessage[] | undefined;
  const counting: ChatMiddleware = {
    name: "field-press-calls",
    onConfig: (ctx, config) => {
      if (ctx.phase === "beforeModel" || ctx.phase === "structuredOutput") calls += 1;
      if (ctx.phase === "structuredOutput") conversation = [...config.messages];
    },
  };
  const reading = press.calls - CALLS_AFTER_READING;
  // Its own thread each time: a press isn't part of a conversation.
  const threadId = `field-${randomUUID()}`;
  // The MCP servers' tools that are on, after its reads, only while it has calls to read with. The press holds a server under its thread.
  const onServers = reading > 0 ? await api.mcpTools().catch(() => []) : [];
  keepServerToolSchemas(onServers);
  const room = roomOf(options.context);
  const middleware = [
    counting,
    // Older results cleared first, so the room the reading has is counted after (compaction.ts).
    ...(options.compaction === false ? [] : [compactingResults(options.context)]),
    // The reading ends where the context leaves no room for another round. A ceiling past its calls: maxIterations ends it there, and the answer in its form reads all it found.
    answerOnLastStep({ calls: reading + 1, room, serverTools: onServers }),
    refusedInputInWords(),
    toolCallTracing((call) => {
      reads.push(call.tool);
      options.onToolCall?.(call);
    }),
    ...(options.tracer ? [otelMiddleware({ tracer: options.tracer, ...(options.meter ? { meter: options.meter } : {}), captureContent: false })] : []),
  ];

  const external = mcpServerTools(api, onServers, { holder: threadId, by: "field", field, ...("itemId" in item ? { itemId: item.itemId } : {}) }, { resultChars: room.resultChars });
  const system = `${fieldPressPrompt(field, memory)}${external.length > 0 ? `\n\n${SERVER_TOOLS.trim()}` : ""}`;
  const question: ModelMessage = { role: "user", content: fieldPressMessage(field, press, options.today, options.asked) };
  const form = modelFieldAnswerSchema(press.takes);
  const ask = async (messages: ModelMessage[], read: boolean): Promise<ModelFieldAnswer> =>
    // Read here once more by the same form: what a model wrote is checked where it comes in.
    form.parse(
      await chat({
        adapter,
        messages,
        threadId,
        systemPrompts: [system],
        outputSchema: form,
        // Only the reads, and only while there are calls for them. With none, the answer is the one call.
        ...(read && reading > 0 ? { tools: [...fieldAgentTools(api), ...external], agentLoopStrategy: maxIterations(reading) } : {}),
        // A suggestion needs little thought, as the writing buttons do: the least the model has.
        modelOptions: chatModelOptions("low"),
        middleware,
        abortController,
      }),
    );

  /**
   * The model's answer as the page gets it, or what's wrong with it, for the model. `again`: it's
   * the answer to one that went back, so a reason that's still missing is let be: a value or
   * "nothing to suggest" without its why is more use than "couldn't".
   */
  const settle = async (answer: ModelFieldAnswer, again: boolean): Promise<Settled> => {
    const question = answer.question?.trim() ?? "";
    if (answer.answer === "question") return question ? { answer: { kind: "question", question } } : { problem: 'You answered "question" without a question. Write it in question.', form: true };
    // Each of the three says why: the plan has a value come with its reason, and "nothing" says nothing else.
    const why = answer.reason?.trim() ?? "";
    if (answer.answer === "nothing") return why || again ? { answer: { kind: "nothing", why } } : { problem: 'You answered "nothing" without saying why. Say why in reason, in one short sentence.', form: true };
    if (answer.value === null) return { problem: 'You answered "value" without a value. Give the value, or answer "question" or "nothing".', form: true };
    if (!why && !again) return { problem: "You gave a value without a reason. Give the same value again, and in reason what in the item or in what you read points to it.", form: true };
    const checked = await api.checkFieldValue(field, item, answer.value);
    if (!("value" in checked)) throw new FieldPressError(checked.status === undefined ? "The agent can't reach the planner's api right now. Try again in a minute." : checked.error, checked.status === undefined ? 503 : 409);
    if (!checked.value.ok) return { problem: checked.value.problem };
    const reason = shortReason(answer.reason ?? "");
    if (checked.value.same) return { answer: { kind: "nothing", why: alreadyHas(label, checked.value.shown, reason) } };
    return { answer: { kind: "value", fields: checked.value.fields, shown: checked.value.shown, reason } };
  };

  try {
    const first = await ask([question], true);
    let settled = await settle(first, false);
    const sentBack = "problem" in settled;
    if ("problem" in settled) {
      const wrong = settled.problem;
      // A value the field doesn't take, or an answer that isn't complete, goes back once. The reading left a call for it.
      const again = await ask([...(conversation ?? [question]), { role: "assistant", content: JSON.stringify(first) }, { role: "user", content: fieldRetryMessage(settled.problem, settled.form ? "form" : "value") }], false);
      settled = await settle(again, true);
      if ("problem" in settled) throw couldnt(wrong, settled.problem);
    }
    return { answer: settled.answer, calls, reads, sentBack };
  } catch (error) {
    if (error instanceof FieldPressError) throw error;
    if (abortController.signal.aborted) throw new FieldPressError("The model took too long to answer; it may be busy with something else. Try again in a minute, or choose a value yourself.", 504);
    throw new FieldPressError("The model couldn't be reached, or its answer wasn't one this field's agent can read. Try again in a minute, or choose a value yourself.", 502);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
    if (external.length > 0) await api.mcpRelease(threadId).catch(() => undefined);
  }
}
