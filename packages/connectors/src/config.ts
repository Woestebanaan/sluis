/**
 * What the readers and the writers are built from: the connections, a reader and a writer for
 * each (PLAN.md M40). Which tool, which projects, which token and the mapping all come from the
 * Settings page (ToolAccess, read by packages/db/src/settings.ts; PLAN.md milestone 24, and
 * core's mapping.ts for the mapping). The environment only says how the process runs: live or
 * on fixtures, how long finished work is kept.
 */
import {
  ANY_TOOL,
  adoMappingSchema,
  githubConnectionSchema,
  jiraMappingSchema,
  mappingSchema,
  missingMapping,
  NO_MAPPING,
  SETTINGS_CONNECTIONS,
  SOURCE_SLOT,
  sourceSchema,
  type Connected,
  type ConnectionAccess,
  type Mapping,
  type MappingPart,
  type Source,
  type ToolAccess,
} from "@planner/core";
import { z } from "zod";

export { mappingSchema, type AdoMapping, type JiraMapping, type Mapping } from "@planner/core";

/** A tool's part of the mapping, for a tool that's connected. liveConfig has already checked it's there. */
export function mappingSection<S extends MappingPart>(mapping: Mapping, section: S): NonNullable<Mapping[S]> {
  const value = mapping[section];
  if (!value) throw new Error(missingMapping(section, undefined));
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

/** A connection with the token it's read or changed with. */
export type ReadyConnection<Tool extends Source = Source> = Connected<Tool> & { token: string };

/** A connection's name, where it is and its token, as its tool's reader and writer take them: without what it's called. */
export const placeOf = <Tool extends Source>({ name, title: _title, tool: _tool, ...place }: ReadyConnection<Tool>) => ({ connection: name, ...place });

export interface LiveConfig {
  /** The connections that are read: those with a read token. */
  connections: ReadyConnection[];
  mapping: Mapping;
  /** Days a finished item keeps being synced. Undefined: all of them. */
  doneDays?: number;
  /** Why a connection isn't read, or that none is connected. The sync's run says so. */
  problems: string[];
}

const PARTS: readonly MappingPart[] = sourceSchema.options.map((tool) => SOURCE_SLOT[tool]);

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

/** The parts of the mapping that tools with a token need and don't have. A tool without a token is left out anyway. */
export function missingParts(access: ToolAccess): MappingPart[] {
  const mapping = access.mapping ?? NO_MAPPING;
  const withToken = new Set(access.connections.flatMap(ready).map((connection) => SOURCE_SLOT[connection.tool]));
  return PARTS.filter((part) => STAND_IN[part] && withToken.has(part) && !mapping[part]);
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

/** The mapping with a stand-in for each part it lacks, to look with: `findMapping`, and `pnpm sync:check`. */
export function withStandIns(mapping: Mapping): Mapping {
  const standIns = PARTS.flatMap((part) => {
    const standIn = STAND_IN[part];
    return mapping[part] || !standIn ? [] : [[part, standIn()]];
  });
  return { ...mapping, ...Object.fromEntries(standIns) };
}

/**
 * What a live sync reads with: the connections, their read tokens and the mapping, all from
 * Settings. A tool without a token it can use is left out, with why in `problems`. A mapping
 * that lacks the part of a tool that would be read throws: nothing would be read right.
 *
 * The address and the project keys were checked when they were saved; they're checked again
 * here, because a key goes into JQL and a token must never travel in the clear.
 */
export function liveConfig(access: ToolAccess, env: ReaderEnv): LiveConfig {
  const doneDays = env.SYNC_DONE_DAYS === "all" ? {} : { doneDays: env.SYNC_DONE_DAYS };
  if (access.connections.length === 0) return { connections: [], mapping: mappingSchema.parse({}), ...doneDays, problems: [NOTHING_CONNECTED] };

  const problems = access.connections.flatMap(placeProblems).map((problem) => `${problem} Change it in ${SETTINGS_CONNECTIONS}.`);
  if (problems.length > 0) throw new Error(`The connections can't be used as they are:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);

  const mapping = access.mapping ?? NO_MAPPING;
  const missing = missingParts(access);
  if (missing.length > 0) throw new Error(missing.map((part) => missingMapping(part, access.mappingFound)).join("\n"));

  return { connections: access.connections.flatMap(ready), mapping, ...doneDays, problems: [...access.problems] };
}

/** What the api's writers take from the environment. The write tokens come from Settings, and only the api can open them. */
export const writerEnvSchema = z.object({
  CONNECTORS_MODE: connectorsMode,
});

export interface WriterConfig {
  /** The connections the api can change: those with a write token, and their tool's part of the mapping where it needs one. */
  connections: ReadyConnection[];
  mapping?: Mapping;
  /** Why a connection can't be written to, for the api's log. Not having a write token is a choice, not an error. */
  notes: string[];
}

/**
 * Which tools the api can change: those connected in Settings with a write token it can open.
 * Never throws: without a tool's write token the app still reads everything, and editing that
 * tool's items says what's missing.
 */
export function writerConfig(access: ToolAccess): WriterConfig {
  const notes = [...access.problems];
  const withToken = access.connections.flatMap(ready);
  const mapping = withToken.length > 0 ? (access.mapping ?? NO_MAPPING) : undefined;
  const connections = withToken.filter((connection) => {
    const [wrong] = placeProblems(connection);
    if (wrong) {
      notes.push(`${wrong.slice(0, -1)}, so the api doesn't write to ${connection.title}. Change it in ${SETTINGS_CONNECTIONS}.`);
      return false;
    }
    // A tool whose part of the mapping has an answer for everything left out is never missing one (STAND_IN).
    const part = SOURCE_SLOT[connection.tool];
    if (STAND_IN[part] && !mapping?.[part]) {
      notes.push(`${connection.title} has a write token, but it can't be changed from here yet. ${missingMapping(part, access.mappingFound)}`);
      return false;
    }
    return true;
  });
  return { connections, ...(mapping ? { mapping } : {}), notes };
}
