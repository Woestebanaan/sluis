/**
 * A setting's row, by its id, wherever the Settings page shows it (PLAN.md milestone 28): in
 * its section, and among the changed ones. The row is made from the list (setting-row.tsx);
 * here is which settings get a control of their own in place of the one that follows from what
 * they are: who I am in a tool, the mapping's fields, names and boards, and a model's name and
 * effort.
 */
import type { SettingId } from "@planner/core";
import { EffortControl, ModelControl } from "@/components/ai-controls";
import { AdoBoardsControl, AdoPointsControl, JiraBoardsControl, JiraFieldControl, KindsControl, PrioritiesControl } from "@/components/mapping-controls";
import { MeControl } from "@/components/me-control";
import { SettingRow, type SettingControl } from "@/components/setting-row";

const OWN_CONTROLS: Partial<Record<SettingId, SettingControl>> = {
  "jira.me": MeControl,
  "azureDevOps.me": MeControl,
  "mapping.jira.storyPointsField": JiraFieldControl,
  "mapping.jira.sprintField": JiraFieldControl,
  "mapping.jira.rankField": JiraFieldControl,
  "mapping.jira.startDateField": JiraFieldControl,
  "mapping.jira.kinds": KindsControl,
  "mapping.jira.priorities": PrioritiesControl,
  "mapping.jira.boards": JiraBoardsControl,
  "mapping.azureDevOps.storyPointsField": AdoPointsControl,
  "mapping.azureDevOps.kinds": KindsControl,
  "mapping.azureDevOps.boards": AdoBoardsControl,
  "ai.chat.model": ModelControl,
  "ai.embeddings.model": ModelControl,
  "ai.chat.effort": EffortControl,
  "duplicates.judgeEffort": EffortControl,
};

export function Setting({ id }: { id: SettingId }) {
  return <SettingRow id={id} control={OWN_CONTROLS[id]} />;
}
