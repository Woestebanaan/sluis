/**
 * Builds the writers for the connections on the settings page, one for each (PLAN.md M40), with
 * the write tokens only the api can open (PLAN.md milestone 24), and keeps them in step with that page
 * (writersFromSettings). This and the rest of apply/ are the only code allowed to import a
 * writer (CLAUDE.md, hard rule 2; .dependency-cruiser.cjs). The api's own process and the
 * desktop app (milestone 26) both get their writers here, so there's one way a writer is made.
 *
 * With CONNECTORS_MODE=fixtures, changes go to a pretend tool in memory instead.
 */
import { mappingSection, placeOf, writerConfig, writerEnvSchema, type ReadyConnection, type ToolWriter, type WriterConfig } from "@planner/connectors";
import { githubMappingSchema, NO_MAPPING, sourceSchema, type SettingsValues, type ToolAccess } from "@planner/core";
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
  /** Why a connection can't be written to. Logged at startup. */
  notes: string[];
  /** The connections changes go to, each by what it's called. None on fixtures: those go to the pretend tools. */
  to: string[];
}

/** `access` is the connections with their write tokens (readToolAccess in packages/db, "write"). */
function createWriters(access: ToolAccess, env: Record<string, string | undefined>, db: Db): WriterSetup {
  const parsed = writerEnvSchema.safeParse(env);
  if (!parsed.success) return { writers: {}, mode: "live", notes: parsed.error.issues.map((issue) => issue.message), to: [] };
  if (parsed.data.CONNECTORS_MODE === "fixtures") {
    return { writers: createFakeWriters(db), mode: "fixtures", notes: ["CONNECTORS_MODE=fixtures: changes go to a pretend tool in memory, and are gone when the api restarts."], to: [] };
  }

  const config = writerConfig(access);
  const writers: Writers = {};
  // One writer for each connection. The applier takes a tool's, since an item doesn't say its connection yet and sluis reads one of a
  // tool (PLAN.md M40, the database step): the first stays, should the settings ever hand in two.
  const to: string[] = [];
  for (const connection of config.connections) {
    if (writers[connection.tool]) continue;
    writers[connection.tool] = liveWriter(connection, config, db);
    to.push(connection.title);
  }
  return { writers, mode: "live", notes: config.notes, to };
}

/** The item read again after a change keeps its own fields' values (PLAN.md M35). */
const ownFields = (db: Db, source: "jira" | "azure-devops") => (project: string) => readToolFields(db, source, project);

/**
 * A connection's writer, from where it is, its write token and its tool's part of the mapping:
 * one for each connection, and the only place a writer is made (CLAUDE.md, hard rule 2;
 * PLAN.md M40). `config` holds only connections that can be written to.
 */
function liveWriter(connection: ReadyConnection, config: WriterConfig, db: Db): ToolWriter {
  switch (connection.tool) {
    case "jira":
      return createJiraWriter({ ...placeOf(connection), mapping: mappingSection(config.mapping ?? NO_MAPPING, "jira"), ownFields: ownFields(db, "jira") });
    case "azure-devops": {
      const { token, ...place } = placeOf(connection);
      return createAdoWriter({ ...place, pat: token, mapping: mappingSection(config.mapping ?? NO_MAPPING, "azureDevOps"), ownFields: ownFields(db, "azure-devops") });
    }
    case "github":
      // GitHub's part of the mapping has an answer for everything left out, so a Project is changed before sluis looked in it.
      return createGithubWriter({ ...placeOf(connection), mapping: config.mapping?.github ?? githubMappingSchema.parse({}) });
  }
}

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
    const lines = [...setup.notes, `Changes go to: ${sampleData ? "a pretend tool in memory" : setup.to.length > 0 ? setup.to.join(", ") : "nowhere: no tool is connected with a write token"}.`];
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
