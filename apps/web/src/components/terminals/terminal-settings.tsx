/**
 * Terminals on the Settings page (PLAN.md M31): the switch for terminals as a whole, the
 * clusters they may run on, the kinds of terminal New terminal offers, and how long an ended
 * one stays. Each is a setting, a line of settings.jsonc (setting-row.tsx); the controls of the
 * four that are more than a switch are in terminal-controls.tsx. No folders: those are picked
 * in New terminal, for each start.
 */
import { Setting } from "@/components/setting";
import { SettingsPart } from "@/components/settings-part";

export function TerminalSettings() {
  return (
    <div className="flex flex-col gap-6">
      <Setting id="terminals.enabled" />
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
