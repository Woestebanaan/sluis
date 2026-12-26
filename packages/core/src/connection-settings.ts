/**
 * A connection's settings, by tool (PLAN.md M40, "Several connections"). A connection is one
 * place of mine a tool is at: a site, an organization or an account, under a name of its own
 * that never changes. The lines a connection of each tool has are declared here once, with its
 * mapping's, and made into settings for each connection there is: `connections.<name>.<line>`
 * and `mapping.<name>.<line>` (settings-list.ts has the settings that aren't a connection's).
 *
 * Which connections there are is read from settings.jsonc's own lines (`connectionRefsIn`): a
 * name with a line under it. A connection says which tool it's of with its `tool` line. One
 * named after its tool (`jira`, `azureDevOps`, `github`, as every connection was before they
 * had names) needs none, so a file written before reads as it did, and each tool that has no
 * connection is offered one under that name, so there's something to fill in.
 *
 * Pure like the rest of core.
 */
import { z } from "zod";
import { SOURCE_LABELS } from "./board";
import { adoMappingSchema, githubMappingSchema, jiraMappingSchema, mappingSchema } from "./mapping";
import { SOURCE_SLOT, sourceSchema, type Source } from "./schemas";
import { secretReference, secretReferenceSchema } from "./secrets";
import { adoConnectionSchema, githubConnectionSchema, jiraConnectionSchema } from "./settings";
import { OWN_SETTINGS, type Setting, type SettingList, type ValuesOf } from "./settings-list";

/** A connection, as far as its lines' ids and titles need it: its name, its tool, and what it's called. */
export interface ConnectionRef {
  /** Its name in settings.jsonc and in every id of its settings. Fixed. */
  name: string;
  tool: Source;
  /** What it's called in the app: its `title` line, or its tool's name. */
  title: string;
}

/** The tool a name is the own name of: `jira` is Jira's. Undefined for a name of my own. */
export const toolNamed = (name: string): Source | undefined => sourceSchema.options.find((tool) => SOURCE_SLOT[tool] === name);

/**
 * A name of my own for a connection: lower-case letters, digits and hyphens, starting with a
 * letter. No dot, which parts an id. Lower case, because the name goes into its items' ids
 * (PLAN.md M40, choice 2) and two that differ by a capital would read as one. And not what a
 * tool is called in an id or a secret's name (`azure-devops`): that tool's own secrets would
 * be this connection's to start with.
 */
const NAME_OF_MY_OWN = /^[a-z][a-z0-9-]{0,39}$/;
const isToolsWord = (name: string): boolean => toolNamed(name) !== undefined || sourceSchema.safeParse(name).success;
/** Whether a connection can go by this name: a tool's own name for its connection, or a name of my own. */
export const isConnectionName = (name: string): boolean => toolNamed(name) !== undefined || (NAME_OF_MY_OWN.test(name) && !isToolsWord(name));
const CONNECTION_NAME_WORDS = "A connection's name is lower-case letters, digits and hyphens, starting with a letter, 40 at most, and no tool's name: work, client-acme.";

/**
 * What's wrong with a name for a connection I add, in words, or nothing: the rule above, a
 * tool's own name, which is that tool's connection already, and a name another connection has.
 */
export function newConnectionNameProblem(name: string, connections: readonly Pick<ConnectionRef, "name">[]): string | undefined {
  if (name === "") return "Give the connection a name, such as work.";
  if (isToolsWord(name)) return `${name} is a tool's own name. Give this connection a name of your own, such as work.`;
  if (!NAME_OF_MY_OWN.test(name)) return CONNECTION_NAME_WORDS;
  if (connections.some((one) => one.name === name)) return `There's a connection named ${name} already. Give this one another name.`;
  return undefined;
}
/** Whether a connection goes by its tool's own name. */
export const hasToolsName = (ref: Pick<ConnectionRef, "name" | "tool">): boolean => SOURCE_SLOT[ref.tool] === ref.name;
/** What a connection is called while it has no title of its own: its tool's name for the one under the tool's own name, else its own name, which tells it from another of that tool. */
const untitled = (ref: Pick<ConnectionRef, "name" | "tool">): string => (hasToolsName(ref) ? SOURCE_LABELS[ref.tool] : ref.name);
/** The connection a tool has under its own name. */
export const ownConnection = <Tool extends Source>(tool: Tool): ConnectionRef & { tool: Tool } => ({ name: SOURCE_SLOT[tool], tool, title: SOURCE_LABELS[tool] });

const setting = <Schema extends z.ZodType>(declaration: Setting<Schema>): Setting<Schema> => declaration;
const personId = z.string().trim().min(1, { error: "Give the person's id as sluis reads it from the tool, or leave this out to go by the read token." });

/**
 * How a connection's secrets are named to start with: after the connection. One under its
 * tool's own name keeps the names its secrets always had (`azure-devops.read`).
 */
const secretsStart = (ref: ConnectionRef): string => (hasToolsName(ref) ? ref.tool : ref.name);

/** The lines every connection has, whatever its tool: which tool it's of, what it's called, its tokens and who I am there. */
const shared = (ref: ConnectionRef) => {
  const tool = SOURCE_LABELS[ref.tool];
  const notThisTool = `The connection ${ref.name} is one of ${tool}: its "tool" is "${ref.tool}". A connection of another tool needs another name.`;
  return {
    tool: setting({
      title: `${ref.title}: tool`,
      description: `Which tool this connection is of: ${sourceSchema.options.join(", ")}. It's said when the connection is added, and never changes: another tool's connection is another connection.`,
      // A connection under its tool's own name needs no line to say so. Any other is no connection in use until its line counts: written
      // outside the app it waits for my yes like the lines that say where a token goes, since which tool it's of decides that too.
      schema: hasToolsName(ref) ? z.literal(ref.tool, { error: notThisTool }).default(ref.tool) : z.literal(ref.tool, { error: notThisTool }).optional(),
      follows: "connections",
      restricted: true,
    }),
    title: setting({
      title: `${ref.title}: shown as`,
      description: `What this connection is called in sluis: ${untitled(ref)}, while this is left out. Its name in settings.jsonc, ${ref.name}, stays as it is.`,
      schema: z
        .string()
        .trim()
        .min(1, { error: `Give the connection a name to show, or leave this out to call it ${untitled(ref)}.` })
        .max(40, { error: "A connection's shown name is 40 characters at most." })
        .optional(),
      examples: ["Work"],
    }),
    readToken: setting({
      title: `${ref.title}: read token`,
      description: `The secret that holds the token sluis reads ${tool} with, by its name on Settings, under Secrets. The token itself is never written in settings.jsonc.`,
      schema: secretReferenceSchema.default(secretReference(`${secretsStart(ref)}.read`)),
      follows: "connections",
      restricted: true,
      secret: "read",
    }),
    writeToken: setting({
      title: `${ref.title}: write token`,
      description: `The secret that holds the token a change you make is sent to ${tool} with. It has to be one saved for changing, which the background jobs can't open. Without one, ${tool}'s items are read-only here.`,
      schema: secretReferenceSchema.default(secretReference(`${secretsStart(ref)}.write`)),
      follows: "connections",
      restricted: true,
      secret: "write",
    }),
    me: setting({
      title: `This is me, in ${ref.title}`,
      description: `Which person you are in ${tool}, by the id sluis reads for people there. Leave it out to go by whom the read token belongs to.`,
      schema: personId.optional(),
    }),
  };
};

/**
 * The lines a connection of each tool has, in the order of its rows on the page: where it is,
 * what's read from it, its tokens and who I am there. `tool` and `title` come first in the file.
 */
const CONNECTION_LINES = {
  jira: (ref: ConnectionRef) => {
    const { tool, title, readToken, writeToken, me } = shared(ref);
    return {
      tool,
      title,
      address: setting({
        title: `${ref.title}'s address`,
        description:
          "Where your Jira site is, such as https://your-site.atlassian.net. A scoped token goes through Atlassian's gateway instead: https://api.atlassian.com/ex/jira/<cloudId>. Its tokens are saved in Settings, under Secrets.",
        schema: jiraConnectionSchema.shape.baseUrl.optional(),
        follows: "connections",
        restricted: true,
        examples: ["https://your-site.atlassian.net"],
      }),
      email: setting({
        title: `${ref.title} account's email`,
        description: "The email of the Atlassian account the tokens belong to.",
        schema: jiraConnectionSchema.shape.email.optional(),
        follows: "connections",
        examples: ["you@example.com"],
      }),
      projects: setting({
        title: `${ref.title} projects`,
        description: "The Jira projects sluis reads, each by its key.",
        schema: jiraConnectionSchema.shape.projects.optional(),
        follows: "connections",
        examples: [["SHOP", "OPS"]],
      }),
      readToken,
      writeToken,
      me,
    };
  },
  "azure-devops": (ref: ConnectionRef) => {
    const { tool, title, readToken, writeToken, me } = shared(ref);
    return {
      tool,
      title,
      organization: setting({
        title: `${ref.title} organization`,
        description: "The organization's name: the part after dev.azure.com/ in its address. Its tokens are saved in Settings, under Secrets.",
        schema: adoConnectionSchema.shape.org.optional(),
        follows: "connections",
        restricted: true,
        examples: ["your-organization"],
      }),
      projects: setting({
        title: `${ref.title} projects`,
        description: "The Azure DevOps projects sluis reads, each by its name.",
        schema: adoConnectionSchema.shape.projects.optional(),
        follows: "connections",
        examples: [["Webshop"]],
      }),
      readToken,
      writeToken,
      me,
    };
  },
  github: (ref: ConnectionRef) => {
    const { tool, title, readToken, writeToken, me } = shared(ref);
    return {
      tool,
      title,
      projects: setting({
        title: `${ref.title} Projects`,
        description: "The GitHub Projects sluis reads, each by its owner and number, such as acme/1, or by its address on github.com. Only the issues in a Project are read, from whichever repositories they're in.",
        schema: githubConnectionSchema.shape.projects.optional(),
        follows: "connections",
        examples: [["acme/1"]],
      }),
      readToken,
      writeToken,
      me,
    };
  },
} satisfies Record<Source, (ref: ConnectionRef) => Record<string, Setting>>;

/**
 * A connection's part of the mapping, by tool. sluis looks in a tool and finds most of these
 * itself; what's set is where it guessed wrong. A change has everything read again.
 */
const MAPPING_LINES = {
  jira: (ref: ConnectionRef) => ({
    storyPointsField: setting({
      title: `${ref.title}: story points field`,
      description: "The Jira field an issue's story points are in. Its id differs per site.",
      schema: jiraMappingSchema.shape.storyPointsField.optional(),
      follows: "mapping",
      restricted: true,
      examples: ["customfield_10016"],
    }),
    sprintField: setting({
      title: `${ref.title}: sprint field`,
      description: "The Jira field an issue's sprint is in. Its id differs per site.",
      schema: jiraMappingSchema.shape.sprintField.optional(),
      follows: "mapping",
      restricted: true,
      examples: ["customfield_10020"],
    }),
    rankField: setting({
      title: `${ref.title}: rank field`,
      description: "The Jira field that keeps an issue's place in the backlog.",
      schema: jiraMappingSchema.shape.rankField,
      follows: "mapping",
      restricted: true,
    }),
    startDateField: setting({
      title: `${ref.title}: start date field`,
      description: "The custom field Jira's timeline calls Start date; its id differs per site. With null, issues have a due date and no start.",
      schema: z.string().trim().min(1, { error: "Name the field that holds an issue's start date, or give null for none." }).nullable().optional(),
      follows: "mapping",
      restricted: true,
      examples: ["customfield_10015"],
    }),
    kinds: setting({
      title: `${ref.title}: kinds by issue type`,
      description: "Which kind an issue type is in sluis, by the type's name. A type that isn't named goes by its level in Jira's hierarchy.",
      schema: jiraMappingSchema.shape.kinds,
      follows: "mapping",
      restricted: true,
      examples: [{ Initiative: "epic" }],
    }),
    priorities: setting({
      title: `${ref.title}: priorities by name`,
      description: "Adds to the priority names sluis knows, or overrides them: 1 is Critical, 2 High, 3 Medium, 4 Low.",
      schema: jiraMappingSchema.shape.priorities,
      follows: "mapping",
      restricted: true,
      examples: [{ Blocker: 1 }],
    }),
    boards: setting({
      title: `${ref.title}: boards`,
      description: "The ids of the Jira boards that card places and sprints are read from.",
      schema: mappingSchema.shape.jiraBoards,
      follows: "mapping",
      examples: [[12, 40]],
    }),
  }),
  "azure-devops": (ref: ConnectionRef) => ({
    storyPointsField: setting({
      title: `${ref.title}: story points field`,
      description:
        "The field a work item's story points are in: StoryPoints (Agile), Effort (Scrum, Basic) or Size (CMMI). A list when projects use different processes: each item uses the first one it has.",
      schema: adoMappingSchema.shape.storyPointsField.optional(),
      follows: "mapping",
      restricted: true,
      examples: [["Microsoft.VSTS.Scheduling.StoryPoints"]],
    }),
    kinds: setting({
      title: `${ref.title}: kinds by work item type`,
      description: "Which kind a work item type is in sluis, by the type's name. A type that isn't named goes by its category in Azure DevOps.",
      schema: adoMappingSchema.shape.kinds,
      follows: "mapping",
      restricted: true,
      examples: [{ Issue: "story" }],
    }),
    resolvedStatus: setting({
      title: `${ref.title}: Resolved counts as`,
      description: "Whether a work item in Azure DevOps' Resolved category is still in progress, or done.",
      schema: adoMappingSchema.shape.resolvedStatus,
      follows: "mapping",
      restricted: true,
      choices: { in_progress: "Resolved is still in progress, until it's closed.", done: "Resolved is done." },
    }),
    startDateField: setting({
      title: `${ref.title}: start date field`,
      description: "The field a work item's start date is read from.",
      schema: adoMappingSchema.shape.startDateField,
      follows: "mapping",
      restricted: true,
    }),
    endDateFields: setting({
      title: `${ref.title}: end date fields`,
      description: "The fields a work item's end date is read from. Each item uses the first one that's set.",
      schema: adoMappingSchema.shape.endDateFields,
      follows: "mapping",
      restricted: true,
    }),
    timeZone: setting({
      title: `${ref.title}: time zone of dates`,
      description: "Where the people who pick dates are. Azure DevOps stores a picked day as its midnight there, so a date is read as the day it is in this time zone.",
      schema: adoMappingSchema.shape.timeZone,
      follows: "mapping",
      restricted: true,
      examples: ["Europe/Amsterdam", "America/New_York"],
    }),
    boards: setting({
      title: `${ref.title}: boards`,
      description: "The team boards that card places are read from, each by its project, team and backlog.",
      schema: adoMappingSchema.shape.boards,
      follows: "mapping",
      examples: [[{ project: "Webshop", team: "Webshop Team", backlog: "Stories" }]],
    }),
  }),
  github: (ref: ConnectionRef) => ({
    kinds: setting({
      title: `${ref.title}: kinds by issue type`,
      description: "Which kind an issue type is in sluis, by the type's name. A type that isn't named goes by its own name (Bug, Feature, Epic, Story, Task), and is a task otherwise.",
      schema: githubMappingSchema.shape.kinds,
      follows: "mapping",
      restricted: true,
      examples: [{ Incident: "bug" }],
    }),
    kindLabels: setting({
      title: `${ref.title}: kinds by label`,
      description: "Which kind an issue without a type is, by a label it has. The first of its labels that's named here counts; an issue with none of them is a task. To start with, the label bug makes a bug.",
      schema: githubMappingSchema.shape.kindLabels,
      follows: "mapping",
      restricted: true,
      examples: [{ bug: "bug", epic: "epic" }],
    }),
    statuses: setting({
      title: `${ref.title}: what a Status means`,
      description: "What a Project's Status option means in sluis, by the option's name: todo, in_progress or done. An option that isn't named goes by its name, and is to do when its name doesn't say.",
      schema: githubMappingSchema.shape.statuses,
      follows: "mapping",
      restricted: true,
      examples: [{ Triage: "todo", "On staging": "in_progress" }],
    }),
  }),
} satisfies Record<Source, (ref: ConnectionRef) => Record<string, Setting>>;

/** A connection's own lines, and its mapping's, as its tool has them: their values, by the line's name. */
export type ConnectionLines<Tool extends Source> = ValuesOf<ReturnType<(typeof CONNECTION_LINES)[Tool]>>;
export type MappingLines<Tool extends Source> = ValuesOf<ReturnType<(typeof MAPPING_LINES)[Tool]>>;

/** The id of a connection's line, and of a line of its mapping. */
export const connectionSettingId = (name: string, line: string): `connections.${string}` => `connections.${name}.${line}`;
const mappingSettingId = (name: string, line: string): `mapping.${string}` => `mapping.${name}.${line}`;

/**
 * The ids a connection's lines had before the settings were in sections (M36): `jira.address`.
 * Only the two tools there were then, under their own names, and only their own lines.
 */
const HAD_NO_SECTION: Partial<Record<Source, readonly string[]>> = {
  jira: ["address", "email", "projects", "readToken", "writeToken", "me"],
  "azure-devops": ["organization", "projects", "readToken", "writeToken", "me"],
};

/** A connection's settings by id: its own lines, in the order of its rows. */
export function connectionSettingsOf(ref: ConnectionRef): SettingList {
  const earlier = hasToolsName(ref) ? (HAD_NO_SECTION[ref.tool] ?? []) : [];
  const lines: Record<string, Setting> = CONNECTION_LINES[ref.tool](ref);
  return Object.fromEntries(Object.entries(lines).map(([line, declared]) => [connectionSettingId(ref.name, line), earlier.includes(line) ? { ...declared, was: [`${ref.name}.${line}`] } : declared]));
}

/** A connection's part of the mapping, by id. */
export function mappingSettingsOf(ref: ConnectionRef): SettingList {
  const lines: Record<string, Setting> = MAPPING_LINES[ref.tool](ref);
  return Object.fromEntries(Object.entries(lines).map(([line, declared]) => [mappingSettingId(ref.name, line), declared]));
}

/** A connection's own lines as they're in use, by the line's name: each was checked by its setting when the values were read. */
export function connectionLines<Tool extends Source>(values: Readonly<Record<string, unknown>>, ref: { name: string; tool: Tool }): ConnectionLines<Tool> {
  return Object.fromEntries(CONNECTION_LINE_NAMES[ref.tool].map((line) => [line, values[connectionSettingId(ref.name, line)]])) as ConnectionLines<Tool>;
}
/** The same of its part of the mapping. */
export function mappingLines<Tool extends Source>(values: Readonly<Record<string, unknown>>, ref: { name: string; tool: Tool }): MappingLines<Tool> {
  return Object.fromEntries(MAPPING_LINE_NAMES[ref.tool].map((line) => [line, values[mappingSettingId(ref.name, line)]])) as MappingLines<Tool>;
}

/** The names of a tool's lines, for one that asks which there are: a connection's own, and its mapping's. */
export const CONNECTION_LINE_NAMES: Record<Source, readonly string[]> = Object.fromEntries(sourceSchema.options.map((tool) => [tool, Object.keys(CONNECTION_LINES[tool](ownConnection(tool)))])) as Record<Source, string[]>;
export const MAPPING_LINE_NAMES: Record<Source, readonly string[]> = Object.fromEntries(sourceSchema.options.map((tool) => [tool, Object.keys(MAPPING_LINES[tool](ownConnection(tool)))])) as Record<Source, string[]>;

/** The connections in the order the page and the file list them: by what they're called, a tool's own first among its connections. */
const inSettingsOrder = (refs: readonly ConnectionRef[]): ConnectionRef[] =>
  [...refs].sort((a, b) => SOURCE_LABELS[a.tool].localeCompare(SOURCE_LABELS[b.tool]) || Number(hasToolsName(b)) - Number(hasToolsName(a)) || a.name.localeCompare(b.name));

const A_CONNECTIONS_LINE = /^(?:connections|mapping)\.([^.]+)\.[^.]+$/;
/** The connection an id is a line of, by its name. Undefined for a setting that's no connection's. */
export const connectionNameOf = (id: string): string | undefined => A_CONNECTIONS_LINE.exec(id)?.[1];
/** The line of its connection, or of its connection's mapping, an id names: `address` of `connections.jira.address`. */
export const connectionLineOf = (id: string): string | undefined => (connectionNameOf(id) === undefined ? undefined : id.split(".")[2]);

/** What a connection is called: its `title` line when that's one its check takes, else its tool's name. */
const titleOf = (written: unknown, ref: Pick<ConnectionRef, "name" | "tool">): string => {
  const title = typeof written === "string" ? written.trim() : "";
  return title === "" || title.length > 40 ? untitled(ref) : title;
};

/**
 * The line of a connection that says which site, organization or account it's of, by tool:
 * with another one there, what sluis found in the tool and what it read from it are another
 * place's. GitHub has none: it's github.com, by whichever account the token is of.
 */
const SITE_LINE: Record<Source, string | undefined> = { jira: "address", "azure-devops": "organization", github: undefined };
/** The setting that says where a connection is, or undefined for a tool that has none. */
export const siteSettingOf = (ref: Pick<ConnectionRef, "name" | "tool">): `connections.${string}` | undefined => {
  const line = SITE_LINE[ref.tool];
  return line === undefined ? undefined : connectionSettingId(ref.name, line);
};

/**
 * Every setting there would be once these lines are set too: a connection that a change adds
 * brings its own. More than a change may end with, never fewer: for checking each value by its
 * own setting before the store takes the change, which says what it refuses.
 */
export function settingsWith(connections: readonly ConnectionRef[], set: Readonly<Record<string, unknown>>): SettingList {
  const there = Object.fromEntries(connections.flatMap((ref) => [[connectionSettingId(ref.name, "tool"), ref.tool], [connectionSettingId(ref.name, "title"), ref.title]]));
  return settingsFor(connectionRefsIn({ ...there, ...set }).refs);
}

/**
 * Why an id is no setting's, in words: a connection's name that can't be one, a connection
 * that isn't there, or no such setting.
 */
export function noSettingWords(id: string, list: SettingList): string {
  const name = connectionNameOf(id);
  if (name === undefined || Object.hasOwn(list, connectionSettingId(name, "tool"))) return `There's no setting ${id}.`;
  if (!isConnectionName(name)) return `${JSON.stringify(name)} can't be a connection's name. ${CONNECTION_NAME_WORDS}`;
  return `There's no connection ${name}. Add it first, in Settings, under Connections.`;
}

/** The tool of the connection a setting is a line of, among these connections. Undefined for a setting that's no connection's. */
export function toolOfSetting(id: string, connections: readonly Pick<ConnectionRef, "name" | "tool">[]): Source | undefined {
  const name = connectionNameOf(id);
  return name === undefined ? undefined : connections.find((ref) => ref.name === name)?.tool;
}

/** The lists made so far, by their connections: the same connections give the same list, so what's built from one needn't be built again. */
const lists = new Map<string, SettingList>();
const MOST_LISTS_KEPT = 16;

/**
 * Every setting there is with these connections: each connection's own lines, each one's
 * mapping, and then the settings that are no connection's.
 */
export function settingsFor(refs: readonly ConnectionRef[]): SettingList {
  const ordered = inSettingsOrder(refs);
  const key = JSON.stringify(ordered.map((ref) => [ref.name, ref.tool, ref.title]));
  const made = lists.get(key);
  if (made) return made;
  const list = Object.assign({}, ...ordered.map(connectionSettingsOf), ...ordered.map(mappingSettingsOf), OWN_SETTINGS) as SettingList;
  if (lists.size >= MOST_LISTS_KEPT) lists.clear();
  lists.set(key, list);
  return list;
}

/**
 * The connections in use in a reading of the settings, each with its tool and what it's called:
 * every name whose `tool` is among the values. One whose `tool` line waits for my yes isn't,
 * so nothing of it is used until I've said so.
 */
export function connectionsNamedIn(values: Readonly<Record<string, unknown>>): ConnectionRef[] {
  const refs = Object.keys(values).flatMap((id): ConnectionRef[] => {
    const name = connectionNameOf(id);
    if (name === undefined || id !== connectionSettingId(name, "tool")) return [];
    const tool = sourceSchema.safeParse(values[id]);
    return tool.success ? [{ name, tool: tool.data, title: titleOf(values[connectionSettingId(name, "title")], { name, tool: tool.data }) }] : [];
  });
  return inSettingsOrder(refs);
}

/** Every setting there is in a reading of the settings: with the connections its values have. */
export const settingsOf = (values: Readonly<Record<string, unknown>>): SettingList => settingsFor(connectionsNamedIn(values));

/**
 * Whether a line stays in the file though it says what counts without it: a connection's `tool`,
 * which is what says the connection is there and of which tool. One under its tool's own name
 * needs none.
 */
export function staysWritten(id: string): boolean {
  const name = connectionNameOf(id);
  return name !== undefined && id === connectionSettingId(name, "tool") && toolNamed(name) === undefined;
}

/** A tool's connection under its own name, for each tool: what a new sluis offers to fill in. */
export const OWN_CONNECTIONS: readonly ConnectionRef[] = inSettingsOrder(sourceSchema.options.map(ownConnection));

export interface ConnectionsRead {
  /** The connections the lines have, and one under its own name for each tool that has none, in the settings' order. */
  refs: ConnectionRef[];
  /** Those of them the lines have: the ones that are written. */
  written: ConnectionRef[];
  /** The names with lines that say no tool sluis knows, or that no connection can have, so their lines are no settings: each with what to do. */
  toolless: { name: string; message: string }[];
}

/**
 * The connections a file's lines have, by id as they were read (an earlier id counts for the
 * setting it became): every name with a line under `connections` or `mapping`. Its tool is its
 * `tool` line's, or the tool it's named after. A tool with no connection at all gets one under
 * its own name, with nothing set, so its lines are there to fill in.
 */
export function connectionRefsIn(lines: Readonly<Record<string, unknown>>): ConnectionsRead {
  const names = new Set<string>();
  for (const id of Object.keys(lines)) {
    const name = connectionNameOf(id) ?? (lines[id] !== undefined ? connectionNameOf(EARLIER_OWN_IDS[id] ?? "") : undefined);
    if (name !== undefined) names.add(name);
  }
  const refs: ConnectionRef[] = [];
  const toolless: ConnectionsRead["toolless"] = [];
  const tools = sourceSchema.options.map((tool) => JSON.stringify(tool)).join(", ");
  for (const name of names) {
    const written = lines[connectionSettingId(name, "tool")];
    const said = sourceSchema.safeParse(written);
    const tool = toolNamed(name) ?? (said.success ? said.data : undefined);
    if (!isConnectionName(name)) {
      toolless.push({ name, message: `${JSON.stringify(name)} can't be a connection's name, so none of its lines are read. ${CONNECTION_NAME_WORDS} Give it another name in settings.jsonc.` });
    } else if (tool === undefined) {
      const lacks = written === undefined ? "doesn't say which tool it's of" : `says a tool sluis doesn't know`;
      toolless.push({ name, message: `The connection ${name} ${lacks}, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of ${tools}.` });
    } else {
      refs.push({ name, tool, title: titleOf(lines[connectionSettingId(name, "title")], { name, tool }) });
    }
  }
  const without = sourceSchema.options.filter((tool) => !refs.some((ref) => ref.tool === tool));
  return { refs: inSettingsOrder([...refs, ...without.map(ownConnection)]), written: inSettingsOrder(refs), toolless };
}

/**
 * The connection in use for each tool: sluis reads one site of a tool until an item's id says
 * which it's from (PLAN.md M40, "The connection in the database and the ids"). The one under
 * the tool's own name, else the first by name.
 */
export function connectionOfEachTool<Ref extends Pick<ConnectionRef, "name" | "tool">>(refs: readonly Ref[]): Partial<Record<Source, Ref>> {
  const inUse: Partial<Record<Source, Ref>> = {};
  for (const ref of [...refs].sort((a, b) => Number(hasToolsName(b)) - Number(hasToolsName(a)) || a.name.localeCompare(b.name))) inUse[ref.tool] ??= ref;
  return inUse;
}

/**
 * Of the connections a file has, those whose lines count: not one whose `tool` line waits for
 * my yes, which is no connection in use until then, and takes nothing from one that is.
 */
export const connectionsThatCount = (refs: readonly ConnectionRef[], held: Readonly<Record<string, unknown>>): ConnectionRef[] =>
  refs.filter((ref) => !Object.hasOwn(held, connectionSettingId(ref.name, "tool")));

/** The connections that aren't read because their tool has another that is, each with what to do: sluis reads one of a tool for now. */
export function unusedAmong(refs: readonly ConnectionRef[]): { name: string; message: string }[] {
  const inUse = connectionOfEachTool(refs);
  return refs
    .filter((ref) => inUse[ref.tool]?.name !== ref.name)
    .map((ref) => {
      const read = inUse[ref.tool]?.name ?? "";
      return { name: ref.name, message: `${SOURCE_LABELS[ref.tool]} has two connections, ${read} and ${ref.name}, and sluis reads one of a tool for now: ${read}. ${ref.name}'s lines are kept and not used. Take one of the two out of settings.jsonc.` };
    });
}

/**
 * Among ids, the lines that say which site or organization a connection of a tool is of: by
 * the line's name, which only that tool's connections have.
 */
export const siteSettingsAmong = (ids: readonly string[], tool: Source): string[] => ids.filter((id) => id.startsWith("connections.") && SITE_LINE[tool] !== undefined && connectionLineOf(id) === SITE_LINE[tool]);

/**
 * What sluis found in the tools, which it keeps by tool and so under each tool's own name, as
 * the lines of the connection in use for that tool. Until what's found is kept by connection
 * (PLAN.md M40, the database step).
 */
export function foundForConnections(found: Readonly<Record<string, unknown>>, refs: readonly ConnectionRef[]): Record<string, unknown> {
  const inUse = connectionOfEachTool(refs);
  return Object.fromEntries(
    Object.entries(found).map(([id, value]) => {
      const name = connectionNameOf(id);
      const tool = name === undefined ? undefined : toolNamed(name);
      const now = tool === undefined ? undefined : inUse[tool]?.name;
      return [name !== undefined && now !== undefined && now !== name ? id.replace(`.${name}.`, `.${now}.`) : id, value];
    }),
  );
}

/** Every setting there is on a new sluis: with each tool's connection under its own name. */
export const SETTINGS_TO_START: SettingList = settingsFor(OWN_CONNECTIONS);

/** Every id a setting had before (`was`), with its id of today. A connection's earlier ids are those of a tool's own. */
export const EARLIER_SETTING_IDS: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(SETTINGS_TO_START).flatMap(([id, declared]) => (declared.was ?? []).map((earlier) => [earlier, id])));
const EARLIER_OWN_IDS: Readonly<Record<string, string | undefined>> = EARLIER_SETTING_IDS;

/** The setting an id names in a list: its own, or one it had before (`was`). Undefined for none. */
export function settingIdNow(id: string, list: SettingList = SETTINGS_TO_START): string | undefined {
  if (Object.hasOwn(list, id)) return id;
  const now = Object.hasOwn(EARLIER_SETTING_IDS, id) ? EARLIER_SETTING_IDS[id] : undefined;
  return now !== undefined && Object.hasOwn(list, now) ? now : undefined;
}
