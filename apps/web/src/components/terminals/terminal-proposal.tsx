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
import { AGENT_LINK } from "@/components/link-style";
import { Decided, ProposalBlock, ProposalButtons, ProposalCard, ProposalFrame } from "@/components/proposal-card";
import { TypeIcon } from "@/components/tool-style";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys, useTerminalProposal, useTerminals, useTerminalsOn } from "@/lib/queries";

function ProposalView({ proposal }: { proposal: TerminalProposal }) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const on = useTerminalsOn();
  const started = useTerminals().data?.terminals.find((terminal) => terminal.id === proposal.terminalId);
  const decline = useMutation({
    mutationFn: () => api.declineTerminalProposal(proposal.id),
    onSuccess: (next) => client.setQueryData(queryKeys.terminalProposal(next.id), next),
  });
  const title = `${proposal.kind}${proposal.item ? ` for ${proposal.item.displayId}` : ""}`;

  return (
    <ProposalFrame
      label={`A terminal the agent proposed: ${title}`}
      icon={SquareTerminal}
      heading={<>A terminal: {title}</>}
      failed={decline.error}
      footer={
        proposal.status === "waiting" ? (
          <ProposalButtons
            says={
              on.loaded && !on.value ? (
                <>
                  Terminals are off:{" "}
                  <Link to="/settings" search={{ section: "terminals" }} className={AGENT_LINK}>
                    switch a cluster on
                  </Link>
                  .
                </>
              ) : (
                "Nothing starts until you do. You choose where, and what goes in."
              )
            }
          >
            <Button type="button" size="sm" disabled={!on.value || decline.isPending} onClick={() => void navigate({ to: "/terminals", search: { proposal: proposal.id } })}>
              Start…
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={decline.isPending} onClick={() => decline.mutate()}>
              Don't start
            </Button>
          </ProposalButtons>
        ) : (
          <Decided icon={proposal.status === "started" ? SquareTerminal : X} at={proposal.decidedAt}>
            {proposal.status === "started" ? "Started." : "Not started"}
            {proposal.status === "started" && proposal.terminalId && started && (
              <Link to="/terminals" search={{ terminal: proposal.terminalId }} title={terminalName(started)} className={`${AGENT_LINK} whitespace-nowrap`}>
                Open it
              </Link>
            )}
          </Decided>
        )
      }
    >
      {proposal.item && (
        <p className="flex min-w-0 items-center gap-1.5 text-xs">
          <TypeIcon system={proposal.item.system} type={proposal.item.type} kind={proposal.item.kind} className="shrink-0" />
          <span className="shrink-0 font-mono text-muted-foreground">{proposal.item.displayId}</span>
          <span className="min-w-0 truncate">{proposal.item.title}</span>
        </p>
      )}
      <ProposalBlock label="What it's for" text={proposal.task} className="max-h-48" />
    </ProposalFrame>
  );
}

/** A proposal in the conversation it was made in. */
export function TerminalProposalCard({ id }: { id: string }) {
  return (
    <ProposalCard query={useTerminalProposal(id)} gone="A terminal was proposed here. It isn't kept anymore." unread="Couldn't read the proposed terminal.">
      {(proposal) => <ProposalView proposal={proposal} />}
    </ProposalCard>
  );
}
