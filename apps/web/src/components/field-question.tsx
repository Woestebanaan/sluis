/**
 * A conversation a field's agent started with a question, in the agent's sidebar (PLAN.md M30,
 * "When it can't do its task, it asks, in the sidebar, in a new conversation"): the line that
 * says which field of which item it's about, and the question as the agent's first words.
 *
 * The opening words are the page's, made from the press's answer without a model call and kept
 * in the conversation as they were (lib/field-question.ts). What I answer goes to the chat
 * agent with a note on the question and the field's task; what it comes to, it hands to the
 * field with `suggest_field`, where it shows for me to use, or opens where a field I write is
 * edited. Nothing is drafted by any of it.
 */
import { FIELD_AGENTS, fieldQuestionTitle, type FieldQuestion } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { AgentIcon } from "@/components/field-agent";
import { FocusLink } from "@/lib/details";
import { questionOpeningOf } from "@/lib/field-question";

const LINK = "rounded-sm text-muted-foreground underline decoration-muted-foreground/40 underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Under the sidebar's header: the agent's icon, which field of which item the conversation is about, and the way to that item. */
export function FieldQuestionLine({ asked }: { asked: FieldQuestion }) {
  return (
    <div className="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs" data-field-question={asked.field}>
      <AgentIcon className="text-muted-foreground" />
      <h3 className="min-w-0 truncate font-medium">{fieldQuestionTitle(asked)}</h3>
      <FocusLink id={asked.itemId} className={`ml-auto shrink-0 ${LINK}`}>
        Open the item
      </FocusLink>
    </div>
  );
}

/** The words such a conversation opens with: nothing for a message that isn't one. */
export function FieldQuestionOpening({ message }: { message: Pick<UIMessage, "role" | "parts"> }) {
  const asked = questionOpeningOf(message);
  if (!asked) return null;
  const { label, kind } = FIELD_AGENTS[asked.field];
  return (
    <div className="flex flex-col gap-2 text-sm" data-role="assistant" data-field-question-opening={asked.field}>
      <p className="text-xs text-muted-foreground">
        {label}'s agent, at {asked.itemLabel}
        {asked.itemTitle ? ` ${asked.itemTitle}` : ""}, asks:
      </p>
      <p className="font-medium wrap-anywhere">{asked.question}</p>
      <p className="text-xs text-muted-foreground">
        {kind === "write"
          ? `Answer in your own words. What it writes opens where ${label.toLowerCase() === "title" ? "the title" : "the description"} is edited, to change and keep or to drop.`
          : "Answer in your own words. What it comes to shows at the field, for you to use or not."}
      </p>
    </div>
  );
}
