/**
 * Terminals on the Settings page (PLAN.md M31): the switch for terminals as a whole, the
 * clusters they may run on, the kinds of terminal New terminal offers, and how long an ended
 * one stays. Each is a setting, a line of settings.jsonc (setting-row.tsx); the controls of the
 * four that are more than a switch are in terminal-controls.tsx. No folders: those are picked
 * in New terminal, for each start.
 *
 * Switched off while terminals are still on their clusters, it says how many, and offers to
 * remove them (PLAN.md M31, "Off until I switch it on"): left alone they run on, and each goes
 * when its cluster removes it.
 */
import { terminalIsThere, type Terminal } from "@planner/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { Setting } from "@/components/setting";
import { SettingsPart } from "@/components/settings-part";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/format";
import { queryKeys, useSetting, useTerminals } from "@/lib/queries";

/** The terminals still on their clusters while terminals are off, and Remove for them all. */
function StillThere() {
  const on = useSetting("terminals.enabled");
  const hours = useSetting("terminals.removeAfterHours").value;
  const there = (useTerminals({ evenWhenOff: true }).data?.terminals ?? []).filter((terminal) => terminalIsThere(terminal.state));
  const [asking, setAsking] = useState(false);
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: async (terminals: Terminal[]) => {
      const failed: string[] = [];
      for (const terminal of terminals) await api.removeTerminal(terminal.id, false).catch((error: unknown) => void failed.push(errorMessage(error)));
      if (failed.length > 0) throw new Error(`${failed.length === terminals.length ? "None" : `${terminals.length - failed.length} of ${terminals.length}`} could be removed. ${failed[0] ?? ""}`);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.terminals }),
    onSuccess: () => setAsking(false),
  });
  if (!on.loaded || on.value || there.length === 0) return null;
  const count = there.length === 1 ? "A terminal is" : `${there.length} terminals are`;
  const where = [...new Set(there.map((terminal) => terminal.context))].join(", ");
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
      <p className="min-w-0 flex-1">
        {count} still on {where}. {there.length === 1 ? "It runs on, and goes" : "They run on, and each goes"} {hours === 1 ? "an hour" : `${hours} hours`} after its program ends.
      </p>
      <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
        Remove {there.length === 1 ? "it" : "them"}
      </Button>
      <Dialog
        open={asking}
        onOpenChange={(open) => {
          setAsking(open);
          if (!open) remove.reset();
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Remove {there.length === 1 ? "the terminal" : `${there.length} terminals`}?</DialogTitle>
            <DialogDescription>Their containers go from {where}, with every file in them. This can't be undone.</DialogDescription>
          </DialogHeader>
          {remove.isError && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(remove.error)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAsking(false)}>
              Keep them
            </Button>
            <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(there)}>
              {remove.isPending && <Loader2 className="animate-spin" />}
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function TerminalSettings() {
  return (
    <div className="flex flex-col gap-6">
      <Setting id="terminals.enabled" />
      <StillThere />
      <SettingsPart section="terminals" part="clusters" title="Clusters" detail="Where terminals may run: the clusters kubectl is signed in to. sluis keeps no copy of a sign-in.">
        <Setting id="terminals.kubeconfig" />
        <Setting id="terminals.contexts" />
      </SettingsPart>
      <SettingsPart section="terminals" part="kinds" title="Kinds of terminal" detail="What New terminal offers under Start.">
        <Setting id="terminals.profiles" />
      </SettingsPart>
      <Setting id="terminals.removeAfterHours" />
    </div>
  );
}
