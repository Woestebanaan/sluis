/**
 * What the readers and the writers are built from: the connections, a reader and a writer for
 * each (PLAN.md M40). Which tool, which projects, which token and the mapping, each connection's
 * own, all come from the Settings page (ToolAccess, read by packages/db/src/settings.ts; PLAN.md
 * milestone 24, and core's mapping.ts for the mapping). The environment only says how the process runs: live or
 * on fixtures, how long finished work is kept.
 */
import {
  ANY_TOOL,
  adoMappingSchema,
  githubConnectionSchema,
  jiraMappingSchema,
  MAPPING_PART_TOOL,
  missingMapping,
  SETTINGS_MAPPING,
  SETTINGS_CONNECTIONS,
  SOURCE_SLOT,
  type Connected,
  type ConnectionAccess,
  type ConnectionPlace,
  type Mapping,
  type MappingPart,
  type Source,
  type ToolAccess,
} from "@planner/core";
import { z } from "zod";

export { mappingSchema, type AdoMapping, type JiraMapping, type Mapping } from "@planner/core";

/** A tool's part of a connection's mapping, for one that's connected. liveConfig has already checked it's there. */
export function mappingSection<S extends MappingPart>(mapping: Mapping, section: S): NonNullable<Mapping[S]> {
  const value = mapping[section];
  if (!value) throw new Error(`${MAPPING_PART_TOOL[section]}'s fields aren't known yet. Fill them in on ${SETTINGS_MAPPING}.`);
  return value as NonNullable<Mapping[S]>;
}

/** `.env` files leave unset values as empty strings. Treat those as missing. */
const connectorsMode = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.enum(["live", "fixtures"], { error: "CONNECTORS_MODE must be live or fixtures." }).default("live"),
);

/** What a reader takes from the environment. No tool, no project, no token and no mapping: those are Settings'. */
export const readerEnvSchema = z.object({
  CONNECTORS_MODE: connectorsMode,
  /** Days a finished item keeps being synced; "all" syncs every finished item. 90 when empty. */
  SYNC_DONE_DAYS: z.preprocess(
    (value) => (value === undefined || value === "" ? "90" : value),
    z.union([z.literal("all"), z.coerce.number().int().min(0).max(36_500)], { error: "SYNC_DONE_DAYS must be a number of days, such as 90, or all." }),
  ),
});
export type ReaderEnv = z.output<typeof readerEnvSchema>;

/** Project keys go into JQL, so only what Jira allows in a key gets through. */
const JIRA_PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;

/** What the sync says when no tool is connected. Not an error: a new installation starts like this. */
const NOTHING_CONNECTED = `Nothing is connected yet, so there's nothing to read. Add ${ANY_TOOL} in ${SETTINGS_CONNECTIONS}.`;

/** A connection with the token it's read or changed with, and its own mapping. */
export type ReadyConnection<Tool extends Source = Source> = ConnectionAccess<Tool> & { token: string };

/** A connection's name, where it is and its token, as its tool's reader and writer take them: without what it's called, its mapping and what was found in it. */
export const placeOf = <Tool extends Source>({ name, title: _title, tool: _tool, mapping: _mapping, found: _found, ...place }: ReadyConnection<Tool>) => ({ connection: name, ...place }) as unknown as { connection: string; token: string } & ConnectionPlace[Tool];

export interface LiveConfig {
  /** The connections that are read: those with a read token, each with its own mapping. */
  connections: ReadyConnection[];
  /** Days a finished item keeps being synced. Undefined: all of them. */
  doneDays?: number;
  /** Why a connection isn't read, or that none is connected. The sync's run says so. */
  problems: string[];
}

/**
 * The parts of the mapping a tool can't be read without, each with a stand-in to look with while
 * it's missing: ids that are right on many sites and wrong on others, only ever used to build a
 * reader that looks for the real ones. GitHub's part has an answer for everything left out, so
 * it's never missing and needs none.
 */
const STAND_IN: { [Part in MappingPart]: (() => NonNullable<Mapping[Part]>) | undefined } = {
  jira: () => jiraMappingSchema.parse({ storyPointsField: "customfield_10016", sprintField: "customfield_10020" }),
  azureDevOps: () => adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints" }),
  github: undefined,
};

/** A connection with its token, when it has one. */
const ready = (connection: ConnectionAccess): ReadyConnection[] => (connection.token ? [{ ...connection, token: connection.token }] : []);

/** Whether a connection lacks the part of the mapping its tool can't be read without. */
const lacksItsPart = (connection: ConnectionAccess): boolean => {
  const part = SOURCE_SLOT[connection.tool];
  return STAND_IN[part] !== undefined && !connection.mapping[part];
};

/** The connections with a token whose mapping lacks the part their tool needs. One without a token is left out anyway. */
export function missingMappings(access: ToolAccess): ConnectionAccess[] {
  return access.connections.filter((connection) => connection.token && lacksItsPart(connection));
}

/**
 * What's wrong with where a connection is, as it would be used: checked when it was saved, and
 * again here, because a project's key goes into JQL or a path and a token must never travel in
 * the clear. `so` ends the sentence for whoever asks.
 */
function placeProblems(connection: Connected): string[] {
  switch (connection.tool) {
    case "jira":
      return [
        ...(connection.baseUrl.startsWith("https://") ? [] : [`${connection.title}'s address must start with https://.`]),
        ...connection.projects.filter((key) => !JIRA_PROJECT_KEY.test(key)).map((key) => `"${key}" doesn't look like a Jira project key, such as SHOP.`),
      ];
    case "azure-devops":
      return [];
    case "github":
      // A Project's owner and number go into a path on api.github.com, so only that shape gets through.
      return githubConnectionSchema.safeParse({ projects: connection.projects }).success ? [] : ["A GitHub Project is named by its owner and number, such as acme/1."];
  }
}

/** Each connection's mapping with a stand-in for the part it lacks, to look with: `findMapping`, and `pnpm sync:check`. */
export function withStandIns(access: ToolAccess): ToolAccess {
  return {
    ...access,
    connections: access.connections.map((connection) => {
      const part = SOURCE_SLOT[connection.tool];
      const standIn = STAND_IN[part];
      return connection.mapping[part] || !standIn ? connection : ({ ...connection, mapping: { ...connection.mapping, [part]: standIn() } } as ConnectionAccess);
    }),
  };
}

/**
 * What a live sync reads with: the connections, their read tokens and each one's mapping, all
 * from Settings. One without a token it can use is left out, with why in `problems`. A
 * connection that would be read and lacks its tool's part of the mapping throws: nothing would
 * be read right.
 *
 * The address and the project keys were checked when they were saved; they're checked again
 * here, because a key goes into JQL and a token must never travel in the clear.
 */
export function liveConfig(access: ToolAccess, env: ReaderEnv): LiveConfig {
  const doneDays = env.SYNC_DONE_DAYS === "all" ? {} : { doneDays: env.SYNC_DONE_DAYS };
  if (access.connections.length === 0) return { connections: [], ...doneDays, problems: [NOTHING_CONNECTED] };

  const problems = access.connections.flatMap(placeProblems).map((problem) => `${problem} Change it in ${SETTINGS_CONNECTIONS}.`);
  if (problems.length > 0) throw new Error(`The connections can't be used as they are:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);

  const missing = missingMappings(access);
  if (missing.length > 0) throw new Error(missing.map((connection) => missingMapping(connection, connection.found)).join("\n"));

  return { connections: access.connections.flatMap(ready), ...doneDays, problems: [...access.problems] };
}

/** What the api's writers take from the environment. The write tokens come from Settings, and only the api can open them. */
export const writerEnvSchema = z.object({
  CONNECTORS_MODE: connectorsMode,
});

export interface WriterConfig {
  /** The connections the api can change: those with a write token, and their tool's part of the mapping where it needs one. */
  connections: ReadyConnection[];
  /** Why a connection can't be written to, for the api's log. Not having a write token is a choice, not an error. */
  notes: string[];
}

/**
 * Which connections the api can change: those connected in Settings with a write token it can
 * open. Never throws: without a connection's write token the app still reads everything, and
 * editing its items says what's missing.
 */
export function writerConfig(access: ToolAccess): WriterConfig {
  const notes = [...access.problems];
  const connections = access.connections.flatMap(ready).filter((connection) => {
    const [wrong] = placeProblems(connection);
    if (wrong) {
      notes.push(`${wrong.slice(0, -1)}, so the api doesn't write to ${connection.title}. Change it in ${SETTINGS_CONNECTIONS}.`);
      return false;
    }
    // A tool whose part of the mapping has an answer for everything left out is never missing one (STAND_IN).
    if (lacksItsPart(connection)) {
      notes.push(`${connection.title} has a write token, but it can't be changed from here yet. ${missingMapping(connection, connection.found)}`);
      return false;
    }
    return true;
  });
  return { connections, notes };
}
