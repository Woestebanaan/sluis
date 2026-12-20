/**
 * A setting's row, by its id, wherever the Settings page shows it (PLAN.md milestone 28): in
 * its section, and among the changed ones. The row is made from the list (setting-row.tsx);
 * here is which settings get a control of their own in place of the one that follows from what
 * they are: who I am in a tool, the mapping's fields, names and boards, a model's name and
 * effort, the terminals' clusters and kinds, the pages' shortcuts, the MCP servers with their tools and sluis's own, and the skills. And which
 * show all of what they do, not its first sentence with the rest behind
 * "More": the ones where the rest decides what I'd pick.
 */
import { SHORTCUT_PAGES, type SettingId } from "@planner/core";
import { EffortControl, ModelControl } from "@/components/ai-controls";
import { AdoBoardsControl, AdoPointsControl, JiraBoardsControl, JiraFieldControl, KindLabelsControl, KindsControl, PrioritiesControl, StatusesControl } from "@/components/mapping-controls";
import { McpServersControl, McpToolsControl } from "@/components/mcp-servers/mcp-settings";
import { SluisToolsControl } from "@/components/mcp-servers/sluis-server";
import { MeControl } from "@/components/me-control";
import { SettingRow, type SettingControl } from "@/components/setting-row";
import { ShortcutControl } from "@/components/shortcut-control";
import { SkillsControl } from "@/components/skills/skill-settings";
import { ContextsControl, HoursControl, KubeconfigControl, ProfilesControl } from "@/components/terminals/terminal-controls";

const OWN_CONTROLS: Partial<Record<SettingId, SettingControl>> = {
  "connections.jira.me": MeControl,
  "connections.azureDevOps.me": MeControl,
  "connections.github.me": MeControl,
  "mapping.github.kinds": KindsControl,
  "mapping.github.kindLabels": KindLabelsControl,
  "mapping.github.statuses": StatusesControl,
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
  "ai.duplicates.embeddingsModel": ModelControl,
  "ai.chat.effort": EffortControl,
  "ai.duplicates.judgeEffort": EffortControl,
  "terminals.clusters.kubeconfig": KubeconfigControl,
  "terminals.clusters.contexts": ContextsControl,
  "terminals.pods": ProfilesControl,
  "terminals.removeAfterHours": HoursControl,
  "ai.mcp.servers": McpServersControl,
  "ai.mcp.tools": McpToolsControl,
  "ai.mcp.sluisToolsOff": SluisToolsControl,
  "ai.skills.on": SkillsControl,
  ...Object.fromEntries(SHORTCUT_PAGES.map((page) => [`shortcuts.${page}`, ShortcutControl])),
};

/**
 * The rows that say all of what they do (2026-12-12: the page is short "except where it really
 * matters (for example the duplicate detection)"): duplicate detection's, whose rest says what
 * a scan does without a model and what an embeddings model has to be; the write tokens', whose
 * rest says the app only reads without one; and the time zone, whose first sentence alone
 * doesn't say what it's for.
 */
const WHOLE: ReadonlySet<SettingId> = new Set<SettingId>([
  "ai.duplicates.enabled",
  "ai.duplicates.judgeEffort",
  "ai.duplicates.embeddingsAddress",
  "ai.duplicates.embeddingsModel",
  "connections.jira.writeToken",
  "connections.azureDevOps.writeToken",
  "mapping.azureDevOps.timeZone",
]);

/** The rows of one line each: the pages' shortcuts, nine alike under a heading that says what they are. */
const isCompact = (id: SettingId): boolean => id.startsWith("shortcuts.");

export function Setting({ id }: { id: SettingId }) {
  return <SettingRow id={id} control={OWN_CONTROLS[id]} whole={WHOLE.has(id)} compact={isCompact(id)} />;
}
