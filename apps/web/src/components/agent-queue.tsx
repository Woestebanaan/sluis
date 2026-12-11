/**
 * The messages waiting for the agent, above its message box (PLAN.md section 15, "Agent
 * sidebar"): what I sent while it was still answering, in the order it'll get them. Each has a
 * pencil, which opens it to change where it stands, and an × that discards it. While the queue
 * waits for me (after Stop, or an answer that failed) it says so, and "Send now" lets it go on.
 * What waits and when it goes is in lib/agent-queue.ts; the sidebar keeps it.
 */
import { Pencil, X } from "lucide-react";
import { MessageEditor } from "@/components/agent-messages";
import { Button } from "@/components/ui/button";
import type { QueuedMessage } from "@/lib/agent-queue";

export function QueuedMessages({
  queue,
  held,
  editing,
  onEdit,
  onChange,
  onDiscard,
  onSendNow,
}: {
  queue: readonly QueuedMessage[];
  /** Whether it waits for me instead of for the agent. */
  held: boolean;
  /** The message that's open to change, if it's one of these. */
  editing: string | null;
  /** Opens one to change, or closes it (null) as it was. */
  onEdit: (id: string | null) => void;
  onChange: (id: string, text: string) => void;
  onDiscard: (id: string) => void;
  onSendNow: () => void;
}) {
  if (queue.length === 0) return null;
  return (
    <section aria-label="Queued messages" className="flex flex-col gap-1.5">
      <p className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1" role="status">
          {held ? "Queued, not sent: the last answer didn't finish." : "Queued, sent when the agent is done."}
        </span>
        {held && (
          <Button type="button" variant="outline" size="xs" className="shrink-0 text-foreground" onClick={onSendNow}>
            Send now
          </Button>
        )}
      </p>
      {/* A long queue scrolls by itself, so the message box stays on screen. The room around it is for the ring of a message that's open. */}
      <ul className="-m-1 flex max-h-48 flex-col gap-1 overflow-y-auto p-1">
        {queue.map((message) =>
          message.id === editing ? (
            <li key={message.id}>
              <MessageEditor label="Edit your queued message" text={message.text} action="Save" onSave={(text) => onChange(message.id, text)} onCancel={() => onEdit(null)} />
            </li>
          ) : (
            <li key={message.id} className="flex items-start gap-0.5 rounded-lg border border-dashed py-1 pr-1 pl-2.5 text-sm">
              <p className="line-clamp-3 min-w-0 flex-1 py-0.5 whitespace-pre-wrap wrap-anywhere">{message.text}</p>
              <Button type="button" variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground" aria-label="Edit" title="Edit this message" onClick={() => onEdit(message.id)}>
                <Pencil />
              </Button>
              <Button type="button" variant="ghost" size="icon-xs" className="shrink-0 text-muted-foreground" aria-label="Discard" title="Discard this message" onClick={() => onDiscard(message.id)}>
                <X />
              </Button>
            </li>
          ),
        )}
      </ul>
    </section>
  );
}
