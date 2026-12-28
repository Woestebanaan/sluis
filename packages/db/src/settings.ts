/**
 * What the database keeps for the settings, now that the settings themselves are lines of
 * settings.jsonc (PLAN.md milestone 28; packages/settings reads the file, and whoever calls here
 * hands in its values). Three things stay in the database:
 *
 * - The secrets (app_secrets): every token and key, sealed (secrets.ts), under the name a
 *   setting names it by, with the day it runs out. This file is the only one that reads or
 *   writes that table, and nothing here returns a token except readToolAccess, readModelAccess
 *   and readAgentModel, which the services call for their own use, and readTerminalSecrets,
 *   which the start of a terminal calls for the secrets I added to it (hard rules 1 and 9). A
 *   secret is opened only with the key of the use the setting needs, so a write token is never
 *   taken from a secret the jobs can open (CLAUDE.md, hard rule 2).
 * - What sluis found by itself (app_settings): what each tool offers for the mapping
 *   ("mapping-found"), whom each read token belongs to ("me-found") and the effort levels a
 *   model server named ("model-efforts"). The first two are the layer under the file
 *   (readFoundSettings): they count for a setting until I choose otherwise.
 * - Which restricted settings I said yes to in the app's window ("settings-confirmed"), so a
 *   line changed in the file from outside isn't used before I say so (confirmedSettings).
 *
 * Every change of a secret or of what was found adds one to "settings-revision". Together with
 * the file's own count (fromSettings), that tells a running process cheaply whether what it
 * built from the settings (readers, writers, model clients) is still right.
 */
import {
  type AgentModel,
  aiSettingsOf,
  type FoundInTools,
  foundSettings,
  hasTokenSetting,
  keyOfUse,
  type MappingFound,
  mappingFoundSchema,
  mappingOf,
  modelContextsFoundSchema,
  type ModelAccess,
  type ModelEffortsFound,
  modelEffortsFoundSchema,
  modelKeySecretOf,
  type NamedSecret,
  type SavedSecret,
  type SecretUse,
  type SettingId,
  SETTINGS_SECRETS,
  type SettingsReader,
  type SettingsValues,
  tokenSecretOf,
  type ToolAccess,
  type Connected,
  connectedOf,
  type ConnectionAccess,
  foundIn,
  unfinishedConnections,
  useOfKey,
} from "@planner/core";
import { count, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./client";
import { appSecrets, appSettings, people, workItems } from "./schema";
import { openSecret, sealSecret, type SettingsKeys } from "./secrets";

const ME_FOUND = "me-found";
const MAPPING_FOUND = "mapping-found";
const MODEL_EFFORTS = "model-efforts";
const MODEL_CONTEXTS = "model-contexts";
const CONFIRMED = "settings-confirmed";
const REVISION = "settings-revision";

/** A change Settings refuses, with what's wrong and what to do. The api answers 409 with its message. */
export class SettingsError extends Error {}

async function stored(db: Db, keys: string[]): Promise<Map<string, unknown>> {
  const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings).where(inArray(appSettings.key, keys));
  return new Map(rows.map((row) => [row.key, row.value]));
}

async function put(db: Db, key: string, value: unknown, now: Date): Promise<void> {
  await db.insert(appSettings).values({ key, value, updatedAt: now }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
}

/** How often a secret, or what sluis found in a tool, changed. 0 on a database nobody set up. */
export async function readSettingsRevision(db: Db): Promise<number> {
  const value = (await stored(db, [REVISION])).get(REVISION);
  return typeof value === "number" && Number.isInteger(value) ? value : 0;
}

const changed = async (tx: Db, now: Date) => put(tx, REVISION, (await readSettingsRevision(tx)) + 1, now);

/**
 * Something a process builds from the settings (readers, writers, model clients): built on first
 * use, and again only after a setting, a secret or what was found changed, so a change takes
 * effect without a restart. One small read per call. A build that throws isn't kept: the next
 * call tries again.
 */
export function fromSettings<T>(db: Db, settings: SettingsReader, build: () => Promise<T>): () => Promise<T> {
  let built: { revision: string; value: T } | undefined;
  return async () => {
    const revision = `${settings.revision()}/${await readSettingsRevision(db)}`;
    if (!built || built.revision !== revision) built = { revision, value: await build() };
    return built.value;
  };
}

// ---------------------------------------------------------------------------
// What sluis found by itself
// ---------------------------------------------------------------------------

/** Whom each connection's read token belongs to, by the connection's name: null when its tool didn't say. */
const meFoundSchema = z.record(z.string(), z.string().min(1).nullable());

/** What the worker found in each connection the last time it looked, by the connection's name. */
export async function readMappingFound(db: Db): Promise<MappingFound> {
  const parsed = mappingFoundSchema.safeParse((await stored(db, [MAPPING_FOUND])).get(MAPPING_FOUND));
  return parsed.success ? parsed.data : {};
}

/** Everything sluis found by itself: what each connection's tool offers, and whom each read token belongs to. */
export async function readFound(db: Db): Promise<FoundInTools> {
  const values = await stored(db, [MAPPING_FOUND, ME_FOUND]);
  const mapping = mappingFoundSchema.safeParse(values.get(MAPPING_FOUND));
  const me = meFoundSchema.safeParse(values.get(ME_FOUND));
  return { mapping: mapping.success ? mapping.data : {}, me: me.success ? me.data : {} };
}

/** What was found, as the layer under settings.jsonc: by setting id (core's foundSettings). */
export async function readFoundSettings(db: Db): Promise<Partial<Record<SettingId, unknown>>> {
  return foundSettings(await readFound(db));
}

/** Keeps what the worker found in the connections it looked in. Another connection's stays. */
export async function saveMappingFound(db: Db, found: MappingFound, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await put(tx, MAPPING_FOUND, { ...(await readMappingFound(tx)), ...found }, now);
    await changed(tx, now);
  });
}

/** Whom a connection's tool says its read token belongs to: null when it didn't say. */
export async function saveDetectedMe(db: Db, connection: string, personId: string | null, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await put(tx, ME_FOUND, { ...(await readFound(tx)).me, [connection]: personId }, now);
    await changed(tx, now);
  });
}

/**
 * Forgets what was found in a connection: its fields and boards, and whose its read token is.
 * For one whose address or organization changed, since another site has other field ids and
 * other people; the worker looks again before its next read.
 */
export async function forgetFound(db: Db, connection: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const found = await readFound(tx);
    const { [connection]: _mapping, ...mapping } = found.mapping;
    const { [connection]: _me, ...me } = found.me;
    await put(tx, MAPPING_FOUND, mapping, now);
    await put(tx, ME_FOUND, me, now);
    await changed(tx, now);
  });
}

/** Whether the sync has seen this person, or was told about them by a tool as its token's owner. */
export async function isKnownPerson(db: Db, id: string): Promise<boolean> {
  const rows = await db.select({ id: people.id }).from(people).where(eq(people.id, id)).limit(1);
  return rows.length > 0;
}

/** How many work items read from a connection are stored, by its name: what another site's items would take the place of. */
export async function storedItemsOf(db: Db, connection: string): Promise<number> {
  const [row] = await db.select({ items: count() }).from(workItems).where(eq(workItems.connection, connection));
  return row?.items ?? 0;
}

// ---------------------------------------------------------------------------
// What I said yes to
// ---------------------------------------------------------------------------

/**
 * Where the settings store keeps which restricted settings I said yes to in the app's window
 * (packages/settings; core's settings-layers.ts): here and not in the data folder's files, so a
 * settings.jsonc copied in from somewhere brings no yes along.
 */
export function confirmedSettings(db: Db, now: () => Date = () => new Date()): { read(): Promise<Record<string, unknown>>; write(values: Readonly<Record<string, unknown>>): Promise<void> } {
  return {
    read: async () => {
      const parsed = z.record(z.string(), z.unknown()).safeParse((await stored(db, [CONFIRMED])).get(CONFIRMED));
      return parsed.success ? parsed.data : {};
    },
    write: (values) => put(db, CONFIRMED, values, now()),
  };
}

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

type Opened = { value: string } | { problem: string } | undefined;

/** Each secret opened for the use its setting needs, by that setting; undefined for one that isn't saved; a problem for one this process can't open. */
async function openSecrets(db: Db, keys: SettingsKeys, named: readonly (NamedSecret & { what: string })[]): Promise<Map<SettingId, Opened>> {
  const opened = new Map<SettingId, Opened>();
  if (named.length === 0) return opened;
  const rows = await db.select().from(appSecrets).where(inArray(appSecrets.name, named.map(({ name }) => name)));
  for (const { id, name, use, what } of named) {
    const row = rows.find((candidate) => candidate.name === name);
    if (!row) continue;
    const keyName = keyOfUse(use);
    // Saved for the other use: a token to change with is taken only from a secret sealed with
    // the key the jobs don't have, and one to read with only from the other.
    if (row.key !== keyName) {
      const [needed, saved] = keyName === "write" ? ["changing", "reading"] : ["reading", "changing"];
      opened.set(id, { problem: `${what} is the secret ${name}, which is saved for ${saved}, and it's needed for ${needed}. Save it again in ${SETTINGS_SECRETS}, for ${needed}.` });
      continue;
    }
    const key = keys[keyName];
    if (!key) {
      opened.set(id, { problem: `${what} is saved, but this part of sluis has no key to open it.` });
      continue;
    }
    const value = openSecret(key, name, row);
    opened.set(id, value === undefined ? { problem: `${what} (the secret ${name}) was sealed with another key than this data folder's, so it can't be opened. Save it again in ${SETTINGS_SECRETS}.` } : { value });
  }
  return opened;
}

/** Every saved secret: its name, what it's for, when it was saved and the day it runs out. Never its value. */
export async function listSecrets(db: Db): Promise<SavedSecret[]> {
  const rows = await db.select({ name: appSecrets.name, key: appSecrets.key, updatedAt: appSecrets.updatedAt, expiresAt: appSecrets.expiresAt }).from(appSecrets).orderBy(appSecrets.name);
  return rows.map((row) => ({ name: row.name, use: useOfKey(row.key), savedAt: row.updatedAt.toISOString(), expiresAt: row.expiresAt }));
}

/**
 * Saves a secret under its name, sealed with the key its use has: one for changing with the key
 * the jobs are never handed. One that's there under the name is replaced, whatever it was for,
 * and so is the day it runs out: a new token has a new day.
 */
export async function saveNamedSecret(db: Db, keys: SettingsKeys, input: { name: string; use: SecretUse; value: string; expiresAt?: string | null }, now: Date): Promise<void> {
  const keyName = keyOfUse(input.use);
  const key = keys[keyName];
  if (!key) {
    throw new SettingsError(`The secret ${input.name} can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.`);
  }
  const row = { key: keyName, ...sealSecret(key, input.name, input.value), expiresAt: input.expiresAt ?? null, updatedAt: now };
  await db.transaction(async (tx) => {
    await tx.insert(appSecrets).values({ name: input.name, ...row }).onConflictDoUpdate({ target: appSecrets.name, set: row });
    await changed(tx, now);
  });
}

/** Changes only the day a saved secret runs out. Says whether there was such a secret. Nothing is built from the day, so nothing else is told. */
export async function saveSecretDay(db: Db, name: string, expiresAt: string | null): Promise<boolean> {
  const rows = await db.update(appSecrets).set({ expiresAt }).where(eq(appSecrets.name, name)).returning({ name: appSecrets.name });
  return rows.length > 0;
}

/** Takes a secret away. Says whether there was one. */
export async function removeNamedSecret(db: Db, name: string, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx.delete(appSecrets).where(eq(appSecrets.name, name)).returning({ name: appSecrets.name });
    if (rows.length === 0) return false;
    await changed(tx, now);
    return true;
  });
}

// ---------------------------------------------------------------------------
// For the services
// ---------------------------------------------------------------------------

/**
 * The connections that are read, with the read tokens (the worker's sync) or the write tokens
 * (the api's apply routes), each taken from the secret its own setting names. A connection
 * without that token still comes back, without one, and `problems` says why, by what the
 * connection is called.
 */
export async function readToolAccess(db: Db, keys: SettingsKeys, values: SettingsValues, kind: SecretUse): Promise<ToolAccess> {
  const connected = connectedOf(values);
  const named = connected.flatMap((one) => {
    const secret = tokenSecretOf(values, one, kind);
    return secret ? [{ ...secret, connection: one.name, what: `${one.title}'s ${kind} token` }] : [];
  });
  const opened = await openSecrets(db, keys, named);
  const found = await readMappingFound(db);
  const problems: string[] = unfinishedConnections(values);
  const token = (one: Connected): { token?: string } => {
    // A tool with no setting for this kind of token has none, and that's no problem to report: its items are read-only until its writer is built.
    if (!hasTokenSetting(one.tool, kind)) return {};
    const secret = named.find((other) => other.connection === one.name);
    const result = secret ? opened.get(secret.id) : undefined;
    if (result && "value" in result) return { token: result.value };
    const where = `${SETTINGS_SECRETS}${secret ? `, as ${secret.name}` : ""}`;
    if (result) problems.push(result.problem);
    else if (kind === "read") problems.push(`${one.title} has no read token, so nothing can be read from it. Save one in ${where}.`);
    else problems.push(`${one.title} has no write token, so its items are read-only here. Save one in ${where}, for changing, to change them from the app.`);
    return {};
  };
  return {
    connections: connected.map((one) => {
      const looked = foundIn(found, one.name, one.tool);
      // Each connection's own mapping, and what sluis found in it (PLAN.md M40).
      return { ...one, ...token(one), mapping: mappingOf(values, one), ...(looked ? { found: looked } : {}) } as ConnectionAccess;
    }),
    problems,
  };
}

/**
 * The secrets I added to a terminal (PLAN.md M31; CLAUDE.md, hard rules 1, 7 and 9), each by
 * the name it has under Secrets, opened with the key of the use it was saved for: one saved for
 * changing only where the key for those is, which is the app's own window's side and never the
 * jobs'. For the start of a terminal alone, which sends them to the cluster and keeps none. A
 * name that can't be opened is a problem in words, and no value comes back for it; `orElse` is
 * what to do besides saving it.
 */
export async function readTerminalSecrets(db: Db, keys: SettingsKeys, names: readonly string[], orElse = "leave it out of this start"): Promise<{ values: Map<string, string>; problems: string[] }> {
  const values = new Map<string, string>();
  const problems: string[] = [];
  const wanted = [...new Set(names)];
  if (wanted.length === 0) return { values, problems };
  const rows = await db.select().from(appSecrets).where(inArray(appSecrets.name, wanted));
  for (const name of wanted) {
    const row = rows.find((candidate) => candidate.name === name);
    if (!row) {
      problems.push(`No secret is saved as ${name}. Save it in ${SETTINGS_SECRETS}, or ${orElse}.`);
      continue;
    }
    const key = row.key === "write" ? keys.write : row.key === "settings" ? keys.settings : undefined;
    if (!key) {
      problems.push(`The secret ${name} is saved, but this part of sluis has no key to open it.`);
      continue;
    }
    const value = openSecret(key, name, row);
    if (value === undefined) problems.push(`The secret ${name} was sealed with another key than this data folder's, so it can't be opened. Save it again in ${SETTINGS_SECRETS}.`);
    else values.set(name, value);
  }
  return { values, problems };
}

/**
 * The secrets an MCP server I added names (PLAN.md M32; CLAUDE.md, hard rule 7), each by its
 * name under Secrets, for the agents' side alone: only one saved for reading is opened, with the
 * key for those, so the agent's port can't open one saved for changing (hard rule 2). They go
 * into that server's environment, headers or address, and nowhere else. A name that can't be
 * opened is a problem in words, and no value comes back for it.
 */
export async function readMcpServerSecrets(db: Db, keys: Pick<SettingsKeys, "settings">, names: readonly string[]): Promise<{ values: Map<string, string>; problems: string[] }> {
  const values = new Map<string, string>();
  const problems: string[] = [];
  const wanted = [...new Set(names)];
  if (wanted.length === 0) return { values, problems };
  const rows = await db.select().from(appSecrets).where(inArray(appSecrets.name, wanted));
  for (const name of wanted) {
    const row = rows.find((candidate) => candidate.name === name);
    if (!row) problems.push(`No secret is saved as ${name}. Save it in ${SETTINGS_SECRETS}, for reading.`);
    else if (row.key !== "settings") problems.push(`The secret ${name} is saved for changing, and an MCP server gets only one saved for reading. Save it again in ${SETTINGS_SECRETS}, for reading.`);
    else if (!keys.settings) problems.push(`The secret ${name} is saved, but this part of sluis has no key to open it.`);
    else {
      const value = openSecret(keys.settings, name, row);
      if (value === undefined) problems.push(`The secret ${name} was sealed with another key than this data folder's, so it can't be opened. Save it again in ${SETTINGS_SECRETS}.`);
      else values.set(name, value);
    }
  }
  return { values, problems };
}

/** The model servers' keys, each from the secret its setting names. */
async function modelKeys(db: Db, keys: SettingsKeys, values: SettingsValues, models: readonly ("chat" | "embeddings")[]): Promise<Record<"chat" | "embeddings", Opened>> {
  const named = models.flatMap((model) => {
    const secret = modelKeySecretOf(values, model);
    return secret ? [{ ...secret, model, what: model === "chat" ? "The chat model's key" : "The embeddings model's key" }] : [];
  });
  const opened = await openSecrets(db, keys, named);
  const of = (model: "chat" | "embeddings") => {
    const secret = named.find((one) => one.model === model);
    return secret ? opened.get(secret.id) : undefined;
  };
  return { chat: of("chat"), embeddings: of("embeddings") };
}

/**
 * The models with each one's key, for the worker's embeddings and duplicate judge, and for the
 * settings page asking a server with a saved key. An embeddings model is here without a chat
 * model too, and the worker uses it: each model counts once it's set.
 */
export async function readModelAccess(db: Db, keys: SettingsKeys, values: SettingsValues): Promise<ModelAccess> {
  const ai = aiSettingsOf(values);
  const { chat, embeddings } = await modelKeys(db, keys, values, [...(ai.chat ? ["chat" as const] : []), ...(ai.embeddings ? ["embeddings" as const] : [])]);
  return {
    ...ai,
    ...(chat && "value" in chat ? { chatKey: chat.value } : {}),
    ...(embeddings && "value" in embeddings ? { embeddingsKey: embeddings.value } : {}),
    problems: [chat, embeddings].flatMap((key) => (key && "problem" in key ? [key.problem] : [])),
  };
}

/**
 * A model server's saved key, for the settings page asking that server what it has: the key of
 * the secret the model's setting names, when `baseUrl` is the address the settings have for
 * that model, and none for any other address. The model's name needn't be set yet: the
 * server's own list is what the name is picked from, and a server that wants a key gives no
 * list without it. (`readModelAccess` has a key only for a model with its name, which is what
 * the jobs use; asked through that, the page never got the list to pick a name from.)
 */
export async function readModelKeyFor(db: Db, keys: SettingsKeys, values: SettingsValues, model: "chat" | "embeddings", baseUrl: string): Promise<string | undefined> {
  const address = values[model === "chat" ? "ai.chat.address" : "ai.duplicates.embeddingsAddress"];
  if (!address || address !== baseUrl) return undefined;
  const key = (await modelKeys(db, keys, values, [model]))[model];
  return key && "value" in key ? key.value : undefined;
}

/** The chat model for the agent, which has no database and no settings file: the api's internal port hands it this. None while none is set, which is AI off. */
export async function readAgentModel(db: Db, keys: SettingsKeys, values: SettingsValues): Promise<AgentModel> {
  const ai = aiSettingsOf(values);
  const { chat } = ai;
  if (!chat) return { chat: null };
  const key = (await modelKeys(db, keys, values, ["chat"])).chat;
  return {
    chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: chat.reasoningEffort, compaction: values["ai.chat.compaction"], ...(key && "value" in key ? { apiKey: key.value } : {}) },
  };
}

// ---------------------------------------------------------------------------
// What a model server said
// ---------------------------------------------------------------------------

/** How many models' levels and contexts are kept. More than I'll ever try; the oldest go first. */
const MOST_MODELS = 20;
const newest = <Said extends { at: string }>(found: Record<string, Said>): Record<string, Said> =>
  Object.fromEntries(
    Object.entries(found)
      .sort(([, a], [, b]) => b.at.localeCompare(a.at))
      .slice(0, MOST_MODELS),
  );
const modelKey = (baseUrl: string, model: string) => `${baseUrl} ${model}`;

async function modelEffortsFound(db: Db): Promise<ModelEffortsFound> {
  const parsed = modelEffortsFoundSchema.safeParse((await stored(db, [MODEL_EFFORTS])).get(MODEL_EFFORTS));
  return parsed.success ? parsed.data : {};
}

/** The effort levels the server at `baseUrl` named for `model` the last time it said. Undefined: it never did. */
export async function readModelEfforts(db: Db, baseUrl: string, model: string): Promise<string[] | undefined> {
  const found = await modelEffortsFound(db);
  const key = modelKey(baseUrl, model);
  return Object.hasOwn(found, key) ? found[key]?.efforts : undefined;
}

/**
 * Keeps the levels a server named for a model, for the settings page to offer while the server
 * can't say (it tells only while the model is loaded). Nothing is built from these, so the
 * readers and the jobs aren't told.
 */
export async function saveModelEfforts(db: Db, baseUrl: string, model: string, efforts: string[], now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const found = await modelEffortsFound(tx);
    const key = modelKey(baseUrl, model);
    const before = Object.hasOwn(found, key) ? found[key] : undefined;
    if (before && JSON.stringify(before.efforts) === JSON.stringify(efforts)) return;
    await put(tx, MODEL_EFFORTS, newest({ ...found, [key]: { efforts, at: now.toISOString() } }), now);
  });
}

async function modelContextsFound(db: Db) {
  const parsed = modelContextsFoundSchema.safeParse((await stored(db, [MODEL_CONTEXTS])).get(MODEL_CONTEXTS));
  return parsed.success ? parsed.data : {};
}

/** The context in tokens the server at `baseUrl` said `model` has, the last time it said. Undefined: it never did. */
export async function readModelContext(db: Db, baseUrl: string, model: string): Promise<number | undefined> {
  const found = await modelContextsFound(db);
  const key = modelKey(baseUrl, model);
  return Object.hasOwn(found, key) ? found[key]?.context : undefined;
}

/** Keeps the context a server said a model has, for while it can't say: llama.cpp's tells only while the model is loaded. */
export async function saveModelContext(db: Db, baseUrl: string, model: string, context: number, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const found = await modelContextsFound(tx);
    const key = modelKey(baseUrl, model);
    if (Object.hasOwn(found, key) && found[key]?.context === context) return;
    await put(tx, MODEL_CONTEXTS, newest({ ...found, [key]: { context, at: now.toISOString() } }), now);
  });
}

/** Forgets every level and context a server named. */
export async function forgetModelEfforts(db: Db, now: Date): Promise<void> {
  await put(db, MODEL_EFFORTS, {}, now);
  await put(db, MODEL_CONTEXTS, {}, now);
}

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

/**
 * Reset's part of what the database keeps for the settings (core's reset.ts, PLAN.md M26 and
 * M37). With the secrets, every secret, so new keys can be made: none is left that the old ones
 * sealed. With settings.jsonc, the layer under it and what goes with its lines: what was found in
 * the tools and whose the read tokens are, the effort levels servers named, and my yes to its
 * restricted lines, so a line the file still holds waits to be asked about, and isn't used. The
 * file itself is the desktop app's to put aside (apps/desktop/src/desktop.ts). The revision
 * counts on, never back, so whatever was built from the settings is built again.
 */
export async function forgetSettings(tx: Db, what: { secrets: boolean; settings: boolean }, now: Date): Promise<void> {
  if (!what.secrets && !what.settings) return;
  if (what.settings) await tx.delete(appSettings).where(inArray(appSettings.key, [MAPPING_FOUND, ME_FOUND, MODEL_EFFORTS, MODEL_CONTEXTS, CONFIRMED]));
  if (what.secrets) await tx.delete(appSecrets);
  await changed(tx, now);
}
