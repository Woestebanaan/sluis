/**
 * A terminal's screen the chat agent asked to read (PLAN.md M33, "A terminal's screen, read once
 * for each yes"; CLAUDE.md, rules 7 and 8), under its answer: which terminal, how many lines, and
 * Allow this once and Don't allow. The agent waits for my click, five minutes at the most. My
 * Allow is the api's (POST /api/terminals/reads/:id/allow), which reads that screen with the
 * values of its secrets blanked out and hands it to the waiting agent; the next read asks again.
 * Once answered, the card says how, and Show has what went to the chat model, from the
 * conversation itself.
 */
import { terminalReadAnswerSchema, type TerminalRead, type TerminalReadAnswer } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Loader2, SquareTerminal, X } from "lucide-react";
import { useState } from "react";
import type { ToolCall } from "@/components/agent-steps";
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { dateTime, errorMessage, timeOfDay } from "@/lib/format";
import { queryKeys, useTerminalReads } from "@/lib/queries";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The read waiting for my click. */
function Asking({ read }: { read: TerminalRead }) {
  const client = useQueryClient();
  const settled = (next: TerminalRead) => client.setQueryData<TerminalRead[]>(queryKeys.terminalReads, (reads) => reads?.map((one) => (one.id === next.id ? next : one)));
  const allow = useMutation({ mutationFn: () => api.allowTerminalRead(read.id), onSuccess: settled, onError: () => void client.invalidateQueries({ queryKey: queryKeys.terminalReads }) });
  const decline = useMutation({ mutationFn: () => api.declineTerminalRead(read.id), onSuccess: settled, onError: () => void client.invalidateQueries({ queryKey: queryKeys.terminalReads }) });
  const busy = allow.isPending || decline.isPending;
  const failed = allow.isError ? allow.error : decline.isError ? decline.error : null;
  return (
    <>
      <p className="text-xs text-muted-foreground">
        <Link to="/terminals" search={{ terminal: read.terminal.id }} className="font-medium text-foreground underline underline-offset-2 hover:no-underline">
          {read.terminal.name}
        </Link>
        {read.terminal.name === read.terminal.kind ? "" : `, ${read.terminal.kind}`} on {read.terminal.context}, started <span title={dateTime(read.terminal.startedAt)}>{timeOfDay(read.terminal.startedAt)}</span>
      </p>
      <p className="text-xs">Its last {plural(read.lines, "line")} go to the chat model, with the values of its secrets blanked out.</p>
      <Problem text={failed ? errorMessage(failed) : null} />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" size="sm" disabled={busy} onClick={() => allow.mutate()}>
          {allow.isPending ? "Reading…" : "Allow this once"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => decline.mutate()}>
          Don't allow
        </Button>
        <span className="text-xs text-muted-foreground">It waits until {timeOfDay(read.until)}.</span>
      </div>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">More</summary>
        <p className="mt-1">Blanking out misses a secret printed in part, encoded or changed by the program. The next read asks again: nothing allows always.</p>
      </details>
    </>
  );
}

/** How a read ended, from what the agent was answered. */
function Answered({ answer, read }: { answer: TerminalReadAnswer; read: TerminalRead | undefined }) {
  const [shown, setShown] = useState(false);
  if (answer.status === "allowed" && answer.screen !== undefined) {
    const blanked = answer.blanked ?? read?.read?.blanked ?? 0;
    return (
      <>
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Check className="size-3.5" aria-hidden />
          Allowed: {answer.lines === 0 ? "its screen was empty" : `${plural(answer.lines ?? 0, "line")} went to the chat model`}
          {blanked > 0 ? `, with ${plural(blanked, "value")} of secrets blanked out` : ""}.
          <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" aria-expanded={shown} onClick={() => setShown((open) => !open)}>
            {shown ? "Hide" : "Show"}
          </Button>
        </p>
        {shown && <pre aria-label="What went to the chat model" className="max-h-72 overflow-auto rounded-md bg-muted/60 px-2 py-1 font-mono text-[11px] whitespace-pre-wrap wrap-anywhere">{answer.screen}</pre>}
      </>
    );
  }
  const words =
    answer.status === "allowed"
      ? `Allowed, but nothing was read: ${read?.said ?? answer.note.replace(/^Allowed, but nothing was read: /, "")}`
      : answer.status === "declined"
        ? "Not allowed: nothing was read."
        : answer.status === "unanswered"
          ? "Not answered within five minutes: nothing was read."
          : "The conversation was stopped: nothing was read.";
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <X className="size-3.5 shrink-0" aria-hidden />
      {words}
    </p>
  );
}

/** A read_terminal call in the conversation: the read as the api has it while it waits, and the agent's answer once it's there. */
export function TerminalReadCard({ call }: { call: ToolCall }) {
  const answered = terminalReadAnswerSchema.safeParse(call.output);
  const running = call.output === undefined && call.state !== "error";
  const reads = useTerminalReads(running);
  const read = reads.data?.find((one) => one.call === call.id);
  // A read refused before it waited (no such terminal, terminals off): the step says why.
  if (!running && !answered.success) return null;
  const terminal = read?.terminal.name ?? (answered.success ? answered.data.terminal : undefined);
  return (
    <section aria-label={`A read of ${terminal ? `the terminal ${terminal}` : "a terminal"}'s screen the agent asked for`} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <SquareTerminal className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {running ? "Read a terminal's screen?" : `A read of ${terminal ?? "a terminal"}'s screen`}
      </h4>
      {answered.success && answered.data.status !== "waiting" ? (
        <Answered answer={answered.data} read={read} />
      ) : read?.status === "waiting" ? (
        <Asking read={read} />
      ) : read ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          {read.status === "allowed" ? "Allowed: handing it to the agent…" : "Answered: telling the agent…"}
        </p>
      ) : (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          Asking…
        </p>
      )}
    </section>
  );
}
