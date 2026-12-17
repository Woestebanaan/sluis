/**
 * Looking back at a conversation (PLAN.md M29, step 2; core's look-back.ts): the model reads what
 * I said and what the agent did in it, and proposes what to keep, or nothing. At /learn
 * (POST /agent/learn), and by itself while I've switched that on (`learnByItself`).
 *
 * The conversation comes from the api, without what the tools answered. Its tools propose and
 * read a skill, and nothing else (packages/tools' look-back-tools.ts). One model call where
 * there's nothing to keep, at most four where there is.
 *
 * By itself it never keeps me waiting: it starts only while nothing else is at the model, and
 * stops as soon as something is, a question or a press here (model-use.ts) or a duplicate scan,
 * which the api tells of. A look back that was stopped is made again later; its proposals so far
 * are kept, and are named to the next one so they aren't made twice.
 */
import { CONTEXT_WHEN_UNSAID, LOOK_BACK_CALLS, lookBackChars, lookBackMessage, lookBackPrompt, type LookBackResult } from "@planner/core";
import { log as defaultLog, type Meter, type Tracer } from "@planner/telemetry";
import { lookBackTools, type InternalApi } from "@planner/tools";
import { chat, maxIterations, RUN_CANCEL_REASON } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { roomOf } from "./last-step";
import { chatModelOptions, type ChatModelInUse, type ModelSource } from "./model";
import type { ModelUse } from "./model-use";
import { refusedInputInWords } from "./refused-input";
import { toolCallTracing, type ToolCallRecord } from "./tracing";

/** A look back gives up after this: less than the five minutes a request through the app's own port may take. */
const GIVES_UP_MS = 4 * 60_000;
/** How often it's asked whether a conversation wants one, and while one runs, whether a scan wants the model. */
const EVERY_MS = 60_000;
const WATCH_MS = 5_000;
/** After one that failed, the next waits this long: most often the model isn't there. */
const AFTER_FAILURE_MS = 30 * 60_000;

export class LookBackError extends Error {
  constructor(
    message: string,
    readonly status: 404 | 502 | 503 | 504,
    /** The conversation's last message, when it was read at all. */
    readonly to?: string,
  ) {
    super(message);
  }
}

export interface LookBackOptions {
  threadId: string;
  /** Also what was looked at before: I asked for it. */
  all: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  tracer?: Tracer;
  meter?: Meter;
  onToolCall?: (call: ToolCallRecord) => void;
}

/** One look back: what it proposed, and whether it was stopped before its end. */
export async function lookBack(api: InternalApi, model: ChatModelInUse, options: LookBackOptions): Promise<LookBackResult> {
  const { threadId } = options;
  const contextTokens = (await model.context?.()) ?? CONTEXT_WHEN_UNSAID;
  const [read, memories, skills] = await Promise.all([api.lookBack(threadId, { maxChars: lookBackChars(contextTokens), all: options.all }), api.memories(), api.skills()]);
  if (!("value" in read)) throw new LookBackError(read.status === undefined ? "The agent can't reach the planner's api right now. Try again in a minute." : read.error, read.status === 404 ? 404 : 503);
  const conversation = read.value;
  const done = () => api.lookedBack(threadId, conversation.to);
  if (conversation.said === "") {
    await done();
    return { proposals: [] };
  }

  const abortController = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    abortController.abort();
  }, options.timeoutMs ?? GIVES_UP_MS);
  const stop = () => abortController.abort(RUN_CANCEL_REASON);
  if (options.signal?.aborted) stop();
  options.signal?.addEventListener("abort", stop, { once: true });

  const room = roomOf(model.context);
  const { tools, proposals } = lookBackTools(api, { threadId, skills: skills.enabled, resultChars: room.resultChars });
  let failure: string | undefined;
  try {
    const stream = chat({
      adapter: model.adapter,
      messages: [{ role: "user", content: lookBackMessage(conversation) }],
      // A thread of its own: it isn't part of the conversation.
      threadId: `look-back-${threadId}`,
      systemPrompts: [lookBackPrompt("error" in memories ? null : memories, skills)],
      tools,
      agentLoopStrategy: maxIterations(LOOK_BACK_CALLS),
      modelOptions: chatModelOptions(model.reasoningEffort),
      middleware: [
        refusedInputInWords(),
        toolCallTracing(options.onToolCall ?? (() => {})),
        ...(options.tracer ? [otelMiddleware({ tracer: options.tracer, ...(options.meter ? { meter: options.meter } : {}), captureContent: false })] : []),
      ],
      abortController,
    });
    for await (const chunk of stream) if (chunk.type === "RUN_ERROR") failure = String((chunk as { message?: unknown }).message ?? "the run failed");
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
  if (options.signal?.aborted) return { proposals, stopped: true };
  if (proposals.length === 0 && late) throw new LookBackError("The model took too long to look back; it may be busy with something else. Try again in a minute.", 504, conversation.to);
  if (proposals.length === 0 && failure !== undefined) throw new LookBackError("The model couldn't be reached, or it stopped halfway, so nothing was looked back at. Try again in a minute.", 502, conversation.to);
  await done();
  return { proposals };
}

/**
 * Looks back by itself while I've switched that on: asks the api each minute whether a
 * conversation wants it. One that fails is tried once more after half an hour, and then let be,
 * so it doesn't hold up the others; /learn still does it.
 */
export function learnByItself(
  deps: { api: InternalApi; model: ModelSource; use: ModelUse; now?: () => number; log?: Pick<typeof defaultLog, "info" | "warn"> } & Pick<LookBackOptions, "tracer" | "meter" | "onToolCall">,
  { everyMs = EVERY_MS, watchMs = WATCH_MS }: { everyMs?: number; watchMs?: number } = {},
): { tick(): Promise<void>; stop(): void } {
  const { api, use } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? defaultLog;
  const telemetry = { ...(deps.tracer ? { tracer: deps.tracer } : {}), ...(deps.meter ? { meter: deps.meter } : {}), ...(deps.onToolCall ? { onToolCall: deps.onToolCall } : {}) };
  let running: AbortController | undefined;
  let notBefore = 0;
  let failed: string | undefined;

  const tick = async () => {
    if (running || use.busy || now() < notBefore) return;
    const controller = new AbortController();
    running = controller;
    // From here on: somebody who comes while the api is asked isn't kept waiting either.
    const leave = use.whenNeeded(() => controller.abort());
    let watching: ReturnType<typeof setInterval> | undefined;
    try {
      const due = await api.lookBackDue();
      if (due.threadId === null || due.busy) return;
      const model = await deps.model();
      if (!model || controller.signal.aborted) return;
      watching = setInterval(() => void api.lookBackDue().then(({ busy }) => busy && controller.abort()), watchMs);
      watching.unref?.();
      try {
        const { proposals, stopped } = await lookBack(api, model, { threadId: due.threadId, all: false, signal: controller.signal, ...telemetry });
        failed = undefined;
        log.info(stopped ? "A look back at a conversation stopped: something else needed the model. It's made later." : `Looked back at a conversation: ${proposals.length === 0 ? "nothing to keep" : `${proposals.length} proposed to keep`}.`);
      } catch (error) {
        if (!(error instanceof LookBackError)) throw error;
        const again = failed === due.threadId;
        log.warn(`A look back at a conversation failed${again ? " twice, so it's let be" : ""}: ${error.message}`);
        if (again && error.to) await api.lookedBack(due.threadId, error.to);
        failed = again ? undefined : due.threadId;
        notBefore = now() + AFTER_FAILURE_MS;
      }
    } catch (error) {
      log.warn(`A look back couldn't be made: ${error instanceof Error ? error.message : String(error)}`);
      notBefore = now() + AFTER_FAILURE_MS;
    } finally {
      if (watching) clearInterval(watching);
      leave();
      running = undefined;
    }
  };

  const timer = setInterval(() => void tick(), everyMs);
  timer.unref?.();
  return {
    tick,
    stop: () => {
      clearInterval(timer);
      running?.abort();
    },
  };
}
