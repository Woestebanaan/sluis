/**
 * What the worker builds from the settings (PLAN.md milestones 24 and 28): the readers for the
 * connected tools, and the models' clients. Asked for when a job starts, and built again only
 * after a setting, a secret or what was found in a tool changed, so a connection or a model I
 * set is what the next job uses. The settings are handed in to read (`WorkerSettings`): the jobs
 * can't change one, and never see the settings file's store. Nothing here comes from the
 * environment but how the process runs (CONNECTORS_MODE) and the key that opens the read tokens
 * (the data folder's settings key).
 *
 * The mapping's fields are settings too (core's mapping.ts). A tool connected a moment ago has
 * none found yet, so before its first readers are built the worker looks in the tool for the
 * fields and boards it has and keeps what it found. That's the layer under the file: the first
 * field of each kind counts until I choose another, and the page offers all of them.
 */
import { createReaders, findMapping, missingParts, type FetchLike, type Readers } from "@planner/connectors";
import { SOURCE_SLOT, sourceSchema, type SettingsReader } from "@planner/core";
import { fromSettings, readModelAccess, readSettingsRevision, readToolAccess, readToolFields, saveMappingFound, type Db, type SettingsKeys } from "@planner/db";
import { modelSettingsOf, type ModelSettings } from "./models";

/** The settings as the jobs get them: to read, and to say that something was found in a tool. */
export interface WorkerSettings extends SettingsReader {
  /**
   * The jobs kept something they found in a tool (what it offers for the mapping, whose its
   * read token is): whoever holds the settings reads it again as the layer under the file, and
   * tells the page. Never a change of a setting I chose.
   */
  refound(): Promise<void>;
}

export interface LookDeps {
  /** Stands in for the network in tests. */
  fetch?: FetchLike;
  now?: () => Date;
}

/**
 * Looks in every connected tool that has a read token for what the mapping needs, and keeps what
 * was found: for the settings page to offer, and as what counts for a field I didn't choose.
 * Says whether a tool was looked in. On sample data nothing is looked for.
 */
export async function lookForMapping(db: Db, keys: SettingsKeys, settings: WorkerSettings, env: Record<string, string | undefined>, deps: LookDeps = {}): Promise<boolean> {
  const now = (deps.now ?? (() => new Date()))();
  const found = await findMapping(await readToolAccess(db, keys, settings.values(), "read"), env, { now, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  if (sourceSchema.options.every((tool) => !found[SOURCE_SLOT[tool]])) return false;
  await saveMappingFound(db, found, now);
  await settings.refound();
  return true;
}

/**
 * The readers for what's connected, with the read tokens. No connection is no reader and a line
 * in `problems`. A connected tool whose part of the mapping is missing is looked in first; when
 * that doesn't settle it, this throws, and the job that asked fails with what to fill in on the
 * page. One look per change of the settings: a tool that can't be read isn't asked at every poll.
 */
export function liveReaders(db: Db, keys: SettingsKeys, settings: WorkerSettings, env: Record<string, string | undefined>, deps: LookDeps = {}): () => Promise<Readers> {
  const stamp = async () => `${settings.revision()}/${await readSettingsRevision(db)}`;
  let lookedAt: string | undefined;
  return fromSettings(db, settings, async () => {
    let access = await readToolAccess(db, keys, settings.values(), "read");
    if (missingParts(access).length > 0 && env.CONNECTORS_MODE !== "fixtures" && lookedAt !== (await stamp())) {
      await lookForMapping(db, keys, settings, env, deps);
      // Keeping what was found is a change itself: that one needs no second look.
      lookedAt = await stamp();
      access = await readToolAccess(db, keys, settings.values(), "read");
    }
    // Each project's own fields as the catalog last kept them, so their values are read with the items (PLAN.md M35).
    return createReaders(access, env, { ...(deps.fetch ? { fetch: deps.fetch } : {}), toolFields: (source, project) => readToolFields(db, source, project) });
  });
}

export type LiveModels<Clients> = Clients & {
  settings: ModelSettings;
  /** Why a model's saved key can't be used here. */
  problems: string[];
};

/** The models the settings name, with whatever `clients` builds for them (the embeddings call, the judge). */
export function liveModels<Clients>(db: Db, keys: SettingsKeys, settings: SettingsReader, clients: (settings: ModelSettings) => Clients): () => Promise<LiveModels<Clients>> {
  return fromSettings(db, settings, async () => {
    const access = await readModelAccess(db, keys, settings.values());
    const models = modelSettingsOf(access);
    return { ...clients(models), settings: models, problems: access.problems };
  });
}
