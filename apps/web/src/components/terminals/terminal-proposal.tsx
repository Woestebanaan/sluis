/**
 * A terminal the chat agent proposed (PLAN.md M31, "The agent proposes and starts nothing"),
 * shown whole under its answer: the kind, the item, and what it's for, as the api keeps it.
 * While it waits it has Start… and Don't start. Start… opens New terminal on the Terminals page,
 * filled in from it, where I choose the cluster, the folders and the secrets, and my Start there
 * starts it: the start carries the proposal's id, and the api reads its text where it's kept.
 * Once decided it says which, with the way to the terminal it started.
 */
import { terminalName, type TerminalProposal } from "@planner/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SquareTerminal, X } from "lucide-react";
import { Problem } from "@/components/item-actions";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useSetting, useTerminalProposal, useTerminals } from "@/lib/queries";

const LINK = "font-medium text-foreground underline underline-offset-2 hover:no-underline";

function ProposalView({ proposal }: { proposal: TerminalProposal }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const on = useSetting("terminals.enabled");
  const started = useTerminals().data?.terminals.find((terminal) => terminal.id === proposal.terminalId);
  const decline = useMutation({
    mutationFn: () => api.declineTerminalProposal(proposal.id),
    onSuccess: (next) => client.setQueryData(queryKeys.terminalProposal(next.id), next),
  });
  const title = `${proposal.kind}${proposal.item ? ` for ${proposal.item.displayId}` : ""}`;

  return (
    <section aria-label={`A terminal the agent proposed: ${title}`} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <SquareTerminal className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        A terminal: {title}
      </h4>
      {proposal.item && (
        <p className="flex min-w-0 items-center gap-1.5 text-xs">
          <TypeIcon system={proposal.item.system} type={proposal.item.type} kind={proposal.item.kind} className="shrink-0" />
          <span className="shrink-0 font-mono text-muted-foreground">{proposal.item.displayId}</span>
          <span className="min-w-0 truncate">{proposal.item.title}</span>
        </p>
      )}
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-medium text-muted-foreground">What it's for</span>
        {/* Whole, however long: it scrolls in its own box. */}
        <p className="max-h-48 overflow-auto rounded-md bg-muted/60 px-2 py-1.5 whitespace-pre-wrap wrap-anywhere">{proposal.task}</p>
      </div>
      <Problem text={decline.isError ? errorMessage(decline.error) : null} />
      {proposal.status === "waiting" ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" disabled={!on.value || decline.isPending} onClick={() => void navigate({ to: "/terminals", search: { proposal: proposal.id } })}>
            Start…
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={decline.isPending} onClick={() => decline.mutate()}>
            Don't start
          </Button>
          <span className="text-xs text-muted-foreground">
            {on.loaded && !on.value ? (
              <>
                Terminals are switched off:{" "}
                <Link to="/settings" search={{ section: "terminals" }} className={LINK}>
                  switch them on
                </Link>
                .
              </>
            ) : (
              "Nothing starts until you do. You choose where, and what goes in."
            )}
          </span>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground" title={proposal.decidedAt ? dateTime(proposal.decidedAt) : undefined}>
          {proposal.status === "started" ? (
            <>
              <SquareTerminal className="size-3.5" aria-hidden />
              Started.
              {proposal.terminalId && started && (
                <Link to="/terminals" search={{ terminal: proposal.terminalId }} title={terminalName(started)} className={`${LINK} whitespace-nowrap`}>
                  Open it
                </Link>
              )}
            </>
          ) : (
            <>
              <X className="size-3.5" aria-hidden />
              Not started
            </>
          )}
        </p>
      )}
    </section>
  );
}

/** A proposal in the conversation it was made in, read by its id: as it is now, which may be decided elsewhere. */
export function TerminalProposalCard({ id }: { id: string }) {
  const query = useTerminalProposal(id);
  if (query.isPending) return null;
  if (query.isError) {
    // Reset took it, or another data folder is open: the conversation is older than what it proposed.
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return <p className="text-xs text-muted-foreground">{gone ? "A terminal was proposed here. It isn't kept anymore." : errorMessage(query.error, "Couldn't read the proposed terminal.")}</p>;
  }
  return <ProposalView proposal={query.data} />;
}
