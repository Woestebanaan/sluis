/**
 * The shapes the parts of sluis take their settings in (PLAN.md milestone 24): a connection to
 * Jira or to Azure DevOps, AI (whether it's on, and the models it asks), and each of those with
 * its tokens opened, for the sync, the apply path and the models. The settings themselves are
 * lines of settings.jsonc since milestone 28 (settings-list.ts); settings-values.ts makes these
 * shapes from them, so what a reader or a model client is built from didn't change with the file.
 *
 * A token is never part of what the api sends back (CLAUDE.md, hard rule 7): it's a secret with
 * a name (secrets.ts), and the page learns only whether one is saved.
 */
import { z } from "zod";
import type { Mapping, MappingFound } from "./mapping";
import type { Source } from "./schemas";

// ---------------------------------------------------------------------------
// The connections
// ---------------------------------------------------------------------------

const text = z.string().trim();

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
});
export type JiraConnection = z.infer<typeof jiraConnectionSchema>;

export const adoConnectionSchema = z.object({
  /** The organization's name: the part after dev.azure.com/. */
  org: text.regex(/^[^\s/:]+$/, { error: "Give only the organization's name: the part after dev.azure.com/ in its address." }),
  projects: z
    .array(text.min(1, { error: "A project's name can't be empty." }))
    .min(1, { error: "Name at least one Azure DevOps project." })
    .transform(unique),
});
export type AdoConnection = z.infer<typeof adoConnectionSchema>;

/** A GitHub Project as sluis names one: its owner and number, "acme/1". */
const GITHUB_PROJECT = /^([A-Za-z0-9][A-Za-z0-9-]*)\/(\d+)$/;
/** A Project's address on github.com, an organization's or a person's, with whatever follows it (a view, a query). */
const GITHUB_PROJECT_ADDRESS = /^https:\/\/github\.com\/(?:orgs|users)\/([A-Za-z0-9][A-Za-z0-9-]*)\/projects\/(\d+)(?:[/?#].*)?$/;

/** A Project by its owner and number, or by its address, which is kept as the owner and number. */
const githubProject = text.transform((value, context) => {
  const match = GITHUB_PROJECT.exec(value) ?? GITHUB_PROJECT_ADDRESS.exec(value);
  if (match?.[1] && match[2]) return `${match[1]}/${Number(match[2])}`;
  context.addIssue({ code: "custom", message: "Give a Project by its owner and number, such as acme/1, or paste its address from github.com." });
  return z.NEVER;
});

/**
 * GitHub's connection: the Projects sluis reads (PLAN.md M34, choice 1), each as its owner and
 * number. github.com only, so there's no address to set.
 */
export const githubConnectionSchema = z.object({
  projects: z.array(githubProject).min(1, { error: "Name at least one GitHub Project." }).transform(unique),
});
export type GithubConnection = z.infer<typeof githubConnectionSchema>;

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
 * AI, as Settings keeps it (the AI section). There's no switch for it: AI is on while a chat
 * model is set, its address and its name, and off without one (decided 2026-12-12; until then
 * a setting of its own, `ai.enabled`, turned it on). Off, there's no agent and no writing help
 * in the app, and the duplicate judge and the embeddings aren't asked.
 */
export const aiSettingsSchema = z.object({
  /** The agent's model, its writing help's, and the duplicate judge's. AI is on with one, and only then. */
  chat: chatModelSchema.nullable(),
  /** For duplicate detection. Without it, or without a chat model, a scan compares words only. */
  embeddings: embeddingsModelSchema.nullable(),
  /** Whether duplicate detection runs: scans, and the embeddings job after a sync. It runs without a chat model too, by words. */
  duplicates: z.boolean(),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

export const NO_AI: AiSettings = { chat: null, embeddings: null, duplicates: false };

/** Whether AI is on: there's a chat model to ask. */
export const aiOn = (ai: Pick<AiSettings, "chat">): boolean => ai.chat !== null;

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
/** `context`: the tokens a question's conversation may hold, as the server said with the levels (llama.cpp's `n_ctx` of a slot). */
export const modelEffortsSchema = z.union([
  z.object({ efforts: z.array(z.string()), remembered: z.boolean().optional(), problem: z.string().optional(), context: z.number().int().positive().optional() }),
  z.object({ unknown: z.enum(["not-loaded", "not-said"]), problem: z.string().optional(), context: z.number().int().positive().optional() }),
]);
export type ModelEfforts = z.infer<typeof modelEffortsSchema>;

/**
 * The levels model servers named, kept for when a server can't say: llama.cpp's tells only
 * while the model is loaded, and unloads a model nobody asks. By address and model.
 */
export const modelEffortsFoundSchema = z.record(z.string(), z.object({ efforts: z.array(z.string()), at: z.string() }));
export type ModelEffortsFound = z.infer<typeof modelEffortsFoundSchema>;

/** The contexts model servers said, in tokens, kept for the same reason and by the same key: `sluis.chatContext` is the chat model's (variables.ts). */
export const modelContextsFoundSchema = z.record(z.string(), z.object({ context: z.number().int().positive(), at: z.string() }));

/**
 * What llama.cpp's server answers to GET /props, as far as it's read: what the model's chat
 * template can do, and a slot's context in tokens (docs/notes/llama-settings.md). Other servers
 * have no such thing.
 */
export const llamaPropsSchema = z.object({
  chat_template_caps: z
    .object({ supports_reasoning_effort: z.boolean().optional(), reasoning_effort_levels: z.array(z.string()).optional() })
    .optional(),
  // Read on its own: a context that isn't a count leaves the levels as they were said.
  default_generation_settings: z.object({ n_ctx: z.number().int().positive().optional().catch(undefined) }).optional().catch(undefined),
});

// ---------------------------------------------------------------------------
// What the services take
// ---------------------------------------------------------------------------

/**
 * The two keys secrets are sealed with, files in the desktop app's data folder. Every part holds
 * "settings"; only the public port's settings and apply routes hold "write", so the jobs, which
 * run in the same process, can't open a write token (milestone 26). Which one seals a secret
 * goes by what the secret is for (secrets.ts, keyOfUse).
 */
export type SettingsKeyName = "settings" | "write";

/** Where a connection of each tool is, and what it reads there. */
export interface ConnectionPlace {
  jira: JiraConnection;
  "azure-devops": AdoConnection;
  github: GithubConnection;
}

/**
 * A connection that's connected (PLAN.md M40): its name in settings.jsonc, what it's called,
 * the tool it's of, and where that is. What the readers and the writers are built from, one
 * for each.
 */
export type Connected<Tool extends Source = Source> = { [One in Tool]: { name: string; title: string; tool: One } & ConnectionPlace[One] }[Tool];

/** A connection with its token of one kind: missing when none is saved or this process can't open it. */
export type ConnectionAccess<Tool extends Source = Source> = Connected<Tool> & { token?: string };

/**
 * The connections with one kind of token opened: the read tokens for the worker, the write
 * tokens for the api's apply routes. One that isn't connected is left out; `token` is missing
 * when none is saved or this process can't open it, and `problems` says which and what to do.
 */
export interface ToolAccess {
  /** The connections that are read, one of a tool for now, each with its token where one opened. */
  connections: ConnectionAccess[];
  /** The mapping saved on the settings page. Without it no connected tool has a part. */
  mapping?: Mapping;
  /** What the worker found in the tools, for saying why a part is missing. */
  mappingFound?: MappingFound;
  problems: string[];
}

/**
 * The models as the worker uses them, with each one's key opened. `problems` says when a saved
 * key can't be. Each model is used once it's set: the embeddings model needs no chat model.
 */
export interface ModelAccess extends AiSettings {
  chatKey?: string;
  embeddingsKey?: string;
  problems: string[];
}

/** The chat model as the agent gets it from the api's internal port. Null: none is set, so AI is off. */
export const agentModelSchema = z.object({
  chat: z
    .object({
      baseUrl: z.string(),
      model: z.string(),
      reasoningEffort: z.string(),
      apiKey: z.string().optional(),
      /** Whether older tool results are cleared from what the model is sent as a question nears its context (`ai.chat.compaction`). Left out: on. */
      compaction: z.boolean().optional(),
    })
    .nullable(),
});
export type AgentModel = z.infer<typeof agentModelSchema>;

/** Where to add what's missing, as every message about a missing connection or model ends. */
export const SETTINGS_CONNECTIONS = "Settings, under Connections";
export const SETTINGS_AI = "Settings, under AI";

/** What a route says that is for a model while AI is off (CLAUDE.md, hard rule 10): it isn't there until a chat model is set. */
export const AI_IS_OFF = `AI is off, so this isn't there. It's on once a chat model is set in ${SETTINGS_AI}: its address and its name.`;
export const SETTINGS_SECRETS = "Settings, under Secrets";
