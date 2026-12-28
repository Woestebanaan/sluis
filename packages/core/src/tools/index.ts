/**
 * The tools sluis knows, each by its description (PLAN.md M40, part 3). Adding a tool is its
 * name in `sourceSchema` (schemas.ts), its description here, and a line in each layer's own
 * list: its reader (`packages/connectors/src/readers.ts`), its writer
 * (`apps/api/src/apply/writers.ts`), its look (`apps/web/src/components/tool-style.tsx`) and
 * how its ids sort (`packages/db/src/list.ts`).
 */
import type { Source } from "../schemas";
import { azureDevOps } from "./azure-devops";
import { github } from "./github";
import { jira } from "./jira";
import type { ToolDescription } from "./tool";

export type { ParentRule, ToolDescription } from "./tool";

export const TOOLS: Record<Source, ToolDescription> = { jira, "azure-devops": azureDevOps, github };

/** One thing of each tool's description, by the tool's name: what a table keyed by the tool used to hold. */
export function byTool<T>(pick: (tool: ToolDescription, name: Source) => T): Record<Source, T> {
  // The names from TOOLS itself, not from schemas.ts, which reads a tool's id prefix from here as it loads.
  const names = Object.keys(TOOLS) as Source[];
  return Object.fromEntries(names.map((name) => [name, pick(TOOLS[name], name)])) as Record<Source, T>;
}
