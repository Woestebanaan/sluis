/**
 * One message in the agent's conversation: its answer with the steps it took and "Thinking…"
 * while it reasons, my question with what it was told was on screen, and the round eye that
 * decides whether a question carries that (PLAN.md section 15).
 */
import { screenContextSchema, type ScreenContext } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { useMemo } from "react";
import { StepLine, stepOf, type Part, type ToolCall } from "@/components/agent-steps";
import { Markdown } from "@/components/markdown";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { questionText } from "@/lib/agent-conversations";
import { itemRefContext } from "@/lib/item-refs";
import { useMeta } from "@/lib/queries";
import { useQueryNames } from "@/lib/query-names";
import { screenLabel } from "@/lib/screen";

export function AssistantMessage({ message, thinking }: { message: UIMessage; thinking: boolean }) {
  // The items it names are links (markdown.tsx), as far as the synced projects say they can be items.
  const { data: meta } = useMeta();
  const items = useMemo(() => itemRefContext(meta), [meta]);
  // A view the agent opened may name people and sprints in its conditions.
  const names = useQueryNames();
  const steps = message.parts.filter((part): part is ToolCall => part.type === "tool-call");
  const texts = message.parts.filter((part): part is Extract<Part, { type: "text" }> => part.type === "text" && part.content.trim() !== "");
  return (
    <div className="flex flex-col gap-1.5" data-role="assistant">
      {steps.length > 0 && (
        <ul aria-label="What the agent did" className="flex flex-col gap-1">
          {steps.map((call) => (
            <StepLine key={call.id} step={stepOf(call, names)} />
          ))}
        </ul>
      )}
      {texts.map((part, index) => (
        <div key={index} className="text-sm">
          <Markdown items={items}>{part.content}</Markdown>
        </div>
      ))}
      {thinking && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          Thinking…
        </p>
      )}
    </div>
  );
}

export function UserMessage({ message }: { message: UIMessage }) {
  const screen = screenContextSchema.safeParse(message.metadata?.screen);
  return (
    <div data-role="user" className="ml-8 flex flex-col items-end gap-1 self-end">
      <div className="max-w-full rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{questionText(message)}</div>
      {screen.success && (
        <p className="flex max-w-full items-center gap-1 text-[11px] text-muted-foreground" title="What the agent was told you had on screen">
          <Eye className="size-3 shrink-0" />
          <span className="truncate">{screenLabel(screen.data)}</span>
        </p>
      )}
    </div>
  );
}

/**
 * The round eye before the message box: whether each question carries what's on screen.
 * Its tooltip says what that is. The pressed look comes from aria-pressed, because the
 * tooltip's trigger takes over the toggle's data-state.
 */
export function ShareScreenButton({ sharing, screen, onChange }: { sharing: boolean; screen: ScreenContext | null; onChange: (sharing: boolean) => void }) {
  const what = screen ? screenLabel(screen) : null;
  const [title, hint] = sharing
    ? what
      ? [`Sees ${what}`, "Sent with each question. Click to stop."]
      : ["Nothing to share on this page", "Other pages are shared. Click to stop."]
    : ["Doesn't see what's on screen", what ? `Click to send ${what} with each question.` : "Click to share the page you're on with each question."];
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Toggle
            className="size-8 min-w-8 shrink-0 rounded-full p-0 text-muted-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90 aria-pressed:hover:text-primary-foreground"
            pressed={sharing}
            onPressedChange={onChange}
            aria-label="Share what's on screen with the agent"
          >
            {sharing ? <Eye /> : <EyeOff />}
          </Toggle>
        </TooltipTrigger>
        <TooltipContent side="top" align="start" className="max-w-72">
          <p className="font-medium">{title}</p>
          <p className="opacity-70">{hint}</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
