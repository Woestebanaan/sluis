/** Query keys and the hooks shared across the app. */
import { AGENT_NAMES, agentAt, agentServing, FIELD_AGENTS, mcpToolsOf, OWN_CONNECTIONS, sluisToolsOn, terminalsOn, type AgentName, type AgentPlace, type ConnectionRef, type FieldAgent, type FieldName, type SettingId, type SettingList, type SettingsView } from "@planner/core";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { api } from "./api";
import { remember, remembered } from "./remembered";
import { listOf, settingOf, type SettingState } from "./setting-rows";

export const queryKeys = {
  meta: ["meta"] as const,
  views: ["view"] as const,
  items: ["item"] as const,
  activity: ["activity"] as const,
  drafts: ["drafts"] as const,
  chats: ["chats"] as const,
  memories: ["memories"] as const,
  // Under "memories": one change the chat agent proposed, read again whenever a memory changes.
  memoryChange: (id: string) => ["memories", "change", id] as const,
  // Under "settings": which skills are on is a setting.
  skills: ["settings", "skills"] as const,
  // Under "skills": one change the chat agent proposed, read again whenever a skill changes.
  skillChange: (id: string) => ["settings", "skills", "change", id] as const,
  // Under "terminals": one the chat agent proposed, read again whenever the terminals are.
  terminalProposal: (id: string) => ["terminals", "proposal", id] as const,
  // Under "settings": a change to them shows its lines' values now.
  settingsProposal: (id: string) => ["settings", "proposal", id] as const,
  jobs: ["jobs"] as const,
  settings: ["settings"] as const,
  // Under "settings": which secret a setting names shows in both, and whatever has one read again has the other too.
  secrets: ["settings", "secrets"] as const,
  // Under "settings" too: changing a variable changes the settings that name it, and a change of one says who uses which.
  variables: ["settings", "variables"] as const,
  // Under "settings" too: the MCP servers and their tools that are on are settings.
  mcpServers: ["settings", "mcp-servers"] as const,
  // Under "settings" too: which contexts are switched on and which files are read are settings.
  terminalClusters: ["settings", "terminal-clusters"] as const,
  terminals: ["terminals"] as const,
  terminalReads: ["terminals", "reads"] as const,
  reset: ["reset"] as const,
  version: ["version"] as const,
};

/** What the sync knows, and every field with its agent and its memory: each asked in one way, whoever reads a part of it. */
const META = { queryKey: queryKeys.meta, queryFn: api.meta };
const MEMORIES = { queryKey: queryKeys.memories, queryFn: api.memories };

export function useMeta() {
  return useQuery(META);
}

/** What the api last said about AI, kept in this window for a load that's still asking. */
const AI_KEY = "planner.ai";

/**
 * Whether AI is on, which it is while a chat model is set (Settings, under AI). Off, nothing of the agent shows: its sidebar, Ask the
 * agent, and the buttons that have it write. Until the api says, it's what the api said last in
 * this window, so a load doesn't show the agent a moment later; off when it never said.
 */
export function useAiOn(): boolean {
  const said = useQuery({ ...META, select: (meta) => meta.ai }).data;
  useEffect(() => {
    if (said !== undefined) remember(AI_KEY, said ? "on" : "off");
  }, [said]);
  return said ?? remembered(AI_KEY, (text) => (text === "on" ? true : text === "off" ? false : undefined), false);
}

/** The fields that have their agent's button, as the api said last in this window. */
const FIELD_AGENTS_KEY = "planner.fieldAgents";
const FIELDS_WITH_A_MEMORY = AGENT_NAMES.filter((field) => FIELD_AGENTS[field].fromStart).join(",");

/**
 * Every field with its agent and its memory, for the Memories page. Read again when one changes, here or in another window (live-updates.ts).
 * Not asked while AI is off, when the api has no memories to give (CLAUDE.md, hard rule 10), nor are the skills, the MCP servers and what the agent proposed below.
 */
export function useMemories() {
  return useQuery({ ...MEMORIES, enabled: useAiOn() });
}

/** A terminal the chat agent proposed, as it is now (the card in its conversation, and New terminal from it). Not asked again when it's gone. */
export function useTerminalProposal(id: string | undefined) {
  const ai = useAiOn();
  return useQuery({ queryKey: queryKeys.terminalProposal(id ?? ""), queryFn: () => api.terminalProposal(id ?? ""), enabled: id !== undefined && ai, retry: false });
}

/**
 * The reads of a terminal's screen the agent asked for (PLAN.md M33), for their cards: read again
 * when the terminals change, which a read that starts waiting says, and every two seconds while a
 * card's call waits, in case that word didn't come.
 */
export function useTerminalReads(waiting: boolean) {
  const ai = useAiOn();
  return useQuery({ queryKey: queryKeys.terminalReads, queryFn: api.terminalReads, refetchInterval: waiting ? 2000 : false, retry: false, enabled: ai });
}

/** A change to the settings the chat agent proposed, as it is now (the card in its conversation). Not asked again when it's gone. */
export function useSettingsProposal(id: string) {
  return useQuery({ queryKey: queryKeys.settingsProposal(id), queryFn: () => api.settingsProposal(id), retry: false });
}

/** One change the chat agent proposed to a memory, as it is now (the card in its conversation). Not asked again when it's gone. */
export function useMemoryChange(id: string) {
  return useQuery({ queryKey: queryKeys.memoryChange(id), queryFn: () => api.memoryChange(id), retry: false });
}

/** The skills folder with every skill in it, and what the chat agent wrote that wants looking at (PLAN.md M29). Read again when one changes (live-updates.ts); the folder isn't watched, so what I put in it shows at the next look. */
export function useSkills(options: { enabled?: boolean } = {}) {
  const ai = useAiOn();
  return useQuery({ queryKey: queryKeys.skills, queryFn: api.skills, enabled: (options.enabled ?? true) && ai });
}

/** One skill the chat agent wrote or changed, as it is now (the card in its conversation). Not asked again when it's gone. */
export function useSkillChange(id: string) {
  return useQuery({ queryKey: queryKeys.skillChange(id), queryFn: () => api.skillChange(id), retry: false });
}

/**
 * Whether a field has its agent's button (PLAN.md M30): AI is on, fields have their agents
 * (the setting "Field agents"), and the field has a memory that's switched on. Read once and
 * again when a memory or a setting changes (live-updates.ts). Until the api says, it's what it
 * said last in this window, so a button I switched off doesn't show for a moment; when it never
 * said, the fields sluis comes with a memory for.
 */
export function useFieldAgentOn(field: AgentName): boolean {
  const ai = useAiOn();
  const said = useQuery({
    ...MEMORIES,
    enabled: ai,
    staleTime: Infinity,
    select: (view) => (view.agentsOn ? view.fields.filter((one) => one.memory?.on).map((one) => one.field).join(",") : ""),
  }).data;
  useEffect(() => {
    if (said !== undefined) remember(FIELD_AGENTS_KEY, said);
  }, [said]);
  const on = said ?? remembered(FIELD_AGENTS_KEY, (text) => text, FIELDS_WITH_A_MEMORY);
  return ai && on.split(",").includes(field);
}

/**
 * A field's agent with its memory, for the + or the balloon at the field (PLAN.md M30): null
 * while AI is off or fields have no agents (the setting "Field agents"), and until the api said.
 * `memory` is null for a field that has none yet.
 */
export function useFieldAgent(field: AgentName): FieldAgent | null {
  const ai = useAiOn();
  const view = useQuery({ ...MEMORIES, enabled: ai, staleTime: Infinity }).data;
  if (!ai || !view?.agentsOn) return null;
  return view.fields.find((one) => one.field === field) ?? null;
}

/**
 * The agent a field's button at a place uses (PLAN.md M35): the place's own when it has a
 * memory, else the item's, as the api picks it for a press there.
 */
export function useAgentServing(field: FieldName, place: AgentPlace): AgentName {
  const own = agentAt(field, place);
  const ownAgent = useFieldAgent(own ?? field);
  return agentServing(field, place, (name) => name === own && !!ownAgent?.memory);
}

/** The tags in use (PLAN.md M17). Under the views' key, so every sync and every applied draft counts them again. */
export function useTags() {
  return useQuery({ queryKey: [...queryKeys.views, "tags"], queryFn: api.tags, staleTime: 60_000 });
}

/** `enabled: false` waits, for a sidebar with nothing selected yet. */
export function useItem(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: [...queryKeys.items, id], queryFn: () => api.item(id), enabled: options.enabled ?? true });
}

/** Everything that happened, newest first, a page at a time. `search` keeps what happened to the items it matches. */
export function useActivity(search = "") {
  return useInfiniteQuery({
    queryKey: search ? [...queryKeys.activity, { search }] : queryKeys.activity,
    queryFn: ({ pageParam }) => api.activity(pageParam, search || undefined),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next,
    // The entries already shown stay while a new search loads, instead of the page going blank at each letter.
    placeholderData: (previous) => previous,
  });
}

/** How often the jobs are read again while a run goes or waits, and while none does. */
const JOBS_BUSY_MS = 1_000;
const JOBS_IDLE_MS = 15_000;

/** The worker's jobs, for the settings page: read again every second while one runs or waits, so it shows when it ends. */
export function useJobs() {
  return useQuery({
    queryKey: queryKeys.jobs,
    queryFn: api.jobs,
    refetchInterval: (query) => (query.state.data?.jobs.some((job) => job.running || job.queued > 0) ? JOBS_BUSY_MS : JOBS_IDLE_MS),
  });
}

/**
 * The settings (PLAN.md milestone 28): each one's value in use, where it's from, what's wrong in
 * settings.jsonc and which of its lines wait for my yes. Never a token: a setting that needs one
 * holds a secret's name. Read again whenever the file changed, here or in an editor (live-updates.ts).
 */
export function useSettings() {
  return useQuery({ queryKey: queryKeys.settings, queryFn: api.settings });
}

/** Every setting there is with the connections there are (core's connection-settings.ts). Those of a new sluis until the api has said. */
export function useSettingsList(): SettingList {
  return listOf(useSettings().data);
}

/** The connections there are, each with its tool and what it's called. Each tool's own until the api has said. */
export function useConnections(): readonly ConnectionRef[] {
  return useSettings().data?.connections ?? OWN_CONNECTIONS;
}

/**
 * One setting, typed by its id: its value in use, where that's from, what counts without the
 * file, whether its line waits for my yes and what's wrong with it there. Until the api has
 * said, the value is the default (`loaded` is false).
 */
export function useSetting<Id extends SettingId>(id: Id): SettingState<Id> {
  const view = useSettings().data;
  return useMemo(() => settingOf(view, id), [view, id]);
}

/**
 * Changes settings: writes lines of settings.jsonc by id, and takes lines out. The page shows
 * what the api answered at once, and what goes by the settings follows: what the app can
 * change and who I am (meta), the jobs' times, and which settings use which secret. A refusal
 * says under which setting what's wrong (`ApiError.fields`). Nothing changes in Jira or Azure DevOps.
 */
export function useChangeSettings() {
  const client = useQueryClient();
  return useMutation(settingsChange(client));
}

/** What useChangeSettings sends and what follows its answer, apart from React (and its test). */
export function settingsChange(client: QueryClient, send: typeof api.changeSettings = api.changeSettings) {
  return { mutationFn: send, onSuccess: (view: SettingsView) => showSettings(client, view) };
}

/** Which skills are on, and a way to switch one (PLAN.md M29): the setting `ai.skills.on`, whose line goes once none is on. */
export function useSwitchSkill() {
  const on = useSetting("ai.skills.on").value;
  const switching = useChangeSettings();
  const switchSkill = (name: string, to: boolean) => {
    const names = [...on.filter((one) => one !== name), ...(to ? [name] : [])].sort();
    switching.mutate(names.length > 0 ? { set: { "ai.skills.on": names } } : { reset: ["ai.skills.on"] });
  };
  return { on, switchSkill, switching };
}

/**
 * Which tools of sluis's own MCP server are on, and a way to switch them: the setting
 * `ai.mcp.sluisToolsOff`, whose line goes once every tool is on again. `on` is what a switch on
 * its way asked for, until the api answers.
 */
export function useSwitchSluisTools() {
  const off = useSetting("ai.mcp.sluisToolsOff").value;
  const switching = useChangeSettings();
  // A reset asks for every tool on: no line, none off.
  const sent = switching.isPending ? switching.variables.set?.["ai.mcp.sluisToolsOff"] : undefined;
  const offNow = switching.isPending ? (Array.isArray(sent) ? (sent as string[]) : []) : off;
  const switchTools = (on: readonly string[]) => {
    const next = mcpToolsOf("sluis")
      .map((tool) => tool.name)
      .filter((name) => !on.includes(name));
    switching.mutate(next.length > 0 ? { set: { "ai.mcp.sluisToolsOff": next } } : { reset: ["ai.mcp.sluisToolsOff"] });
  };
  return { on: sluisToolsOn(offNow), switchTools, switching };
}

/**
 * The page shows the settings the api answered with, and what goes by them is read again. A read
 * of the settings still on its way is dropped first: it may have been answered before this change
 * was saved, and coming back after it, it would put the settings from before on the page, so that
 * the next change, built on them, takes this one out again (seen with two quick changes of a kind
 * of terminal, 2026-12-19). Dropping one puts back what the page had before it, so it's done before
 * the answer is shown. A change made elsewhere since is announced again, and read again then.
 */
async function showSettings(client: QueryClient, view: SettingsView): Promise<void> {
  await client.cancelQueries({ queryKey: queryKeys.settings, exact: true });
  client.setQueryData(queryKeys.settings, view);
  void client.invalidateQueries({ queryKey: queryKeys.meta });
  void client.invalidateQueries({ queryKey: queryKeys.jobs });
  void client.invalidateQueries({ queryKey: queryKeys.secrets });
  void client.invalidateQueries({ queryKey: queryKeys.variables });
  void client.invalidateQueries({ queryKey: queryKeys.terminalClusters });
  // Whether fields have their agents is a setting.
  void client.invalidateQueries({ queryKey: queryKeys.memories });
}

/** A change to lines of settings.jsonc as they stand in the file: the page shows what the file says after, and after a refusal reads what it says now. */
function useChangeLines<Lines>(send: (lines: Lines) => Promise<SettingsView>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (view) => showSettings(client, view),
    onError: () => void client.invalidateQueries({ queryKey: queryKeys.settings, exact: true }),
  });
}

/**
 * Says yes to lines of settings.jsonc that were changed outside sluis and wait for it: each by
 * its id, with what the line said when the page showed it. Refused when a line says something
 * else by now; the page then reads what it says now, so the next yes is to that.
 */
export const useConfirmSettings = () => useChangeLines(api.confirmSettings);

/** Rename them (M36): the lines of settings.jsonc under an earlier id get their ids of today, and the page shows what the file says after. */
export const useRenameSettingLines = () => useChangeLines(api.renameSettingLines);

/** How often kubectl's files are read again while a context is waited for: the one Make it ready's second line adds. */
const WAITING_FOR_A_CONTEXT_MS = 3000;

/**
 * Settings, Terminals: the contexts of kubectl's files, each with where it is, how it signs in
 * and whether I switched it on, and for those whether its cluster answers. Never a sign-in.
 * `waitingFor`: a context kubectl's files don't have yet, asked for again every few seconds
 * until they do, since I add it in a terminal of my own and nothing tells sluis.
 */
export function useTerminalClusters({ waitingFor }: { waitingFor?: string } = {}) {
  return useQuery({
    queryKey: queryKeys.terminalClusters,
    queryFn: api.terminalClusters,
    refetchInterval: (query) => (waitingFor !== undefined && !query.state.data?.contexts.some((one) => one.name === waitingFor) ? WAITING_FOR_A_CONTEXT_MS : false),
  });
}

/** Whether terminals are on: a cluster is switched on for them in Settings (core's `terminalsOn`). */
export function useTerminalsOn(): { value: boolean; loaded: boolean } {
  const contexts = useSetting("terminals.clusters.contexts");
  return { value: terminalsOn({ "terminals.clusters.contexts": contexts.value }), loaded: contexts.loaded };
}

/**
 * The terminals I started (PLAN.md M31), for the page and the menu's count. Asked only while
 * terminals are on; live updates read it again when one changes.
 */
export function useTerminals({ evenWhenOff = false }: { evenWhenOff?: boolean } = {}) {
  const on = useTerminalsOn();
  // Settings asks while terminals are off too: it says which are still on their clusters.
  return useQuery({ queryKey: queryKeys.terminals, queryFn: api.terminals, enabled: on.loaded && (on.value || evenWhenOff) });
}

/** Settings, Secrets: the tokens and keys by name, with what they're for and which settings use them. Never a value. */
export function useSecrets() {
  return useQuery({ queryKey: queryKeys.secrets, queryFn: api.secrets });
}

/** Settings, Variables (PLAN.md M38): mine and sluis's own with their values, and which settings name each. */
export function useVariables(options: { enabled?: boolean } = {}) {
  return useQuery({ queryKey: queryKeys.variables, queryFn: api.variables, enabled: options.enabled ?? true });
}

/** Writes one of my variables, or takes it out (`value: null`). What names it follows: the settings, and what goes by them. */
export function useChangeVariable() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, value }: { name: string; value: string | null }) => (value === null ? api.removeVariable(name) : api.saveVariable(name, value)),
    onSuccess: async (view) => {
      await client.cancelQueries({ queryKey: queryKeys.variables });
      client.setQueryData(queryKeys.variables, view);
      void client.invalidateQueries({ queryKey: queryKeys.settings, predicate: (query) => query.queryKey[1] !== "variables" });
      void client.invalidateQueries({ queryKey: queryKeys.meta });
    },
  });
}

/**
 * The MCP servers I added (M32), for Settings › AI › MCP servers: each server with how it is now and its
 * tools, and the calls the agents made. `enabled`: the chat's panel asks only when a step is a server's call.
 */
export function useMcpServers(options: { enabled?: boolean } = {}) {
  const ai = useAiOn();
  return useQuery({ queryKey: queryKeys.mcpServers, queryFn: api.mcpServers, enabled: (options.enabled ?? true) && ai });
}

/**
 * Which run of sluis answers, for Settings' Reset. Only the desktop app answers it: Playwright's
 * api has no such route, so the question fails there once, isn't asked again, and About has no Reset.
 */
export function useResetStatus() {
  return useQuery({ queryKey: queryKeys.reset, queryFn: api.resetStatus, retry: false, staleTime: Infinity });
}

/** The version that runs and the one before it, from the desktop app; an error elsewhere, where What's new doesn't show by itself. */
export function useAppVersion() {
  return useQuery({ queryKey: queryKeys.version, queryFn: api.version, retry: false, staleTime: Infinity });
}

/** Drafts that wait for me, oldest first: the order they apply in. */
export function useDrafts() {
  return useQuery({ queryKey: [...queryKeys.drafts, "waiting"], queryFn: api.drafts });
}

