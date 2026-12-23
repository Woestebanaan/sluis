/**
 * What the cards of the things the chat agent proposed share (PLAN.md section 15): a change to a
 * memory (memory-change.tsx, M30), a skill (skills/skill-change.tsx, M29), a change to the
 * settings (settings-proposal.tsx, M33) and a terminal (terminals/terminal-proposal.tsx, M31).
 * Each shows whole under the agent's answer, with my click while it waits and how it was decided
 * after: the frame is here, and what's proposed, the buttons and the words are each card's own.
 */
import type { UseQueryResult } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Problem } from "@/components/item-actions";
import { ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * A proposal's card: its heading, what's proposed (`children`), why the agent says it proposed it, what went wrong
 * with my click, and `footer`: the buttons while it waits (ProposalButtons), how it was decided after (Decided).
 */
export function ProposalFrame({
  label,
  icon: Icon,
  heading,
  reason,
  failed,
  footer,
  children,
}: {
  /** The card's name for a screen reader. */
  label: string;
  icon: LucideIcon;
  heading: ReactNode;
  reason?: string | null;
  /** The error of a click that failed. */
  failed: unknown;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {heading}
      </h4>
      {children}
      {reason && <p className="text-xs text-muted-foreground">The agent's reason: {reason}</p>}
      <Problem text={failed ? errorMessage(failed) : null} />
      {footer}
    </section>
  );
}

/** A text of the proposal under its label, whole, however long: it scrolls in its own box, as high as `className` says. */
export function ProposalBlock({ label, text, gone = false, className }: { label: string; text: string; gone?: boolean; className: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <p className={cn("overflow-auto rounded-md bg-muted/60 px-2 py-1.5 whitespace-pre-wrap wrap-anywhere", className, gone && "text-muted-foreground line-through")}>{text}</p>
    </div>
  );
}

/** The buttons of a proposal that waits, and the sentence after them that says what a click does. */
export function ProposalButtons({ says, children }: { says: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {children}
      <span className="text-xs text-muted-foreground">{says}</span>
    </div>
  );
}

/** How a proposal was decided, with when under the mouse. */
export function Decided({ icon: Icon, at, children }: { icon: LucideIcon; at: string | null | undefined; children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground" title={at ? dateTime(at) : undefined}>
      <Icon className="size-3.5" aria-hidden />
      {children}
    </p>
  );
}

/**
 * A proposal in the conversation it was made in, read by its id: as it is now, which may be decided elsewhere.
 * `gone`: what to say when it isn't kept anymore; `unread`: when it couldn't be read.
 */
export function ProposalCard<T>({ query, gone, unread, children }: { query: UseQueryResult<T>; gone: string; unread: string; children: (proposal: T) => ReactNode }) {
  if (query.isPending) return null;
  if (query.isError) {
    // Reset took it, or another data folder is open: the conversation is older than what it proposed.
    const isGone = query.error instanceof ApiError && query.error.status === 404;
    return <p className="text-xs text-muted-foreground">{isGone ? gone : errorMessage(query.error, unread)}</p>;
  }
  return children(query.data);
}
