/**
 * For the tests of what the readers and writers are built from (config.test.ts,
 * find-mapping.test.ts): what Settings hands over, written by tool. Each tool's connection goes
 * under the tool's own name, as it does in a settings.jsonc that names no connection of my own
 * (PLAN.md M40), in the order packages/db reads them.
 */
import { ownConnection, type ConnectionAccess, type ConnectionPlace, type Source, type ToolAccess } from "@planner/core";

type Place<Tool extends Source> = ConnectionPlace[Tool] & { token?: string };
export type AccessByTool = Omit<ToolAccess, "connections"> & { jira?: Place<"jira">; azureDevOps?: Place<"azure-devops">; github?: Place<"github"> };

const own = <Tool extends Source>(tool: Tool, place: Place<Tool> | undefined): ConnectionAccess[] => (place ? [{ ...ownConnection(tool), ...place } as ConnectionAccess] : []);

export const accessOf = ({ jira, azureDevOps, github, ...rest }: AccessByTool): ToolAccess => ({
  connections: [...own("jira", jira), ...own("azure-devops", azureDevOps), ...own("github", github)],
  ...rest,
});
