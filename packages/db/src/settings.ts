/**
 * The connections to Jira and Azure DevOps and AI (whether it's on, and its models), as Settings
 * keeps them (PLAN.md milestone 24). They are the only source: the api, the worker and the agent
 * read them here, and nothing of them comes from the environment any more.
 *
 * What isn't secret is a row of app_settings ("jira", "azure-devops", "ai", "me": who I am
 * in each tool, "mapping": which of the tools' fields mean what, and "mapping-found": what the
 * worker saw in the tools to pick from). The tokens and
 * the chat model's key are rows of app_secrets, sealed (secrets.ts): this file is the only one
 * that reads or writes that table, and nothing here returns a token except readToolAccess,
 * readModelAccess and readAgentModel, which the services call for their own use. The api's
 * settings routes get readSettingsView, which says only whether each one is saved.
 *
 * A secret has a name (PLAN.md milestone 28): the six the forms save have the names a setting
 * names to start with ("jira.read", "chat.key"), and Settings › Secrets saves any other the same
 * way (listSecrets, saveNamedSecret, removeNamedSecret), sealed with the key its use has.
 *
 * Every change adds one to "settings-revision", so a running process can tell cheaply whether
 * what it built from the settings (readers, writers, model clients) is still right.
 */
import {
  adoConnectionSchema,
  fillMapping,
  jiraConnectionSchema,
  keyOfSecret,
  keyOfUse,
  MAPPING_PART,
  mappingFoundSchema,
  modelEffortsFoundSchema,
  mappingSchema,
  meSchema,
  AI_NEEDS_CHAT_MODEL,
  aiOn,
  aiSettingsSchema,
  myIds,
  NO_AI,
  NO_MAPPING,
  NOBODY,
  SETTINGS_AI,
  SETTINGS_CONNECTIONS,
  SOURCE_LABELS,
  sourceSchema,
  tokenSecret,
  useOfKey,
  type AdoConnection,
  type AdoMapping,
  type AgentModel,
  type AiSettings,
  type JiraConnection,
  type JiraMapping,
  type Mapping,
  type MappingFound,
  type MappingPart,
  type Me,
  type MeByTool,
  type ModelAccess,
  type ModelEffortsFound,
  type SavedSecret,
  type SecretName,
  type SecretUse,
  type SettingsView,
  type Source,
  type TokenInput,
  type ToolAccess,
} from "@planner/core";
import { count, eq, inArray } from "drizzle-orm";
import type { Db } from "./client";
import { appSecrets, appSettings, people, workItems } from "./schema";
import { openSecret, sealSecret, type SettingsKeys } from "./secrets";

const JIRA = "jira";
const ADO = "azure-devops";
const AI = "ai";
const ME = "me";
const MAPPING = "mapping";
const MAPPING_FOUND = "mapping-found";
const MODEL_EFFORTS = "model-efforts";
const REVISION = "settings-revision";

/** A change Settings refuses, with what's wrong and what to do. The api answers 409 with its message. */
export class SettingsError extends Error {}

export interface Connections {
  jira: JiraConnection | null;
  azureDevOps: AdoConnection | null;
}

async function stored(db: Db, keys: string[]): Promise<Map<string, unknown>> {
  const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings).where(inArray(appSettings.key, keys));
  return new Map(rows.map((row) => [row.key, row.value]));
}

async function put(db: Db, key: string, value: unknown, now: Date): Promise<void> {
  await db.insert(appSettings).values({ key, value, updatedAt: now }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
}

/** The connections I saved. A tool I didn't connect, or one stored in a shape this no longer reads, is null. */
export async function readConnections(db: Db): Promise<Connections> {
  const values = await stored(db, [JIRA, ADO]);
  const jira = jiraConnectionSchema.safeParse(values.get(JIRA));
  const azureDevOps = adoConnectionSchema.safeParse(values.get(ADO));
  return { jira: jira.success ? jira.data : null, azureDevOps: azureDevOps.success ? azureDevOps.data : null };
}

/** AI as I saved it: off, with no models and duplicate detection off, until I do. */
export async function readAiSettings(db: Db): Promise<AiSettings> {
  const parsed = aiSettingsSchema.safeParse((await stored(db, [AI])).get(AI));
  return parsed.success ? parsed.data : NO_AI;
}

/** Who I am in each tool: whom the sync found behind the read token, and whom I chose instead. */
export async function readMe(db: Db): Promise<MeByTool> {
  const value = (await stored(db, [ME])).get(ME);
  const of = (tool: string): Me => {
    const parsed = meSchema.safeParse(typeof value === "object" && value !== null ? (value as Record<string, unknown>)[tool] : undefined);
    return parsed.success ? parsed.data : NOBODY;
  };
  return { jira: of(JIRA), azureDevOps: of(ADO) };
}

/** My person ids across the tools, as the Mine list, the agent's "me" and the notifications use them. */
export async function readMyIds(db: Db): Promise<string[]> {
  return myIds(await readMe(db));
}

async function saveMe(db: Db, tool: Source, change: (me: Me) => Me, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    const me = await readMe(tx);
    const next = { [JIRA]: me.jira, [ADO]: me.azureDevOps };
    next[tool] = change(next[tool] ?? NOBODY);
    await put(tx, ME, next, now);
  });
}

/** Whom I picked as me in a tool, or null to go by the read token's owner again. */
export const saveChosenMe = (db: Db, tool: Source, personId: string | null, now: Date): Promise<void> => saveMe(db, tool, (me) => ({ ...me, chosen: personId }), now);

/** Whom the tool says its read token belongs to: null when it didn't say. What I chose stays. */
export const saveDetectedMe = (db: Db, tool: Source, personId: string | null, now: Date): Promise<void> => saveMe(db, tool, (me) => ({ ...me, detected: personId }), now);

/** Whether the sync has seen this person, or was told about them by a tool as its token's owner. */
export async function isKnownPerson(db: Db, id: string): Promise<boolean> {
  const rows = await db.select({ id: people.id }).from(people).where(eq(people.id, id)).limit(1);
  return rows.length > 0;
}

/** How often the connections, the mapping, AI or their secrets changed. 0 on a database nobody set up. */
export async function readSettingsRevision(db: Db): Promise<number> {
  const value = (await stored(db, [REVISION])).get(REVISION);
  return typeof value === "number" && Number.isInteger(value) ? value : 0;
}

const changed = async (tx: Db, now: Date) => put(tx, REVISION, (await readSettingsRevision(tx)) + 1, now);

// ---------------------------------------------------------------------------
// The mapping
// ---------------------------------------------------------------------------

/** The mapping in use: none until a tool's part is saved, found by the worker or brought along from a file. */
export async function readMapping(db: Db): Promise<Mapping> {
  const parsed = mappingSchema.safeParse((await stored(db, [MAPPING])).get(MAPPING));
  return parsed.success ? parsed.data : NO_MAPPING;
}

/** What the worker found in each tool the last time it looked. */
export async function readMappingFound(db: Db): Promise<MappingFound> {
  const parsed = mappingFoundSchema.safeParse((await stored(db, [MAPPING_FOUND])).get(MAPPING_FOUND));
  return parsed.success ? parsed.data : {};
}

async function saveMapping(db: Db, change: (mapping: Mapping) => Mapping, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await put(tx, MAPPING, change(await readMapping(tx)), now);
    await changed(tx, now);
  });
}

/** Jira's part as I saved it on the page, with the boards to read. Azure DevOps's part stays. */
export const saveJiraMapping = (db: Db, input: { fields: JiraMapping; boards: number[] }, now: Date): Promise<void> =>
  saveMapping(db, (mapping) => ({ ...mapping, jira: input.fields, jiraBoards: [...new Set(input.boards)] }), now);

/** Azure DevOps's part as I saved it on the page. Jira's part stays. */
export const saveAdoMapping = (db: Db, input: { fields: AdoMapping }, now: Date): Promise<void> => saveMapping(db, (mapping) => ({ ...mapping, azureDevOps: input.fields }), now);

/**
 * Brings along the mapping of an installation that kept it in a file, mapping.yaml: saved only
 * when no mapping is saved yet, so it happens once and never undoes what the page changed.
 * Says whether it was taken.
 */
export async function importMapping(db: Db, mapping: Mapping, now: Date): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx.insert(appSettings).values({ key: MAPPING, value: mapping, updatedAt: now }).onConflictDoNothing({ target: appSettings.key }).returning({ key: appSettings.key });
    if (rows.length === 0) return false;
    await changed(tx, now);
    return true;
  });
}

/**
 * Keeps what the worker found in the tools it looked in (the other tool's stays), and fills in
 * each part of the mapping that's still missing from it. Returns the parts it filled: only then
 * did anything change that readers and writers are built from.
 */
export async function saveMappingFound(db: Db, found: MappingFound, now: Date): Promise<MappingPart[]> {
  return db.transaction(async (tx) => {
    const all = { ...(await readMappingFound(tx)), ...found };
    await put(tx, MAPPING_FOUND, all, now);
    const { mapping, filled } = fillMapping(await readMapping(tx), all);
    if (filled.length === 0) return [];
    await put(tx, MAPPING, mapping, now);
    await changed(tx, now);
    return filled;
  });
}

/** A tool's part of the mapping and what was found in it go with its connection: another site has other field ids. */
async function forgetMapping(tx: Db, tool: Source, now: Date): Promise<void> {
  const part = MAPPING_PART[tool];
  const { [part]: _part, ...mapping } = await readMapping(tx);
  await put(tx, MAPPING, tool === "jira" ? { ...mapping, jiraBoards: [] } : mapping, now);
  const { [part]: _found, ...found } = await readMappingFound(tx);
  await put(tx, MAPPING_FOUND, found, now);
}

/**
 * Something a process builds from the settings (readers, writers, model clients): built on first
 * use, and again only after the settings changed, so a change on the page takes effect without
 * a restart. One small read per call. A build that throws isn't kept: the next call tries again.
 */
export function fromSettings<T>(db: Db, build: () => Promise<T>): () => Promise<T> {
  let built: { revision: number; value: T } | undefined;
  return async () => {
    const revision = await readSettingsRevision(db);
    if (!built || built.revision !== revision) built = { revision, value: await build() };
    return built.value;
  };
}

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

async function savedSecrets(db: Db): Promise<Set<string>> {
  const rows = await db.select({ name: appSecrets.name }).from(appSecrets);
  return new Set(rows.map((row) => row.name));
}

/** Text replaces the saved secret, null removes it, undefined keeps it. */
async function saveSecret(tx: Db, keys: SettingsKeys, name: SecretName, input: TokenInput, what: string, now: Date): Promise<void> {
  if (input === undefined) return;
  if (input === null) {
    await tx.delete(appSecrets).where(eq(appSecrets.name, name));
    return;
  }
  const keyName = keyOfSecret(name);
  const key = keys[keyName];
  if (!key) {
    throw new SettingsError(
      `${what} can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.`,
    );
  }
  const box = sealSecret(key, name, input);
  await tx
    .insert(appSecrets)
    .values({ name, key: keyName, ...box, updatedAt: now })
    .onConflictDoUpdate({ target: appSecrets.name, set: { key: keyName, ...box, updatedAt: now } });
}

type Opened = { value: string } | { problem: string } | undefined;

/** Each named secret opened; undefined for one that isn't saved; a problem for one this process can't open. */
async function openSecrets(db: Db, keys: SettingsKeys, names: readonly { name: SecretName; what: string; where: string }[]): Promise<Map<SecretName, Opened>> {
  const opened = new Map<SecretName, Opened>();
  if (names.length === 0) return opened;
  const rows = await db.select().from(appSecrets).where(inArray(appSecrets.name, names.map(({ name }) => name)));
  for (const { name, what, where } of names) {
    const row = rows.find((candidate) => candidate.name === name);
    if (!row) continue;
    const keyName = keyOfSecret(name);
    // Saved on Settings › Secrets for the other use: a token to change with is taken only from
    // a secret sealed with the key the jobs don't have, and one to read with only from the other.
    if (row.key !== keyName) {
      const [needed, saved] = keyName === "write" ? ["changing", "reading"] : ["reading", "changing"];
      opened.set(name, { problem: `${what} is saved for ${saved}, and it's needed for ${needed}. Save it again in Settings, under Secrets, for ${needed}.` });
      continue;
    }
    const key = keys[keyName];
    if (!key) {
      opened.set(name, { problem: `${what} is saved, but this part of sluis has no key to open it.` });
      continue;
    }
    const value = openSecret(key, name, row);
    opened.set(name, value === undefined ? { problem: `${what} was sealed with another key than this data folder's, so it can't be opened. Save it again in ${where}.` } : { value });
  }
  return opened;
}

// ---------------------------------------------------------------------------
// Secrets by name, for Settings › Secrets
// ---------------------------------------------------------------------------

/** Every saved secret: its name, what it's for and when it was saved. Never its value. */
export async function listSecrets(db: Db): Promise<SavedSecret[]> {
  const rows = await db.select({ name: appSecrets.name, key: appSecrets.key, updatedAt: appSecrets.updatedAt }).from(appSecrets).orderBy(appSecrets.name);
  return rows.map((row) => ({ name: row.name, use: useOfKey(row.key), savedAt: row.updatedAt.toISOString() }));
}

/**
 * Saves a secret under its name, sealed with the key its use has: one for changing with the key
 * the jobs are never handed. One that's there under the name is replaced, whatever it was for.
 */
export async function saveNamedSecret(db: Db, keys: SettingsKeys, input: { name: string; use: SecretUse; value: string }, now: Date): Promise<void> {
  const keyName = keyOfUse(input.use);
  const key = keys[keyName];
  if (!key) {
    throw new SettingsError(`The secret ${input.name} can't be saved: this part of sluis has no key to seal it with. Start sluis again, and save once more. Nothing was saved.`);
  }
  const box = sealSecret(key, input.name, input.value);
  await db.transaction(async (tx) => {
    await tx
      .insert(appSecrets)
      .values({ name: input.name, key: keyName, ...box, updatedAt: now })
      .onConflictDoUpdate({ target: appSecrets.name, set: { key: keyName, ...box, updatedAt: now } });
    await changed(tx, now);
  });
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
 * The connections with the read tokens (the worker's sync) or the write tokens (the api's apply
 * routes). A tool without that token still comes back, without one, and `problems` says why.
 */
export async function readToolAccess(db: Db, keys: SettingsKeys, kind: "read" | "write"): Promise<ToolAccess> {
  const { jira, azureDevOps } = await readConnections(db);
  const [mapping, mappingFound] = [await readMapping(db), await readMappingFound(db)];
  const tools: Source[] = [...(jira ? [JIRA as Source] : []), ...(azureDevOps ? [ADO as Source] : [])];
  const what = (tool: Source) => `${SOURCE_LABELS[tool]}'s ${kind} token`;
  const opened = await openSecrets(db, keys, tools.map((tool) => ({ name: tokenSecret(tool, kind), what: what(tool), where: SETTINGS_CONNECTIONS })));
  const problems: string[] = [];
  const token = (tool: Source): { token?: string } => {
    const result = opened.get(tokenSecret(tool, kind));
    if (result && "value" in result) return { token: result.value };
    if (result) problems.push(result.problem);
    else if (kind === "read") problems.push(`${SOURCE_LABELS[tool]} has no read token, so nothing can be read from it. Add one in ${SETTINGS_CONNECTIONS}.`);
    else problems.push(`${SOURCE_LABELS[tool]} has no write token, so its items are read-only here. Add one in ${SETTINGS_CONNECTIONS} to change them from the app.`);
    return {};
  };
  return {
    ...(jira ? { jira: { baseUrl: jira.baseUrl, email: jira.email, projects: jira.projects, ...token("jira") } } : {}),
    ...(azureDevOps ? { azureDevOps: { org: azureDevOps.org, projects: azureDevOps.projects, ...token("azure-devops") } } : {}),
    mapping,
    mappingFound,
    problems,
  };
}

const CHAT_KEY = { name: "chat.key", what: "The chat model's key", where: SETTINGS_AI } as const;
const EMBEDDINGS_KEY = { name: "embeddings.key", what: "The embeddings model's key", where: SETTINGS_AI } as const;

async function chatKey(db: Db, keys: SettingsKeys): Promise<Opened> {
  return (await openSecrets(db, keys, [CHAT_KEY])).get(CHAT_KEY.name);
}

/**
 * The models with each one's key, for the worker's embeddings and duplicate judge, and for the
 * settings page asking a server with a saved key. With AI off they're here too: the worker asks
 * aiOn before it uses one.
 */
export async function readModelAccess(db: Db, keys: SettingsKeys): Promise<ModelAccess> {
  const ai = await readAiSettings(db);
  const opened = await openSecrets(db, keys, [...(ai.chat ? [CHAT_KEY] : []), ...(ai.embeddings ? [EMBEDDINGS_KEY] : [])]);
  const chat = opened.get(CHAT_KEY.name);
  const embeddings = opened.get(EMBEDDINGS_KEY.name);
  return {
    ...ai,
    ...(chat && "value" in chat ? { chatKey: chat.value } : {}),
    ...(embeddings && "value" in embeddings ? { embeddingsKey: embeddings.value } : {}),
    problems: [chat, embeddings].flatMap((key) => (key && "problem" in key ? [key.problem] : [])),
  };
}

/** The chat model for the agent, which has no database: the api's internal port hands it this. None while AI is off. */
export async function readAgentModel(db: Db, keys: SettingsKeys): Promise<AgentModel> {
  const ai = await readAiSettings(db);
  const { chat } = ai;
  if (!chat || !aiOn(ai)) return { chat: null };
  const key = await chatKey(db, keys);
  return { chat: { baseUrl: chat.baseUrl, model: chat.model, reasoningEffort: chat.reasoningEffort, ...(key && "value" in key ? { apiKey: key.value } : {}) } };
}

// ---------------------------------------------------------------------------
// What a model server said
// ---------------------------------------------------------------------------

/** How many models' levels are kept. More than I'll ever try; the oldest go first. */
const MOST_MODEL_EFFORTS = 20;
const effortsKey = (baseUrl: string, model: string) => `${baseUrl} ${model}`;

async function modelEffortsFound(db: Db): Promise<ModelEffortsFound> {
  const parsed = modelEffortsFoundSchema.safeParse((await stored(db, [MODEL_EFFORTS])).get(MODEL_EFFORTS));
  return parsed.success ? parsed.data : {};
}

/** The effort levels the server at `baseUrl` named for `model` the last time it said. Undefined: it never did. */
export async function readModelEfforts(db: Db, baseUrl: string, model: string): Promise<string[] | undefined> {
  const found = await modelEffortsFound(db);
  const key = effortsKey(baseUrl, model);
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
    const key = effortsKey(baseUrl, model);
    const before = Object.hasOwn(found, key) ? found[key] : undefined;
    if (before && JSON.stringify(before.efforts) === JSON.stringify(efforts)) return;
    const all = Object.entries({ ...found, [key]: { efforts, at: now.toISOString() } });
    const newest = all.sort(([, a], [, b]) => b.at.localeCompare(a.at)).slice(0, MOST_MODEL_EFFORTS);
    await put(tx, MODEL_EFFORTS, Object.fromEntries(newest), now);
  });
}

/** Forgets every level a server named. */
export async function forgetModelEfforts(db: Db, now: Date): Promise<void> {
  await put(db, MODEL_EFFORTS, {}, now);
}

// ---------------------------------------------------------------------------
// For the settings page
// ---------------------------------------------------------------------------

/** Everything the page shows. Of each token and key only whether one is saved. */
export async function readSettingsView(db: Db, keys: SettingsKeys, options: { sampleData: boolean }): Promise<SettingsView> {
  const [connections, ai, saved, me, mapping, mappingFound] = await Promise.all([readConnections(db), readAiSettings(db), savedSecrets(db), readMe(db), readMapping(db), readMappingFound(db)]);
  const shown = (one: Me) => ({ chosen: one.chosen, detected: one.detected ?? null });
  const tokens = (tool: Source) => ({ readToken: saved.has(tokenSecret(tool, "read")), writeToken: saved.has(tokenSecret(tool, "write")) });
  return {
    canSave: { tokens: Boolean(keys.settings), writeTokens: Boolean(keys.write) },
    sampleData: options.sampleData,
    jira: connections.jira ? { ...connections.jira, ...tokens("jira") } : null,
    azureDevOps: connections.azureDevOps ? { ...connections.azureDevOps, ...tokens("azure-devops") } : null,
    ai: {
      ...ai,
      chat: ai.chat ? { ...ai.chat, apiKey: saved.has(CHAT_KEY.name) } : null,
      embeddings: ai.embeddings ? { ...ai.embeddings, apiKey: saved.has(EMBEDDINGS_KEY.name) } : null,
    },
    mapping,
    mappingFound,
    me: { jira: shown(me.jira), azureDevOps: shown(me.azureDevOps) },
  };
}

interface TokenInputs {
  readToken?: TokenInput;
  writeToken?: TokenInput;
}

async function saveTokens(tx: Db, keys: SettingsKeys, tool: Source, input: TokenInputs, now: Date): Promise<void> {
  await saveSecret(tx, keys, tokenSecret(tool, "read"), input.readToken, `${SOURCE_LABELS[tool]}'s read token`, now);
  await saveSecret(tx, keys, tokenSecret(tool, "write"), input.writeToken, `${SOURCE_LABELS[tool]}'s write token`, now);
}

/** Saves the connection and whichever tokens came with it, all or nothing. */
export async function saveJiraConnection(db: Db, keys: SettingsKeys, input: JiraConnection & TokenInputs, now: Date): Promise<void> {
  const { readToken, writeToken, ...connection } = input;
  await db.transaction(async (tx) => {
    await put(tx, JIRA, connection, now);
    await saveTokens(tx, keys, "jira", { readToken, writeToken }, now);
    await changed(tx, now);
  });
}

/**
 * Saves the connection and whichever tokens came with it, all or nothing. Refuses another
 * organization while items of the first are stored: an item's id is its number, which each
 * organization counts from 1, so the second one's items would replace the first's, and a draft
 * waiting for one would be applied to the other.
 */
export async function saveAdoConnection(db: Db, keys: SettingsKeys, input: AdoConnection & TokenInputs, now: Date): Promise<void> {
  const { readToken, writeToken, ...connection } = input;
  await db.transaction(async (tx) => {
    const before = (await readConnections(tx)).azureDevOps;
    if (before && before.org.toLowerCase() !== connection.org.toLowerCase()) {
      const [row] = await tx.select({ items: count() }).from(workItems).where(eq(workItems.source, "azure-devops"));
      const items = row?.items ?? 0;
      if (items > 0) {
        throw new SettingsError(
          `This database holds ${items} work items read from the organization "${before.org}". Azure DevOps numbers work items per organization, so those of "${connection.org}" would take their place. To switch organizations, start with a new, empty database. Nothing was saved.`,
        );
      }
    }
    await put(tx, ADO, connection, now);
    await saveTokens(tx, keys, "azure-devops", { readToken, writeToken }, now);
    await changed(tx, now);
  });
}

/** Takes a tool's connection away, with both its tokens, its part of the mapping and who I was in it. What was read from it stays until a full sync. */
export async function removeConnection(db: Db, tool: Source, now: Date): Promise<void> {
  await saveMe(db, tool, () => NOBODY, now);
  await db.transaction(async (tx) => {
    await tx.delete(appSettings).where(eq(appSettings.key, tool));
    await forgetMapping(tx, tool, now);
    await tx.delete(appSecrets).where(inArray(appSecrets.name, [tokenSecret(tool, "read"), tokenSecret(tool, "write")]));
    await changed(tx, now);
  });
}

/**
 * Reset's part of the settings (reset.ts, PLAN.md milestone 26): the connections with their
 * tokens, who I am in each tool and the whole mapping; AI, off again, with the models, their keys
 * and the effort levels servers named. Both together leave no secret behind, which new keys need.
 * The revision counts on, never back, so whatever was built from the settings is built again.
 */
export async function forgetSettings(tx: Db, what: { connections: boolean; ai: boolean }, now: Date): Promise<void> {
  if (!what.connections && !what.ai) return;
  const tools = sourceSchema.options;
  const keys = [...(what.connections ? [JIRA, ADO, ME, MAPPING, MAPPING_FOUND] : []), ...(what.ai ? [AI, MODEL_EFFORTS] : [])];
  const secrets = [...(what.connections ? tools.flatMap((tool) => [tokenSecret(tool, "read"), tokenSecret(tool, "write")]) : []), ...(what.ai ? [CHAT_KEY.name, EMBEDDINGS_KEY.name] : [])];
  await tx.delete(appSettings).where(inArray(appSettings.key, keys));
  if (what.connections && what.ai) await tx.delete(appSecrets);
  else await tx.delete(appSecrets).where(inArray(appSecrets.name, secrets));
  await changed(tx, now);
}

/** AI as it's saved: whether it's on, and each model with its key when one came along. */
export interface AiSettingsToSave {
  enabled: boolean;
  chat: (NonNullable<AiSettings["chat"]> & { apiKey?: TokenInput }) | null;
  embeddings: (NonNullable<AiSettings["embeddings"]> & { apiKey?: TokenInput }) | null;
  duplicates: boolean;
}

/**
 * Saves AI: whether it's on, the models, and each one's key when one came with it. Without a
 * model its key goes too. Refuses AI on without a chat model, as the page's check does.
 */
export async function saveAiSettings(db: Db, keys: SettingsKeys, input: AiSettingsToSave, now: Date): Promise<void> {
  if (input.enabled && !input.chat) throw new SettingsError(`${AI_NEEDS_CHAT_MODEL} Nothing was saved.`);
  const { apiKey: chatKeyInput, ...chat } = input.chat ?? { apiKey: null };
  const { apiKey: embeddingsKeyInput, ...embeddings } = input.embeddings ?? { apiKey: null };
  const ai: AiSettings = {
    enabled: input.enabled,
    chat: input.chat ? (chat as NonNullable<AiSettings["chat"]>) : null,
    embeddings: input.embeddings ? (embeddings as NonNullable<AiSettings["embeddings"]>) : null,
    duplicates: input.duplicates,
  };
  await db.transaction(async (tx) => {
    await put(tx, AI, ai, now);
    await saveSecret(tx, keys, CHAT_KEY.name, chatKeyInput, CHAT_KEY.what, now);
    await saveSecret(tx, keys, EMBEDDINGS_KEY.name, embeddingsKeyInput, EMBEDDINGS_KEY.what, now);
    await changed(tx, now);
  });
}
