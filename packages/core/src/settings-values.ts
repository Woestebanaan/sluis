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
 * connections they have. The shapes here are a connection's own, by its name and its tool
 * (`connectionsIn`, `linesOf`): several of a tool are read side by side.
 *
 * Pure like the rest of core: whoever calls hands in the values, the secrets' days, the time.
 */
import { byConnectionOrder } from "./ids";
import { z } from "zod";
import type { JobSchedules } from "./jobs";
import { mappingFoundSchema, USUAL_KINDS, type FoundOf, type Mapping, type MappingFound } from "./mapping";
import type { NotificationSettings, TokenExpiry } from "./notifications";
import { SOURCE_LABELS } from "./board";
import {
  CONNECTION_LINE_NAMES,
  connectionLines,
  connectionNameOf,
  mappingSettingId,
  connectionRefsIn,
  connectionsThatCount,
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
} from "./connection-settings";
import { sourceSchema, type Source } from "./schemas";
import { secretNameOf, type SavedSecret, type SecretUse } from "./secrets";
import type { AiSettings, Connected, ConnectionPlace } from "./settings";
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
  /** Those of them whose lines count: without one that waits for my yes to its tool. */
  inUse: ConnectionRef[];
}

/**
 * Every setting's value from its layers (settings-layers.ts), with the connections the file's
 * own lines have: which settings there are follows from them. A connection whose lines say no
 * tool is no connection: its lines are passed over, and said once.
 */
export function readSettings(layers: SettingsLayers): SettingsRead {
  const file = layers.file ?? {};
  const { refs, toolless } = connectionRefsIn(file);
  const passed = new Set(toolless.map((one) => one.name));
  const lines = Object.fromEntries(Object.entries(file).filter(([id]) => !passed.has(connectionNameOf(id) ?? "")));
  const list = settingsFor(refs);
  const resolved = resolveSettings(list, { ...layers, file: lines });
  // One whose `tool` line waits for my yes is no connection in use until then.
  const inUse = connectionsThatCount(refs, resolved.held);
  // Said at the connection's first line in the file.
  const about = [...toolless.map((one) => ({ ...one, kind: "unknown" as const })), ...sameSiteTwice(resolved.values, inUse).map((one) => ({ ...one, kind: "invalid" as const }))].map(({ name, kind, message }) => {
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

/** The connections in a reading of the settings, each with its tool and what it's called: every one whose lines count. */
export const connectionsIn = (values: SettingsValues): ConnectionRef[] => connectionsNamedIn(values);

/** A connection's own lines, by the line's name. */
export const linesOf = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }): Partial<ConnectionLines<Tool>> => connectionLines(values, ref);
/** The same of its part of the mapping. */
export const mappingLinesOf = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }): Partial<MappingLines<Tool>> => mappingLines(values, ref);

/** What a connection of each tool needs before anything is read from it, each with whether its lines have it, in the order its rows are on the page. */
const NEEDS: { [Tool in Source]: (lines: Partial<ConnectionLines<Tool>>) => readonly (readonly [string, boolean])[] } = {
  jira: (lines) => [["its address", Boolean(lines.address)], ["the account's email", Boolean(lines.email)], ["a project", Boolean(lines.projects)]],
  "azure-devops": (lines) => [["its organization", Boolean(lines.organization)], ["a project", Boolean(lines.projects)]],
  github: (lines) => [["a Project", Boolean(lines.projects)]],
};
const needsOf = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }) => NEEDS[ref.tool](linesOf(values, ref));

/** Where a connection of each tool is, from lines that have all it needs. */
const PLACE: { [Tool in Source]: (lines: Partial<ConnectionLines<Tool>>) => ConnectionPlace[Tool] | null } = {
  jira: (lines) => (lines.address && lines.email && lines.projects ? { baseUrl: lines.address, email: lines.email, projects: lines.projects } : null),
  "azure-devops": (lines) => (lines.organization && lines.projects ? { org: lines.organization, projects: lines.projects } : null),
  github: (lines) => (lines.projects ? { projects: lines.projects } : null),
};

/**
 * Where a connection is, once it's connected: Jira once its address, the account's email and a
 * project are set, Azure DevOps once its organization and a project are, GitHub once a Project
 * is. Null until then.
 */
export const placeOfConnection = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }): ConnectionPlace[Tool] | null => PLACE[ref.tool](linesOf(values, ref));

/**
 * Connections in the order they're read and written out in: tool by tool as the app lists the
 * tools, and a tool's own by name with the one under the tool's own name first (ids.ts,
 * byConnectionOrder). The first of a tool is the one a short id means, and the one that keeps
 * what two of them hold.
 */
const inOrder = <Ref extends Pick<ConnectionRef, "name" | "tool">>(refs: readonly Ref[]): Ref[] =>
  [...refs].sort((a, b) => sourceSchema.options.indexOf(a.tool) - sourceSchema.options.indexOf(b.tool) || byConnectionOrder(a.tool, a.name, b.name));

/**
 * The connections that are read, each with its name, what it's called and where it is (PLAN.md
 * M40): every one that's connected, several of a tool side by side. What a reader and a writer
 * are built from, one for each.
 */
export function connectedOf(values: SettingsValues): Connected[] {
  const refs = connectionsIn(values);
  const twice = new Set(sameSiteTwice(values, refs).map((one) => one.name));
  return inOrder(refs).flatMap((ref) => {
    const place = twice.has(ref.name) ? null : placeOfConnection(values, ref);
    return place ? [{ ...place, name: ref.name, title: ref.title, tool: ref.tool } as Connected] : [];
  });
}

/** The tools that have a connection that's connected. */
export const connectedTools = (values: SettingsValues): Source[] => sourceSchema.options.filter((tool) => connectedOf(values).some((one) => one.tool === tool));

/**
 * What a connection still needs before anything is read from it, in the order its rows are on
 * the page: nothing for one that's connected, all of it for one not begun. A token isn't among
 * them: a saved token connects nothing by itself, and the page says so with this where one is
 * saved for a connection that lacks the rest.
 */
export const connectionNeeds = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }): string[] =>
  needsOf(values, ref).flatMap(([what, there]) => (there ? [] : [what]));

/** A connection I started on and didn't finish: what it still lacks, with where to add it. Nothing for one that's connected, or not begun. */
export function unfinishedConnections(values: SettingsValues): string[] {
  return connectionsIn(values).flatMap((ref) => {
    const needs = connectionNeeds(values, ref);
    const begun = needs.length > 0 && needs.length < needsOf(values, ref).length;
    return begun ? [`${ref.title} isn't connected yet: it still needs ${listWords(needs)}. Add ${needs.length === 1 ? "it" : "them"} in Settings, under Connections.`] : [];
  });
}

/**
 * Where each connection is: its site or its organization, as its setting has it, by the
 * connection's name. Nothing for one whose tool has no such line, or that has none set. When
 * this differs, what was found in it and read from it is another place's.
 */
export function sitesOf(values: SettingsValues): Record<string, unknown> {
  return Object.fromEntries(
    connectionsIn(values).flatMap((ref) => {
      const id = siteSettingOf(ref);
      return id === undefined || values[id] === undefined ? [] : [[ref.name, values[id]]];
    }),
  );
}

/** A site as two connections' lines would have the same one: without case, and without what ends an address. */
const sameSite = (site: unknown): string => String(site).trim().toLowerCase().replace(/\/+$/, "");

/**
 * The connections that are of a site another connection is of already, each with what to do
 * (PLAN.md M40, choice 4): one site is read once, or every item of it would be here twice. The
 * first of them in their order keeps it; the others aren't read.
 */
export function sameSiteTwice(values: Readonly<Record<string, unknown>>, refs: readonly ConnectionRef[]): SameSite[] {
  const first = new Map<string, ConnectionRef>();
  const twice: SameSite[] = [];
  for (const ref of inOrder(refs)) {
    const id = siteSettingOf(ref);
    const site = id === undefined ? undefined : values[id];
    if (site === undefined || site === null || site === "") continue;
    const key = `${ref.tool} ${sameSite(site)}`;
    const other = first.get(key);
    if (!other) first.set(key, ref);
    else if (id !== undefined) {
      const what = SITE_WORD[ref.tool];
      const refusal = (holds: ConnectionRef) => `${holds.title} is a connection to this ${what} already, and one ${what} is read once. Add the project to ${holds.title} instead.`;
      twice.push({
        name: ref.name,
        setting: id,
        refusal: refusal(other),
        first: { name: other.name, setting: siteSettingOf(other) ?? id, refusal: refusal(ref) },
        message: `${ref.title} (${ref.name}) is of the same ${what} as ${other.title} (${other.name}): ${String(site)}. One ${what} is read once, so ${ref.name} isn't read. Give it another ${what}, or take it out in Settings, under Connections.`,
      });
    }
  }
  return twice;
}
/** A connection that's of a site another is of already. */
export interface SameSite {
  /** The connection that isn't read, by its name. */
  name: string;
  /** Its setting that says the site. */
  setting: string;
  /** What a change that would make it so is refused with, under that setting. */
  refusal: string;
  /** The connection that holds the site, which is read: its name, and the same two for a change of its own site that would make it so. */
  first: { name: string; setting: string; refusal: string };
  /** What a file that has it says, at the connection's first line. */
  message: string;
}
/** What a tool's site line names, in a sentence. */
const SITE_WORD: Record<Source, string> = { jira: "site", "azure-devops": "organization", github: "account" };

/** Whether a tool's connections have a line for a token of this use at all. */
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

/** The secret a connection's read or write token is taken from: the one its line names. */
export const tokenSecretOf = (values: SettingsValues, ref: Pick<ConnectionRef, "name" | "tool">, token: SecretUse): NamedSecret | undefined =>
  hasTokenSetting(ref.tool, token) ? named(values, connectionSettingId(ref.name, TOKEN_LINE[token]), token) : undefined;
/** The secret a model server's key is taken from. */
export const modelKeySecretOf = (values: SettingsValues, model: "chat" | "embeddings"): NamedSecret | undefined => {
  const id = model === "chat" ? "ai.chat.key" : "ai.duplicates.embeddingsKey";
  return named(values, id, (OWN_SETTINGS[id] as Setting).secret);
};

/**
 * Each token of a connection that's connected with the day it runs out, for the banner and the
 * daily check's warnings. The day is the secret's (secrets.ts); a token whose secret has none is
 * left out.
 */
export function tokenDatesOf(values: SettingsValues, secrets: readonly Pick<SavedSecret, "name" | "expiresAt">[]): TokenExpiry[] {
  return connectedOf(values).flatMap((one) =>
    (["read", "write"] as const).flatMap((token) => {
      const name = tokenSecretOf(values, one, token)?.name;
      const date = secrets.find((secret) => secret.name === name)?.expiresAt;
      return date ? [{ connection: one.name, title: one.title, tool: one.tool, token, date }] : [];
    }),
  );
}

/** The day the banner warns about for a connection: whichever of its two tokens runs out first. Null when neither has a day. */
export const tokenExpiryOf = (dates: readonly TokenExpiry[], connection: string): string | null =>
  earliestDate(...dates.filter((token) => token.connection === connection).map((token) => token.date));

/**
 * The connections as GET /api/meta tells them: each one that's read, with whether the api holds
 * a writer for it (`writable`) and the day its tokens run out. On sample data the api holds
 * writers for pretend tools that no line of the settings connects: those are told too, so the
 * sample's items can be changed as before.
 */
export function connectionsOfMeta(values: SettingsValues, dates: readonly TokenExpiry[], writable: readonly { name: string; tool: Source }[]): Meta["connections"] {
  const read = connectedOf(values).map((one) => ({ name: one.name, tool: one.tool, title: one.title, writable: writable.some((writer) => writer.name === one.name), tokenExpiry: tokenExpiryOf(dates, one.name) }));
  const named = connectionsIn(values);
  const pretend = writable
    .filter((writer) => !read.some((one) => one.name === writer.name))
    .map((writer) => ({ name: writer.name, tool: writer.tool, title: named.find((ref) => ref.name === writer.name)?.title ?? SOURCE_LABELS[writer.tool], writable: true, tokenExpiry: null }));
  return [...read, ...pretend];
}

/** My person ids across the connections: for each, whom I chose, else whom its read token belongs to (the layer under the file). */
export function myIdsOf(values: SettingsValues): string[] {
  return [...new Set(inOrder(connectionsIn(values)).flatMap((ref) => linesOf(values, ref).me ?? []))];
}

// ---------------------------------------------------------------------------
// The mapping
// ---------------------------------------------------------------------------

/** A connection's part of the mapping from its lines, by tool: there once the fields it can't do without are known. */
const MAPPING_OF: { [Tool in Source]: (lines: Partial<MappingLines<Tool>>) => Mapping } = {
  jira: (jira) => ({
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
    jiraBoards: jira.boards ?? [],
  }),
  "azure-devops": (azureDevOps) => ({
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
    jiraBoards: [],
  }),
  github: (github) => ({ ...(github.kinds && github.statuses ? { github: { kinds: github.kinds, statuses: github.statuses } } : {}), jiraBoards: [] }),
};

/**
 * The mapping a connection's reader and writer take: its own (PLAN.md M40), with the part of
 * its tool and no other. The part is there once the fields the tool can't do without are known,
 * found or chosen: Jira's story points and sprint fields, Azure DevOps's story points field.
 * GitHub's part has nothing it can't do without, so it's there once its lines are. Which
 * boards are read is mine to say, so none is until I do; a GitHub Project is its own board.
 */
export const mappingOf = <Tool extends Source>(values: SettingsValues, ref: { name: string; tool: Tool }): Mapping => MAPPING_OF[ref.tool](mappingLinesOf(values, ref));

/** What sluis found by itself: what each connection's tool offers for the mapping, and whom each read token belongs to (null: the tool didn't say; left out: never asked), by the connection's name. */
export interface FoundInTools {
  mapping: MappingFound;
  me: Readonly<Record<string, string | null>>;
}

/** What's found in a connection of each tool as the lines of its mapping it counts for, by the line's name. */
const FOUND_LINES: { [Tool in Source]: (found: FoundOf<Tool>) => Record<string, unknown> } = {
  jira: (jira) => {
    const first = (line: string, options: readonly { id: string }[]) => (options[0] === undefined ? {} : { [line]: options[0].id });
    return { ...first("storyPointsField", jira.storyPoints), ...first("sprintField", jira.sprint), ...first("rankField", jira.rank), ...first("startDateField", jira.startDate), kinds: USUAL_KINDS };
  },
  "azure-devops": (azureDevOps) => ({ ...(azureDevOps.storyPoints.length > 0 ? { storyPointsField: azureDevOps.storyPoints } : {}), kinds: USUAL_KINDS }),
  github: () => ({}),
};
const foundLines = <Tool extends Source>(found: FoundOf<Tool>): Record<string, unknown> => (FOUND_LINES[found.tool] as (found: FoundOf<Tool>) => Record<string, unknown>)(found);

/**
 * The layer under the file, by id (settings-layers.ts): for each connection sluis looked in,
 * the first field of each kind its tool offers, Bug as a bug, and the read token's owner as me.
 * A setting I chose in the file counts over it; one I take out of the file goes back to it. No
 * board is picked: that's mine. What's found is kept by connection (PLAN.md M40), so its ids
 * are that connection's own.
 */
export function foundSettings(found: FoundInTools): Partial<Record<SettingId, unknown>> {
  return Object.fromEntries([
    ...Object.entries(found.mapping).flatMap(([name, part]) => Object.entries(foundLines(part)).map(([line, value]) => [mappingSettingId(name, line), value])),
    ...Object.entries(found.me).flatMap(([name, person]) => (person ? [[connectionSettingId(name, "me"), person]] : [])),
  ]) as Partial<Record<SettingId, unknown>>;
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
