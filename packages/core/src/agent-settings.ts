/**
 * What the agent reads of sluis's own settings (PLAN.md M33, "What it would read"): a section of
 * the settings page as the page shows it, each setting with its value in use, where that's from
 * and what's wrong with its line, and beside the values what sluis last found and keeps: the
 * syncs, the secrets by name (never a value), the jobs' last runs, the clusters' networks and how
 * the last terminals ended. Without a section, a line for each section with what's wrong in it.
 *
 * Pure: the api gathers the facts (apps/api/src/agent-settings.ts) and the agent's port answers
 * with this. Nothing here runs a check: no token is tried, no cluster looked at, no model server
 * asked. Those stay buttons on the settings page, which the agent names. No token is in a
 * setting (CLAUDE.md, hard rule 7), and a secret is said by its name.
 */
import { z } from "zod";
import type { ClusterNetwork } from "./terminals";
import type { JobKey, JobRun } from "./jobs";
import type { SecretView } from "./secrets";
import { SETTING_SECTION_LABELS, SETTINGS } from "./settings-list";
import { isSettingId } from "./settings-values";
import type { Source } from "./schemas";

export const AGENT_SETTINGS_SECTIONS = Object.keys(SETTING_SECTION_LABELS) as (keyof typeof SETTING_SECTION_LABELS)[];
export type AgentSettingsSection = (typeof AGENT_SETTINGS_SECTIONS)[number];
const sectionSchema = z.enum(AGENT_SETTINGS_SECTIONS as [AgentSettingsSection, ...AgentSettingsSection[]]);

/** A text longer than this, anywhere in a value, is cut: a kind's config file can be long. */
export const AGENT_SETTING_TEXT_MAX = 2_000;
/** How many terminals the Terminals section says how they stand, newest first. */
const AGENT_SETTINGS_TERMINALS = 10;
/** A secret that runs out within this many days is said so in the overview. */
const SOON_DAYS = 14;

// ---------------------------------------------------------------------------
// What the api gathers
// ---------------------------------------------------------------------------

export interface AgentSettingsFacts {
  now: Date;
  /** Each setting's value in use, by id. */
  values: Readonly<Record<string, unknown>>;
  /** Where each value is from: its default, what sluis found in a tool, or the file. */
  from: Readonly<Record<string, "default" | "found" | "file">>;
  /** Restricted lines changed outside the app's window, which wait for my yes, with what they say. */
  held: Readonly<Record<string, unknown>>;
  /** What's wrong in settings.jsonc. */
  problems: readonly { id?: string | undefined; line?: number | undefined; message: string }[];
  /** The app runs on sample data: the connections aren't used. */
  sampleData: boolean;
  /** Every saved secret and every name a setting or a kind uses, as Settings › Secrets lists them. Never a value. */
  secrets: readonly SecretView[];
  syncs: readonly { source: Source; project: string; lastPollAt: string | null; lastFullAt: string | null; lastError: string | null }[];
  jobs: readonly { key: JobKey; running?: { since: string; progress?: string | undefined } | undefined; last?: JobRun | undefined }[];
  /** What a test container or a start found of each cluster's network, by its context and address. */
  clusterNetworks: readonly (ClusterNetwork & { context: string; server: string })[];
  /** The terminals on the list, newest first. */
  terminals: readonly AgentTerminalFact[];
}

interface AgentTerminalFact {
  id: string;
  kind: string;
  context: string;
  state: string;
  stage?: string | undefined;
  said?: string | undefined;
  exitCode?: number | undefined;
  ranTooLong?: boolean | undefined;
  stopped?: boolean | undefined;
  networkHeld?: boolean | undefined;
  startedAt: string;
  endedAt?: string | undefined;
}

// ---------------------------------------------------------------------------
// What the agent gets
// ---------------------------------------------------------------------------

export const readSettingsInputSchema = z.strictObject({
  section: sectionSchema
    .optional()
    .describe(`A section of the settings page: ${AGENT_SETTINGS_SECTIONS.join(", ")}. Left out: a line for each section with what's wrong in it, to choose from.`),
});

const agentSettingSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Left out: not set, and nothing counts for it. */
  value: z.unknown().optional(),
  from: z.enum(["default", "found", "file"]),
  /** Only I change it on the settings page: the agent can't propose a change to it. */
  restricted: z.literal(true).optional(),
  /** A line changed outside the app, not used until I say yes on the settings page. */
  waitsForYes: z.unknown().optional(),
  problems: z.array(z.string()).optional(),
});

export const agentSettingsSectionSchema = z.object({
  section: sectionSchema,
  title: z.string(),
  now: z.string(),
  settings: z.array(agentSettingSchema),
  /** What sluis last found and keeps, in words. */
  found: z.array(z.string()),
});
type AgentSettingsSectionReading = z.infer<typeof agentSettingsSectionSchema>;

export const agentSettingsOverviewSchema = z.object({
  now: z.string(),
  sections: z.array(z.object({ section: sectionSchema, title: z.string(), settings: z.number(), wrong: z.array(z.string()) })),
  /** What's wrong in the file that's no setting's: a line that isn't JSON, say. */
  file: z.array(z.string()),
});

export const agentSettingsReadingSchema = z.union([agentSettingsSectionSchema, agentSettingsOverviewSchema]);
export type AgentSettingsReading = z.infer<typeof agentSettingsReadingSchema>;

// ---------------------------------------------------------------------------
// The reading
// ---------------------------------------------------------------------------

const sectionOf = (id: string | undefined): AgentSettingsSection | undefined => (id && isSettingId(id) ? SETTINGS[id].section : undefined);

const SOURCE_NAMES: Record<Source, string> = { jira: "Jira", "azure-devops": "Azure DevOps" };

const JOB_NAMES: Record<JobKey, string> = {
  poll: "Sync changes",
  full: "Nightly full sync",
  placements: "Board places",
  reconcile: "Drafts check",
  embeddings: "Duplicate search index",
  scanItem: "Duplicate scans",
  scanAll: "Scan every open item",
  notify: "Notifications",
  notifyDaily: "Daily check",
};

/** A value with each long text in it cut, so one config file doesn't fill the model's context. */
function cutLong(value: unknown): unknown {
  if (typeof value === "string") return value.length > AGENT_SETTING_TEXT_MAX ? `${value.slice(0, AGENT_SETTING_TEXT_MAX)}… (cut: ${value.length - AGENT_SETTING_TEXT_MAX} characters more)` : value;
  if (Array.isArray(value)) return value.map(cutLong);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, cutLong(inner)]));
  return value;
}

const day = (moment: string | null | undefined): string | undefined => moment?.slice(0, 10);
const daysUntil = (date: string, now: Date): number => Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86_400_000);

/** The sections a secret is in: those of the settings that name it, and Terminals for a kind's. */
const sectionsOfSecret = (secret: SecretView): Set<AgentSettingsSection> => new Set(secret.usedBy.flatMap((use) => sectionOf(use.id) ?? []));

function secretLine(secret: SecretView, now: Date): string {
  const users = secret.usedBy.map((use) => use.title).join(", ");
  const named = users ? ` Named by ${users}.` : " Named by no setting.";
  if (!secret.saved) return `The secret ${secret.name} isn't saved.${named} It's added in Settings, under Secrets.`;
  const runsOut = secret.expiresAt ? (daysUntil(secret.expiresAt, now) < 0 ? `, ran out on ${secret.expiresAt}` : `, runs out on ${secret.expiresAt}`) : "";
  return `The secret ${secret.name} (for ${secret.use === "write" ? "changing" : "reading"}) is saved, last on ${day(secret.savedAt) ?? "an unknown day"}${runsOut}.${named}${secret.problem ? ` ${secret.problem}` : ""}`;
}

/** What's wrong with a secret, for the overview: not saved, a problem, run out or about to. */
function secretWrong(secret: SecretView, now: Date): string | undefined {
  if (secret.usedBy.length === 0) return undefined;
  if (!secret.saved) return `The secret ${secret.name} isn't saved, and ${secret.usedBy.map((use) => use.title).join(", ")} names it.`;
  if (secret.problem) return secret.problem;
  if (!secret.expiresAt) return undefined;
  const left = daysUntil(secret.expiresAt, now);
  if (left < 0) return `The secret ${secret.name} ran out on ${secret.expiresAt}.`;
  if (left <= SOON_DAYS) return `The secret ${secret.name} runs out on ${secret.expiresAt}.`;
  return undefined;
}

function syncLine(sync: AgentSettingsFacts["syncs"][number]): string {
  const where = `${SOURCE_NAMES[sync.source]}, ${sync.project}`;
  const last = [sync.lastPollAt ? `changes last read ${sync.lastPollAt}` : "changes never read", sync.lastFullAt ? `last read whole ${sync.lastFullAt}` : "never read whole"].join("; ");
  return sync.lastError ? `${where}: the last read failed: ${sync.lastError} (${last}).` : `${where}: ${last}, without a problem.`;
}

function jobLine(job: AgentSettingsFacts["jobs"][number]): string {
  const name = JOB_NAMES[job.key];
  const running = job.running ? ` Runs now, since ${job.running.since}${job.running.progress ? `: ${job.running.progress}` : ""}.` : "";
  const last = job.last;
  if (!last) return `${name}: hasn't run yet.${running}`;
  const how = last.outcome === "succeeded" ? `ended well${last.summary ? `: ${last.summary}` : ""}` : last.outcome === "failed" ? `failed: ${last.problem ?? "it didn't say why"}` : `was stopped: ${last.problem ?? "sluis stopped while it ran"}`;
  return `${name}: its last run, ${last.finishedAt}, ${how}.${running}`;
}

function networkLine(network: AgentSettingsFacts["clusterNetworks"][number]): string {
  const by = network.by === "test" ? "a test container" : "a terminal's start";
  const held = network.held === undefined ? "isn't known to hold a terminal to its network or not" : network.held ? "holds a terminal to its network" : "doesn't hold a terminal to its network: None and a list can't be chosen there, only the internet";
  return `The cluster ${network.context} (${network.server}) ${held}, as ${by} found on ${network.at}.${network.said ? ` Its last test couldn't tell: ${network.said}` : ""}`;
}

function terminalLine(terminal: AgentTerminalFact): string {
  const head = `The terminal ${terminal.id} (${terminal.kind}, on ${terminal.context}), started ${terminal.startedAt}`;
  const parts = [`is ${terminal.state}${terminal.stage ? ` (${terminal.stage})` : ""}`];
  if (terminal.endedAt) parts.push(`ended ${terminal.endedAt}`);
  if (terminal.exitCode !== undefined) parts.push(`its program's exit code ${terminal.exitCode}`);
  if (terminal.ranTooLong) parts.push("it ran longer than its kind allows");
  if (terminal.stopped) parts.push("stopped by the person");
  if (terminal.networkHeld === false) parts.push("its cluster didn't hold it to its network");
  return `${head}: ${parts.join(", ")}.${terminal.said ? ` Said: ${terminal.said}` : ""}`;
}

/** What's wrong in a section besides its settings' lines, for the overview. */
function wrongFound(section: AgentSettingsSection, facts: AgentSettingsFacts): string[] {
  const secrets = facts.secrets.filter((secret) => sectionsOfSecret(secret).has(section)).flatMap((secret) => secretWrong(secret, facts.now) ?? []);
  if (section === "connections") return [...secrets, ...facts.syncs.filter((sync) => sync.lastError).map(syncLine)];
  if (section === "jobs") return facts.jobs.filter((job) => job.last && job.last.outcome !== "succeeded").map(jobLine);
  if (section === "terminals") {
    const used = enabledContexts(facts);
    const networks = facts.clusterNetworks.filter((network) => network.held === false && used.has(`${network.context} ${network.server}`)).map(networkLine);
    const failed = facts.terminals.filter((terminal) => terminal.state === "failed").slice(0, 3).map(terminalLine);
    return [...secrets, ...networks, ...failed];
  }
  return secrets;
}

const enabledContexts = (facts: AgentSettingsFacts): Set<string> => {
  const contexts = facts.values["terminals.contexts"];
  return new Set(Array.isArray(contexts) ? contexts.map((context: { name?: unknown; server?: unknown }) => `${String(context.name)} ${String(context.server)}`) : []);
};

function sectionFound(section: AgentSettingsSection, facts: AgentSettingsFacts): string[] {
  const secrets = facts.secrets.filter((secret) => sectionsOfSecret(secret).has(section)).map((secret) => secretLine(secret, facts.now));
  switch (section) {
    case "connections":
      return [
        ...(facts.sampleData ? ["sluis runs on sample data: the connections aren't used, and nothing is read from Jira or Azure DevOps."] : []),
        ...secrets,
        ...(facts.syncs.length > 0 ? facts.syncs.map(syncLine) : ["No project has been read yet."]),
      ];
    case "jobs":
      return facts.jobs.map(jobLine);
    case "terminals": {
      const used = enabledContexts(facts);
      const networks = facts.clusterNetworks.filter((network) => used.has(`${network.context} ${network.server}`)).map(networkLine);
      const terminals = facts.terminals.slice(0, AGENT_SETTINGS_TERMINALS).map(terminalLine);
      return [
        ...secrets,
        ...networks,
        ...(terminals.length > 0 ? terminals : ["No terminal is on the list."]),
        "Not kept here: what a terminal's screen shows, and whether a cluster answers now. Settings, under Terminals, looks at a cluster again when it's switched on.",
      ];
    }
    default:
      return secrets;
  }
}

/** A section's settings, as the page shows them. */
function sectionSettings(section: AgentSettingsSection, facts: AgentSettingsFacts): AgentSettingsSectionReading["settings"] {
  return Object.entries(SETTINGS)
    .filter(([, setting]) => setting.section === section)
    .map(([id, setting]) => {
      const problems = facts.problems.filter((problem) => problem.id === id).map((problem) => (problem.line ? `Line ${problem.line} of settings.jsonc: ${problem.message}` : problem.message));
      const value = facts.values[id];
      return {
        id,
        title: setting.title,
        ...(value === undefined ? {} : { value: cutLong(value) }),
        from: facts.from[id] ?? "default",
        ...(setting.restricted ? { restricted: true as const } : {}),
        ...(Object.hasOwn(facts.held, id) ? { waitsForYes: cutLong(facts.held[id]) } : {}),
        ...(problems.length > 0 ? { problems } : {}),
      };
    });
}

/** What `read_settings` answers: one section, or a line for each with what's wrong in it. */
export function agentSettingsReading(facts: AgentSettingsFacts, section?: AgentSettingsSection): AgentSettingsReading {
  const now = facts.now.toISOString();
  if (section) {
    return { section, title: SETTING_SECTION_LABELS[section], now, settings: sectionSettings(section, facts), found: sectionFound(section, facts) };
  }
  return {
    now,
    sections: AGENT_SETTINGS_SECTIONS.map((one) => {
      const settings = sectionSettings(one, facts);
      const lines = settings.flatMap((setting) => [
        ...(setting.problems ?? []).map((problem) => `${setting.title}: ${problem}`),
        ...(setting.waitsForYes === undefined ? [] : [`${setting.title} was changed outside the app, and waits for the person's yes on the settings page.`]),
      ]);
      return { section: one, title: SETTING_SECTION_LABELS[one], settings: settings.length, wrong: [...lines, ...wrongFound(one, facts)] };
    }),
    file: facts.problems.filter((problem) => sectionOf(problem.id) === undefined).map((problem) => (problem.line ? `Line ${problem.line}: ${problem.message}` : problem.message)),
  };
}

/** Where the settings page shows a setting: what `show_setting` opens. Undefined for an id sluis has no setting by. */
export function settingPlace(id: string): { section: AgentSettingsSection; setting: string } | undefined {
  const section = sectionOf(id);
  return section ? { section, setting: id } : undefined;
}

export const showSettingInputSchema = z.strictObject({
  id: z.string().max(80).describe("The setting's id, as read_settings gives it, such as terminals.profiles."),
});
export type ShowSettingInput = z.infer<typeof showSettingInputSchema>;
export const showSettingOutputSchema = z.union([z.object({ opened: z.literal(true), section: z.string() }), z.object({ error: z.string() })]);
