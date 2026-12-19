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
import { Problem } from "@/components/item-actions";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { dateTime, errorMessage } from "@/lib/format";
import { queryKeys, useSettingsProposal } from "@/lib/queries";
import { settingsSearch } from "@/lib/settings-sections";

const LINK = "font-medium text-foreground underline underline-offset-2 hover:no-underline";

/** A value in a box of its own: whole, however long. */
function Value({ label, value, gone }: { label: string; value: string; gone?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <p className={`max-h-32 overflow-auto rounded-md bg-muted/60 px-2 py-1 font-mono text-xs whitespace-pre-wrap wrap-anywhere ${gone ? "text-muted-foreground line-through" : ""}`}>{value}</p>
    </div>
  );
}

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
    <section aria-label={`A change to the settings the agent proposed: ${titles}`} className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h4 className="flex items-start gap-1.5 font-medium">
        <Settings className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {proposal.lines.length === 1 ? "A change to the settings" : `A change to ${proposal.lines.length} settings`}
      </h4>
      <ul className="flex flex-col gap-2">
        {proposal.lines.map((line) => (
          <li key={line.id} className="flex flex-col gap-1">
            <Link to="/settings" search={settingsSearch(line.section, isSettingId(line.id) ? line.id : undefined)} className={`${LINK} text-xs`} title={line.id}>
              {line.title}
            </Link>
            <div className="grid grid-cols-2 gap-1.5">
              <Value label="Was" value={settingValueWords(line.before)} gone={proposal.status === "applied"} />
              <Value label={line.reset ? "Becomes (its default)" : "Becomes"} value={settingValueWords(line.after)} />
            </div>
            {open && line.changed && (
              <p className="text-xs text-destructive">Changed since the agent proposed this: it's {settingValueWords(line.now)} now.</p>
            )}
          </li>
        ))}
      </ul>
      {proposal.reason && <p className="text-xs text-muted-foreground">The agent's reason: {proposal.reason}</p>}
      <Problem text={failed ? errorMessage(failed) : null} />
      {open ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="sm" disabled={busy || changed} onClick={() => apply.mutate()}>
            {apply.isPending ? "Applying…" : "Apply"}
          </Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => decline.mutate()}>
            Don't apply
          </Button>
          <span className="text-xs text-muted-foreground">
            {changed ? "A setting changed since. Ask the agent again, or change it in Settings." : "Nothing changes until you apply it."}
          </span>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground" title={proposal.decidedAt ? dateTime(proposal.decidedAt) : undefined}>
          {proposal.status === "applied" ? <Check className="size-3.5" aria-hidden /> : <X className="size-3.5" aria-hidden />}
          {proposal.status === "applied" ? "Applied" : "Not applied"}
        </p>
      )}
    </section>
  );
}

/** A proposal in the conversation it was made in, read by its id: as it is now, which may be decided elsewhere. */
export function SettingsProposalCard({ id }: { id: string }) {
  const query = useSettingsProposal(id);
  if (query.isPending) return null;
  if (query.isError) {
    // Reset took it, or another data folder is open: the conversation is older than what it proposed.
    const gone = query.error instanceof ApiError && query.error.status === 404;
    return <p className="text-xs text-muted-foreground">{gone ? "A change to the settings was proposed here. It isn't kept anymore." : errorMessage(query.error, "Couldn't read the proposed change to the settings.")}</p>;
  }
  return <SettingsProposalView proposal={query.data} />;
}
