/**
 * The agent's tools (PLAN.md section 14). They read, count and draft; I apply. There is
 * no apply tool, and none may be added (CLAUDE.md, hard rule 3).
 *
 * Each kind of tool has its file, and this one puts them together: the list the chat model sees
 * (agentTools) and each tool's input as the model is sent it (toolParameters).
 *
 * - item-tools.ts: what reads, counts and drafts work items. The MCP endpoint offers these
 *   (serverTools), and a field's agent the ones that read (fieldAgentTools).
 * - memory-tools.ts: `remember`. field-tools.ts: `suggest_field` and `run_field_agent` (PLAN.md M30).
 * - skill-tools.ts: `load_skill` and `propose_skill` (PLAN.md M29), only while I have the agent use skills.
 * - settings-tools.ts: `read_settings`, `show_setting` and `propose_settings` (PLAN.md M33).
 * - terminal-tools.ts: `propose_terminal` and `read_terminal` (PLAN.md M31, M33), only while
 *   terminals are switched on.
 *
 * A tool added to a file is added to agentTools and to DEFINITIONS here, and to core's
 * SLUIS_TOOL_NAMES, which tools.test.ts holds this list to.
 */
import { convertSchemaToJsonSchema } from "@tanstack/ai";
import { runFieldAgentDef, runFieldAgentTool, suggestFieldDef, type FieldAgentRunner } from "./field-tools";
import type { InternalApi } from "./internal-api";
import { ITEM_DEFINITIONS, serverTools, showViewDef } from "./item-tools";
import { rememberDef, rememberTool } from "./memory-tools";
import { proposeSettingsDef, proposeSettingsTool, readSettingsDef, readSettingsTool, showSettingDef } from "./settings-tools";
import { loadSkillDef, loadSkillTool, proposeSkillDef, proposeSkillTool } from "./skill-tools";
import { proposeTerminalDef, proposeTerminalTool, readTerminalDef, readTerminalTool } from "./terminal-tools";
import type { AgentTurn } from "./tool-parts";

export { runFieldAgentDef, runFieldAgentTool, suggestFieldDef, suggestFieldTool, type FieldAgentRunner, type FieldRunAnswer } from "./field-tools";
export { countWorkItemsInputSchema, editDraftDef, fieldAgentTools, serverTools, showViewDef, toDraftOp } from "./item-tools";
export { rememberDef, rememberTool } from "./memory-tools";
export { proposeSettingsTool, readSettingsTool, showSettingDef } from "./settings-tools";
export { proposeTerminalDef, proposeTerminalTool, readTerminalTool } from "./terminal-tools";
export type { AgentTurn } from "./tool-parts";

/**
 * Every tool the chat model sees, in a fixed order so the prompt's prefix stays the same between requests. `fieldAgents`
 * presses a field's agent, for run_field_agent. `terminals`: whether terminals are switched on, and so propose_terminal is there.
 * `skills`: while the person has the agent use skills, what the conversation was given of them and how much of one it reads at once.
 */
export function agentTools(api: InternalApi, turn: AgentTurn, fieldAgents: FieldAgentRunner, options: { terminals?: boolean; skills?: Parameters<typeof loadSkillTool>[1] } = {}) {
  return [
    ...serverTools(api, turn),
    showViewDef,
    rememberTool(api, turn),
    ...(options.skills ? [loadSkillTool(api, options.skills), proposeSkillTool(api, turn)] : []),
    runFieldAgentTool(api, turn, fieldAgents),
    readSettingsTool(api),
    showSettingDef,
    proposeSettingsTool(api, turn),
    ...(options.terminals ? [readTerminalTool(api, turn), proposeTerminalTool(api, turn)] : []),
  ] as const;
}

const DEFINITIONS = [...ITEM_DEFINITIONS, rememberDef, loadSkillDef, proposeSkillDef, runFieldAgentDef, suggestFieldDef, proposeTerminalDef, readSettingsDef, showSettingDef, proposeSettingsDef, readTerminalDef] as const;

/**
 * Each tool's input as JSON Schema, the way its own schema says it: a field that can be left
 * out isn't required. The agent sends these to the chat model in place of the ones the OpenAI
 * adapter writes, which list every field as required (apps/agent/src/model.ts).
 */
export function toolParameters(): Record<string, Record<string, unknown>> {
  return Object.fromEntries(DEFINITIONS.flatMap((definition) => {
    const schema = convertSchemaToJsonSchema(definition.inputSchema, { io: "input" });
    return schema ? [[definition.name, schema as Record<string, unknown>]] : [];
  }));
}
