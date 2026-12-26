/**
 * A setting's row, by its id, wherever the Settings page shows it (PLAN.md milestone 28): in
 * its section, and among the changed ones. The row is made from the list (setting-row.tsx);
 * here is which settings get a control of their own in place of the one that follows from what
 * they are: who I am in a tool, the mapping's fields, names and boards, a model's name and
 * effort, the terminals' clusters and kinds, the pages' shortcuts, the MCP servers with their tools and sluis's own, and the skills. And which
 * show all of what they do, not its first sentence with the rest behind
 * "More": the ones where the rest decides what I'd pick. A tool's token says how to get it
 * (token-help.tsx).
 *
 * A connection's settings, and its mapping's, are found by the connection's tool and the line's
 * name, since a connection goes by a name of its own (M40): one list keyed by the tool each.
 */
import { connectionLineOf, settingSection, SHORTCUTS, toolOfSetting, type SettingId, type Source } from "@planner/core";
import { EffortControl, ModelControl } from "@/components/ai-controls";
import { AdoBoardsControl, AdoPointsControl, JiraBoardsControl, JiraFieldControl, KindLabelsControl, KindsControl, PrioritiesControl, StatusesControl } from "@/components/mapping-controls";
import { McpServersControl, McpToolsControl } from "@/components/mcp-servers/mcp-settings";
import { SluisToolsControl } from "@/components/mcp-servers/sluis-server";
import { MeControl } from "@/components/me-control";
import { SettingRow, type SettingControl } from "@/components/setting-row";
import { ShortcutControl } from "@/components/shortcut-control";
import { SkillsControl } from "@/components/skills/skill-settings";
import { ContextsControl, HoursControl, KubeconfigControl, ProfilesControl } from "@/components/terminals/terminal-controls";
import { TOKEN_HELP } from "@/components/token-help";
import { useConnections } from "@/lib/queries";

/** A line's own control and whether it says all of what it does, by the line's name. */
interface OwnLines {
  controls: Readonly<Record<string, SettingControl>>;
  whole?: readonly string[];
}

/** A connection's own lines that get a control of their own, by its tool. */
const CONNECTION_LINES: Record<Source, OwnLines> = {
  jira: { controls: { me: MeControl } },
  "azure-devops": { controls: { me: MeControl } },
  github: { controls: { me: MeControl } },
};

/** The same of its mapping. The time zone's first sentence alone doesn't say what it's for. */
const MAPPING_LINES: Record<Source, OwnLines> = {
  jira: {
    controls: { storyPointsField: JiraFieldControl, sprintField: JiraFieldControl, rankField: JiraFieldControl, startDateField: JiraFieldControl, kinds: KindsControl, priorities: PrioritiesControl, boards: JiraBoardsControl },
  },
  "azure-devops": { controls: { storyPointsField: AdoPointsControl, kinds: KindsControl, boards: AdoBoardsControl }, whole: ["timeZone"] },
  github: { controls: { kinds: KindsControl, kindLabels: KindLabelsControl, statuses: StatusesControl } },
};

const OWN_CONTROLS: Partial<Record<SettingId, SettingControl>> = {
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
  ...Object.fromEntries(SHORTCUTS.map((id) => [`shortcuts.${id}`, ShortcutControl])),
};

/**
 * The rows that say all of what they do (2026-12-12: the page is short "except where it really
 * matters (for example the duplicate detection)"): duplicate detection's, whose rest says what
 * a scan does without a model and what an embeddings model has to be. (A mapping's time zone
 * is among them too: MAPPING_LINES.)
 */
const WHOLE: ReadonlySet<SettingId> = new Set<SettingId>([
  "ai.duplicates.enabled",
  "ai.duplicates.judgeEffort",
  "ai.duplicates.embeddingsAddress",
  "ai.duplicates.embeddingsModel",
]);

/** The rows of one line each: the shortcuts, all alike under a heading that says what they are. */
const isCompact = (id: SettingId): boolean => id.startsWith("shortcuts.");

export function Setting({ id }: { id: SettingId }) {
  const tool = toolOfSetting(id, useConnections());
  const line = connectionLineOf(id) ?? "";
  const own = tool === undefined ? undefined : settingSection(id) === "mapping" ? MAPPING_LINES[tool] : CONNECTION_LINES[tool];
  const help = tool !== undefined && settingSection(id) === "connections" ? TOKEN_HELP[tool][line] : undefined;
  return <SettingRow id={id} control={own?.controls[line] ?? OWN_CONTROLS[id]} whole={WHOLE.has(id) || (own?.whole?.includes(line) ?? false)} compact={isCompact(id)} help={help} />;
}
