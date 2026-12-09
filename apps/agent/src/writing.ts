/**
 * Writing help for the agent buttons, each one model call without tools, so it reads nothing
 * and drafts nothing; the text goes back to the page, where I keep, edit or throw it away:
 *
 * - POST /agent/chat/title: a title for a new item, from its description (the New item dialog).
 * - POST /agent/chat/description: a description improved in its wording and formatted as Markdown
 *   (an item's details).
 *
 * They sit under /agent/chat, beside the chat, and answer only what carries the agent's token
 * like every route of the agent (auth.ts).
 */
import { randomUUID } from "node:crypto";
import { chat, type AnyTextAdapter } from "@tanstack/ai";
import { otelMiddleware } from "@tanstack/ai/middlewares/otel";
import { cleanDescription, cleanTitle } from "@planner/core";
import type { Meter, Tracer } from "@planner/telemetry";
import { chatModelOptions } from "./model";

/** Said first, the same every time, so llama.cpp reuses its cached prefix. */
export const TITLE_PROMPT = `You write titles for work items in Jira and Azure DevOps. The person sends a work item's description; answer with one title for it and nothing else.

A good title:
- says what needs doing or what's wrong, in at most 10 words;
- is in the same language as the description;
- starts with a capital letter and has no full stop at the end;
- has no quotes, no "Title:", no id, no Markdown and no emoji.`;

export const DESCRIPTION_PROMPT = `You edit the descriptions of work items in Jira and Azure DevOps. The person sends a description, as plain text or Markdown; answer with the same description, improved in its wording and formatted as Markdown, and nothing else.

Improve the wording:
- spelling, grammar and punctuation;
- clarity: plain words, short sentences, one idea per sentence.

Format it as Markdown:
- short paragraphs, with a blank line between them;
- a bulleted list for things that belong together, a numbered list for steps that go in order;
- when it has several parts, such as background, what to do and acceptance criteria, a "##" heading for each, named after what the part says; a short description needs none;
- **bold** for the few words that matter most, sparingly;
- \`code\` for ids, field names, file paths, commands, ports, network addresses and versions;
- links as Markdown links; a table only for data that already comes in rows and columns.

Keep:
- the language it's written in;
- every fact, requirement, name, number, date, id, link and code exactly as they are;
- its meaning and its tone; the contents of code blocks.

Don't add information, questions or a title, don't answer questions it asks, and don't remove anything it says. Answer with the description only: no "Here is", no code fence around it, no notes.`;

/** Long enough for a model that has to load first (about 12 s) and then think a little. */
const TITLE_TIMEOUT_MS = 60_000;

/** A description is written out in full: up to about 4,000 tokens, at the model's pace on one GPU. */
const DESCRIPTION_TIMEOUT_MS = 180_000;

export class WritingError extends Error {
  constructor(
    message: string,
    readonly status: 502 | 504,
  ) {
    super(message);
  }
}

export interface WritingOptions {
  timeoutMs?: number;
  /** A span for the model call, without the text sent or written (captureContent is off). */
  tracer?: Tracer;
  meter?: Meter;
}

/**
 * One model call with its own prompt: the text it wrote, and whether it stopped at the token
 * limit. `orElse` ends what a failure says, such as ", or write the title yourself".
 */
async function write(adapter: AnyTextAdapter, prompt: string, text: string, timeoutMs: number, orElse: string, options: WritingOptions): Promise<{ text: string; cut: boolean }> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    const { text: written, chunks } = await chat({
      adapter,
      messages: [{ role: "user", content: text }],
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
    if (abortController.signal.aborted) throw new WritingError(`The model took too long to answer; it may be busy with something else. Try again in a minute${orElse}.`, 504);
    throw new WritingError(`The model couldn't be reached. Try again in a minute${orElse}.`, 502);
  } finally {
    clearTimeout(timer);
  }
}

export async function suggestTitle(adapter: AnyTextAdapter, description: string, options: WritingOptions = {}): Promise<string> {
  const { text } = await write(adapter, TITLE_PROMPT, description, options.timeoutMs ?? TITLE_TIMEOUT_MS, ", or write the title yourself", options);
  const title = cleanTitle(text);
  if (!title) throw new WritingError("The model didn't come up with a title. Try again, or write one yourself.", 502);
  return title;
}

export async function improveDescription(adapter: AnyTextAdapter, description: string, options: WritingOptions = {}): Promise<string> {
  const { text, cut } = await write(adapter, DESCRIPTION_PROMPT, description, options.timeoutMs ?? DESCRIPTION_TIMEOUT_MS, "", options);
  // Half a description would lose what it left out once saved: none at all is better.
  if (cut) throw new WritingError("The description is too long for the model to rewrite in one go. Improve it a part at a time in the editor.", 502);
  const improved = cleanDescription(text);
  if (!improved) throw new WritingError("The model didn't come up with a description. Try again.", 502);
  return improved;
}
