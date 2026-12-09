/**
 * What the worker builds from Settings (PLAN.md milestone 24): the readers for the connected
 * tools, and the models' clients. Asked for when a job starts, and built again only after the
 * settings changed, so a connection or a model I save on the page is what the next job uses.
 * Nothing here comes from the environment but how the process runs (CONNECTORS_MODE) and the
 * key that opens the read tokens (the data folder's settings key).
 *
 * The mapping is the settings page's too (core's mapping.ts). A tool connected a moment ago has
 * no part of it yet, so before its first readers are built the worker looks in the tool for the
 * fields and boards it has, keeps what it found for the page to offer, and fills that part in.
 */
import { createReaders, findMapping, missingParts, type FetchLike, type Readers } from "@planner/connectors";
import type { MappingPart } from "@planner/core";
import { fromSettings, notifyEvent, readModelAccess, readSettingsRevision, readToolAccess, saveMappingFound, type Db, type SettingsKeys } from "@planner/db";
import { modelSettingsOf, type ModelSettings } from "./models";

export interface LookDeps {
  /** Stands in for the network in tests. */
  fetch?: FetchLike;
  now?: () => Date;
}

/**
 * Looks in every connected tool that has a read token for what the mapping needs, keeps what was
 * found for the settings page, and fills in the parts of the mapping that are still missing.
 * Returns those parts. The page and the api's writers are told when there's something new.
 * On sample data nothing is looked for.
 */
export async function lookForMapping(db: Db, keys: SettingsKeys, env: Record<string, string | undefined>, deps: LookDeps = {}): Promise<MappingPart[]> {
  const now = (deps.now ?? (() => new Date()))();
  const found = await findMapping(await readToolAccess(db, keys, "read"), env, { now, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  if (!found.jira && !found.azureDevOps) return [];
  const filled = await saveMappingFound(db, found, now);
  await notifyEvent(db, { type: "settings.changed" }).catch(() => undefined);
  return filled;
}

/**
 * The readers for what's connected, with the read tokens. No connection is no reader and a line
 * in `problems`. A connected tool whose part of the mapping is missing is looked in first; when
 * that doesn't settle it, this throws, and the job that asked fails with what to fill in on the
 * page. One look per change of the settings: a tool that can't be read isn't asked at every poll.
 */
export function liveReaders(db: Db, keys: SettingsKeys, env: Record<string, string | undefined>, deps: LookDeps = {}): () => Promise<Readers> {
  let lookedAt: number | undefined;
  return fromSettings(db, async () => {
    let access = await readToolAccess(db, keys, "read");
    const revision = await readSettingsRevision(db);
    if (missingParts(access).length > 0 && env.CONNECTORS_MODE !== "fixtures" && lookedAt !== revision) {
      const filled = await lookForMapping(db, keys, env, deps);
      // Filling a part in is a change of the settings itself: that one needs no second look.
      lookedAt = filled.length > 0 ? await readSettingsRevision(db) : revision;
      access = await readToolAccess(db, keys, "read");
    }
    return createReaders(access, env, deps.fetch ? { fetch: deps.fetch } : {});
  });
}

export type LiveModels<Clients> = Clients & {
  settings: ModelSettings;
  /** Why a model's saved key can't be used here. */
  problems: string[];
};

/** The models Settings names, with whatever `clients` builds for them (the embeddings call, the judge). */
export function liveModels<Clients>(db: Db, keys: SettingsKeys, clients: (settings: ModelSettings) => Clients): () => Promise<LiveModels<Clients>> {
  return fromSettings(db, async () => {
    const access = await readModelAccess(db, keys);
    const settings = modelSettingsOf(access);
    return { ...clients(settings), settings, problems: access.problems };
  });
}
