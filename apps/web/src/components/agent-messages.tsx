/**
 * One message in the agent's conversation: its answer with the steps it took, each change it
 * proposed to a field's memory with Save and Don't save (M30), each skill it wrote the same way
 * (M29), each change to the settings with Apply and Don't apply (M33), each read of a terminal's
 * screen it asked for with Allow this once and Don't allow (M33), each terminal it proposed with
 * Start… and Don't start (M31), and "Thinking…"
 * while it reasons, my question with what it was told was on screen and the pencil that opens
 * it to change (MessageEditor, which a queued message uses too), and the round eye that
 * decides whether a question carries what's on screen (PLAN.md section 15).
 */
import { namedSkillSchema, screenContextSchema, type ScreenContext } from "@planner/core";
import type { UIMessage } from "@tanstack/ai-react";
import { BookMarked, Eye, EyeOff, Loader2, Pencil } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { isServerCall, memoryChangeIdsOf, settingsProposalIdsOf, skillChangeIdsOf, StepLine, stepOf, terminalProposalIdsOf, type Part, type ToolCall } from "@/components/agent-steps";
import { SettingsProposalCard } from "@/components/settings-proposal";
import { MemoryChangeCard } from "@/components/memory-change";
import { SkillChangeCard } from "@/components/skills/skill-change";
import { TerminalProposalCard } from "@/components/terminals/terminal-proposal";
import { TerminalReadCard } from "@/components/terminals/terminal-read";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { questionText } from "@/lib/agent-conversations";
import { useFieldRunProgress } from "@/lib/field-run-progress";
import { itemRefContext } from "@/lib/item-refs";
import { useMcpServers, useMeta } from "@/lib/queries";
import { useQueryNames } from "@/lib/query-names";
import { screenLabel } from "@/lib/screen";

export function AssistantMessage({ message, thinking }: { message: UIMessage; thinking: boolean }) {
  // The items it names are links (markdown.tsx), as far as the synced projects say they can be items.
  const { data: meta } = useMeta();
  const items = useMemo(() => itemRefContext(meta), [meta]);
  // A view the agent opened may name people and sprints in its conditions.
  const names = useQueryNames();
  // How far a run of a field's agent at many items has got, while it runs.
  const runs = useFieldRunProgress();
  const steps = message.parts.filter((part): part is ToolCall => part.type === "tool-call");
  // Whose a call of an MCP server's tool is, while it runs: the servers' names, asked for only when there's such a call (M32).
  const { data: mcp } = useMcpServers({ enabled: steps.some(isServerCall) });
  const servers = useMemo(() => mcp?.servers.map((server) => server.name), [mcp]);
  const texts = message.parts.filter((part): part is Extract<Part, { type: "text" }> => part.type === "text" && part.content.trim() !== "");
  return (
    <div className="flex flex-col gap-1.5" data-role="assistant">
      {steps.length > 0 && (
        <ul aria-label="What the agent did" className="flex flex-col gap-1">
          {steps.map((call) => (
            <StepLine key={call.id} step={stepOf(call, names, runs.get(call.id), servers)} />
          ))}
        </ul>
      )}
      {texts.map((part, index) => (
        <div key={index} className="text-sm">
          <Markdown items={items}>{part.content}</Markdown>
        </div>
      ))}
      {/* Under the answer, where my click belongs: what it proposed for a field's memory, whole. */}
      {memoryChangeIdsOf(steps).map((id) => (
        <MemoryChangeCard key={id} id={id} />
      ))}
      {/* And a skill it wrote or changed, whole, with the same click and the one that switches it on. */}
      {skillChangeIdsOf(steps).map((id) => (
        <SkillChangeCard key={id} id={id} />
      ))}
      {/* And a change to the settings, whole, with my Apply. */}
      {settingsProposalIdsOf(steps).map((id) => (
        <SettingsProposalCard key={id} id={id} />
      ))}
      {/* And a terminal's screen it asked to read, with my Allow this once: it waits for that click (M33). */}
      {steps
        .filter((call) => call.name === "read_terminal")
        .map((call) => (
          <TerminalReadCard key={call.id} call={call} />
        ))}
      {/* And a terminal it proposed, whole, with the way to start it: New terminal, where my Start is. */}
      {terminalProposalIdsOf(steps).map((id) => (
        <TerminalProposalCard key={id} id={id} />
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

/**
 * My question. Its pencil, there once I point at the message or reach it with Tab, opens it to
 * change: Send then starts the conversation again from it, with what it said was on screen.
 * There's no pencil (`onEdit`) while the agent answers.
 */
export function UserMessage({
  message,
  editing,
  onEdit,
  onCancel,
  onResend,
}: {
  message: UIMessage;
  editing: boolean;
  onEdit?: () => void;
  onCancel: () => void;
  onResend: (text: string) => void;
}) {
  const screen = screenContextSchema.safeParse(message.metadata?.screen);
  const skill = namedSkillSchema.safeParse(message.metadata?.skill);
  if (editing) {
    return (
      <div data-role="user" className="w-full">
        <MessageEditor
          label="Edit your message"
          text={questionText(message)}
          action="Send"
          note="Sending replaces everything after this message. Drafts the agent made stay in their items."
          onSave={onResend}
          onCancel={onCancel}
        />
      </div>
    );
  }
  return (
    <div data-role="user" className="group flex max-w-full items-start gap-2 self-end">
      {/* As wide as the space a question leaves at its left, so the question stays where it is with or without it. */}
      <span className="flex size-6 shrink-0 pt-1.5">
        {onEdit && (
          <Button
            variant="ghost"
            size="icon-xs"
            className="text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label="Edit this message"
            title="Edit, and start again from here"
            onClick={onEdit}
          >
            <Pencil />
          </Button>
        )}
      </span>
      <div className="flex min-w-0 flex-col items-end gap-1">
        <div className="max-w-full rounded-lg bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere">{questionText(message)}</div>
        {screen.success && (
          <p className="flex max-w-full items-center gap-1 text-[11px] text-muted-foreground" title="What the agent was told you had on screen">
            <Eye className="size-3 shrink-0" />
            <span className="truncate">{screenLabel(screen.data)}</span>
          </p>
        )}
        {skill.success && (
          <p className="flex max-w-full items-center gap-1 text-[11px] text-muted-foreground" title="The agent got this skill's instructions with your message">
            <BookMarked className="size-3 shrink-0" />
            <span className="truncate">With the skill {skill.data.name}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * A message of mine, open to change where it stands: one I sent, or one still queued. Enter is
 * its button and Shift+Enter a new line, as in the message box; Escape leaves it as it was.
 */
export function MessageEditor({
  label,
  text,
  action,
  note,
  onSave,
  onCancel,
}: {
  label: string;
  text: string;
  /** What its button says: "Send" for a message that goes to the agent again, "Save" for a queued one. */
  action: string;
  /** What the button does beyond the words, when that needs saying. */
  note?: string;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(text);
  const field = useRef<HTMLTextAreaElement>(null);
  // The cursor after the last word, in every browser the app runs in.
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, []);
  const save = () => {
    const trimmed = value.trim();
    if (trimmed) onSave(trimmed);
  };
  return (
    <form
      className="flex w-full flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Textarea
        ref={field}
        aria-label={label}
        value={value}
        rows={2}
        enterKeyHint="send"
        className="max-h-40 min-h-12 resize-none text-sm"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            save();
          } else if (event.key === "Escape") {
            // Handled here: the sidebars leave a press alone that something else used (CollapseOnEscape).
            event.preventDefault();
            onCancel();
          }
        }}
      />
      {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
      <div className="flex justify-end gap-1.5">
        <Button type="button" variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="xs" disabled={!value.trim()}>
          {action}
        </Button>
      </div>
    </form>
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
