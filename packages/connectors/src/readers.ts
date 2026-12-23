/** Builds the readers the worker uses, from the connections Settings holds (PLAN.md milestone 24). */
import { createAdoReader } from "./azure-devops/reader";
import { mappingSchema, type ToolAccess } from "@planner/core";
import { liveConfig, mappingSection, readerEnvSchema, type Mapping } from "./config";
import { createReplayFetch, loadFixtureFile } from "./fixtures";
import type { FetchLike } from "./http";
import { createGithubReader } from "./github/reader";
import { createJiraReader } from "./jira/reader";
import { ownFieldsOf, type ToolFieldsOf } from "./own-fields";
import type { ToolReader } from "./reader";

export const FIXTURE_JIRA_BASE_URL = "https://example.atlassian.net";
export const FIXTURE_ADO_ORG = "example";
const ADO_BASE = "https://dev.azure.com/";

export interface Readers {
  readers: ToolReader[];
  mapping: Mapping;
  mode: "live" | "fixtures";
  /** Why a connected tool has no reader, or that nothing is connected. Empty on fixtures. */
  problems: string[];
}

/** The mapping that goes with fixtures/jira.json and fixtures/azure-devops.json. */
export const FIXTURE_MAPPING: Mapping = mappingSchema.parse({
  jira: {
    storyPointsField: "customfield_10016",
    sprintField: "customfield_10020",
    rankField: "customfield_10019",
    startDateField: "customfield_10015",
    kinds: { Bug: "bug" },
  },
  azureDevOps: {
    storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints",
    kinds: { Bug: "bug" },
    boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }],
  },
  jiraBoards: [42],
});

/**
 * Readers that answer from the fixtures in this package, with no token and no
 * network. The fixtures name their own projects, so the projects of the connections
 * don't apply.
 */
export function createFixtureReaders(deps: { now?: () => Date; sleep?: (ms: number) => Promise<void>; toolFields?: ToolFieldsOf } = {}): Readers {
  const { toolFields, ...timing } = deps;
  const mapping = FIXTURE_MAPPING;
  const jira = loadFixtureFile("jira.json");
  const ado = loadFixtureFile("azure-devops.json");
  return {
    mode: "fixtures",
    mapping,
    problems: [],
    readers: [
      createJiraReader({
        baseUrl: FIXTURE_JIRA_BASE_URL,
        email: "fixtures@example.com",
        token: "not-a-token",
        projects: jira.config?.projects ?? [],
        mapping: mappingSection(mapping, "jira"),
        boards: mapping.jiraBoards,
        fetch: createReplayFetch(jira.exchanges, FIXTURE_JIRA_BASE_URL),
        ...timing,
        ...ownFieldsOf(toolFields, "jira"),
      }),
      createAdoReader({
        org: FIXTURE_ADO_ORG,
        pat: "not-a-token",
        projects: ado.config?.projects ?? [],
        mapping: mappingSection(mapping, "azureDevOps"),
        fetch: createReplayFetch(ado.exchanges, `${ADO_BASE}${FIXTURE_ADO_ORG}`),
        ...(deps.sleep ? { sleep: deps.sleep } : {}),
        ...ownFieldsOf(toolFields, "azure-devops"),
      }),
    ],
  };
}

/**
 * Real readers for the tools connected in Settings (`access`, with their read tokens), or the
 * fixture readers when CONNECTORS_MODE says so. No connection is no reader, not an error. Throws
 * a plain message when a connected tool's part of the mapping isn't filled in. With `toolFields`,
 * the readers read each project's own fields' values too (PLAN.md M35).
 */
export function createReaders(access: ToolAccess, env: Record<string, string | undefined>, deps: { fetch?: FetchLike; toolFields?: ToolFieldsOf } = {}): Readers {
  const parsed = readerEnvSchema.safeParse(env);
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join(" "));
  if (parsed.data.CONNECTORS_MODE === "fixtures") return createFixtureReaders(deps.toolFields ? { toolFields: deps.toolFields } : {});

  const config = liveConfig(access, parsed.data);
  const readers: ToolReader[] = [];
  if (config.jira) {
    readers.push(
      createJiraReader({
        ...config.jira,
        mapping: mappingSection(config.mapping, "jira"),
        boards: config.mapping.jiraBoards,
        ...(config.doneDays === undefined ? {} : { doneDays: config.doneDays }),
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        ...ownFieldsOf(deps.toolFields, "jira"),
      }),
    );
  }
  if (config.azureDevOps) {
    readers.push(
      createAdoReader({
        ...config.azureDevOps,
        mapping: mappingSection(config.mapping, "azureDevOps"),
        ...(config.doneDays === undefined ? {} : { doneDays: config.doneDays }),
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
        ...ownFieldsOf(deps.toolFields, "azure-devops"),
      }),
    );
  }
  if (config.github) {
    // GitHub's part of the mapping has an answer for everything left out, so a Project is read before any of it is set.
    const mapping = config.mapping.github ?? mappingSchema.parse({ github: {} }).github;
    if (mapping) readers.push(createGithubReader({ ...config.github, mapping, ...(deps.fetch ? { fetch: deps.fetch } : {}) }));
  }
  return { readers, mapping: config.mapping, mode: "live", problems: config.problems };
}
