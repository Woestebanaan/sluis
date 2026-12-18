/**
 * Writing help from the chat model, for the agent buttons:
 *
 * - a title for a new item, from its description (POST /agent/chat/title), in the New item
 *   dialog's title field;
 * - a description improved in its wording (POST /agent/chat/description), beside the pencil on
 *   an item's description in the details;
 * - in the New item dialog, by its own two agents: a title (POST /agent/chat/new-title), and a
 *   first description from the title and what I noted (POST /agent/chat/new-description).
 *
 * Nothing is drafted or changed: the text only lands in the field or the editor, for me to keep,
 * edit or throw away. What each says to the model is its field's memory (field-agents.ts,
 * PLAN.md M30); here are what goes in and how the answer is cleaned.
 *
 * While a field's memory says its agent may ask first, the answer can be one question in place
 * of the text (`writtenQuestion`), and a request can carry what was asked and answered before.
 */
import { z } from "zod";
import { NEW_DESCRIPTION_NOTES, NEW_DESCRIPTION_TITLE, WRITTEN_QUESTION } from "./field-agents";
import { fieldAskedSchema } from "./field-suggestions";

/** The most of a description that's sent for a title: enough to say what it's about, little enough to answer fast. */
const TITLE_DESCRIPTION_LIMIT = 8_000;

/**
 * The longest description the agent improves. The answer is about as long as the description,
 * and one model call may write 4,096 tokens, thinking included (apps/agent/src/model.ts): about
 * 6,000 characters of text leaves room for both.
 */
export const IMPROVE_DESCRIPTION_LIMIT = 6_000;

/** Jira's summary and Azure DevOps' title both stop at 255 characters. */
export const TITLE_LIMIT = 255;

export const titleSuggestionRequestSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(1, { error: "Write a description first: the title is made from it." })
    .max(TITLE_DESCRIPTION_LIMIT, { error: `The description is too long for a title suggestion (over ${TITLE_DESCRIPTION_LIMIT.toLocaleString("en")} characters). Write the title yourself.` }),
  /** What the agent asked before and I answered under the field (the New item dialog). */
  asked: fieldAskedSchema.optional(),
});

/** A question in place of the text, while the field's memory says its agent may ask first. */
const writtenQuestionSchema = z.object({ question: z.string().min(1) });

export const titleSuggestionResponseSchema = z.union([z.object({ title: z.string().min(1) }), writtenQuestionSchema]);

/**
 * The question a field's agent asked in place of writing, or null when its answer is the text.
 * Read only while the field's memory says it may ask: a description may well start with
 * "Question:" otherwise.
 */
export function writtenQuestion(answer: string): string | null {
  const text = answer
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```[\w-]*[ \t]*\r?\n?/, "")
    .replace(/\r?\n?```$/, "")
    .trim();
  const start = new RegExp(`^[*_"'\\s]*${WRITTEN_QUESTION.slice(0, -1)}[*_]*\\s*:[*_"'\\s]*`, "i").exec(text);
  if (!start) return null;
  const question = text
    .slice(start[0].length)
    .replace(/\s+/g, " ")
    .replace(/[*_"']+$/, "")
    .trim();
  return question ? question.slice(0, 600) : null;
}

/**
 * The model's answer as a title: its first line with words in it, without the wrapping a model
 * likes to add ("Title:", quotes, Markdown, a full stop), and no longer than the tools take.
 * Empty when there's nothing left.
 */
export function cleanTitle(answer: string): string {
  const line =
    answer
      // A model that thinks out loud in its answer, in place of its reasoning channel.
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .split(/\r?\n/)
      .map((text) => text.trim())
      .find((text) => /[\p{L}\p{N}]/u.test(text)) ?? "";
  let title = line
    .replace(/^#+\s*/, "")
    .replace(/^[-*]\s+/, "")
    .replace(/^\*\*(.*)\*\*$/, "$1")
    .replace(/^(suggested )?title\s*:\s*/i, "")
    .replace(/^\*\*(.*)\*\*$/, "$1")
    .trim();
  // Quotes around all of it, straight or curly, once or twice.
  for (let i = 0; i < 2; i++) {
    const quoted = /^(["'“‘`])(.*)(["'”’`])$/u.exec(title);
    if (!quoted) break;
    title = quoted[2]!.trim();
  }
  title = title
    .replace(/\s+/g, " ")
    // One full stop at the end, not an ellipsis or a version number's.
    .replace(/(?<![.\d])\.$/, "")
    .trim();
  if (title.length <= TITLE_LIMIT) return title;
  const cut = title.slice(0, TITLE_LIMIT - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > TITLE_LIMIT / 2 ? cut.slice(0, space) : cut}…`;
}

export const descriptionImprovementRequestSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(1, { error: "There's no description to improve. Write one first." })
    .max(IMPROVE_DESCRIPTION_LIMIT, {
      error: `The description is too long for the agent to improve in one go (over ${IMPROVE_DESCRIPTION_LIMIT.toLocaleString("en")} characters). Improve it a part at a time in the editor.`,
    }),
  asked: fieldAskedSchema.optional(),
});

export const descriptionImprovementResponseSchema = z.union([z.object({ description: z.string().min(1) }), writtenQuestionSchema]);

/** What the New item dialog's description agent writes from: the title, what I noted, or both. */
export const newDescriptionRequestSchema = z
  .strictObject({
    title: z.string().trim().max(TITLE_LIMIT, { error: `A title is at most ${TITLE_LIMIT} characters.` }),
    notes: z.string().trim().max(IMPROVE_DESCRIPTION_LIMIT, {
      error: `What's in the description is too long to write it from in one go (over ${IMPROVE_DESCRIPTION_LIMIT.toLocaleString("en")} characters). Shorten it, or write the description yourself.`,
    }),
    asked: fieldAskedSchema.optional(),
  })
  .refine((request) => request.title !== "" || request.notes !== "", { error: "Write the title first, or a few notes in the description: the agent writes the description from them." });

/** What's sent to the model for it: the title, and under it the notes, as the task says they come. A part that's empty is left out: an empty "Title:" had the model write its own instructions into the description. */
export function newDescriptionText(request: { title: string; notes: string }): string {
  return [...(request.title ? [`${NEW_DESCRIPTION_TITLE} ${request.title}`] : []), ...(request.notes ? [`${NEW_DESCRIPTION_NOTES}\n${request.notes}`] : [])].join("\n\n");
}

/**
 * The model's answer as a description: without thinking out loud, a code fence around all of
 * it, or a line before it that announces it ("Here is the improved description:"). Empty when
 * there's nothing left.
 */
export function cleanDescription(answer: string): string {
  let text = answer.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n```$/.exec(text);
  if (fenced) text = fenced[1]!.trim();
  text = text.replace(/^(here(?:'s| is) (?:the |an |your )?(?:improved|revised|rewritten|edited)[^\n]*:|(?:improved|revised) description\s*:)[ \t]*\r?\n+/i, "");
  return text.trim();
}
