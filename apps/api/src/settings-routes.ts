/**
 * The connections and AI on the settings page (PLAN.md milestone 24). GET /api/settings shows
 * what's saved; PUT /api/settings/jira and /api/settings/azure-devops save a connection, with
 * whichever tokens come along; DELETE /api/settings/jira or /azure-devops takes one away;
 * PUT /api/settings/ai saves whether AI is on, the chat model, the embeddings model and whether
 * duplicate detection runs; POST /api/settings/ai/models asks a model server for its own list of
 * models and POST /api/settings/ai/efforts for the effort levels a model has (model-list.ts);
 * they save no setting, only the levels a server named, for when it can't say;
 * PUT /api/settings/me says who I am in a tool, when that isn't the read token's
 * owner; PUT /api/settings/mapping/jira and /mapping/azure-devops save a tool's part of the
 * mapping (core's mapping.ts): which of its fields mean what, and which boards are read.
 *
 * A token or key goes in and never comes out: every answer is the page's view, which only says
 * whether one is saved (CLAUDE.md, hard rule 7). Saving a connection changes nothing in Jira or
 * Azure DevOps, and starts nothing but a read. The internal port has none of these routes: the
 * agent can't see or change a connection.
 */
import { adoConnectionInputSchema, adoMappingInputSchema, jiraConnectionInputSchema, jiraMappingInputSchema, meInputSchema, modelEffortsInputSchema, modelListInputSchema, aiSettingsInputSchema, sourceSchema, type ModelEfforts, type SettingsView } from "@planner/core";
import {
  isKnownPerson,
  notifyEvent,
  readModelAccess,
  readModelEfforts,
  readSettingsView,
  removeConnection,
  safeErrorText,
  saveAdoConnection,
  saveAdoMapping,
  saveChosenMe,
  saveJiraConnection,
  saveJiraMapping,
  saveModelEfforts,
  saveAiSettings,
  SettingsError,
  type Db,
  type SettingsKeys,
} from "@planner/db";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import type { z } from "zod";
import { listModels, modelEfforts } from "./model-list";

/** What was saved, for whatever follows it. */
export type SettingsChange = "connections" | "ai" | "mapping";

export interface SettingsRouteDeps {
  db: Db;
  /** What this api can seal with. Without a key, the token it's for can't be saved, and the page says so. */
  keys: SettingsKeys;
  /** CONNECTORS_MODE=fixtures: the app runs on sample data, so the page says the connections aren't used. */
  sampleData: boolean;
  /**
   * Runs after a change is saved and before the answer: the api's writers follow the new
   * connections and mapping, a new connection's first read starts, and a changed mapping has
   * everything read again with it. A failure here doesn't undo the save.
   */
  changed?: (what: SettingsChange) => Promise<void>;
  /** How a model server is asked for its models. The tests give their own. */
  send?: typeof fetch;
  now?: () => Date;
}

/**
 * Reads a form's body. The schemas' messages are whole sentences for me, so a refusal is those,
 * with which fields they're about for the page to mark.
 */
async function formBody<T extends z.ZodType>(c: Context, schema: T): Promise<{ value: z.output<T> } | { response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { response: c.json({ error: "Those settings aren't valid JSON." }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return { value: parsed.data };
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) fields[issue.path.filter((part) => typeof part === "string").join(".") || "form"] ??= issue.message;
  return { response: c.json({ error: [...new Set(Object.values(fields))].join(" "), fields }, 400) };
}

export function registerSettingsRoutes(app: Hono, deps: SettingsRouteDeps): void {
  const { db, keys } = deps;
  const now = deps.now ?? (() => new Date());
  const view = (): Promise<SettingsView> => readSettingsView(db, keys, { sampleData: deps.sampleData });

  /** Saves, then lets everything that depends on the settings follow. Answers with the page's new view. */
  const save = async (c: Context, what: SettingsChange, change: () => Promise<void>): Promise<Response> => {
    try {
      await change();
    } catch (error) {
      if (error instanceof SettingsError) return c.json({ error: error.message }, 409);
      throw error;
    }
    const saved = { connections: "connections were", ai: "AI settings were", mapping: "mapping was" }[what];
    await deps.changed?.(what).catch((error: unknown) => log.warn(`The ${saved} saved, but not everything follows yet: ${safeErrorText(error)}`));
    await notifyEvent(db, { type: "settings.changed" }).catch((error: unknown) => log.warn(`Couldn't announce the new settings: ${safeErrorText(error)}`));
    return c.json(await view());
  };

  app.get("/api/settings", async (c) => c.json(await view()));

  app.put("/api/settings/jira", async (c) => {
    const body = await formBody(c, jiraConnectionInputSchema);
    if ("response" in body) return body.response;
    return save(c, "connections", () => saveJiraConnection(db, keys, body.value, now()));
  });

  app.put("/api/settings/azure-devops", async (c) => {
    const body = await formBody(c, adoConnectionInputSchema);
    if ("response" in body) return body.response;
    return save(c, "connections", () => saveAdoConnection(db, keys, body.value, now()));
  });

  app.delete("/api/settings/:tool", async (c) => {
    const tool = sourceSchema.safeParse(c.req.param("tool"));
    if (!tool.success) return c.json({ error: `There's no connection "${c.req.param("tool")}" to remove. The settings page has Jira and Azure DevOps.` }, 404);
    return save(c, "connections", () => removeConnection(db, tool.data, now()));
  });

  // Who I am in a tool: a person the sync has seen there, or null to go by the read token's owner
  // again. It decides the Mine list, the agent's "me" and what I'm notified about; nothing in a tool.
  app.put("/api/settings/me", async (c) => {
    const body = await formBody(c, meInputSchema);
    if ("response" in body) return body.response;
    const { tool, personId } = body.value;
    if (personId !== null && !(await isKnownPerson(db, personId))) {
      return c.json({ error: "That isn't someone the sync has seen. Pick a person from the list, which fills once the connection has been read." }, 400);
    }
    await saveChosenMe(db, tool, personId, now());
    await notifyEvent(db, { type: "settings.changed" }).catch((error: unknown) => log.warn(`Couldn't announce the new settings: ${safeErrorText(error)}`));
    return c.json(await view());
  });

  // A tool's part of the mapping: field ids and board names as I typed or picked them. They're
  // checked for their shape only; whether a field exists is the tool's to say, at the next read.
  app.put("/api/settings/mapping/jira", async (c) => {
    const body = await formBody(c, jiraMappingInputSchema);
    if ("response" in body) return body.response;
    return save(c, "mapping", () => saveJiraMapping(db, body.value, now()));
  });

  app.put("/api/settings/mapping/azure-devops", async (c) => {
    const body = await formBody(c, adoMappingInputSchema);
    if ("response" in body) return body.response;
    return save(c, "mapping", () => saveAdoMapping(db, body.value, now()));
  });

  app.put("/api/settings/ai", async (c) => {
    const body = await formBody(c, aiSettingsInputSchema);
    if ("response" in body) return body.response;
    return save(c, "ai", () => saveAiSettings(db, keys, body.value, now()));
  });

  /**
   * A model's saved key, for the address it was saved with and no other: an address I'm only
   * trying out gets the key I type for it, or none.
   */
  const savedKeyFor = async (which: "chat" | "embeddings" | undefined, baseUrl: string): Promise<string | undefined> => {
    if (!which) return undefined;
    const models = await readModelAccess(db, keys);
    if (which === "chat") return models.chat?.baseUrl === baseUrl ? models.chatKey : undefined;
    return models.embeddings?.baseUrl === baseUrl ? models.embeddingsKey : undefined;
  };

  // A model server's own list, for the form to pick from. Saves nothing; a server that has no list is a 200 with why.
  app.post("/api/settings/ai/models", async (c) => {
    const body = await formBody(c, modelListInputSchema);
    if ("response" in body) return body.response;
    const { baseUrl, apiKey, savedKey } = body.value;
    return c.json(await listModels({ baseUrl, apiKey: apiKey ?? (await savedKeyFor(savedKey, baseUrl)), send: deps.send }));
  });

  // The effort levels a model has, by the server's own account. Saves no setting, only what the server named; `load` is the page's "Load the model and ask".
  app.post("/api/settings/ai/efforts", async (c) => {
    const body = await formBody(c, modelEffortsInputSchema);
    if ("response" in body) return body.response;
    const { baseUrl, apiKey, savedKey, model, load } = body.value;
    const said: ModelEfforts = await modelEfforts({ baseUrl, model, load, apiKey: apiKey ?? (await savedKeyFor(savedKey, baseUrl)), send: deps.send });
    if ("efforts" in said) {
      await saveModelEfforts(db, baseUrl, model, said.efforts, now());
      return c.json(said);
    }
    // A server that tells only while the model is loaded: what it named the last time stands until it says otherwise.
    const before = said.unknown === "not-loaded" ? await readModelEfforts(db, baseUrl, model) : undefined;
    return c.json(before ? ({ efforts: before, remembered: true, ...(said.problem ? { problem: said.problem } : {}) } satisfies ModelEfforts) : said);
  });
}
