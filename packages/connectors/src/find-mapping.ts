/**
 * Looks in the connected tools for what the mapping needs (core's mapping.ts): the fields that
 * hold story points, the sprint and the rank, and the boards there are to read. The worker calls
 * it for a tool that has no part of the mapping yet, and at each full sync, so the settings page
 * has something current to pick from. Only reads, with the read tokens.
 *
 * It asks through the readers' own `discover`, which `pnpm sync:check` prints: the same calls,
 * so there's one place that knows where a tool keeps these. A reader can't be built without its
 * part of the mapping, so a tool that has none yet gets a stand-in for the look; nothing is read
 * with it but what `discover` reads.
 */
import { adoMappingSchema, jiraMappingSchema, NO_MAPPING, SOURCE_SLOT, sourceSchema, type Mapping, type MappingFound, type ToolAccess } from "@planner/core";
import type { FetchLike } from "./http";
import { errorText, type Discovery } from "./reader";
import { createReaders } from "./readers";

/** Ids that are right on many sites and wrong on others: only ever used to build a reader that looks for the real ones. */
const STAND_IN = {
  jira: () => jiraMappingSchema.parse({ storyPointsField: "customfield_10016", sprintField: "customfield_10020" }),
  azureDevOps: () => adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints" }),
};

/** The mapping with a stand-in for each part it lacks, to look with: here, and in `pnpm sync:check`. */
export const withStandIns = (mapping: Mapping): Mapping => ({ ...mapping, jira: mapping.jira ?? STAND_IN.jira(), azureDevOps: mapping.azureDevOps ?? STAND_IN.azureDevOps() });

/** A failed check as a sentence. A warning about something the sync doesn't need isn't one. */
function problemsOf(discovery: Discovery, standIn: boolean): string[] {
  return discovery.checks
    .filter((check) => !check.ok && check.needed !== false && !(standIn && check.ofMapping))
    .map((check) => `${check.label}: ${check.detail}`);
}

/**
 * What each connected tool with a read token offers, as of `now`. A tool that couldn't be asked
 * comes back with why in its `problems` and nothing found. On fixtures nothing is looked for:
 * the sample data has a mapping of its own.
 */
export async function findMapping(access: ToolAccess, env: Record<string, string | undefined>, deps: { now: Date; fetch?: FetchLike }): Promise<MappingFound> {
  const at = deps.now.toISOString();
  const saved = access.mapping ?? NO_MAPPING;
  const asked = sourceSchema.options.filter((tool) => access[SOURCE_SLOT[tool]]?.token);
  if (asked.length === 0) return {};
  const nothing = (problem: string): MappingFound => ({
    ...(asked.includes("jira") ? { jira: { at, problems: [problem], storyPoints: [], sprint: [], rank: [], startDate: [], boards: [] } } : {}),
    ...(asked.includes("azure-devops") ? { azureDevOps: { at, problems: [problem], storyPoints: [], boards: [] } } : {}),
    ...(asked.includes("github") ? { github: { at, problems: [problem], statuses: [], types: [] } } : {}),
  });

  let built;
  try {
    built = createReaders({ ...access, mapping: withStandIns(saved) }, env, deps.fetch ? { fetch: deps.fetch } : {});
  } catch (error) {
    return nothing(errorText(error));
  }
  if (built.mode === "fixtures") return {};

  const found: MappingFound = {};
  for (const reader of built.readers) {
    const part = SOURCE_SLOT[reader.system];
    let discovery: Discovery;
    try {
      // Not each project's own fields: the mapping doesn't use them, and the full sync reads them.
      discovery = await reader.discover({ mappingOnly: true });
    } catch (error) {
      Object.assign(found, { [part]: nothing(errorText(error))[part] });
      continue;
    }
    const problems = problemsOf(discovery, !saved[part]);
    if (reader.system === "jira" && discovery.found.jira) found.jira = { at, problems, ...discovery.found.jira };
    if (reader.system === "azure-devops" && discovery.found.azureDevOps) found.azureDevOps = { at, problems, ...discovery.found.azureDevOps };
    if (reader.system === "github" && discovery.found.github) found.github = { at, problems, ...discovery.found.github };
  }
  return found;
}
