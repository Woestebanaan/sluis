/**
 * Looks in the connected tools for what the mapping needs (core's mapping.ts): the fields that
 * hold story points, the sprint and the rank, and the boards there are to read. The worker calls
 * it for a tool that has no part of the mapping yet, and at each full sync, so the settings page
 * has something current to pick from. Only reads, with the read tokens.
 *
 * It asks through the readers' own `discover`, which `pnpm sync:check` prints: the same calls,
 * so there's one place that knows where a tool keeps these. A reader can't be built without its
 * part of the mapping, so a tool that has none yet gets a stand-in for the look (`withStandIns`
 * in config.ts); nothing is read with it but what `discover` reads.
 */
import { errorText, mappingFoundSchema, SOURCE_SLOT, type MappingFound, type Source, type ToolAccess } from "@planner/core";
import { withStandIns } from "./config";
import type { FetchLike } from "./http";
import { type Discovery } from "./reader";
import { createReaders } from "./readers";

/** A failed check as a sentence. A warning about something the sync doesn't need isn't one. */
function problemsOf(discovery: Discovery, standIn: boolean): string[] {
  return discovery.checks
    .filter((check) => !check.ok && check.needed !== false && !(standIn && check.ofMapping))
    .map((check) => `${check.label}: ${check.detail}`);
}

/**
 * What each connection with a read token offers, as of `now`, by the connection's name. One that
 * couldn't be asked comes back with why in its `problems` and nothing found. On fixtures nothing
 * is looked for: the sample data has a mapping of its own.
 */
export async function findMapping(access: ToolAccess, env: Record<string, string | undefined>, deps: { now: Date; fetch?: FetchLike }): Promise<MappingFound> {
  const at = deps.now.toISOString();
  const asked = access.connections.filter((connection) => connection.token);
  if (asked.length === 0) return {};
  // A connection that was asked, with why and nothing found: the lists are empty unless they're given.
  const nothing = (connection: { name: string; tool: Source }, problem: string): MappingFound => mappingFoundSchema.parse({ [connection.name]: { tool: connection.tool, at, problems: [problem] } });

  let built;
  try {
    built = createReaders(withStandIns(access), env, deps.fetch ? { fetch: deps.fetch } : {});
  } catch (error) {
    return Object.assign({}, ...asked.map((connection) => nothing(connection, errorText(error)))) as MappingFound;
  }
  if (built.mode === "fixtures") return {};

  const found: MappingFound = {};
  for (const reader of built.readers) {
    const connection = { name: reader.connection, tool: reader.system };
    const part = SOURCE_SLOT[reader.system];
    // Its own part of the mapping stood in for: a check of what the look is for isn't a problem then.
    const standIn = !asked.find((one) => one.name === reader.connection)?.mapping[part];
    let discovery: Discovery;
    try {
      // Not each project's own fields: the mapping doesn't use them, and the full sync reads them.
      discovery = await reader.discover({ mappingOnly: true });
    } catch (error) {
      Object.assign(found, nothing(connection, errorText(error)));
      continue;
    }
    const offered = discovery.found[part];
    if (offered) Object.assign(found, mappingFoundSchema.parse({ [reader.connection]: { tool: reader.system, at, problems: problemsOf(discovery, standIn), ...offered } }));
  }
  return found;
}
