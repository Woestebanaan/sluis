/**
 * A conversation a field's agent started with a question, on the page (PLAN.md M30, "When it
 * can't do its task, it asks, in the sidebar"): the message it opens with, reading back from a
 * conversation what it's about, and what the chat agent handed the field in it.
 *
 * The opening words are the page's, made from the press's answer without a model call, and are
 * kept in the conversation as an "activity" message (lib/activity-message.ts), as a conversation
 * about a memory has (lib/memory-talk.ts). The sidebar draws it
 * (components/field-question.tsx) and says with each thing I answer what the question was
 * (core's field-question.ts).
 */
import { FIELD_QUESTION_ACTIVITY, fieldQuestionSchema, fieldSuggestionSchema, type FieldQuestion, type FieldSuggestion } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { activityMessage, activityOf } from "./activity-message";

/** The message a field's question opens its conversation with: the field, the item and what was asked. */
export const questionOpening = (asked: FieldQuestion, id: string): UIMessage => activityMessage(id, FIELD_QUESTION_ACTIVITY, asked);

/** What an opening message asked, if it is one in the shape this app writes. */
export const questionOpeningOf = (message: Pick<UIMessage, "role" | "parts">): FieldQuestion | null => activityOf(message, FIELD_QUESTION_ACTIVITY, fieldQuestionSchema);

/** The question a conversation is about, when a field's agent started it. */
export function fieldQuestionIn(messages: readonly Pick<UIMessage, "role" | "parts">[]): FieldQuestion | null {
  for (const message of messages) {
    const asked = questionOpeningOf(message);
    if (asked) return asked;
  }
  return null;
}

/** What `suggest_field` answered in these messages, each with its tool call's id, in the order they were made. */
export function handedIn(messages: readonly Pick<UIMessage, "parts">[]): { id: string; suggestion: FieldSuggestion }[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) => {
      if (part.type !== "tool-call" || part.name !== "suggest_field" || part.output === undefined) return [];
      const suggestion = fieldSuggestionSchema.safeParse(part.output);
      return suggestion.success ? [{ id: part.id, suggestion: suggestion.data }] : [];
    }),
  );
}
