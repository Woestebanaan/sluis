/**
 * The list of settings (PLAN.md milestone 28): every setting that isn't a secret, declared once.
 * A connection's settings aren't in this file: each tool's are declared once in
 * connection-settings.ts and made for every connection there is (M40), and `settingsFor` there
 * gives the whole list, with this one after them.
 * What's kept in settings.jsonc in the data folder, the file's JSON Schema (settings-schema.ts),
 * the layers a value comes from (settings-layers.ts) and, in time, the Settings page all follow
 * from this list, as VS Code's follow from its own.
 *
 * How it stays open to what comes later:
 * - An id says where the Settings page shows it (M36, as VS Code's ids do): `section.part.name`,
 *   the page's section, the part of it the setting is in and its name, or `section.name` for one
 *   a section shows outside its parts. A part that is one setting is that setting
 *   (`terminals.pods`). The section and the part are read from the id (`settingSection`,
 *   `settingPart`); `SETTING_PARTS` has each section's parts, in the page's order, with their
 *   titles, which the page, the command bar, a new file's comments and the agent's reading take.
 *   The list's own order is the page's. In camelCase, and no id is the start of another, so the
 *   file could be written as nested objects one day without two meanings for one line.
 * - One id holds one thing I'd change on its own, so a wrong value takes nothing else along. An
 *   object or a list is one setting only when it's one thing: the kinds by type name, the boards.
 * - A setting's schema says what it is when nothing sets it: `.default(…)`, or `.optional()` for
 *   one that's simply not set until I or sluis fill it in. The checks and their sentences are
 *   the ones the forms have (settings.ts, mapping.ts, jobs.ts), not a second set.
 * - A setting that gets a new name keeps the old one in `was`: the file is still read by it, and
 *   says so. The file has no version number; each setting carries its own history.
 * - No setting holds a token or a key (CLAUDE.md, hard rule 7): those stay sealed in the
 *   database. A setting that needs one names it, `${secret:name}` (secrets.ts), and takes nothing
 *   else; any other line that looks like a token is refused where the file is read.
 */
import { ALL_TOOLS, SOURCE_LABELS } from "./board";
import { z } from "zod";
import { DEFAULT_FIELD_AGENT_CALLS, FIELD_AGENT_CALLS } from "./field-agents";
import { DEFAULT_JOB_SCHEDULES, JOB_NAMES, jobSchedulesSchema } from "./jobs";
import { NOTIFICATION_KIND_LABELS, type NotificationKind } from "./notifications";
import { dayCountSchema } from "./plan";
import { secretReference, secretReferenceSchema, type SecretUse } from "./secrets";
import { SOURCE_SLOT, sourceSchema } from "./schemas";
import { aiSettingsSchema } from "./settings";
import { DEFAULT_SHORTCUTS, SHORTCUT_WORDS, shortcutSchema, type ShortcutId } from "./shortcuts";
import { mcpServersSchema, mcpToolsSchema, secretsOfMcpServers, sluisToolsOffSchema } from "./mcp-servers";
import { skillsOnSchema } from "./skills";
import { DEFAULT_KUBECONFIG, DEFAULT_MEMORY_GB, DEFAULT_REMOVE_AFTER_HOURS, enabledContextsSchema, kindsOfToday, kubeconfigFilesSchema, removeAfterHoursSchema, terminalProfilesSchema } from "./terminals";

/**
 * The sections of the Settings page that hold settings, in the page's order: each id's first
 * part. Variables, Secrets and About hold none. Skills and MCP servers were sections until
 * 2026-12-18 and are parts of AI since.
 */
export const SETTING_SECTIONS = ["connections", "mapping", "ai", "terminals", "shortcuts", "planning", "notifications", "jobs"] as const;
export type SettingSection = (typeof SETTING_SECTIONS)[number];

/** What each section is called: on the page, and over its settings in a new settings.jsonc (settings-new-file.ts). */
export const SETTING_SECTION_LABELS = {
  connections: "Connections",
  mapping: "Mapping",
  ai: "AI",
  terminals: "Terminals",
  shortcuts: "Keyboard shortcuts",
  planning: "Planning",
  notifications: "Notifications",
  jobs: "Background jobs",
} as const satisfies Record<SettingSection, string>;

/**
 * Each section's parts, in the page's order, each by its key, which is the second part of the
 * ids in it, with its title on the page: a heading there, and in a new settings.jsonc. Keyboard
 * shortcuts, Planning and Notifications have none. Connections' and Mapping's parts are the
 * connections there are, each by its name (connection-settings.ts), so they aren't listed here.
 */
export const SETTING_PARTS = {
  connections: {},
  mapping: {},
  ai: { chat: "Chat model", memories: "Memories", skills: "Skills", mcp: "MCP servers", duplicates: "Duplicate detection" },
  terminals: { clusters: "Clusters", pods: "Pods" },
  shortcuts: {},
  planning: {},
  notifications: {},
  jobs: { syncChanges: JOB_NAMES.poll, fullSync: JOB_NAMES.full, dailyCheck: JOB_NAMES.notifyDaily },
} as const satisfies Record<SettingSection, Readonly<Record<string, string>>>;

export type SettingPart<Section extends SettingSection = SettingSection> = Section extends SettingSection ? keyof (typeof SETTING_PARTS)[Section] & string : never;

/** The section an id is in: its first part. Undefined for one that names no section (an earlier id, or none). */
export function settingSection(id: SettingId): SettingSection;
export function settingSection(id: string): SettingSection | undefined;
export function settingSection(id: string): SettingSection | undefined {
  const first = id.slice(0, id.indexOf("."));
  return (SETTING_SECTIONS as readonly string[]).includes(first) ? (first as SettingSection) : undefined;
}

/** The sections whose parts are the connections, each by its name. */
const BY_CONNECTION: readonly SettingSection[] = ["connections", "mapping"];
export const isConnectionsSection = (section: SettingSection): boolean => BY_CONNECTION.includes(section);

/** The part of its section an id is in: its second part, when that's one of the section's parts, or a connection's name. */
export function settingPart(id: string): string | undefined {
  const section = settingSection(id);
  const [, second, third] = id.split(".");
  if (!section || second === undefined) return undefined;
  if (isConnectionsSection(section)) return third === undefined ? undefined : second;
  return Object.hasOwn(SETTING_PARTS[section], second) ? second : undefined;
}

/**
 * The parts of the settings that are for a model, and the settings elsewhere that are: the page,
 * the command bar and their searches show them only while AI is on (CLAUDE.md, hard rule 10).
 * Of AI there stay the chat model, which turns it on, and duplicate detection's switch, which
 * needs no model: by words a scan works without one.
 */
const AI_ONLY_PARTS: Readonly<Partial<Record<SettingSection, readonly string[]>>> = { ai: ["memories", "skills", "mcp"] };
const AI_ONLY_SETTINGS: ReadonlySet<SettingId> = new Set<SettingId>(["ai.duplicates.embeddingsAddress", "ai.duplicates.embeddingsKey", "ai.duplicates.embeddingsModel", "ai.duplicates.judgeEffort", "notifications.agent", "shortcuts.memories"]);

/** Whether a part of a section is for a model, so it shows only while AI is on. */
export const isAiOnlyPart = (section: SettingSection, part: string): boolean => AI_ONLY_PARTS[section]?.includes(part) ?? false;

/** Whether a setting is for a model, so it shows only while AI is on: in a part that is, or one of its own. */
export function isAiOnlySetting(id: SettingId): boolean {
  const part = settingPart(id);
  return AI_ONLY_SETTINGS.has(id) || (part !== undefined && isAiOnlyPart(settingSection(id), part));
}

/**
 * What each connection is called, by its name: what a part of Connections and of Mapping is
 * titled. Left out, a connection under its tool's own name is called by its tool, and any other
 * by its name.
 */
export type ConnectionTitles = Readonly<Record<string, string>>;
const TOOLS_OWN_TITLES: ConnectionTitles = Object.fromEntries(sourceSchema.options.map((tool) => [SOURCE_SLOT[tool], SOURCE_LABELS[tool]]));

/** Where an id is, in words, as the page and the command bar say it: "AI › MCP servers", or "Planning". */
export function settingPlaceWords(id: string, connections?: ConnectionTitles): string | undefined {
  const section = settingSection(id);
  if (!section) return undefined;
  const part = settingPart(id);
  return part ? `${SETTING_SECTION_LABELS[section]} › ${partTitle(section, part, connections)}` : SETTING_SECTION_LABELS[section];
}

/** A part's title. */
export function partTitle(section: SettingSection, part: string, connections: ConnectionTitles = TOOLS_OWN_TITLES): string {
  if (isConnectionsSection(section)) return (Object.hasOwn(connections, part) ? connections[part] : undefined) ?? TOOLS_OWN_TITLES[part] ?? part;
  return (SETTING_PARTS[section] as Readonly<Record<string, string>>)[part] ?? part;
}

/**
 * What has to happen after a setting changed, besides the page showing it: the readers and
 * writers are built again and a new connection is read ("connections"), everything is read again
 * with the new mapping ("mapping"), the model clients are built again ("ai"), or the jobs get
 * their new times ("schedules"). A setting without one is read where it's used.
 */
export type SettingEffect = "connections" | "mapping" | "ai" | "schedules" | "mcp";

export interface Setting<Schema extends z.ZodType = z.ZodType> {
  /** The row's name on the page, and the schema's title. */
  title: string;
  /** What it does, in a sentence or two, for the page and for an editor's hover. */
  description: string;
  /** The check. What it gives for nothing (`undefined`) is the default. */
  schema: Schema;
  follows?: SettingEffect;
  /**
   * It decides where a token is sent, what an Apply writes, whether something of the agent's
   * waits for my click, or where a terminal may run and with what. A change to it that wasn't
   * made in the app's own window isn't to be used until I've said so there (hard rules 1 and 9).
   */
  restricted?: true;
  /**
   * Its value names a secret, `${secret:name}`, of this use: "read" for what the sync and the
   * models open, "write" for what only an Apply may.
   */
  secret?: SecretUse;
  /**
   * Its value names secrets inside it, each as `${secret:name}` among other text, all of them for
   * reading: the MCP servers' environments, headers and addresses. Secrets lists what uses each.
   */
  secretsIn?: (value: unknown) => readonly string[];
  /**
   * The ids it had before. The file is still read by them, and Settings offers to rename such
   * lines (M36); a proposal of the agent's under one is for this setting.
   */
  was?: readonly string[];
  /**
   * Turns a value as an earlier sluis wrote it into how it's written now, before its variables
   * are filled in and it's checked: of the file's line and of what I said yes to alike, so an
   * upgrade by itself asks for no yes.
   */
  ofToday?: (written: unknown) => unknown;
  /** A value or two, for the schema and for an empty field. */
  examples?: readonly unknown[];
  /** For a setting that's one of a few values: what each one means. */
  choices?: Readonly<Record<string, string>>;
}

export type SettingList = Readonly<Record<string, Setting>>;

/** Each setting's value as it's used: checked and tidied, with its default where it has one. */
export type ValuesOf<List extends SettingList> = { [Id in keyof List & string]: z.output<List[Id]["schema"]> };

const setting = <Schema extends z.ZodType>(declaration: Setting<Schema>): Setting<Schema> => declaration;

const chatModel = aiSettingsSchema.shape.chat.unwrap().shape;
const embeddingsModel = aiSettingsSchema.shape.embeddings.unwrap().shape;
const schedules = jobSchedulesSchema.shape;

/** A shortcut (shortcuts.ts): its keys, or an empty text for none. */
const shortcut = (id: ShortcutId) =>
  setting({
    title: SHORTCUT_WORDS[id].label,
    description: `The keyboard shortcut that ${SHORTCUT_WORDS[id].does}. Written as mod+1, where mod is ⌘ on a Mac and Ctrl elsewhere; ctrl, alt and shift go in front too, and or goes between two that both do. Empty for none.`,
    schema: shortcutSchema(id).default(DEFAULT_SHORTCUTS[id]),
    examples: [DEFAULT_SHORTCUTS[id], "mod+shift+g"],
  });

/** Whether a kind of notification shows (notifications.ts): on to start with. */
const notificationKind = (kind: NotificationKind) =>
  setting({ title: NOTIFICATION_KIND_LABELS[kind].label, description: NOTIFICATION_KIND_LABELS[kind].description, schema: z.boolean().default(true) });

/** The settings that are no connection's. A connection's own, and its mapping's, are made from its tool's lines for each connection there is (connection-settings.ts). */
export const OWN_SETTINGS = {
  // -------------------------------------------------------------------------
  // AI. A model's key is saved in the app, with the address it's for. There's no switch: AI is
  // on while the chat model's address and name are set (settings.ts, aiOn).
  // -------------------------------------------------------------------------
  "ai.chat.address": setting({
    title: "Chat model: address",
    description:
      "The address of the server with the model for the agent, its writing help and the duplicate judge. AI is on while this and the model's name are set, and off without them: there's no other switch. Any server that speaks OpenAI's API works. Its key is saved in Settings, under Secrets.",
    schema: chatModel.baseUrl.optional(),
    follows: "ai",
    restricted: true,
    examples: ["http://localhost:8080/v1"],
  }),
  "ai.chat.key": setting({
    title: "Chat model: key",
    description: "The secret that holds the chat model server's key, by its name on Settings, under Secrets. A server that asks for none needs none saved.",
    schema: secretReferenceSchema.default(secretReference("chat.key")),
    follows: "ai",
    restricted: true,
    secret: "read",
  }),
  "ai.chat.model": setting({
    title: "Chat model: name",
    description: "The chat model, as its server names it.",
    schema: chatModel.model.optional(),
    follows: "ai",
  }),
  "ai.chat.effort": setting({
    title: "Agent effort",
    description: "How much the chat model thinks before it answers the agent. A level is the model's own, so which ones there are differs per model.",
    schema: chatModel.reasoningEffort,
    follows: "ai",
    examples: ["low", "high"],
  }),
  "ai.chat.compaction": setting({
    title: "Compaction",
    description:
      "Whether the agent clears older tool results from what the chat model is sent when a question or a field's press nears the model's context, so it can read on: the oldest go first and never the newest, each a line that says it was cleared, and the agent can ask the tool again. Off, one that fills the context answers with what it has. The conversation in the sidebar keeps every result either way.",
    schema: z.boolean().default(true),
  }),
  "ai.memories.knowledge": setting({
    title: "General knowledge",
    description:
      "Whether the agent in the sidebar reads the general knowledge with every question, and proposes what to add to it as you talk. Off, it reads none of it, and the sentences wait as they are under Memories, in the menu on the left.",
    schema: z.boolean().default(true),
  }),
  "ai.memories.enabled": setting({
    title: "Field agents",
    description:
      "Whether a field of a work item can have an agent: the button that writes its title, improves its description or suggests a value for it, from what that field's memory says. Off, no field shows one, and the memories wait as they are under Memories, in the menu on the left.",
    schema: z.boolean().default(true),
  }),
  "ai.memories.askBeforeSaving": setting({
    title: "Ask before saving a memory",
    description:
      "Whether a change the chat agent proposes to a memory, the general knowledge or a field's, waits for your click on Save, shown whole. Off, it's saved at once as the agent's, and Memories, in the menu on the left, says what it changed. A memory is said to the model every time it's used.",
    schema: z.boolean().default(true),
    restricted: true,
  }),
  "ai.memories.fieldAgentCalls": setting({
    was: ["ai.fieldAgents.calls"],
    title: "Model calls at a field",
    description:
      "How many times a field's agent may call the model when you press its button at a field you choose or set, such as Priority: its reading of other items, one call for its answer, and one more when that answer wasn't something the field takes. Fewer is quicker; more lets it read further before it answers. Automatic (auto) is 3, and 5 while a tool of an MCP server is on, since a web page takes one call to open and another to read.",
    schema: z.literal(FIELD_AGENT_CALLS).default(DEFAULT_FIELD_AGENT_CALLS),
  }),

  // Skills (PLAN.md M29): how a kind of task is done, written down in skills/ in the data folder.
  // The agent reads the ones that are on and may write one; only I switch one on. In AI since
  // 2026-12-18, and their ids say so since M36.
  "ai.skills.enabled": setting({
    was: ["skills.enabled"],
    title: "Use skills",
    description: "Whether the agent in the sidebar is told of the skills that are on, and can write one. Off, they stay where they are and it knows of none.",
    schema: z.boolean().default(true),
  }),
  "ai.skills.on": setting({
    was: ["skills.on"],
    title: "Skills",
    description:
      "The skills the agent has, by name. Each is a folder in skills, in sluis's data folder, with a SKILL.md. The agent sees the name and the description of each one that's on with every question, and reads the rest when a question fits. A skill that isn't here is off.",
    schema: skillsOnSchema.default([]),
    restricted: true,
    examples: [["read-web-pages"]],
  }),
  "ai.skills.askBeforeSaving": setting({
    was: ["skills.askBeforeSaving"],
    title: "Ask before saving a skill",
    description:
      "Whether a skill the agent writes, or a change it makes to one, waits for your click on Save, shown whole. Off, it's saved at once, and Skills says what it wrote. A new skill is off until you switch it on either way.",
    schema: z.boolean().default(true),
    restricted: true,
  }),

  // MCP servers (PLAN.md M32): servers whose tools the chat's and the fields' agents may use, and
  // that New terminal can give a terminal. sluis adds none and switches on no tool by itself.
  // In AI since 2026-12-18, as the skills are.
  "ai.mcp.servers": setting({
    was: ["mcp.servers"],
    title: "MCP servers",
    description:
      "The MCP servers sluis knows, each by its name, as other programs keep them under mcpServers: the command sluis starts it with, its arguments and its env, or its url and headers. A key is named as ${secret:name}, never written here, and never in the arguments.",
    schema: mcpServersSchema.default({}),
    follows: "mcp",
    restricted: true,
    secretsIn: secretsOfMcpServers,
    examples: [{ playwright: { command: "npx", args: ["@playwright/mcp@0.0.87"] } }],
  }),
  "ai.mcp.tools": setting({
    was: ["mcp.tools"],
    title: "MCP servers: tools that are on",
    description:
      "For each server, the tools the chat's and the fields' agents have, which they use without asking you. A tool that isn't here is off. A terminal gets the ones you tick in New terminal instead.",
    schema: mcpToolsSchema.default({}),
    restricted: true,
    examples: [{ playwright: ["browser_navigate", "browser_find", "browser_snapshot"] }],
  }),
  // sluis's own MCP server (2026-12-18): another MCP client and a terminal's program reach its
  // tools through sluis, and each is on until I switch it off. It has its row in the servers' list.
  "ai.mcp.sluisToolsOff": setting({
    was: ["mcp.sluis.toolsOff"],
    title: "sluis's MCP server: tools that are off",
    description:
      "The tools of sluis's own MCP server that another MCP client and a terminal's program don't get, by name. Every tool is on until it's here. The chat and the fields' agents in sluis keep their own tools either way.",
    schema: sluisToolsOffSchema.default([]),
    restricted: true,
    examples: [["propose_changes", "propose_work_item", "edit_draft"]],
  }),

  // Duplicate detection, which is last in AI on the page, with the model that compares meanings for it.
  "ai.duplicates.enabled": setting({
    was: ["duplicates.enabled"],
    title: "Duplicate detection",
    description: "Whether sluis looks for duplicates: its scans, and the embeddings after a sync. Without a chat model it still runs, by words.",
    schema: aiSettingsSchema.shape.duplicates.default(false),
    follows: "ai",
  }),
  "ai.duplicates.embeddingsAddress": setting({
    was: ["ai.embeddings.address"],
    title: "Embeddings model: address",
    description: "The address of the server with the model that compares meanings, for duplicate detection. Without one, a scan compares words only.",
    schema: embeddingsModel.baseUrl.optional(),
    follows: "ai",
    restricted: true,
    examples: ["http://localhost:8081/v1"],
  }),
  "ai.duplicates.embeddingsKey": setting({
    was: ["ai.embeddings.key"],
    title: "Embeddings model: key",
    description: "The secret that holds the embeddings model server's key, by its name on Settings, under Secrets. A server that asks for none needs none saved.",
    schema: secretReferenceSchema.default(secretReference("embeddings.key")),
    follows: "ai",
    restricted: true,
    secret: "read",
  }),
  "ai.duplicates.embeddingsModel": setting({
    was: ["ai.embeddings.model"],
    title: "Embeddings model: name",
    description: "The embeddings model, as its server names it. On llama.cpp, one it starts with --embeddings. Vectors are kept 1,024 wide: a wider one is cut, which suits a model made for that, as Qwen3-Embedding is.",
    schema: embeddingsModel.model.optional(),
    follows: "ai",
  }),
  "ai.duplicates.judgeEffort": setting({
    was: ["duplicates.judgeEffort"],
    title: "Judge effort",
    description: "How much the chat model thinks when it judges a pair of possible duplicates: one of the model's levels, or off for no thinking at all, which is the fastest.",
    schema: chatModel.judgeEffort,
    follows: "ai",
    examples: ["off", "low"],
  }),

  // -------------------------------------------------------------------------
  // Terminals (PLAN.md M31): a shell in a short-lived container on a Kubernetes cluster. Off
  // until switched on. Which clusters is decided here; their sign-ins stay in kubectl's files.
  // -------------------------------------------------------------------------
  "terminals.clusters.kubeconfig": setting({
    was: ["terminals.kubeconfig"],
    title: "kubectl's file",
    description:
      "Where sluis reads the clusters and their sign-ins from: kubectl's own file, or several, read in this order as the variable KUBECONFIG lists them. sluis keeps no copy of a sign-in and never writes these files. The variable itself isn't read.",
    schema: kubeconfigFilesSchema.default([...DEFAULT_KUBECONFIG]),
    restricted: true,
    examples: [["~/.kube/config"], ["~/.kube/config", "~/.kube/homelab.yaml"]],
  }),
  "terminals.clusters.contexts": setting({
    was: ["terminals.contexts"],
    title: "Clusters",
    description:
      "The contexts of kubectl's file where terminals may run, each by its name and the cluster's address it had when it was switched on. One whose address changed since isn't used until it's switched on again.",
    schema: enabledContextsSchema.default([]),
    restricted: true,
    examples: [[{ name: "minikube", server: "https://192.168.64.2:8443" }]],
  }),
  "terminals.pods": setting({
    // The later of the two first: it counts when a file has both.
    was: ["terminals.kinds", "terminals.profiles"],
    title: "Pods",
    description:
      `What New terminal offers under Start: for each pod the image it starts from, the lines that set it up, the command that runs, what's in its environment, its network and its limits. Without memoryGb a terminal may use ${DEFAULT_MEMORY_GB} GB of memory. Its network is the addresses listed, of which none reaches nothing, or the internet. Its environment has texts, in env, and secrets, each named as it's saved under Secrets and as its program looks for it. A secret's value is never written here.`,
    schema: terminalProfilesSchema.default([]),
    ofToday: kindsOfToday,
    restricted: true,
    examples: [[{ name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] }]],
  }),
  "terminals.removeAfterHours": setting({
    title: "Remove an ended terminal after",
    description: "How many hours an ended terminal's container stays on its cluster, for its files. Then the cluster removes it, also while sluis isn't running, and its files and secrets go with it.",
    schema: removeAfterHoursSchema.default(DEFAULT_REMOVE_AFTER_HOURS),
    examples: [24],
  }),

  // -------------------------------------------------------------------------
  // Keyboard shortcuts: the keys that open each page, in the menu's order, and then what else has keys.
  // -------------------------------------------------------------------------
  "shortcuts.graph": shortcut("graph"),
  "shortcuts.board": shortcut("board"),
  "shortcuts.list": shortcut("list"),
  "shortcuts.planning": shortcut("planning"),
  "shortcuts.activity": shortcut("activity"),
  "shortcuts.terminals": shortcut("terminals"),
  "shortcuts.memories": shortcut("memories"),
  "shortcuts.settings": shortcut("settings"),
  "shortcuts.search": shortcut("search"),
  "shortcuts.find": shortcut("find"),
  "shortcuts.filter": shortcut("filter"),
  "shortcuts.details": shortcut("details"),
  "shortcuts.back": shortcut("back"),
  "shortcuts.forward": shortcut("forward"),
  "shortcuts.send": shortcut("send"),

  // -------------------------------------------------------------------------
  // Planning
  // -------------------------------------------------------------------------
  "planning.days": setting({
    title: "Count the critical path in",
    description: "How the Planning view's critical path counts the room between two items.",
    schema: dayCountSchema.default("calendar"),
    choices: {
      calendar: "Every day counts, weekends too.",
      working: "Monday to Friday. Holidays aren't known, so they count as working days.",
    },
  }),

  // -------------------------------------------------------------------------
  // Notifications: which kinds show, as the system's own notifications.
  // -------------------------------------------------------------------------
  "notifications.assigned": notificationKind("assigned"),
  "notifications.comment": notificationKind("comment"),
  "notifications.agent": notificationKind("agent"),
  "notifications.sync": notificationKind("sync"),
  "notifications.terminal": notificationKind("terminal"),
  "notifications.commentPreview": setting({
    title: "A comment's first words",
    description: "Whether a comment's notification shows its first words. Off to start with: they show on the lock screen too.",
    schema: z.boolean().default(false),
  }),

  // -------------------------------------------------------------------------
  // Background jobs: when the ones on a clock run. Each only reads from the tools.
  // -------------------------------------------------------------------------
  "jobs.syncChanges.enabled": setting({
    was: ["sync.changes.enabled"],
    title: "Sync changes",
    description: `Reads what changed in ${ALL_TOOLS} since the last read, every few minutes.`,
    schema: schedules.poll.shape.on.default(DEFAULT_JOB_SCHEDULES.poll.on),
    follows: "schedules",
  }),
  "jobs.syncChanges.everyMinutes": setting({
    was: ["sync.changes.everyMinutes"],
    title: "Sync changes every",
    description: "How many minutes there are between two reads of what changed.",
    schema: schedules.poll.shape.everyMinutes.default(DEFAULT_JOB_SCHEDULES.poll.everyMinutes),
    follows: "schedules",
  }),
  "jobs.fullSync.enabled": setting({
    was: ["sync.full.enabled"],
    title: "Nightly full sync",
    description: "Reads everything again once a day: marks what's gone from the tools as removed, forgets work that finished long ago, and refreshes boards, sprints, people and types.",
    schema: schedules.full.shape.on.default(DEFAULT_JOB_SCHEDULES.full.on),
    follows: "schedules",
  }),
  "jobs.fullSync.at": setting({
    was: ["sync.full.at"],
    title: "Nightly full sync at",
    description: "When the full sync runs, as HH:MM on this computer's clock.",
    schema: schedules.full.shape.at.default(DEFAULT_JOB_SCHEDULES.full.at),
    follows: "schedules",
  }),
  "jobs.dailyCheck.enabled": setting({
    was: ["dailyCheck.enabled"],
    title: "Daily check",
    description: "Looks once a day for tokens that run out within a week, to warn you.",
    schema: schedules.notifyDaily.shape.on.default(DEFAULT_JOB_SCHEDULES.notifyDaily.on),
    follows: "schedules",
  }),
  "jobs.dailyCheck.at": setting({
    was: ["dailyCheck.at"],
    title: "Daily check at",
    description: "When the daily check runs, as HH:MM on this computer's clock.",
    schema: schedules.notifyDaily.shape.at.default(DEFAULT_JOB_SCHEDULES.notifyDaily.at),
    follows: "schedules",
  }),
} as const satisfies SettingList;

/**
 * Settings there once were, which a file may still have a line for: sluis wrote it itself, so it
 * isn't called a mistake. Each says what's wrong with a line of that value, or nothing: then the
 * line is passed over, and the store takes it out with the next change the window makes.
 *
 * ai.enabled (until 2026-12-12) turned AI on. Now AI is on while a chat model is set, so a line
 * that says true says nothing new. One that says false no longer keeps AI off, and that is said.
 * terminals.enabled (until 2026-12-19) did the same for terminals, which are on while a cluster is.
 */
export const GONE_SETTINGS: Readonly<Record<string, (value: unknown) => string | undefined>> = {
  "ai.enabled": (value) =>
    value === false
      ? "ai.enabled is no longer a setting, so this line doesn't keep AI off: AI is on while a chat model is set, its address and its name. To keep it off, take the chat model's name out in Settings, under AI. Then take this line out."
      : undefined,
  "terminals.enabled": (value) =>
    value === false
      ? "terminals.enabled is no longer a setting, so this line doesn't keep terminals off: they're on while a cluster is switched on. To keep them off, switch each cluster off in Settings, under Terminals. Then take this line out."
      : undefined,
};

/** The id of a connection's line, or of a line of its mapping: by the connection's name, so no list of them is fixed (connection-settings.ts). */
type ConnectionSettingId = `connections.${string}` | `mapping.${string}`;
/** A setting that's no connection's: one of the list above. */
export type SettingId = keyof typeof OWN_SETTINGS | ConnectionSettingId;
/**
 * Every setting's value in use, by id. A connection's lines are read by its name
 * (`connectionLines`, `mappingLines`), which says what each is; by id they're unknown here.
 */
export type SettingsValues = ValuesOf<typeof OWN_SETTINGS> & { readonly [id: ConnectionSettingId]: unknown };

/** settings.jsonc as it was before its lines were given their ids of today (M36), kept beside it: one copy, of the last time. */
export const RENAMED_COPY_FILE = "settings-before-renaming.jsonc";
