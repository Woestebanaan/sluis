/**
 * For the tests of what the readers and writers are built from (config.test.ts,
 * find-mapping.test.ts): what Settings hands over, written by tool. Each tool's connection goes
 * under the tool's own name, as it does in a settings.jsonc that names no connection of my own
 * (PLAN.md M40), in the order packages/db reads them. `mapping` is written whole, a part for each
 * tool, and each connection gets its own of it; `mappingFound` is by the connection's name.
 */
import { NO_MAPPING, ownConnection, SOURCE_SLOT, type ConnectionAccess, type ConnectionPlace, type Mapping, type MappingFound, type Source, type ToolAccess } from "@planner/core";

type Place<Tool extends Source> = ConnectionPlace[Tool] & { token?: string };
export type AccessByTool = Omit<ToolAccess, "connections"> & { jira?: Place<"jira">; azureDevOps?: Place<"azure-devops">; github?: Place<"github">; mapping?: Mapping; mappingFound?: MappingFound };

/** The boards a tool's connection reads by the mapping's own list of them: Jira's, which are no part of its fields. */
const BOARDS_OF: Record<Source, (mapping: Mapping) => Mapping["jiraBoards"]> = { jira: (mapping) => mapping.jiraBoards, "azure-devops": () => [], github: () => [] };

/** A tool's own part of a mapping written whole, as its connection has it. */
export function mappingFor(tool: Source, mapping: Mapping = NO_MAPPING): Mapping {
  const part = SOURCE_SLOT[tool];
  return { ...(mapping[part] ? { [part]: mapping[part] } : {}), jiraBoards: BOARDS_OF[tool](mapping) };
}

export const accessOf = ({ jira, azureDevOps, github, mapping, mappingFound, ...rest }: AccessByTool): ToolAccess => {
  const own = <Tool extends Source>(tool: Tool, place: Place<Tool> | undefined): ConnectionAccess[] => {
    const ref = ownConnection(tool);
    const found = mappingFound?.[ref.name];
    return place ? [{ ...ref, ...place, mapping: mappingFor(tool, mapping), ...(found ? { found } : {}) } as unknown as ConnectionAccess] : [];
  };
  return { connections: [...own("jira", jira), ...own("azure-devops", azureDevOps), ...own("github", github)], ...rest };
};
