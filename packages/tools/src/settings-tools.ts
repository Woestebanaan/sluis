/**
 * The chat's three tools about sluis's own settings (PLAN.md M33): `read_settings` reads them as
 * the settings page shows them, `show_setting` opens the page at one row, and `propose_settings`
 * proposes a change that only my Apply makes. The chat's alone: not the fields' agents', not the
 * MCP endpoint's.
 */
import { agentSettingsReadingSchema, proposeSettingsInputSchema, readSettingsInputSchema, settingsProposalResponseSchema, showSettingInputSchema, showSettingOutputSchema } from "@planner/core";
import { toolDefinition } from "@tanstack/ai";
import type { InternalApi } from "./internal-api";
import { orProblem, type AgentTurn } from "./tool-parts";

// ---------------------------------------------------------------------------
// read_settings and show_setting: sluis's own settings, read and shown (PLAN.md M33)
// ---------------------------------------------------------------------------

export const readSettingsDef = toolDefinition({
  name: "read_settings",
  description:
    "Reads sluis's own settings as its settings page shows them, to answer a question about them or find why something of sluis doesn't work: each setting's value, where it's from and what's wrong with its line, and what sluis last found (each project's last sync, the secrets by name and when they run out, the background jobs' last runs, the clusters' networks, how the last terminals ended). Without a section: a line for each section with what's wrong in it, to choose one. A text can name a variable as ${variable:name}: written is the line as it names them, value has them filled in, and the reading without a section lists them. It runs no check and changes nothing, and a secret's value is never in it.",
  inputSchema: readSettingsInputSchema,
  outputSchema: orProblem(agentSettingsReadingSchema),
});

/** `read_settings`, bound to the internal api. The chat's alone: not the fields' agents', not the MCP endpoint's. */
export function readSettingsTool(api: InternalApi) {
  return readSettingsDef.server(async ({ section }) => api.readSettings(section));
}

/** A client tool: the page opens the settings at the row, as it opens a view for show_view. */
export const showSettingDef = toolDefinition({
  name: "show_setting",
  description:
    "Opens the settings page at one setting's row, for the person to change it there: a setting read_settings marks onlyThePerson, or one they ask where to find. Say first what to change and why.",
  inputSchema: showSettingInputSchema,
  outputSchema: showSettingOutputSchema,
});

export const proposeSettingsDef = toolDefinition({
  name: "propose_settings",
  description:
    "Proposes a change to sluis's own settings, for the person to apply: a line per setting with the whole value it should have, or reset. It changes nothing: they see each line with its value now on a card, and only their Apply changes them, all together. Read the section first, so each value is one the setting takes. Not a setting read_settings marks onlyThePerson: open that one with show_setting and say what to change.",
  inputSchema: proposeSettingsInputSchema,
  outputSchema: orProblem(settingsProposalResponseSchema),
});

/** `propose_settings`, bound to the internal api and the conversation: it keeps a proposal, and changes no setting (PLAN.md M33). The chat's alone. */
export function proposeSettingsTool(api: InternalApi, turn: AgentTurn) {
  return proposeSettingsDef.server(async ({ changes, reason }) => api.proposeSettings({ changes, reason, ...(turn.threadId ? { threadId: turn.threadId } : {}) }));
}
