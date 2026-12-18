/**
 * What the settings' values mean to the parts of sluis that use them (PLAN.md milestone 28). The
 * settings are flat lines, one id each (settings-list.ts); the sync, the apply path, the models,
 * the schedules and the notifications take shapes of their own (settings.ts, mapping.ts, jobs.ts,
 * notifications.ts). This file makes the one from the other, and nothing else does, so a
 * setting's id is spelled where it's declared, here and on the page.
 *
 * It also holds what goes the other way round: what sluis found in the tools as the layer under
 * the file (foundSettings), which lines a reset takes out, and what the api tells the page
 * (settingsViewSchema).
 *
 * Pure like the rest of core: whoever calls hands in the values, the secrets' days, the time.
 */
import { z } from "zod";
import type { JobSchedules } from "./jobs";
import { mappingFoundSchema, USUAL_KINDS, type Mapping, type MappingFound } from "./mapping";
import type { NotificationSettings, TokenExpiry } from "./notifications";
import type { ResetPart } from "./reset";
import type { Source } from "./schemas";
import { secretNameOf, type SavedSecret, type SecretUse } from "./secrets";
import type { AdoConnection, AiSettings, JiraConnection } from "./settings";
import { resolveSettings } from "./settings-layers";
import { settingPart, SETTINGS, settingSection, type Setting, type SettingId, type SettingSection, type SettingsValues } from "./settings-list";
import { earliestDate } from "./sync";

/**
 * The settings as a part of sluis reads them: the values in use now, and a count that goes up
 * whenever one changed, so what was built from them (readers, writers, model clients) knows
 * it's old. To read, never to change: only the app's own window changes a setting.
 */
export interface SettingsReader {
  values(): SettingsValues;
  revision(): number;
}

/** Every setting as it is when nothing sets it: a new installation, and a test that needs no more. */
export const DEFAULT_SETTINGS: SettingsValues = resolveSettings(SETTINGS, {}).values;

const settingIds = Object.keys(SETTINGS) as SettingId[];
export const isSettingId = (id: string): id is SettingId => Object.hasOwn(SETTINGS, id);

// ---------------------------------------------------------------------------
// The connections
// ---------------------------------------------------------------------------

export interface Connections {
  jira: JiraConnection | null;
  azureDevOps: AdoConnection | null;
}

/** The tools that are connected: Jira once its address, the account's email and a project are set, Azure DevOps once its organization and a project are. */
export function connectedTools(values: SettingsValues): Connections {
  const { "connections.jira.address": baseUrl, "connections.jira.email": email, "connections.jira.projects": projects } = values;
  const { "connections.azureDevOps.organization": org, "connections.azureDevOps.projects": adoProjects } = values;
  return {
    jira: baseUrl && email && projects ? { baseUrl, email, projects } : null,
    azureDevOps: org && adoProjects ? { org, projects: adoProjects } : null,
  };
}

/** A few things in a sentence: "its organization and a project", "its address, the account's email and a project". */
export const listWords = (words: string[]): string => (words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const list = listWords;

/**
 * What each tool's connection still needs before anything is read from it, in the order its
 * rows are on the page: nothing for a tool that's connected, all of it for one not begun. A
 * token isn't among them: a saved token connects nothing by itself, and the page says so
 * with this where one is saved for a tool that lacks the rest.
 */
export function connectionNeeds(values: SettingsValues): { jira: string[]; azureDevOps: string[] } {
  return {
    jira: [values["connections.jira.address"] ? undefined : "its address", values["connections.jira.email"] ? undefined : "the account's email", values["connections.jira.projects"] ? undefined : "a project"].flatMap((missing) => missing ?? []),
    azureDevOps: [values["connections.azureDevOps.organization"] ? undefined : "its organization", values["connections.azureDevOps.projects"] ? undefined : "a project"].flatMap((missing) => missing ?? []),
  };
}

/** A connection I started on and didn't finish: what it still lacks, with where to add it. Nothing for a tool that's connected, or not begun. */
export function unfinishedConnections(values: SettingsValues): string[] {
  const { jira, azureDevOps } = connectionNeeds(values);
  return [
    ...(jira.length > 0 && jira.length < 3 ? [`Jira isn't connected yet: it still needs ${list(jira)}. Add ${jira.length === 1 ? "it" : "them"} in Settings, under Connections.`] : []),
    ...(azureDevOps.length === 1 ? [`Azure DevOps isn't connected yet: it still needs ${list(azureDevOps)}. Add it in Settings, under Connections.`] : []),
  ];
}

/** The setting that names a tool's token, and the use it needs of the secret. */
const TOKEN_SETTINGS = {
  jira: { read: "connections.jira.readToken", write: "connections.jira.writeToken" },
  "azure-devops": { read: "connections.azureDevOps.readToken", write: "connections.azureDevOps.writeToken" },
} as const satisfies Record<Source, Record<SecretUse, SettingId>>;

/** A secret as a setting names it: the setting, the secret's name, and what the setting needs it for. Nothing when the setting names none. */
export interface NamedSecret {
  id: SettingId;
  name: string;
  use: SecretUse;
}

function namedBy(values: SettingsValues, id: SettingId): NamedSecret | undefined {
  const name = secretNameOf(values[id]);
  const use = (SETTINGS[id] as Setting).secret;
  return name !== undefined && use ? { id, name, use } : undefined;
}

/** The secret a tool's read or write token is taken from. */
export const tokenSecretOf = (values: SettingsValues, tool: Source, token: SecretUse): NamedSecret | undefined => namedBy(values, TOKEN_SETTINGS[tool][token]);
/** The secret a model server's key is taken from. */
export const modelKeySecretOf = (values: SettingsValues, model: "chat" | "embeddings"): NamedSecret | undefined => namedBy(values, model === "chat" ? "ai.chat.key" : "ai.duplicates.embeddingsKey");

/**
 * Each token of a connected tool with the day it runs out, for the banner and the daily check's
 * warnings. The day is the secret's (secrets.ts); a token whose secret has none is left out.
 */
export function tokenDatesOf(values: SettingsValues, secrets: readonly Pick<SavedSecret, "name" | "expiresAt">[]): TokenExpiry[] {
  const connections = connectedTools(values);
  const tools: Source[] = [...(connections.jira ? ["jira" as const] : []), ...(connections.azureDevOps ? ["azure-devops" as const] : [])];
  return tools.flatMap((tool) =>
    (["read", "write"] as const).flatMap((token) => {
      const name = tokenSecretOf(values, tool, token)?.name;
      const date = secrets.find((secret) => secret.name === name)?.expiresAt;
      return date ? [{ tool, token, date }] : [];
    }),
  );
}

/** The banner warns about whichever of a tool's two tokens runs out first. */
export function tokenExpiryOf(dates: readonly TokenExpiry[]): { jira: string | null; azureDevOps: string | null } {
  const earliest = (tool: Source) => earliestDate(...dates.filter((token) => token.tool === tool).map((token) => token.date));
  return { jira: earliest("jira"), azureDevOps: earliest("azure-devops") };
}

/** My person ids across the tools: for each, whom I chose, else whom its read token belongs to (the layer under the file). */
export function myIdsOf(values: SettingsValues): string[] {
  return [...new Set([values["connections.jira.me"], values["connections.azureDevOps.me"]].flatMap((id) => id ?? []))];
}

// ---------------------------------------------------------------------------
// The mapping
// ---------------------------------------------------------------------------

/**
 * The mapping the readers and writers take. A tool has a part once the fields it can't do
 * without are known, found or chosen: Jira's story points and sprint fields, Azure DevOps's
 * story points field. Which boards are read is mine to say, so none is until I do.
 */
export function mappingOf(values: SettingsValues): Mapping {
  const { "mapping.jira.storyPointsField": points, "mapping.jira.sprintField": sprint, "mapping.jira.startDateField": start } = values;
  const adoPoints = values["mapping.azureDevOps.storyPointsField"];
  return {
    ...(points && sprint
      ? {
          jira: {
            storyPointsField: points,
            sprintField: sprint,
            rankField: values["mapping.jira.rankField"],
            ...(start ? { startDateField: start } : {}),
            kinds: values["mapping.jira.kinds"],
            priorities: values["mapping.jira.priorities"],
          },
        }
      : {}),
    ...(adoPoints
      ? {
          azureDevOps: {
            storyPointsField: adoPoints,
            kinds: values["mapping.azureDevOps.kinds"],
            resolvedStatus: values["mapping.azureDevOps.resolvedStatus"],
            startDateField: values["mapping.azureDevOps.startDateField"],
            endDateFields: values["mapping.azureDevOps.endDateFields"],
            timeZone: values["mapping.azureDevOps.timeZone"],
            boards: values["mapping.azureDevOps.boards"],
          },
        }
      : {}),
    jiraBoards: values["mapping.jira.boards"],
  };
}

/** What sluis found by itself: what each tool offers for the mapping, and whom each read token belongs to (null: the tool didn't say; left out: never asked). */
export interface FoundInTools {
  mapping: MappingFound;
  me: { jira?: string | null; azureDevOps?: string | null };
}

/**
 * The layer under the file, by id (settings-layers.ts): the first field of each kind a tool
 * offers, Bug as a bug, and the read token's owner as me. A setting I chose in the file counts
 * over it; one I take out of the file goes back to it. No board is picked: that's mine.
 */
export function foundSettings(found: FoundInTools): Partial<Record<SettingId, unknown>> {
  const { jira, azureDevOps } = found.mapping;
  const first = <T>(id: SettingId, options: readonly T[] | undefined, of: (option: T) => unknown): Partial<Record<SettingId, unknown>> => (options?.[0] === undefined ? {} : { [id]: of(options[0]) });
  return {
    ...first("mapping.jira.storyPointsField", jira?.storyPoints, (field) => field.id),
    ...first("mapping.jira.sprintField", jira?.sprint, (field) => field.id),
    ...first("mapping.jira.rankField", jira?.rank, (field) => field.id),
    ...first("mapping.jira.startDateField", jira?.startDate, (field) => field.id),
    ...(jira ? { "mapping.jira.kinds": USUAL_KINDS } : {}),
    ...(azureDevOps && azureDevOps.storyPoints.length > 0 ? { "mapping.azureDevOps.storyPointsField": azureDevOps.storyPoints } : {}),
    ...(azureDevOps ? { "mapping.azureDevOps.kinds": USUAL_KINDS } : {}),
    ...(found.me.jira ? { "connections.jira.me": found.me.jira } : {}),
    ...(found.me.azureDevOps ? { "connections.azureDevOps.me": found.me.azureDevOps } : {}),
  };
}

// ---------------------------------------------------------------------------
// AI, the schedules, the notifications
// ---------------------------------------------------------------------------

/** AI as its users take it: a model is there once its address and its name are set. */
export function aiSettingsOf(values: SettingsValues): AiSettings {
  const { "ai.chat.address": chatAddress, "ai.chat.model": chatModel, "ai.duplicates.embeddingsAddress": embeddingsAddress, "ai.duplicates.embeddingsModel": embeddingsModel } = values;
  return {
    chat: chatAddress && chatModel ? { baseUrl: chatAddress, model: chatModel, reasoningEffort: values["ai.chat.effort"], judgeEffort: values["ai.duplicates.judgeEffort"] } : null,
    embeddings: embeddingsAddress && embeddingsModel ? { baseUrl: embeddingsAddress, model: embeddingsModel } : null,
    duplicates: values["ai.duplicates.enabled"],
  };
}

/** When the jobs on a clock run. */
export function jobSchedulesOf(values: SettingsValues): JobSchedules {
  return {
    poll: { on: values["jobs.syncChanges.enabled"], everyMinutes: values["jobs.syncChanges.everyMinutes"] },
    full: { on: values["jobs.fullSync.enabled"], at: values["jobs.fullSync.at"] },
    notifyDaily: { on: values["jobs.dailyCheck.enabled"], at: values["jobs.dailyCheck.at"] },
  };
}

/** Which kinds of notification show, and whether a comment's first words do. */
export function notificationSettingsOf(values: SettingsValues): NotificationSettings {
  return {
    kinds: { assigned: values["notifications.assigned"], comment: values["notifications.comment"], agent: values["notifications.agent"], sync: values["notifications.sync"], terminal: values["notifications.terminal"] },
    commentPreview: values["notifications.commentPreview"],
  };
}

// ---------------------------------------------------------------------------
// A change, and a reset
// ---------------------------------------------------------------------------

/** The part of Reset that puts a section of the page back as it was on the first start. Planning and Notifications have none. */
const RESET_OF_SECTION: Partial<Record<SettingSection, ResetPart>> = {
  connections: "connections",
  mapping: "connections",
  ai: "ai",
  terminals: "terminals",
  jobs: "jobs",
};

/**
 * The part of Reset that takes a setting's line, if one does: its section's, but for two parts
 * of AI, which a reset of AI leaves (reset.ts). The skills' settings go with Skills, a part of
 * Reset by itself that takes the skills folder too, and no part takes the MCP servers: both as
 * before they came under AI (2026-12-18). By the section and the part their ids name.
 */
function resetPartOf(id: SettingId): ResetPart | undefined {
  const [section, part] = [settingSection(id), settingPart(id)];
  if (section === "ai" && part === "skills") return "skills";
  if (section === "ai" && part === "mcp") return undefined;
  return RESET_OF_SECTION[section];
}

/** The lines a reset takes out of settings.jsonc (reset.ts): each chosen part's settings, back to their defaults. */
export function settingsResetBy(parts: readonly ResetPart[]): SettingId[] {
  return settingIds.filter((id) => {
    const part = resetPartOf(id);
    return part !== undefined && parts.includes(part);
  });
}

/** The secrets a reset takes along: the tokens the connections name, and the keys the models name. */
export function secretsResetBy(parts: readonly ResetPart[], values: SettingsValues): string[] {
  const named = [
    ...(parts.includes("connections") ? (["jira", "azure-devops"] as const).flatMap((tool) => (["read", "write"] as const).map((token) => tokenSecretOf(values, tool, token))) : []),
    ...(parts.includes("ai") ? [modelKeySecretOf(values, "chat"), modelKeySecretOf(values, "embeddings")] : []),
  ];
  return [...new Set(named.flatMap((secret) => secret?.name ?? []))];
}

// ---------------------------------------------------------------------------
// What the page gets and sends
// ---------------------------------------------------------------------------

const settingsProblemSchema = z.object({
  kind: z.enum(["syntax", "invalid", "unknown", "secret", "renamed", "twice", "held"]),
  id: z.string().optional(),
  line: z.number().int().optional(),
  message: z.string(),
});

/**
 * GET /api/settings: everything the page shows of settings.jsonc. No token is in it, since none
 * is in the file: a setting that needs one holds a secret's name.
 */
export const settingsViewSchema = z.object({
  /** Where settings.jsonc is on this computer. */
  file: z.string(),
  /** Whether this sluis can open the file in the computer's own editor (the desktop app can). */
  canOpen: z.boolean().default(false),
  /** CONNECTORS_MODE=fixtures: the app runs on sample data, and the connections aren't used. */
  sampleData: z.boolean(),
  /** Each setting's value in use, by id. A setting that isn't set is left out. */
  values: z.record(z.string(), z.unknown()),
  /** Where each value is from: its default, what sluis found in a tool, or the file. */
  from: z.record(z.string(), z.enum(["default", "found", "file"])),
  /** What counts for each setting without its line in the file: what Reset puts back. */
  withoutFile: z.record(z.string(), z.unknown()),
  /** What's wrong in the file, each with its line when it has one. */
  problems: z.array(settingsProblemSchema),
  /**
   * The restricted settings whose line was changed outside the app's window, by id, each with
   * what the line says. Such a line isn't used until I say so here (settings-layers.ts);
   * `values` has what counts meanwhile.
   */
  held: z.record(z.string(), z.unknown()),
  /** The line each setting is on in the file, by id, counted from 1: only the ones that have a line there. */
  lineNumbers: z.record(z.string(), z.number()).default({}),
  /** What the worker found in each connected tool to pick from, and when it last looked. */
  mappingFound: mappingFoundSchema,
});
export type SettingsView = z.infer<typeof settingsViewSchema>;

/** PATCH /api/settings: lines to write, by id, and ids to take out of the file. All or nothing. */
export const settingsChangeSchema = z.strictObject({
  set: z.record(z.string(), z.unknown()).default({}),
  reset: z.array(z.string()).default([]),
});
export type SettingsChange = z.input<typeof settingsChangeSchema>;

/**
 * POST /api/settings/confirm: the held settings I say yes to, each with what its line in the
 * file said when the page showed it. A yes is to that value and no other: a line that says
 * something else by the time the yes arrives stays held.
 */
export const settingsConfirmSchema = z.strictObject({
  lines: z.record(z.string(), z.unknown()).refine((lines) => Object.keys(lines).length > 0, { error: "Name at least one setting to use." }),
});
