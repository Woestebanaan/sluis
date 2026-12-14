/**
 * Writing help for the agent buttons, each one model call without tools, so it reads nothing
 * and drafts nothing; the text goes back to the page, where I keep, edit or throw it away:
 *
 * - POST /agent/chat/title: a title for a new item, from its description (the New item dialog).
 * - POST /agent/chat/description: a description improved in its wording and formatted as Markdown
 *   (an item's details).
 * - POST /agent/chat/new-title and /agent/chat/new-description: the New item dialog's own two
 *   agents, a title from the description and a first description from the title and my notes.
 *
 * What's said to the model first is the field's memory (PLAN.md M30): its task, and after it
 * what it keeps in mind (core's fieldMemoryPrompt). The app reads it from the api before each
 * call (app.ts). With the memory as sluis comes with it, the request is what these two sent
 * before they had one, to the byte: test/fixtures/writing-requests.json holds them to it.
 *
 * While a field's memory says its agent may ask first, a sentence after the task says so, and
 * an answer that starts with "QUESTION:" comes back as that question in place of the text. What
 * it asked and I answered under the field goes with the next call, as the turns they were.
 *
 * They sit under /agent/chat, beside the chat, and answer only what carries the agent's token
 * like every route of the agent (auth.ts).
 */
import { randomUUID } from "node:crypto";
import { chat, type AnyTextAdapter, type ModelMessage } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { cleanDescription, cleanTitle, newDescriptionText, WRITTEN_QUESTION, writtenQuestion, type FieldAsked } from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import { chatModelOptions } from "./model";

/** Long enough for a model that has to load first (about 12 s) and then think a little. */
const TITLE_TIMEOUT_MS = 60_000;

/** A description is written out in full: up to about 4,000 tokens, at the model's pace on one GPU. */
const DESCRIPTION_TIMEOUT_MS = 180_000;

export class WritingError extends Error {
  constructor(
    message: string,
    readonly status: 502 | 504,
    /** The model didn't answer, or not in time: the next call would likely wait for it too. */
    readonly away = false,
  ) {
    super(message);
  }
}

export interface WritingOptions {
  timeoutMs?: number;
  /** A span for the model call, without the text sent or written (captureContent is off). */
  tracer?: Tracer;
  meter?: Meter;
  /** The field's memory says its agent may ask first: an answer that's a question is read as one. */
  mayAsk?: boolean;
  /** What it asked before and I answered under the field. */
  asked?: FieldAsked;
  /** Stops the call, as the chat's Stop does a run of a field's agent at many items. */
  signal?: AbortSignal;
}

/** What a writing call gives: the text, or the one question the agent asks first. */
export type Written<K extends string> = { [key in K]: string } | { question: string };

/** The description, and after it what was asked and answered before, as the turns they were. */
function messagesOf(text: string, asked: FieldAsked = []): ModelMessage[] {
  return [{ role: "user", content: text }, ...asked.flatMap((one): ModelMessage[] => [{ role: "assistant", content: `${WRITTEN_QUESTION} ${one.question}` }, { role: "user", content: one.answer }])];
}

/**
 * One model call with its own prompt: the text it wrote, and whether it stopped at the token
 * limit. `orElse` ends what a failure says, such as ", or write the title yourself".
 */
async function write(adapter: AnyTextAdapter, prompt: string, text: string, timeoutMs: number, orElse: string, options: WritingOptions): Promise<{ text: string; cut: boolean }> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timeoutMs);
  const stop = () => abortController.abort();
  if (options.signal?.aborted) stop();
  options.signal?.addEventListener("abort", stop, { once: true });
  try {
    const { text: written, chunks } = await chat({
      adapter,
      messages: messagesOf(text, options.asked),
      // Its own thread each time: this isn't part of a conversation.
      threadId: `writing-${randomUUID()}`,
      systemPrompts: [prompt],
      // Writing help needs little thought: the least the model has, whatever the chat uses.
      modelOptions: chatModelOptions("low"),
      stream: false,
      abortController,
      ...(options.tracer ? { middleware: [otelMiddleware({ tracer: options.tracer, ...(options.meter ? { meter: options.meter } : {}), captureContent: false })] } : {}),
    });
    // The openai-compatible adapter says why it stopped in the run's metadata.
    const cut = chunks.some((chunk) => chunk.type === "RUN_FINISHED" && (chunk.finishReason === "length" || chunk.metadata?.tanstack?.finishReason === "length"));
    return { text: written, cut };
  } catch {
    if (abortController.signal.aborted) throw new WritingError(`The model took too long to answer; it may be busy with something else. Try again in a minute${orElse}.`, 504, true);
    throw new WritingError(`The model couldn't be reached. Try again in a minute${orElse}.`, 502, true);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
}

/** `prompt` is the title's memory as it's said to the model. */
export async function suggestTitle(adapter: AnyTextAdapter, prompt: string, description: string, options: WritingOptions = {}): Promise<Written<"title">> {
  const { text } = await write(adapter, prompt, description, options.timeoutMs ?? TITLE_TIMEOUT_MS, ", or write the title yourself", options);
  const question = options.mayAsk ? writtenQuestion(text) : null;
  if (question) return { question };
  const title = cleanTitle(text);
  if (!title) throw new WritingError("The model didn't come up with a title. Try again, or write one yourself.", 502);
  return { title };
}

/** `prompt` is the New item dialog's description memory as it's said to the model: a first description from the title and my notes. */
export async function writeDescription(adapter: AnyTextAdapter, prompt: string, request: { title: string; notes: string }, options: WritingOptions = {}): Promise<Written<"description">> {
  const { text, cut } = await write(adapter, prompt, newDescriptionText(request), options.timeoutMs ?? DESCRIPTION_TIMEOUT_MS, ", or write the description yourself", options);
  const question = options.mayAsk ? writtenQuestion(text) : null;
  if (question) return { question };
  if (cut) throw new WritingError("The description came out too long for the model to finish in one go. Try again with fewer notes, or write it yourself.", 502);
  const written = cleanDescription(text);
  if (!written) throw new WritingError("The model didn't come up with a description. Try again, or write it yourself.", 502);
  return { description: written };
}

/** `prompt` is the description's memory as it's said to the model. */
export async function improveDescription(adapter: AnyTextAdapter, prompt: string, description: string, options: WritingOptions = {}): Promise<Written<"description">> {
  const { text, cut } = await write(adapter, prompt, description, options.timeoutMs ?? DESCRIPTION_TIMEOUT_MS, "", options);
  const question = options.mayAsk ? writtenQuestion(text) : null;
  if (question) return { question };
  // Half a description would lose what it left out once saved: none at all is better.
  if (cut) throw new WritingError("The description is too long for the model to rewrite in one go. Improve it a part at a time in the editor.", 502);
  const improved = cleanDescription(text);
  if (!improved) throw new WritingError("The model didn't come up with a description. Try again.", 502);
  return { description: improved };
}
