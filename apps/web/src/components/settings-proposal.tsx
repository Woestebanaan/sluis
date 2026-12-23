/**
 * A change to sluis's own settings the chat agent proposed (PLAN.md M33, "What it would propose"),
 * shown whole under its answer: each setting with the value it had when proposed and the one
 * proposed, and why. While it waits it has Apply and Don't apply: the click is mine, and the api
 * holds it (POST /api/settings/proposals/:id/apply), which writes the lines as a change on the
 * settings page does, all or none. A line whose setting changed since says so, and then Apply
 * waits: the agent proposes again, or I change it in Settings. Once decided it says which.
 * A setting changes nothing in Jira or Azure DevOps.
 */
import { isSettingId, settingValueWords, type SettingsProposal } from "@planner/core";
import { Link } from "@tanstack/react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Settings, X } from "lucide-react";
import { AGENT_LINK } from "@/components/link-style";
import { Decided, ProposalBlock, ProposalButtons, ProposalCard, ProposalFrame } from "@/components/proposal-card";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys, useSettingsProposal } from "@/lib/queries";
import { settingsSearch } from "@/lib/settings-sections";

/** A value's box: lower than a text's, and in the letters a value is typed in. */
const VALUE = "max-h-32 py-1 font-mono text-xs";

function SettingsProposalView({ proposal }: { proposal: SettingsProposal }) {
  const client = useQueryClient();
  const show = (next: SettingsProposal) => client.setQueryData(queryKeys.settingsProposal(next.id), next);
  const apply = useMutation({
    mutationFn: () => api.applySettingsProposal(proposal.id),
    onSuccess: (next) => {
      show(next);
      // The settings page, and whatever reads a setting, read them again.
      void client.invalidateQueries({ queryKey: queryKeys.settings });
    },
    // Refused because a line changed since: the card shows which.
    onError: () => void client.invalidateQueries({ queryKey: queryKeys.settingsProposal(proposal.id) }),
  });
  const decline = useMutation({ mutationFn: () => api.declineSettingsProposal(proposal.id), onSuccess: show });
  const busy = apply.isPending || decline.isPending;
  const failed = apply.isError ? apply.error : decline.isError ? decline.error : null;
  const open = proposal.status === "open";
  const changed = open && proposal.lines.some((line) => line.changed);
  const titles = proposal.lines.map((line) => line.title).join(", ");

  return (
    <ProposalFrame
      label={`A change to the settings the agent proposed: ${titles}`}
      icon={Settings}
      heading={proposal.lines.length === 1 ? "A change to the settings" : `A change to ${proposal.lines.length} settings`}
      reason={proposal.reason}
      failed={failed}
      footer={
        open ? (
          <ProposalButtons says={changed ? "A setting changed since. Ask the agent again, or change it in Settings." : "Nothing changes until you apply it."}>
            <Button type="button" size="sm" disabled={busy || changed} onClick={() => apply.mutate()}>
              {apply.isPending ? "Applying…" : "Apply"}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => decline.mutate()}>
              Don't apply
            </Button>
          </ProposalButtons>
        ) : (
          <Decided icon={proposal.status === "applied" ? Check : X} at={proposal.decidedAt}>
            {proposal.status === "applied" ? "Applied" : "Not applied"}
          </Decided>
        )
      }
    >
      <ul className="flex flex-col gap-2">
        {proposal.lines.map((line) => (
          <li key={line.id} className="flex flex-col gap-1">
            <Link to="/settings" search={settingsSearch(line.section, isSettingId(line.id) ? line.id : undefined)} className={`${AGENT_LINK} text-xs`} title={line.id}>
              {line.title}
            </Link>
            {/* Each value in a box of its own: whole, however long. */}
            <div className="grid grid-cols-2 gap-1.5">
              <ProposalBlock label="Was" text={settingValueWords(line.before)} gone={proposal.status === "applied"} className={VALUE} />
              <ProposalBlock label={line.reset ? "Becomes (its default)" : "Becomes"} text={settingValueWords(line.after)} className={VALUE} />
            </div>
            {open && line.changed && (
              <p className="text-xs text-destructive">Changed since the agent proposed this: it's {settingValueWords(line.now)} now.</p>
            )}
          </li>
        ))}
      </ul>
    </ProposalFrame>
  );
}

/** A proposal in the conversation it was made in. */
export function SettingsProposalCard({ id }: { id: string }) {
  return (
    <ProposalCard query={useSettingsProposal(id)} gone="A change to the settings was proposed here. It isn't kept anymore." unread="Couldn't read the proposed change to the settings.">
      {(proposal) => <SettingsProposalView proposal={proposal} />}
    </ProposalCard>
  );
}
