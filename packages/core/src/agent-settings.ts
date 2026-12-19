/**
 * What the agent reads of sluis's own settings (PLAN.md M33, "What it would read"): a section of
 * the settings page as the page shows it, each setting with its value in use, where that's from
 * and what's wrong with its line, and beside the values what sluis last found and keeps: the
 * syncs, the secrets by name (never a value), the jobs' last runs, the clusters' networks and how
 * the last terminals ended. Without a section, a line for each section with what's wrong in it.
 *
 * And what it may propose (M33, "What it would propose"): a change to a setting that isn't
 * restricted and doesn't set the agent's own reach, checked by the setting's own check, with the
 * value in use when proposed, so my Apply can tell a line that changed since. It waits for my
 * Apply on the public port; nothing here changes a setting.
 *
 * Pure: the api gathers the facts (apps/api/src/agent-settings.ts) and the agent's port answers
 * with this. Nothing here runs a check: no token is tried, no cluster looked at, no model server
 * asked. Those stay buttons on the settings page, which the agent names. No token is in a
 * setting (CLAUDE.md, hard rule 7), and a secret is said by its name.
 */
import { z } from "zod";
import type { ClusterNetwork, TerminalProfile } from "./terminals";
import type { JobKey, JobRun } from "./jobs";
import type { SecretView } from "./secrets";
import { kindAddressChecks, kindAddressLabel, kindTestIsCurrent, kindTestLines, type KindTest } from "./kind-test";
import { checkSetting, sameValue, type VariableLayers } from "./settings-layers";
import { partTitle, SETTING_SECTION_LABELS, settingIdNow, settingPart, SETTINGS, settingSection } from "./settings-list";
import { isSettingId } from "./settings-values";
import { SYSTEM_VARIABLES, variableReference } from "./variables";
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
  /** The settings whose line names variables, each as it's written (M38). */
  written?: Readonly<Record<string, unknown>> | undefined;
  /** My own variables and sluis's, by name: the overview lists the names, for a value that could name one. */
  variables?: VariableLayers | undefined;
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
  /** Each kind's last test on each cluster (M33, "A kind tested, on my click"). */
  kindTests: readonly KindTest[];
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
  /** The part of its section it's under on the page, by its title: "MCP servers". */
  part: z.string().optional(),
  /** Left out: not set, and nothing counts for it. */
  value: z.unknown().optional(),
  /** The same as its line has it, when that names variables as ${variable:name}. */
  written: z.unknown().optional(),
  from: z.enum(["default", "found", "file"]),
  /** Only the person changes it, on the settings page: restricted, or it sets what the agent may reach. The agent can't propose a change to it. */
  onlyThePerson: z.literal(true).optional(),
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
  /** The variables a text of a setting can name, with what each of sluis's own is. Not their values: this machine's go to no model unasked. */
  variables: z.array(z.string()).optional(),
});

export const agentSettingsReadingSchema = z.union([agentSettingsSectionSchema, agentSettingsOverviewSchema]);
export type AgentSettingsReading = z.infer<typeof agentSettingsReadingSchema>;

// ---------------------------------------------------------------------------
// The reading
// ---------------------------------------------------------------------------

/** The section of a setting, also by an id it had before. */
const sectionOf = (id: string | undefined): AgentSettingsSection | undefined => {
  const now = id === undefined ? undefined : settingIdNow(id);
  return now ? settingSection(now) : undefined;
};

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

const kindsOf = (facts: AgentSettingsFacts): TerminalProfile[] => {
  const kinds = facts.values["terminals.kinds"];
  return Array.isArray(kinds) ? (kinds as TerminalProfile[]) : [];
};

/** False where every cluster switched on is known not to hold a terminal to its network, as Settings has it: a kind is for all of them. */
function heldAnywhere(facts: AgentSettingsFacts): false | undefined {
  const used = [...enabledContexts(facts)];
  const loose = new Set(facts.clusterNetworks.filter((network) => network.held === false).map((network) => `${network.context} ${network.server}`));
  return used.length > 0 && used.every((one) => loose.has(one)) ? false : undefined;
}

/** What a kind's network won't let through of what it needs, from the settings alone: a line for each. */
const kindNetworkLines = (facts: AgentSettingsFacts): string[] =>
  kindsOf(facts).flatMap((kind) =>
    kindAddressChecks(kind.files, kind, heldAnywhere(facts))
      .filter((check) => check.verdict === "blocked" || check.verdict === "itself")
      .map((check) => `${kind.name} needs ${kindAddressLabel(check)} (from ${check.from.join(" and ")}), and its network won't let it through: ${check.words}`),
  );

/** Each kind's last tests on the clusters switched on, the kind's own first; `wrong`: only those that found something wrong, by their first wrong line. */
function kindTestLinesOf(facts: AgentSettingsFacts, wrong: boolean): string[] {
  const used = enabledContexts(facts);
  return kindsOf(facts).flatMap((kind) =>
    facts.kindTests
      .filter((test) => test.kind === kind.name && used.has(`${test.context} ${test.server}`))
      .flatMap((test) => {
        const lines = kindTestLines(test, kind);
        if (!wrong) return [lines.join(" ")];
        if (test.said) return lines;
        const bad = test.tried.findIndex((tried) => tried.result !== "reached" && tried.result !== "not-tried");
        return bad < 0 || !kindTestIsCurrent(test, kind) ? [] : [`${kind.name}'s last test on ${test.context}: ${lines[bad + 1] ?? ""}`];
      }),
  );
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
    return [...secrets, ...networks, ...kindNetworkLines(facts), ...kindTestLinesOf(facts, true), ...failed];
  }
  return secrets;
}

const enabledContexts = (facts: AgentSettingsFacts): Set<string> => {
  const contexts = facts.values["terminals.clusters.contexts"];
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
      const tests = kindTestLinesOf(facts, false);
      return [
        ...secrets,
        ...networks,
        ...kindNetworkLines(facts),
        ...(tests.length > 0 ? tests : ["No kind has been tested on a cluster that's switched on."]),
        ...(terminals.length > 0 ? terminals : ["No terminal is on the list."]),
        "Not kept here: what a terminal's screen shows, and whether a cluster answers now. Settings, under Terminals, looks at a cluster again when it's switched on, and Test it under a kind tries the addresses it needs from that cluster.",
      ];
    }
    default:
      return secrets;
  }
}

/** A section's settings, as the page shows them. */
function sectionSettings(section: AgentSettingsSection, facts: AgentSettingsFacts): AgentSettingsSectionReading["settings"] {
  return Object.entries(SETTINGS)
    .filter(([id]) => settingSection(id) === section)
    .map(([id, setting]) => {
      const part = settingPart(id);
      // A line under an earlier id of it is its line too.
      const problems = facts.problems.filter((problem) => problem.id !== undefined && settingIdNow(problem.id) === id).map((problem) => (problem.line ? `Line ${problem.line} of settings.jsonc: ${problem.message}` : problem.message));
      const value = facts.values[id];
      return {
        id,
        title: setting.title,
        ...(part ? { part: partTitle(section, part) } : {}),
        ...(value === undefined ? {} : { value: cutLong(value) }),
        ...(facts.written && Object.hasOwn(facts.written, id) ? { written: cutLong(facts.written[id]) } : {}),
        from: facts.from[id] ?? "default",
        ...(agentMayPropose(id) === undefined ? {} : { onlyThePerson: true as const }),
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
    ...(facts.variables
      ? {
          variables: [
            ...Object.keys(facts.variables.mine).map((name) => `${variableReference(name)}: the person's own.`),
            ...Object.entries(SYSTEM_VARIABLES).map(([name, what]) => `${variableReference(name)}: ${what}`),
          ],
        }
      : {}),
  };
}

/** Where the settings page shows a setting: what `show_setting` opens, also by an id it had before. Undefined for an id sluis has no setting by. */
export function settingPlace(id: string): { section: AgentSettingsSection; setting: string } | undefined {
  const now = settingIdNow(id);
  return now ? { section: settingSection(now), setting: now } : undefined;
}

export const showSettingInputSchema = z.strictObject({
  id: z.string().max(80).describe("The setting's id, as read_settings gives it, such as terminals.kinds."),
});
export type ShowSettingInput = z.infer<typeof showSettingInputSchema>;
export const showSettingOutputSchema = z.union([z.object({ opened: z.literal(true), section: z.string() }), z.object({ error: z.string() })]);

// ---------------------------------------------------------------------------
// What the agent may propose, and the proposal (PLAN.md M33, "What it would propose")
// ---------------------------------------------------------------------------

/** Not restricted, but they set what the agent itself may reach, so only I change them (CLAUDE.md, hard rule 8). A memory has `remember`. */
const AGENT_OWN_REACH: readonly string[] = ["ai.skills.enabled", "ai.memories.enabled", "ai.memories.knowledge"];

/** How many proposals may wait for my Apply at once. */
export const SETTINGS_PROPOSALS_WAITING_MAX = 10;

/** Why the agent can't propose a change to this setting, or nothing when it can. */
export function agentMayPropose(id: string): string | undefined {
  if (!isSettingId(id)) return `There's no setting ${id}. Use an id as read_settings gives it.`;
  const setting = SETTINGS[id];
  if (setting.restricted) {
    return `${setting.title} (${id}) is one only the person changes, on the settings page: it decides where a token goes, what an Apply writes, what waits for their click, or where a terminal runs and with what. Say what to change, and open it with show_setting.`;
  }
  if (AGENT_OWN_REACH.includes(id)) return `${setting.title} (${id}) decides what you may reach yourself, so only the person changes it. Say what to change, and open it with show_setting.`;
  return undefined;
}

/** A value as the card and the model read it: on and off, a list by its entries, nothing as not set. */
export function settingValueWords(value: unknown): string {
  if (value === undefined || value === null) return "not set";
  if (value === true) return "on";
  if (value === false) return "off";
  if (typeof value === "string") return value === "" ? "empty" : value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value) && value.every((one) => typeof one === "string" || typeof one === "number")) return value.length === 0 ? "none" : value.join(", ");
  return JSON.stringify(value);
}

const proposedLineSchema = z.strictObject({
  id: z.string().max(80).describe("The setting's id, as read_settings gives it."),
  value: z.unknown().optional().describe("The whole value it should have, as read_settings shows values: a number, text, true or false, or a list. Left out with reset."),
  reset: z.boolean().optional().describe("true: back to what counts without its line, its default or what sluis found. Then no value."),
});

export const proposeSettingsInputSchema = z.strictObject({
  changes: z.array(proposedLineSchema).min(1).max(10).describe("The settings to change, one line each, at most 10. Applied together or not at all."),
  reason: z.string().max(1_000).describe("Why, in a sentence or two the person reads on the card, in their language."),
});

/** What the agent's port takes: the tool's input, and the conversation it was proposed in. */
export const settingsProposalRequestSchema = proposeSettingsInputSchema.extend({ threadId: z.string().max(200).optional() });
export type SettingsProposalRequest = z.infer<typeof settingsProposalRequestSchema>;

/** A line as it's kept: the setting, the value in use when it was proposed, and the one proposed or a reset. */
const settingsProposalLineSchema = z.object({ id: z.string(), before: z.unknown().optional(), after: z.unknown().optional(), reset: z.literal(true).optional() });
export type SettingsProposalLine = z.infer<typeof settingsProposalLineSchema>;

/**
 * The agent's lines checked, each with the value in use now as `before`: a line the agent may not
 * propose, a value its setting's own check refuses (with the variables it names filled in), or one that's in use already comes back as
 * the problem, in words for the model, and then nothing is kept.
 */
export function checkSettingsProposal(
  changes: readonly z.infer<typeof proposedLineSchema>[],
  values: Readonly<Record<string, unknown>>,
  withoutFile: Readonly<Record<string, unknown>>,
  variables?: VariableLayers,
): { lines: SettingsProposalLine[] } | { problem: string } {
  const problems: string[] = [];
  const lines: SettingsProposalLine[] = [];
  const seen = new Set<string>();
  for (const change of changes) {
    // A setting named by an id it had before is that setting.
    const id = settingIdNow(change.id.trim()) ?? change.id.trim();
    const refused = agentMayPropose(id);
    if (refused) {
      problems.push(refused);
      continue;
    }
    if (seen.has(id)) {
      problems.push(`${id} is in the proposal twice. Give each setting once.`);
      continue;
    }
    seen.add(id);
    const before = values[id];
    if (change.reset) {
      if (change.value !== undefined) {
        problems.push(`${id}: give either a value or reset, not both.`);
        continue;
      }
      if (sameValue(before, withoutFile[id])) {
        problems.push(`${id} is at what counts without its line already: ${settingValueWords(before)}.`);
        continue;
      }
      lines.push({ id, ...(before === undefined ? {} : { before }), ...(withoutFile[id] === undefined ? {} : { after: withoutFile[id] }), reset: true });
      continue;
    }
    if (change.value === undefined) {
      problems.push(`${id}: give the value it should have, or reset: true.`);
      continue;
    }
    const checked = checkSetting(SETTINGS, id, change.value, variables);
    if ("problem" in checked) {
      problems.push(checked.problem);
      continue;
    }
    if (sameValue(before, checked.value)) {
      problems.push(`${id} is ${settingValueWords(before)} already.`);
      continue;
    }
    lines.push({ id, ...(before === undefined ? {} : { before }), ...(checked.value === undefined ? {} : { after: checked.written }) });
  }
  if (problems.length > 0) return { problem: `Nothing was proposed. ${problems.join(" ")}` };
  return { lines };
}

/** What `propose_settings` answers: the proposal's id and its lines in words, or the problem. */
export const settingsProposalResponseSchema = z.object({
  id: z.string(),
  lines: z.array(z.object({ id: z.string(), title: z.string(), before: z.string(), after: z.string() })),
});
export type SettingsProposalResponse = z.infer<typeof settingsProposalResponseSchema>;

/** A line in words, for the model and the card. */
export const proposalLineWords = (line: SettingsProposalLine): { id: string; title: string; before: string; after: string } => ({
  id: line.id,
  title: isSettingId(line.id) ? SETTINGS[line.id].title : line.id,
  before: settingValueWords(line.before),
  after: line.reset ? `${settingValueWords(line.after)} (its default)` : settingValueWords(line.after),
});

const settingsProposalStatusSchema = z.enum(["open", "applied", "declined"]);
export type SettingsProposalStatus = z.infer<typeof settingsProposalStatusSchema>;

/** A proposal as the card shows it: each line with its value now, and whether that's still what was proposed against. */
export const settingsProposalSchema = z.object({
  id: z.string(),
  reason: z.string(),
  status: settingsProposalStatusSchema,
  createdAt: z.string(),
  decidedAt: z.string().optional(),
  lines: z.array(
    settingsProposalLineSchema.extend({
      title: z.string(),
      section: sectionSchema,
      /** The value in use now. */
      now: z.unknown().optional(),
      /** It changed since it was proposed: Apply refuses until it's proposed again. */
      changed: z.boolean(),
    }),
  ),
});
export type SettingsProposal = z.infer<typeof settingsProposalSchema>;

/** A kept proposal with the values in use now. */
export function settingsProposalView(
  kept: { id: string; reason: string; status: SettingsProposalStatus; createdAt: string; decidedAt?: string | undefined; lines: readonly SettingsProposalLine[] },
  values: Readonly<Record<string, unknown>>,
): SettingsProposal {
  return {
    id: kept.id,
    reason: kept.reason,
    status: kept.status,
    createdAt: kept.createdAt,
    ...(kept.decidedAt ? { decidedAt: kept.decidedAt } : {}),
    lines: kept.lines.map((kept) => {
      // A line kept under an id its setting had before is that setting's, and is applied under its id of today.
      const line = { ...kept, id: settingIdNow(kept.id) ?? kept.id };
      const now = values[line.id];
      return {
        ...line,
        title: isSettingId(line.id) ? SETTINGS[line.id].title : line.id,
        section: sectionOf(line.id) ?? "connections",
        ...(now === undefined ? {} : { now }),
        changed: !sameValue(now, line.before),
      };
    }),
  };
}

