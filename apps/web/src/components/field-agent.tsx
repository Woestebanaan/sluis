/**
 * A field's agent, as the field shows it (PLAN.md M30, "The buttons"): the icons, and the
 * button that starts a conversation about its memory in the agent's sidebar.
 *
 * A field without a memory has the agent's icon with a +: its conversation opens with the task
 * proposed for it, to save with one click. A field with a memory has the balloon, right of its
 * agent's button where it has one: its conversation opens with the task and what it keeps in
 * mind. Both show while AI is on and fields have their agents (Settings, under AI), and where
 * they stand decides when: with the pointer over the field or the focus in it.
 *
 * The agent's icon is 14 px and the balloon 11, each with a line of 24 over its size, so all
 * draw the 1 px the pencil has at 12. The pair also marks a conversation about a memory, on
 * its line in the sidebar (memory-talk.tsx); Talk about it on the Memories page has the
 * balloon. The balloon was the sidebar's Earlier conversations before; those have the book now.
 */
import type { FieldName } from "@planner/core";
import { Bot, MessageSquareMore, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAskAgent } from "@/lib/ask-agent";
import { useFieldAgent } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** A field's agent buttons show with the pointer over the field or the focus in it: the field is the `group/field` around them. */
export const ON_FIELD = "opacity-0 group-hover/field:opacity-100 group-focus-within/field:opacity-100";

/** The line that draws 1 px at this size, as the app's 12 px icons have. */
const line = (size: number) => 24 / size;

/** The agent's icon as a field has it. */
export function AgentIcon({ className }: { className?: string }) {
  return <Bot className={cn("size-3.5 shrink-0", className)} strokeWidth={line(14)} aria-hidden />;
}

/** The balloon: a conversation about a memory. */
function BalloonIcon({ className }: { className?: string }) {
  return <MessageSquareMore className={cn("size-[11px] shrink-0", className)} strokeWidth={line(11)} aria-hidden />;
}

/** The agent's icon with the balloon at it: what marks a conversation about a memory. */
export function AgentPair({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-start", className)} aria-hidden>
      <AgentIcon />
      <BalloonIcon className="-ml-px" />
    </span>
  );
}

/**
 * The + or the balloon at a field: nothing while AI or the fields' agents are off, or until the
 * api said which memories there are. Either starts the conversation about the field's memory.
 */
export function MemoryButton({ field, className }: { field: FieldName; className?: string }) {
  const agent = useFieldAgent(field);
  const { talkAbout } = useAskAgent();
  if (!agent) return null;
  const { label } = agent;
  if (!agent.memory) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className={cn("h-5 w-7 justify-start pl-1", className)}
        aria-label={`Give ${label} an agent`}
        title={`Give ${label} an agent: the sidebar opens with the task proposed for it`}
        onClick={() => talkAbout(field)}
      >
        <span className="relative inline-flex">
          <AgentIcon />
          <Plus className="absolute -top-1 -right-2 size-2.5" strokeWidth={line(10)} aria-hidden />
        </span>
      </Button>
    );
  }
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className={cn("size-5", className)}
      aria-label={`Talk about ${label}'s agent`}
      title={`Talk with the agent about what ${label}'s agent does and keeps in mind${agent.memory.on ? "" : " (it's switched off)"}`}
      onClick={() => talkAbout(field)}
    >
      <BalloonIcon />
    </Button>
  );
}
