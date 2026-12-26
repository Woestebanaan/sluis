/**
 * What the settings' values mean to the parts of sluis that use them (PLAN.md milestone 28). The
 * settings are flat lines, one id each (settings-list.ts); the sync, the apply path, the models,
 * the schedules and the notifications take shapes of their own (settings.ts, mapping.ts, jobs.ts,
 * notifications.ts). This file makes the one from the other, and nothing else does, so a
 * setting's id is spelled where it's declared, here and on the page.
 *
 * It also holds what goes the other way round: what sluis found in the tools as the layer under
 * the file (foundSettings), and what the api tells the page (settingsViewSchema).
 *
 * A connection's settings go by its name (connection-settings.ts; M40), so the list of
 * settings follows from the file's own lines: `readSettings` reads the layers with the
 * connections they have. The shapes here ask for a tool's connection, the one in use for it
 * (`connectionOfTool`, `linesOf`), and what uses them doesn't know its name.
 *
 * Pure like the rest of core: whoever calls hands in the values, the secrets' days, the time.
 */
import { z } from "zod";
import type { JobSchedules } from "./jobs";
import { mappingFoundSchema, USUAL_KINDS, type Mapping, type MappingFound } from "./mapping";
import type { NotificationSettings, TokenExpiry } from "./notifications";
import { SOURCE_LABELS } from "./board";
import {
  CONNECTION_LINE_NAMES,
  connectionLines,
  connectionNameOf,
  connectionOfEachTool,
  connectionRefsIn,
  connectionsThatCount,
  foundForConnections,
  settingsFor,
  siteSettingOf,
  connectionSettingId,
  connectionsNamedIn,
  mappingLines,
  OWN_CONNECTIONS,
  SETTINGS_TO_START,
  type ConnectionLines,
  type ConnectionRef,
  type MappingLines,
  unusedAmong,
} from "./connection-settings";
import { SOURCE_SLOT, sourceSchema, type Source } from "./schemas";
import { secretNameOf, type SavedSecret, type SecretUse } from "./secrets";
import type { AdoConnection, AiSettings, Connected, GithubConnection, JiraConnection } from "./settings";
import { resolveSettings, type ResolvedSettings, type SettingsLayers } from "./settings-layers";
import { OWN_SETTINGS, type Setting, type SettingId, type SettingList, type SettingsValues } from "./settings-list";
import { earliestDate, type Meta } from "./sync";
import { listWords } from "./words";

/**
 * The settings as a part of sluis reads them: the values in use now, and a count that goes up
 * whenever one changed, so what was built from them (readers, writers, model clients) knows
 * it's old. To read, never to change: only the app's own window changes a setting.
 */
export interface SettingsReader {
  values(): SettingsValues;
  revision(): number;
}

/** Every setting as it is when nothing sets it: a new installation, with each tool's connection under its own name and nothing in it, and a test that needs no more. */
export const DEFAULT_SETTINGS: SettingsValues = resolveSettings(SETTINGS_TO_START, {}).values as SettingsValues;

/** The settings as they're read: every value in use, what's wrong, and the connections there are with the list of settings they make. */
export interface SettingsRead extends Omit<ResolvedSettings<SettingList>, "values"> {
  values: SettingsValues;
  /** Every setting there is with these connections. */
  list: SettingList;
  /** The connections the file has, and one under its own name for each tool without one. */
  connections: ConnectionRef[];
  /** Those of them whose lines count: without one that waits for my yes to its tool. What sluis found in a tool is for the one read among these. */
  inUse: ConnectionRef[];
}

/**
 * Every setting's value from its layers (settings-layers.ts), with the connections the file's
 * own lines have: which settings there are follows from them. A connection whose lines say no
 * tool is no connection: its lines are passed over, and said once.
 */
export function readSettings(layers: SettingsLayers): SettingsRead {
  const file = layers.file ?? {};
  const { refs, written, toolless } = connectionRefsIn(file);
  const passed = new Set(toolless.map((one) => one.name));
  const lines = Object.fromEntries(Object.entries(file).filter(([id]) => !passed.has(connectionNameOf(id) ?? "")));
  const list = settingsFor(refs);
  const settle = (reading: readonly ConnectionRef[]) => resolveSettings(list, { ...layers, file: lines, found: foundForConnections(layers.found ?? {}, reading) });
  let inUse = refs;
  let resolved = settle(inUse);
  // With several of a tool, which one is read follows from the lines that count: one that waits for my yes to its tool takes nothing from the one in use.
  if (new Set(written.map((ref) => ref.tool)).size < written.length) {
    inUse = connectionsThatCount(refs, resolved.held);
    resolved = settle(inUse);
  }
  // Said at the connection's first line in the file.
  const about = [...toolless.map((one) => ({ ...one, kind: "unknown" as const })), ...unusedAmong(inUse).map((one) => ({ ...one, kind: "invalid" as const }))].map(({ name, kind, message }) => {
    const id = Object.keys(file).find((line) => connectionNameOf(line) === name);
    return { kind, ...(id === undefined ? {} : { id }), message };
  });
  return { ...resolved, values: resolved.values as SettingsValues, problems: [...about, ...resolved.problems], list, connections: refs, inUse };
}

/** Whether an id is a setting's, in a list: with the connections of a new installation when none is given. */
export const isSettingId = (id: string, list: SettingList = SETTINGS_TO_START): id is SettingId => Object.hasOwn(list, id);

// ---------------------------------------------------------------------------
// The connections
// ---------------------------------------------------------------------------

/** The connection in use for a tool: sluis reads one of each for now (connection-settings.ts, connectionOfEachTool). */
export function connectionOfTool<Tool extends Source>(values: SettingsValues, tool: Tool): (ConnectionRef & { tool: Tool }) | undefined {
  const ref = connectionOfEachTool(connectionsNamedIn(values))[tool];
  return ref ? { ...ref, tool } : undefined;
}

/**
 * Where each tool's connection in use is: its site or its organization, as its setting has it.
 * Nothing for a tool without a connection, or one whose connection has no such line. When this
 * differs, what was found in the tool and read from it is another place's.
 */
export function sitesOf(values: SettingsValues): Partial<Record<Source, unknown>> {
  return Object.fromEntries(
    sourceSchema.options.flatMap((tool) => {
      const ref = connectionOfTool(values, tool);
      const id = ref ? siteSettingOf(ref) : undefined;
      return id === undefined || values[id] === undefined ? [] : [[tool, values[id]]];
    }),
  );
}

/** The lines of a tool's connection in use, by the line's name. None for a tool without one. */
export const linesOf = <Tool extends Source>(values: SettingsValues, tool: Tool): Partial<ConnectionLines<Tool>> => {
  const ref = connectionOfTool(values, tool);
  return ref ? connectionLines(values, ref) : {};
};
/** The same of its part of the mapping. */
export const mappingLinesOf = <Tool extends Source>(values: SettingsValues, tool: Tool): Partial<MappingLines<Tool>> => {
  const ref = connectionOfTool(values, tool);
  return ref ? mappingLines(values, ref) : {};
};

export interface Connections {
  jira: JiraConnection | null;
  azureDevOps: AdoConnection | null;
  github: GithubConnection | null;
}

/**
 * The tools that are connected: Jira once its address, the account's email and a project are
 * set, Azure DevOps once its organization and a project are, GitHub once a Project is.
 */
export function connectedTools(values: SettingsValues): Connections {
  const [jira, azureDevOps, github] = [linesOf(values, "jira"), linesOf(values, "azure-devops"), linesOf(values, "github")];
  return {
    jira: jira.address && jira.email && jira.projects ? { baseUrl: jira.address, email: jira.email, projects: jira.projects } : null,
    azureDevOps: azureDevOps.organization && azureDevOps.projects ? { org: azureDevOps.organization, projects: azureDevOps.projects } : null,
    github: github.projects ? { projects: github.projects } : null,
  };
}

/**
 * The connections that are read, each with its name, what it's called and where it is (PLAN.md
 * M40): the one in use of each tool that's connected, since sluis reads one of a tool until an
 * item says which connection it's from. What a reader and a writer are built from.
 */
export function connectedOf(values: SettingsValues): Connected[] {
  const places = connectedTools(values);
  return sourceSchema.options.flatMap((tool) => {
    const ref = connectionOfTool(values, tool);
    const place = places[SOURCE_SLOT[tool]];
    return ref && place ? [{ ...place, name: ref.name, title: ref.title, tool } as Connected] : [];
  });
}

/** What a tool's connection in use is called: its title, or the tool's own name while it has none. */
const calledOf = (values: SettingsValues, tool: Source): string => connectionOfTool(values, tool)?.title ?? SOURCE_LABELS[tool];

/**
 * What each tool's connection still needs before anything is read from it, in the order its
 * rows are on the page: nothing for a tool that's connected, all of it for one not begun. A
 * token isn't among them: a saved token connects nothing by itself, and the page says so
 * with this where one is saved for a tool that lacks the rest.
 */
export function connectionNeeds(values: SettingsValues): { jira: string[]; azureDevOps: string[]; github: string[] } {
  const [jira, azureDevOps, github] = [linesOf(values, "jira"), linesOf(values, "azure-devops"), linesOf(values, "github")];
  return {
    github: github.projects ? [] : ["a Project"],
    jira: [jira.address ? undefined : "its address", jira.email ? undefined : "the account's email", jira.projects ? undefined : "a project"].flatMap((missing) => missing ?? []),
    azureDevOps: [azureDevOps.organization ? undefined : "its organization", azureDevOps.projects ? undefined : "a project"].flatMap((missing) => missing ?? []),
  };
}

/** A connection I started on and didn't finish: what it still lacks, with where to add it. Nothing for a tool that's connected, or not begun. */
export function unfinishedConnections(values: SettingsValues): string[] {
  const { jira, azureDevOps } = connectionNeeds(values);
  return [
    ...(jira.length > 0 && jira.length < 3 ? [`${calledOf(values, "jira")} isn't connected yet: it still needs ${listWords(jira)}. Add ${jira.length === 1 ? "it" : "them"} in Settings, under Connections.`] : []),
    ...(azureDevOps.length === 1 ? [`${calledOf(values, "azure-devops")} isn't connected yet: it still needs ${listWords(azureDevOps)}. Add it in Settings, under Connections.`] : []),
  ];
}

/** Whether a tool's connection has a line for a token of this use at all. */
export const hasTokenSetting = (tool: Source, token: SecretUse): boolean => CONNECTION_LINE_NAMES[tool].includes(TOKEN_LINE[token]);
/** The line of a connection that names its token, by the use it needs of the secret. */
const TOKEN_LINE: Record<SecretUse, string> = { read: "readToken", write: "writeToken" };

/** A secret as a setting names it: the setting, the secret's name, and what the setting needs it for. Nothing when the setting names none. */
export interface NamedSecret {
  id: SettingId;
  name: string;
  use: SecretUse;
}

const named = (values: SettingsValues, id: SettingId, use: SecretUse | undefined): NamedSecret | undefined => {
  const name = secretNameOf(values[id]);
  return name !== undefined && use ? { id, name, use } : undefined;
};

/** The secret a tool's read or write token is taken from: the one its connection names. */
export const tokenSecretOf = (values: SettingsValues, tool: Source, token: SecretUse): NamedSecret | undefined => {
  const ref = connectionOfTool(values, tool);
  return ref && hasTokenSetting(tool, token) ? named(values, connectionSettingId(ref.name, TOKEN_LINE[token]), token) : undefined;
};
/** The secret a model server's key is taken from. */
export const modelKeySecretOf = (values: SettingsValues, model: "chat" | "embeddings"): NamedSecret | undefined => {
  const id = model === "chat" ? "ai.chat.key" : "ai.duplicates.embeddingsKey";
  return named(values, id, (OWN_SETTINGS[id] as Setting).secret);
};

/**
 * Each token of a connected tool with the day it runs out, for the banner and the daily check's
 * warnings. The day is the secret's (secrets.ts); a token whose secret has none is left out.
 */
export function tokenDatesOf(values: SettingsValues, secrets: readonly Pick<SavedSecret, "name" | "expiresAt">[]): TokenExpiry[] {
  const connections = connectedTools(values);
  const tools = sourceSchema.options.filter((tool) => connections[SOURCE_SLOT[tool]]);
  return tools.flatMap((tool) =>
    (["read", "write"] as const).flatMap((token) => {
      const name = tokenSecretOf(values, tool, token)?.name;
      const date = secrets.find((secret) => secret.name === name)?.expiresAt;
      return date ? [{ tool, token, date }] : [];
    }),
  );
}

/** The banner warns about whichever of a tool's two tokens runs out first. */
export function tokenExpiryOf(dates: readonly TokenExpiry[]): Meta["tokenExpiry"] {
  const earliest = (tool: Source) => earliestDate(...dates.filter((token) => token.tool === tool).map((token) => token.date));
  return { jira: earliest("jira"), azureDevOps: earliest("azure-devops"), github: earliest("github") };
}

/** My person ids across the tools: for each, whom I chose, else whom its read token belongs to (the layer under the file). */
export function myIdsOf(values: SettingsValues): string[] {
  return [...new Set(sourceSchema.options.flatMap((tool) => linesOf(values, tool).me ?? []))];
}

// ---------------------------------------------------------------------------
// The mapping
// ---------------------------------------------------------------------------

/**
 * The mapping the readers and writers take. A tool has a part once the fields it can't do
 * without are known, found or chosen: Jira's story points and sprint fields, Azure DevOps's
 * story points field. GitHub's part has nothing it can't do without, so it's there once
 * GitHub is connected. Which boards are read is mine to say, so none is until I do; a GitHub
 * Project is its own board.
 */
export function mappingOf(values: SettingsValues): Mapping {
  const [jira, azureDevOps, github] = [mappingLinesOf(values, "jira"), mappingLinesOf(values, "azure-devops"), mappingLinesOf(values, "github")];
  return {
    ...(jira.storyPointsField && jira.sprintField && jira.rankField && jira.kinds && jira.priorities
      ? {
          jira: {
            storyPointsField: jira.storyPointsField,
            sprintField: jira.sprintField,
            rankField: jira.rankField,
            ...(jira.startDateField ? { startDateField: jira.startDateField } : {}),
            kinds: jira.kinds,
            priorities: jira.priorities,
          },
        }
      : {}),
    ...(azureDevOps.storyPointsField && azureDevOps.kinds && azureDevOps.resolvedStatus && azureDevOps.startDateField && azureDevOps.endDateFields && azureDevOps.timeZone && azureDevOps.boards
      ? {
          azureDevOps: {
            storyPointsField: azureDevOps.storyPointsField,
            kinds: azureDevOps.kinds,
            resolvedStatus: azureDevOps.resolvedStatus,
            startDateField: azureDevOps.startDateField,
            endDateFields: azureDevOps.endDateFields,
            timeZone: azureDevOps.timeZone,
            boards: azureDevOps.boards,
          },
        }
      : {}),
    ...(connectedTools(values).github && github.kinds && github.kindLabels && github.statuses ? { github: { kinds: github.kinds, kindLabels: github.kindLabels, statuses: github.statuses } } : {}),
    jiraBoards: jira.boards ?? [],
  };
}

/** What sluis found by itself: what each tool offers for the mapping, and whom each read token belongs to (null: the tool didn't say; left out: never asked). */
export interface FoundInTools {
  mapping: MappingFound;
  me: { jira?: string | null; azureDevOps?: string | null; github?: string | null };
}

/**
 * The layer under the file, by id (settings-layers.ts): the first field of each kind a tool
 * offers, Bug as a bug, and the read token's owner as me. A setting I chose in the file counts
 * over it; one I take out of the file goes back to it. No board is picked: that's mine.
 *
 * What's found is kept by tool, so the ids here are those of each tool's connection under its
 * own name; `foundForConnections` gives them to the connection in use for the tool, whatever
 * its name (until what's found is kept by connection, with M40's database step).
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
    ...(found.me.github ? { "connections.github.me": found.me.github } : {}),
  };
}

// ---------------------------------------------------------------------------
// AI, the schedules, the notifications
// ---------------------------------------------------------------------------

/**
 * AI as its users take it: a model is there once its address and its name are set. The
 * embeddings model only while the chat model is: while AI is off no model is asked (CLAUDE.md,
 * hard rule 10), so a scan compares words.
 */
export function aiSettingsOf(values: SettingsValues): AiSettings {
  const { "ai.chat.address": chatAddress, "ai.chat.model": chatModel, "ai.duplicates.embeddingsAddress": embeddingsAddress, "ai.duplicates.embeddingsModel": embeddingsModel } = values;
  const chat = chatAddress && chatModel ? { baseUrl: chatAddress, model: chatModel, reasoningEffort: values["ai.chat.effort"], judgeEffort: values["ai.duplicates.judgeEffort"] } : null;
  return {
    chat,
    embeddings: chat && embeddingsAddress && embeddingsModel ? { baseUrl: embeddingsAddress, model: embeddingsModel } : null,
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
// What the page gets and sends
// ---------------------------------------------------------------------------

const settingsProblemSchema = z.object({
  kind: z.enum(["syntax", "invalid", "unknown", "secret", "renamed", "moved", "twice", "held", "variable"]),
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
  /**
   * The settings in use from a line that names variables, by id, each as it's written:
   * `${variable:name}`, where `values` has it filled in (M38). A change of one starts from here.
   */
  written: z.record(z.string(), z.unknown()).default({}),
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
  /**
   * The connections there are: the ones the file has, and one under its own name for each tool
   * without one, to fill in. Which settings there are follows from them (connection-settings.ts,
   * settingsFor). One whose `tool` line waits for my yes is here too, with no value in use.
   */
  connections: z.array(z.object({ name: z.string(), tool: sourceSchema, title: z.string() })).default(() => [...OWN_CONNECTIONS]),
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
