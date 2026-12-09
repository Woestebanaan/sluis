/**
 * What the Settings page holds besides the jobs (PLAN.md milestone 24): the connections to Jira
 * and Azure DevOps with their tokens, the mapping (mapping.ts), and AI: whether it's on, and the
 * models it asks. Settings are the only place these come from: the api, the worker and the agent
 * read them from the database (packages/db/src/settings.ts), never from the environment.
 *
 * A token is never part of what the api sends back. The page learns whether one is saved, and
 * sends a new one to replace it (CLAUDE.md, hard rule 7).
 */
import { z } from "zod";
import { mappingFoundSchema, mappingSchema, type Mapping, type MappingFound } from "./mapping";
import type { Source } from "./schemas";
import { earliestDate } from "./sync";

// ---------------------------------------------------------------------------
// The connections
// ---------------------------------------------------------------------------

const text = z.string().trim();

/** A day a token runs out, such as 2027-03-01. Empty means I didn't say. */
const expiresAtSchema = z.preprocess(
  (value) => (value === "" || value === undefined ? null : value),
  z.iso.date({ error: "Give the day the token runs out as 2027-03-01, or leave it empty." }).nullable(),
);

/** Project keys go into JQL, so only what Jira allows in a key gets through. */
const JIRA_PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;

const unique = (values: string[]) => [...new Set(values)];

export const jiraConnectionSchema = z.object({
  /** A scoped token goes through the gateway: https://api.atlassian.com/ex/jira/<cloudId>. */
  baseUrl: text
    .regex(/^https:\/\/\S+$/, { error: "Jira's address has to start with https://, such as https://your-site.atlassian.net." })
    .transform((value) => value.replace(/\/+$/, "")),
  email: text.pipe(z.email({ error: "Give the email of the Atlassian account the tokens belong to." })),
  projects: z
    .array(text.regex(JIRA_PROJECT_KEY, { error: "A Jira project is named by its key, such as SHOP: letters, digits and _ only." }))
    .min(1, { error: "Name at least one Jira project, by its key, such as SHOP." })
    .transform(unique),
  readTokenExpiresAt: expiresAtSchema,
  writeTokenExpiresAt: expiresAtSchema,
});
export type JiraConnection = z.infer<typeof jiraConnectionSchema>;

export const adoConnectionSchema = z.object({
  /** The organization's name: the part after dev.azure.com/. */
  org: text.regex(/^[^\s/:]+$/, { error: "Give only the organization's name: the part after dev.azure.com/ in its address." }),
  projects: z
    .array(text.min(1, { error: "A project's name can't be empty." }))
    .min(1, { error: "Name at least one Azure DevOps project." })
    .transform(unique),
  readTokenExpiresAt: expiresAtSchema,
  writeTokenExpiresAt: expiresAtSchema,
});
export type AdoConnection = z.infer<typeof adoConnectionSchema>;

/**
 * A token as the page sends it: text replaces the saved one, null removes it, and leaving it out
 * keeps what's saved.
 */
const tokenInputSchema = z.union([text.min(1, { error: "A token can't be empty. Leave the field alone to keep the saved one." }), z.null()]).optional();
export type TokenInput = z.infer<typeof tokenInputSchema>;

export const jiraConnectionInputSchema = jiraConnectionSchema.extend({ readToken: tokenInputSchema, writeToken: tokenInputSchema });
export type JiraConnectionInput = z.input<typeof jiraConnectionInputSchema>;
export const adoConnectionInputSchema = adoConnectionSchema.extend({ readToken: tokenInputSchema, writeToken: tokenInputSchema });
export type AdoConnectionInput = z.input<typeof adoConnectionInputSchema>;

// ---------------------------------------------------------------------------
// Who I am in each tool
// ---------------------------------------------------------------------------

/**
 * Which person I am in one tool, by the id the sync gives people (their email when the tool
 * shows it). `detected` is the read token's owner, as the tool says when the sync asks it:
 * undefined until it was asked, null when it didn't say. `chosen` is whom I picked on the
 * settings page instead, for a token that isn't my own; null means go by what was detected.
 */
export const meSchema = z.object({
  chosen: z.string().min(1).nullable().default(null),
  detected: z.string().min(1).nullable().optional(),
});
export type Me = z.infer<typeof meSchema>;

export interface MeByTool {
  jira: Me;
  azureDevOps: Me;
}
export const NOBODY: Me = { chosen: null };

/** My person ids across the tools: for each, whom I chose, else whom its token belongs to. */
export function myIds(me: MeByTool): string[] {
  return unique([me.jira, me.azureDevOps].flatMap((one) => one.chosen ?? one.detected ?? []));
}

/** What the page sends to say who I am in a tool: a person's id, or null to go by the token's owner. */
export const meInputSchema = z.object({
  tool: z.enum(["jira", "azure-devops"]),
  personId: z.string().trim().min(1, { error: "Pick a person, or let it follow the read token." }).nullable(),
});
export type MeInput = z.infer<typeof meInputSchema>;

// ---------------------------------------------------------------------------
// AI: whether it's on, and the models
// ---------------------------------------------------------------------------

/**
 * The effort: how much the chat model thinks before it answers (docs/notes/agent-evals.md). A
 * level goes by the name the model's own template gives it, and which levels there are differs
 * per model: Qwen4's has low, high and xhigh and refuses medium, the one before it had low,
 * medium and xhigh (docs/notes/llama-settings.md, "The effort levels a model has"). So a level
 * is a name, not one of a fixed few: the settings page offers what the server names for the
 * model, and USUAL_EFFORTS when a server doesn't say.
 */
export const effortSchema = text.regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/, { error: "Pick an effort the model has, such as low or high." });
export type ReasoningEffort = z.infer<typeof effortSchema>;
/** Offered when a model server doesn't say which levels a model has. */
export const USUAL_EFFORTS = ["low", "medium", "high", "xhigh"] as const;

/**
 * The duplicate judge's effort: a level as above, or "off" for no thinking at all, which takes
 * about 7 s for ten candidates instead of 20 to 35 (docs/notes/duplicate-scan.md).
 */
export const JUDGE_OFF = "off";
export type JudgeEffort = ReasoningEffort;

/** An OpenAI-compatible address, as llama.cpp's server gives it: http://localhost:8080/v1. */
const modelAddressSchema = text
  .regex(/^https?:\/\/[^\s/]+(\/\S*)?$/, { error: "Give the model server's address, such as http://localhost:8080/v1." })
  .transform((value) => value.replace(/\/+$/, ""));
const modelNameSchema = text.min(1, { error: "Name the model as the server knows it, such as qwen3.8-27b." });

const chatModelSchema = z.object({
  baseUrl: modelAddressSchema,
  model: modelNameSchema,
  reasoningEffort: effortSchema.default("low"),
  judgeEffort: effortSchema.default(JUDGE_OFF),
});

const embeddingsModelSchema = z.object({ baseUrl: modelAddressSchema, model: modelNameSchema });

/**
 * AI, as Settings keeps it (the AI section). `enabled` says whether sluis asks a model at all:
 * off, there's no agent and no writing help in the app, the duplicate judge and the embeddings
 * aren't asked, and the models stay saved for when it's on again. It's off until I turn it on,
 * and on only with a chat model.
 */
export const aiSettingsSchema = z.object({
  /** Whether AI is on. Off until I turn it on. */
  enabled: z.boolean().default(false),
  /** The agent's model, its writing help's, and the duplicate judge's. AI is on only with one. */
  chat: chatModelSchema.nullable(),
  /** For duplicate detection. Without it, or with AI off, a scan compares words only. */
  embeddings: embeddingsModelSchema.nullable(),
  /** Whether duplicate detection runs: scans, and the embeddings job after a sync. It runs with AI off too, by words. */
  duplicates: z.boolean(),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export const NO_AI: AiSettings = { enabled: false, chat: null, embeddings: null, duplicates: false };

/** Whether AI is on: turned on, with a chat model to ask. */
export const aiOn = (ai: Pick<AiSettings, "enabled" | "chat">): boolean => ai.enabled && ai.chat !== null;

/** Why AI can't be turned on, as the page shows it on the chat model's address. */
export const AI_NEEDS_CHAT_MODEL = "AI needs a chat model: give its server's address and the model's name, or turn AI off.";

/**
 * AI as the page saves it: each model with its server's key, as a token (text replaces, null
 * removes, left out keeps). Turned on, it needs a chat model.
 */
export const aiSettingsInputSchema = aiSettingsSchema
  .extend({
    chat: chatModelSchema.extend({ apiKey: tokenInputSchema }).nullable(),
    embeddings: embeddingsModelSchema.extend({ apiKey: tokenInputSchema }).nullable(),
  })
  .refine((ai) => !ai.enabled || ai.chat !== null, { error: AI_NEEDS_CHAT_MODEL, path: ["chat", "baseUrl"] });
export type AiSettingsInput = z.input<typeof aiSettingsInputSchema>;

/**
 * What the settings page sends to ask a model server which models it has, before anything is
 * saved: the address as typed, and the key as typed. `savedKey` asks for a saved key to be tried
 * when none was typed, the chat model's or the embeddings model's, which the api does at the
 * address that key was saved with and no other.
 */
export const modelListInputSchema = z.object({
  baseUrl: modelAddressSchema,
  apiKey: text.min(1, { error: "A key can't be empty. Leave it out to ask without one." }).optional(),
  savedKey: z.enum(["chat", "embeddings"]).optional(),
});
export type ModelListInput = z.input<typeof modelListInputSchema>;

/**
 * A model server's own list of models, or why there isn't one. A problem is no error of this
 * app's: the page then takes a typed name, so a server without a list can still be used.
 */
export const modelListSchema = z.union([z.object({ models: z.array(z.string()) }), z.object({ problem: z.string() })]);
export type ModelList = z.infer<typeof modelListSchema>;

/** What a server that speaks OpenAI's API answers to GET <address>/models. Only the names are read. */
export const openAiModelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

/**
 * What the settings page sends to ask a model server which effort levels a model has: the
 * server as for its list of models, and the model's name. `load` has the server load the model
 * first when it isn't loaded, which only I ask for, with a button: loading takes memory and can
 * push another model out.
 */
export const modelEffortsInputSchema = modelListInputSchema.extend({ model: modelNameSchema, load: z.boolean().optional() });
export type ModelEffortsInput = z.input<typeof modelEffortsInputSchema>;

/**
 * The effort levels the server names for a model, lowest first (none: the model takes no
 * effort), or why they aren't known. "not-loaded": the server tells once the model is loaded.
 * "not-said": this server doesn't tell, as most don't. `remembered`: the model isn't loaded
 * now, and these are the levels the server named the last time it was. `problem` is a sentence
 * for the page when loading was asked for and didn't work.
 */
export const modelEffortsSchema = z.union([
  z.object({ efforts: z.array(z.string()), remembered: z.boolean().optional(), problem: z.string().optional() }),
  z.object({ unknown: z.enum(["not-loaded", "not-said"]), problem: z.string().optional() }),
]);
export type ModelEfforts = z.infer<typeof modelEffortsSchema>;

/**
 * The levels model servers named, kept for when a server can't say: llama.cpp's tells only
 * while the model is loaded, and unloads a model nobody asks. By address and model.
 */
export const modelEffortsFoundSchema = z.record(z.string(), z.object({ efforts: z.array(z.string()), at: z.string() }));
export type ModelEffortsFound = z.infer<typeof modelEffortsFoundSchema>;

/**
 * What llama.cpp's server answers to GET /props, as far as it's read: what the model's chat
 * template can do (docs/notes/llama-settings.md). Other servers have no such thing.
 */
export const llamaPropsSchema = z.object({
  chat_template_caps: z
    .object({ supports_reasoning_effort: z.boolean().optional(), reasoning_effort_levels: z.array(z.string()).optional() })
    .optional(),
});

// ---------------------------------------------------------------------------
// What's secret
// ---------------------------------------------------------------------------

/** Every secret Settings keeps. The database holds each sealed, never as it is (packages/db/src/secrets.ts). */
export const SECRET_NAMES = ["jira.read", "jira.write", "azure-devops.read", "azure-devops.write", "chat.key", "embeddings.key"] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/**
 * The two keys secrets are sealed with, files in the desktop app's data folder. Every part holds
 * "settings"; only the public port's settings and apply routes hold "write", so the jobs, which
 * run in the same process, can't open a write token (milestone 26).
 */
export type SettingsKeyName = "settings" | "write";
export const keyOfSecret = (name: SecretName): SettingsKeyName => (name.endsWith(".write") ? "write" : "settings");

export const tokenSecret = (tool: Source, token: "read" | "write"): SecretName => `${tool}.${token}`;

// ---------------------------------------------------------------------------
// What the page shows, and what the services take
// ---------------------------------------------------------------------------

/** Everything on the page. Of a token or key, only whether one is saved. */
export const settingsViewSchema = z.object({
  /**
   * Whether this api can seal a token: false when it has no key for it ("settings", and "write"
   * for the write tokens). The page says so instead of offering the field.
   */
  canSave: z.object({ tokens: z.boolean(), writeTokens: z.boolean() }),
  /** CONNECTORS_MODE=fixtures: the app runs on sample data, and the connections aren't used. */
  sampleData: z.boolean(),
  jira: jiraConnectionSchema.extend({ readToken: z.boolean(), writeToken: z.boolean() }).nullable(),
  azureDevOps: adoConnectionSchema.extend({ readToken: z.boolean(), writeToken: z.boolean() }).nullable(),
  ai: aiSettingsSchema.extend({
    chat: chatModelSchema.extend({ apiKey: z.boolean() }).nullable(),
    embeddings: embeddingsModelSchema.extend({ apiKey: z.boolean() }).nullable(),
  }),
  /** The mapping in use (mapping.ts). An api from before it says nothing, which is none. */
  mapping: mappingSchema.default({ jiraBoards: [] }),
  /** What the worker found in each connected tool to pick from, and when it last looked. */
  mappingFound: mappingFoundSchema.default({}),
  /** Who I am in each tool: whom its read token belongs to, as far as the sync found out, and whom I chose instead. */
  me: z.object({
    jira: z.object({ chosen: z.string().nullable(), detected: z.string().nullable() }),
    azureDevOps: z.object({ chosen: z.string().nullable(), detected: z.string().nullable() }),
  }),
});
export type SettingsView = z.infer<typeof settingsViewSchema>;

/**
 * The connections with one kind of token opened: the read tokens for the worker, the write
 * tokens for the api's apply routes. A tool that isn't connected is left out; `token` is missing
 * when none is saved or this process can't open it, and `problems` says which and what to do.
 */
export interface ToolAccess {
  jira?: { baseUrl: string; email: string; projects: string[]; token?: string };
  azureDevOps?: { org: string; projects: string[]; token?: string };
  /** The mapping saved on the settings page. Without it no connected tool has a part. */
  mapping?: Mapping;
  /** What the worker found in the tools, for saying why a part is missing. */
  mappingFound?: MappingFound;
  problems: string[];
}

/**
 * The models as the worker uses them, with each one's key opened. `problems` says when a saved
 * key can't be. The models are there with AI off too: what uses them asks aiOn first.
 */
export interface ModelAccess extends AiSettings {
  chatKey?: string;
  embeddingsKey?: string;
  problems: string[];
}

/** The chat model as the agent gets it from the api's internal port. Null: AI is off. */
export const agentModelSchema = z.object({
  chat: z
    .object({ baseUrl: z.string(), model: z.string(), reasoningEffort: z.string(), apiKey: z.string().optional() })
    .nullable(),
});
export type AgentModel = z.infer<typeof agentModelSchema>;

/** Where to add what's missing, as every message about a missing connection or model ends. */
export const SETTINGS_CONNECTIONS = "Settings, under Connections";
export const SETTINGS_AI = "Settings, under AI";

/** The banner warns about whichever of a tool's two tokens runs out first. */
export function tokenExpiryOf(connections: { jira: JiraConnection | null; azureDevOps: AdoConnection | null }): { jira: string | null; azureDevOps: string | null } {
  const earliest = (connection: JiraConnection | AdoConnection | null) => earliestDate(connection?.readTokenExpiresAt, connection?.writeTokenExpiresAt);
  return { jira: earliest(connections.jira), azureDevOps: earliest(connections.azureDevOps) };
}

/** Each token with the day it runs out, for the daily check's warnings. Tokens without a day are left out. */
export function tokenDates(connections: { jira: JiraConnection | null; azureDevOps: AdoConnection | null }): { tool: Source; token: "read" | "write"; date: string }[] {
  const of = (tool: Source, connection: JiraConnection | AdoConnection | null) => [
    { tool, token: "read" as const, date: connection?.readTokenExpiresAt },
    { tool, token: "write" as const, date: connection?.writeTokenExpiresAt },
  ];
  return [...of("jira", connections.jira), ...of("azure-devops", connections.azureDevOps)].flatMap((token) => (token.date ? [{ ...token, date: token.date }] : []));
}
