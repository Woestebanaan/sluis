/**
 * Builds the writers for the tools connected on the settings page, with the write tokens only
 * the api can open (PLAN.md milestone 24), and keeps them in step with that page
 * (writersFromSettings). This and the rest of apply/ are the only code allowed to import a
 * writer (CLAUDE.md, hard rule 2; .dependency-cruiser.cjs). The api's own process and the
 * desktop app (milestone 26) both get their writers here, so there's one way a writer is made.
 *
 * With CONNECTORS_MODE=fixtures, changes go to a pretend tool in memory instead.
 */
import { writerConfig, writerEnvSchema, type ToolWriter, type WriterConfig } from "@planner/connectors";
import { githubMappingSchema, SOURCE_LABELS, sourceSchema, type SettingsValues, type Source, type ToolAccess } from "@planner/core";
import { createAdoWriter } from "@planner/connectors/azure-devops/writer";
import { createGithubWriter } from "@planner/connectors/github/writer";
import { createJiraWriter } from "@planner/connectors/jira/writer";
import { readToolAccess, readToolFields, type Db, type SettingsKeys } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Writers } from "./applier";
import { createFakeWriters } from "./fake-writers";

export { createFakeWriters };

interface WriterSetup {
  writers: Writers;
  mode: "live" | "fixtures";
  /** Why a tool can't be written to. Logged at startup. */
  notes: string[];
}

/** `access` is the connections with their write tokens (readToolAccess in packages/db, "write"). */
function createWriters(access: ToolAccess, env: Record<string, string | undefined>, db: Db): WriterSetup {
  const parsed = writerEnvSchema.safeParse(env);
  if (!parsed.success) return { writers: {}, mode: "live", notes: parsed.error.issues.map((issue) => issue.message) };
  if (parsed.data.CONNECTORS_MODE === "fixtures") {
    return { writers: createFakeWriters(db), mode: "fixtures", notes: ["CONNECTORS_MODE=fixtures: changes go to a pretend tool in memory, and are gone when the api restarts."] };
  }

  const config = writerConfig(access);
  const writers: Writers = {};
  for (const tool of sourceSchema.options) {
    const writer = LIVE_WRITER[tool](config, db);
    if (writer) writers[tool] = writer;
  }
  return { writers, mode: "live", notes: config.notes };
}

/** The item read again after a change keeps its own fields' values (PLAN.md M35). */
const ownFields = (db: Db, source: "jira" | "azure-devops") => (project: string) => readToolFields(db, source, project);

/**
 * Each tool's writer, from its connection with a write token and its part of the mapping: the
 * api's one list of tools, and the only place a writer is made (CLAUDE.md, hard rule 2;
 * PLAN.md M40, part 3). None for a tool that isn't connected with one.
 */
const LIVE_WRITER: Record<Source, (config: WriterConfig, db: Db) => ToolWriter | undefined> = {
  jira: (config, db) => (config.jira && config.mapping?.jira ? createJiraWriter({ ...config.jira, mapping: config.mapping.jira, ownFields: ownFields(db, "jira") }) : undefined),
  "azure-devops": (config, db) =>
    config.azureDevOps && config.mapping?.azureDevOps ? createAdoWriter({ ...config.azureDevOps, mapping: config.mapping.azureDevOps, ownFields: ownFields(db, "azure-devops") }) : undefined,
  // GitHub's part of the mapping has an answer for everything left out, so a Project is changed before sluis looked in it.
  github: (config) => (config.github ? createGithubWriter({ ...config.github, mapping: config.mapping?.github ?? githubMappingSchema.parse({}) }) : undefined),
};

export interface FollowingWriters {
  /** The object the applier keeps: the tools in it change as the settings do. */
  writers: Writers;
  /** CONNECTORS_MODE=fixtures: changes go to the pretend tools. Known once `follow` has run. */
  sampleData(): boolean;
  /**
   * Builds the writers for what's connected now: at start, and after each change of the
   * connections or the mapping. One at a time, so the newest settings are the ones that stay.
   * On sample data the pretend tools are built once: they keep what was changed.
   */
  follow(): Promise<void>;
}

/**
 * The writers for whatever the settings hold (`values`: settings.jsonc's, as its store has them),
 * now and after every change. `keys` has to hold the write tokens' key: without it no write
 * token opens, and no tool can be changed.
 */
export function writersFromSettings(options: { db: Db; keys: SettingsKeys; values: () => SettingsValues; env: Record<string, string | undefined>; say?: (line: string) => void }): FollowingWriters {
  const { db, keys, env } = options;
  const say = options.say ?? ((line: string) => log.info(line));
  const writers: Writers = {};
  let sampleData = false;
  let built = false;
  let said = "";

  const build = async (): Promise<void> => {
    if (built && sampleData) return;
    const setup = createWriters(await readToolAccess(db, keys, options.values(), "write"), env, db);
    for (const tool of sourceSchema.options) {
      const writer = setup.writers[tool];
      if (writer) writers[tool] = writer;
      else delete writers[tool];
    }
    sampleData = setup.mode === "fixtures";
    built = true;
    const tools = sourceSchema.options.filter((tool) => writers[tool]).map((tool) => SOURCE_LABELS[tool]);
    const lines = [...setup.notes, `Changes go to: ${sampleData ? "a pretend tool in memory" : tools.length > 0 ? tools.join(", ") : "nowhere: no tool is connected with a write token"}.`];
    // Said at start, and again only when a change of the settings changed it.
    if (lines.join("\n") !== said) for (const line of lines) say(line);
    said = lines.join("\n");
  };

  let last: Promise<void> = Promise.resolve();
  return {
    writers,
    sampleData: () => sampleData,
    follow: () => (last = last.catch(() => undefined).then(build)),
  };
}
