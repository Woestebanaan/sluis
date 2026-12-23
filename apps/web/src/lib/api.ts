/** The api, with every response validated (CLAUDE.md: zod at every boundary). */
import {
  attachmentFileSchema,
  type AttachmentFile,
  boardPagesSchema,
  boardRevealSchema,
  type BoardReveal,
  type BoardRevealRequest,
  boardSchema,
  listPagesSchema,
  listRevealSchema,
  listSchema,
  tagsInUseSchema,
  type TagsInUse,
  type Board,
  type BoardPages,
  type BoardPagesRequest,
  type BoardRequest,
  type List,
  type ListPages,
  type ListPagesRequest,
  type ListReveal,
  type ListRevealRequest,
  type ListRequest,
  activityPageSchema,
  applyResponseSchema,
  chatListSchema,
  fieldAgentSchema,
  KNOWLEDGE,
  knowledgeSchema,
  memoriesViewSchema,
  memoryChangeSavedSchema,
  memoryChangeSchema,
  type FieldAgent,
  type FieldMemoryChange,
  type Knowledge,
  type KnowledgeChange,
  type MemoriesView,
  type MemoryChange,
  type MemoryChangeSaved,
  type AgentName,
  chatSummarySchema,
  chatThreadSchema,
  type ChatSummary,
  type ChatThread,
  type SaveChatRequest,
  createDraftsResponseSchema,
  draftListSchema,
  duplicateDecisionResponseSchema,
  type DuplicateDecisionResponse,
  draftResponseSchema,
  fieldEditResponseSchema,
  type CreateDraftsRequest,
  type FieldEditRequest,
  type FieldEditResponse,
  type CreateDraftsResponse,
  type DraftEntry,
  type DraftList,
  type EditDraftRequest,
  editResponseSchema,
  metaSchema,
  resolvedViewSchema,
  criticalPathSchema,
  treeLevelsSchema,
  type CriticalPathRequest,
  type CriticalPathResult,
  treeLinksSchema,
  treeRevealSchema,
  type TreeLevel,
  type TreeLevelsRequest,
  type TreeLink,
  type TreeLinksRequest,
  type TreeReveal,
  type TreeRevealRequest,
  revertResponseSchema,
  itemDetailSchema,
  itemScanSchema,
  type ItemScan,
  type ActivityPage,
  type ApplyRequest,
  type ApplyResult,
  type EditRequest,
  type Meta,
  type ResolvedView,
  type RevertResponse,
  type ItemDetail,
  type ViewSpec,
  viewCountSchema,
  type Query,
  type ViewCount,
  jobRunResponseSchema,
  jobStopResponseSchema,
  jobsOverviewSchema,
  type JobsOverview,
  type RunnableJob,
  clusterLookSchema,
  clusterNetworkSchema,
  clustersViewSchema,
  folderLookSchema,
  type FolderLook,
  terminalFilesSchema,
  homeLookSchema,
  homeResultSchema,
  tickedListSchema,
  type TerminalFiles,
  type HomeLook,
  type HomeResult,
  terminalSchema,
  type Terminal,
  type terminalStartSchema,
  terminalsViewSchema,
  terminalProposalSchema,
  settingsProposalSchema,
  type SettingsProposal,
  terminalReadSchema,
  type TerminalRead,
  type TerminalProposal,
  type TerminalsView,
  type StoppableJob,
  secretsViewSchema,
  mcpServersViewSchema,
  namedSkillSchema,
  skillChangeSchema,
  skillReadSchema,
  skillsViewSchema,
  type NamedSkill,
  type SkillChange,
  type SkillRead,
  type SkillsView,
  type McpServersView,
  mcpTryAnswerSchema,
  type McpTryAnswer,
  settingsViewSchema,
  variablesViewSchema,
  type VariablesView,
  resetStatusSchema,
  type ResetRequest,
  type ResetStatus,
  appVersionSchema,
  type AppVersion,
  modelEffortsSchema,
  modelListSchema,
  type ModelEfforts,
  type ModelEffortsInput,
  type ModelList,
  type ModelListInput,
  type SecretsView,
  type ClusterLook,
  type ClusterNetwork,
  type ClustersView,
  type EnabledContext,
  type SecretDayInput,
  type SecretInput,
  type SettingsChange,
  type SettingsView,
} from "@planner/core";
import { z } from "zod";

/** A request that got no answer: the backend is on this machine, so it has stopped (PLAN.md M27). */
const BACKEND_GONE = "sluis doesn't answer: its backend has stopped. Start sluis again, then try once more.";

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 when the request never got an answer. */
    readonly status: number,
    /** Which settings the api refused, by id, and why, when it says (the settings page's rows). */
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const errorBodySchema = z.object({ error: z.string(), fields: z.record(z.string(), z.string()).optional() });

/** What's said of an answer that isn't one: a refusal without words of its own, and an answer this page can't read. */
interface Unanswered {
  refused: (status: number) => string;
  unreadable: (path: string) => string;
}

const BY_THE_API: Unanswered = {
  refused: (status) => `The api answered ${status}. Check its logs.`,
  unreadable: (path) => `The api's answer to ${path} isn't in the shape this page expects. Reload the page; it may be newer than this tab.`,
};

/** One request, with its answer validated. `says`: the agent's own words where it's the agent that's asked (agent-writing.ts). */
export async function request<T>(path: string, schema: z.ZodType<T>, init?: RequestInit, says: Unanswered = BY_THE_API): Promise<T> {
  // A change that gets no answer isn't kept to go out later (hard rule 1): it fails and says why.
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(BACKEND_GONE, 0);
  }

  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const message = errorBodySchema.safeParse(body);
    throw new ApiError(message.success ? message.data.error : says.refused(response.status), response.status, message.success ? message.data.fields : undefined);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(says.unreadable(path), response.status);
  return parsed.data;
}

/** What Add and a change of an MCP server send: the lines, and the values saved as secrets before they're written. */
interface McpServersInput {
  servers: Record<string, unknown>;
  secrets: { name: string; value: string }[];
}

export const postJson = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const syncResponseSchema = z.object({ status: z.enum(["queued", "already-queued"]) });
const okSchema = z.object({ ok: z.literal(true) });
/** A task's file as text, and what was cut from it to fit. */
const taskPreviewSchema = z.object({ text: z.string(), cut: z.array(z.string()) });
export type TaskPreview = z.infer<typeof taskPreviewSchema>;
const discardedSchema = z.object({ status: z.literal("discarded") });
const uploadedSchema = z.object({ file: attachmentFileSchema });

/** Where a file stored here opens, until its draft sends it to the tool. */
export const attachmentFileUrl = (id: string): string => `/api/attachments/${encodeURIComponent(id)}`;

export const api = {
  meta: (): Promise<Meta> => request("/api/meta", metaSchema),
  tags: (): Promise<TagsInUse> => request("/api/tags", tagsInUseSchema),
  resolveView: (spec: ViewSpec): Promise<ResolvedView> => request("/api/views/resolve", resolvedViewSchema, postJson(spec)),
  /** How many items a view's filters find, and how many there are in all: what the agent is told about a view it opened. */
  count: (query: Query): Promise<ViewCount> => request("/api/count", viewCountSchema, postJson(query)),
  board: (body: BoardRequest): Promise<Board> => request("/api/board", boardSchema, postJson(body)),
  boardPages: (body: BoardPagesRequest): Promise<BoardPages> => request("/api/board/pages", boardPagesSchema, postJson(body)),
  /** Where the selected item's card is on the board, or why it isn't there. */
  boardReveal: (body: BoardRevealRequest): Promise<BoardReveal> => request("/api/board/reveal", boardRevealSchema, postJson(body)),
  list: (body: ListRequest): Promise<List> => request("/api/list", listSchema, postJson(body)),
  listPages: (body: ListPagesRequest): Promise<ListPages> => request("/api/list/pages", listPagesSchema, postJson(body)),
  listReveal: (body: ListRevealRequest): Promise<ListReveal> => request("/api/list/reveal", listRevealSchema, postJson(body)),
  /** Pages of the graph's levels (PLAN.md milestone 9): first pages, next pages, or pages read again. */
  treeLevels: async (body: TreeLevelsRequest): Promise<TreeLevel[]> => (await request("/api/tree/levels", treeLevelsSchema, postJson(body))).levels,
  /** What the graph loads to show one item, a level at a time from the top. */
  treeReveal: (body: TreeRevealRequest): Promise<TreeReveal> => request("/api/tree/reveal", treeRevealSchema, postJson(body)),
  /** The links between the graph's cards, for its dashed lines. */
  treeLinks: async (body: TreeLinksRequest): Promise<TreeLink[]> => (await request("/api/tree/links", treeLinksSchema, postJson(body))).links,
  /** The Planning view's critical path, over every planned item the filters match. */
  criticalPath: (body: CriticalPathRequest): Promise<CriticalPathResult> => request("/api/plan/critical-path", criticalPathSchema, postJson(body)),
  item: (id: string): Promise<ItemDetail> => request(`/api/items/${encodeURIComponent(id)}`, itemDetailSchema),
  /** Newest first. `before` is the `next` of the page before. `search`: only what happened to items whose id or title matches (the activity page's search). */
  activity: (before?: string, search?: string): Promise<ActivityPage> => {
    const params = new URLSearchParams({ ...(before ? { before } : {}), ...(search ? { search } : {}) }).toString();
    return request(params ? `/api/activity?${params}` : "/api/activity", activityPageSchema);
  },
  jobs: (): Promise<JobsOverview> => request("/api/jobs", jobsOverviewSchema),
  runJob: (key: RunnableJob) => request(`/api/jobs/${key}/run`, jobRunResponseSchema, { method: "POST" }),
  stopJob: (key: StoppableJob) => request(`/api/jobs/${key}/stop`, jobStopResponseSchema, { method: "POST" }),
  /**
   * The settings (M28): each one's value in use, where it's from, what's wrong in settings.jsonc and which lines wait for
   * my yes. No token is in it: a setting that needs one holds a secret's name.
   */
  settings: (): Promise<SettingsView> => request("/api/settings", settingsViewSchema),
  /** Writes lines of settings.jsonc, by id, and takes lines out: all or nothing. A refusal says under which setting what's wrong (`ApiError.fields`). */
  changeSettings: (change: SettingsChange): Promise<SettingsView> => request("/api/settings", settingsViewSchema, postJson(change, "PATCH")),
  /**
   * Yes to lines of the file that were changed outside the app and aren't used before that: each by its id, with what
   * the line said when the page showed it. Refused when a line says something else by now, so a yes never lands on a value I didn't see.
   */
  confirmSettings: (lines: Readonly<Record<string, unknown>>): Promise<SettingsView> => request("/api/settings/confirm", settingsViewSchema, postJson({ lines })),
  /** Rename them (M36): every line of settings.jsonc under an id its setting had before gets its id of today. */
  renameSettingLines: (): Promise<SettingsView> => request("/api/settings/rename", settingsViewSchema, postJson({})),
  /** Opens settings.jsonc in this computer's own editor. Only the desktop app can; elsewhere it fails, and says where the file is. */
  openSettingsFile: (): Promise<{ file: string }> => request("/api/settings/open", z.object({ file: z.string() }), { method: "POST" }),
  /** Asks a model server for its own list of models, for the page to pick from. Saves nothing; `problem` says why there's no list. */
  listModels: (server: ModelListInput, signal?: AbortSignal): Promise<ModelList> => request("/api/settings/ai/models", modelListSchema, { ...postJson(server), ...(signal ? { signal } : {}) }),
  modelEfforts: (question: ModelEffortsInput, signal?: AbortSignal): Promise<ModelEfforts> =>
    request("/api/settings/ai/efforts", modelEffortsSchema, { ...postJson(question), ...(signal ? { signal } : {}) }),
  /** Settings, Variables (M38): mine and sluis's own, with their values: none is a secret. */
  variables: (): Promise<VariablesView> => request("/api/variables", variablesViewSchema),
  saveVariable: (name: string, value: string): Promise<VariablesView> => request(`/api/variables/${encodeURIComponent(name)}`, variablesViewSchema, postJson({ value }, "PUT")),
  removeVariable: (name: string): Promise<VariablesView> => request(`/api/variables/${encodeURIComponent(name)}`, variablesViewSchema, { method: "DELETE" }),
  /** Opens variables.jsonc in this computer's editor, made first when there's none. */
  openVariablesFile: (): Promise<{ file: string }> => request("/api/variables/open", z.object({ file: z.string() }), { method: "POST" }),
  /** Settings, Secrets (M28): the tokens and keys by name. A value goes up and never comes back: every answer is the list. */
  secrets: (): Promise<SecretsView> => request("/api/secrets", secretsViewSchema),
  saveSecret: ({ name, ...input }: { name: string } & SecretInput): Promise<SecretsView> => request(`/api/secrets/${encodeURIComponent(name)}`, secretsViewSchema, postJson(input, "PUT")),
  /** Only the day a saved secret runs out; null for none. */
  saveSecretDay: (name: string, input: SecretDayInput): Promise<SecretsView> => request(`/api/secrets/${encodeURIComponent(name)}/expires`, secretsViewSchema, postJson(input, "PUT")),
  removeSecret: (name: string): Promise<SecretsView> => request(`/api/secrets/${encodeURIComponent(name)}`, secretsViewSchema, { method: "DELETE" }),
  /** Settings, MCP servers (M32). A secret's value goes up with Add and never comes back: the lines name it. */
  mcpServers: (): Promise<McpServersView> => request("/api/mcp-servers", mcpServersViewSchema),
  addMcpServers: (input: McpServersInput): Promise<McpServersView> => request("/api/mcp-servers", mcpServersViewSchema, postJson(input)),
  changeMcpServer: (name: string, input: McpServersInput): Promise<McpServersView> => request(`/api/mcp-servers/${encodeURIComponent(name)}`, mcpServersViewSchema, postJson(input, "PUT")),
  removeMcpServer: (name: string): Promise<McpServersView> => request(`/api/mcp-servers/${encodeURIComponent(name)}`, mcpServersViewSchema, { method: "DELETE" }),
  /** Starts the server, when it isn't running, and lists its tools. */
  lookAtMcpServer: (name: string): Promise<McpServersView> => request(`/api/mcp-servers/${encodeURIComponent(name)}/look`, mcpServersViewSchema, { method: "POST" }),
  emptyMcpServerFolder: (name: string): Promise<McpServersView> => request(`/api/mcp-servers/${encodeURIComponent(name)}/folder`, mcpServersViewSchema, { method: "DELETE" }),
  /** Try it: one call of a tool the last look saw, on my click. */
  tryMcpTool: (name: string, tool: string, input: Record<string, unknown>): Promise<McpTryAnswer> => request(`/api/mcp-servers/${encodeURIComponent(name)}/try`, mcpTryAnswerSchema, postJson({ tool, input })),
  switchMcpTools: (name: string, tools: readonly string[]): Promise<McpServersView> => request(`/api/mcp-servers/${encodeURIComponent(name)}/tools`, mcpServersViewSchema, postJson({ tools }, "PUT")),
  /** Which run of sluis answers. Only the desktop app has the route: elsewhere it fails, and Settings offers no Reset. */
  resetStatus: (): Promise<ResetStatus> => request("/api/reset", resetStatusSchema),
  // Settings › Terminals: the contexts of kubectl's files, and a look at one I'm about to switch on. Never a sign-in.
  terminalClusters: (): Promise<ClustersView> => request("/api/terminals/clusters", clustersViewSchema),
  lookAtCluster: (context: EnabledContext): Promise<ClusterLook> => request("/api/terminals/clusters/look", clusterLookSchema, postJson(context)),
  /** On my click: a test container on the cluster says whether it holds a terminal to its network. It can take a minute, for its image. */
  testClusterNetwork: (context: EnabledContext): Promise<ClusterNetwork> => request("/api/terminals/clusters/network", clusterNetworkSchema, postJson(context)),
  // The terminals I started (PLAN.md M31). A start, a stop and a removal are my click and nothing else's.
  terminals: (): Promise<TerminalsView> => request("/api/terminals", terminalsViewSchema),
  startTerminal: (start: z.input<typeof terminalStartSchema>): Promise<Terminal> => request("/api/terminals", terminalSchema, postJson(start)),
  stopTerminal: (id: string): Promise<Terminal> => request(`/api/terminals/${encodeURIComponent(id)}/stop`, terminalSchema, { method: "POST" }),
  /** `forget`: off the list alone, for one whose cluster can't be reached. */
  removeTerminal: (id: string, forget = false) => request(`/api/terminals/${encodeURIComponent(id)}${forget ? "?forget=true" : ""}`, okSchema, { method: "DELETE" }),
  terminalSeen: (id: string) => request(`/api/terminals/${encodeURIComponent(id)}/seen`, okSchema, { method: "POST" }),
  /** A change to the settings the chat agent proposed (PLAN.md M33), and my Apply or Don't apply of it. */
  settingsProposal: (id: string): Promise<SettingsProposal> => request(`/api/settings/proposals/${encodeURIComponent(id)}`, settingsProposalSchema),
  applySettingsProposal: (id: string): Promise<SettingsProposal> => request(`/api/settings/proposals/${encodeURIComponent(id)}/apply`, settingsProposalSchema, { method: "POST" }),
  declineSettingsProposal: (id: string): Promise<SettingsProposal> => request(`/api/settings/proposals/${encodeURIComponent(id)}/decline`, settingsProposalSchema, { method: "POST" }),
  /** The reads of a terminal's screen the agent asked for, waiting or answered lately (PLAN.md M33), and my answer to one. */
  terminalReads: (): Promise<TerminalRead[]> => request("/api/terminals/reads", z.object({ reads: z.array(terminalReadSchema) })).then((body) => body.reads),
  allowTerminalRead: (id: string): Promise<TerminalRead> => request(`/api/terminals/reads/${encodeURIComponent(id)}/allow`, terminalReadSchema, { method: "POST" }),
  declineTerminalRead: (id: string): Promise<TerminalRead> => request(`/api/terminals/reads/${encodeURIComponent(id)}/decline`, terminalReadSchema, { method: "POST" }),
  /** A terminal the chat agent proposed, and my Don't start. My Start is startTerminal with its id. */
  terminalProposal: (id: string): Promise<TerminalProposal> => request(`/api/terminals/proposals/${encodeURIComponent(id)}`, terminalProposalSchema),
  declineTerminalProposal: (id: string): Promise<TerminalProposal> => request(`/api/terminals/proposals/${encodeURIComponent(id)}/decline`, terminalProposalSchema, { method: "POST" }),
  terminalTask: (id: string): Promise<TaskPreview> => request(`/api/terminals/${encodeURIComponent(id)}/task`, taskPreviewSchema),
  /** What's typed in a terminal, as the bytes a terminal sends for it. */
  terminalInput: (id: string, typed: Uint8Array<ArrayBuffer>) => request(`/api/terminals/${encodeURIComponent(id)}/input`, okSchema, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: typed }),
  /** Whether I'm looking at a terminal in this window: in front, with the keyboard. */
  terminalLooking: (id: string, window: string, looking: boolean) => request(`/api/terminals/${encodeURIComponent(id)}/looking`, okSchema, postJson({ window, looking })),
  /** A terminal's files under /workspace, each marked against what went in. */
  terminalFiles: (id: string): Promise<TerminalFiles> => request(`/api/terminals/${encodeURIComponent(id)}/files`, terminalFilesSchema),
  /** Where one of a terminal's files downloads from: a link's address, which the browser follows itself. */
  terminalFileAddress: (id: string, path: string): string => `/api/terminals/${encodeURIComponent(id)}/files/one?path=${encodeURIComponent(path)}`,
  /** Where a .tar of what changed, of all of /workspace, or of the files I ticked (by the list `terminalTicked` kept), downloads from. */
  terminalArchiveAddress: (id: string, which: "changed" | "all" | "ticked", list?: string): string =>
    `/api/terminals/${encodeURIComponent(id)}/files/archive?which=${which}${list ? `&list=${encodeURIComponent(list)}` : ""}`,
  /** The ticked files kept for one download, since an address holds only so many: the word its address names them by. */
  terminalTicked: (id: string, paths: readonly string[]): Promise<{ list: string }> => request(`/api/terminals/${encodeURIComponent(id)}/files/ticked`, tickedListSchema, postJson({ paths })),
  /** Update originals, before my yes: where each ticked file goes home, and what's there now. Writes nothing. */
  terminalHomeLook: (id: string, paths: readonly string[]): Promise<HomeLook> => request(`/api/terminals/${encodeURIComponent(id)}/files/home/look`, homeLookSchema, postJson({ paths })),
  /** Update originals, on my yes: the ticked files written into the folders they were copied from. */
  terminalHome: (id: string, paths: readonly string[], overwrite: readonly string[]): Promise<HomeResult> =>
    request(`/api/terminals/${encodeURIComponent(id)}/files/home`, homeResultSchema, postJson({ paths, overwrite })),
  /** A folder of mine as a terminal's copy would take it: refused, with why, as a start would refuse it. Only reads. */
  lookAtFolder: (path: string): Promise<FolderLook> => request("/api/terminals/folder", folderLookSchema, postJson({ path })),
  /** The task's file an item would give a terminal, to read before a start. */
  taskOf: (itemId: string): Promise<TaskPreview> => request(`/api/terminals/task?item=${encodeURIComponent(itemId)}`, taskPreviewSchema),
  terminalSize: (id: string, size: { columns: number; rows: number }) => request(`/api/terminals/${encodeURIComponent(id)}/size`, okSchema, postJson(size)),
  /** Settings, Notifications' test, the way every notification goes: through the worker's notify job to the desktop app's shell. */
  testNotification: () => request("/api/settings/notifications/test", syncResponseSchema, { method: "POST" }),
  /** The desktop app's alone: the version that runs, and the one before it, for What's new (M27, step 9d). */
  version: (): Promise<AppVersion> => request("/api/version", appVersionSchema),
  /** Ends this run of sluis and starts another without what was picked. Answers with the run it ends. */
  reset: (body: ResetRequest): Promise<ResetStatus> => request("/api/reset", resetStatusSchema, postJson(body)),
  sync: () => request("/api/sync", syncResponseSchema, { method: "POST" }),
  /** Queues a scan of one item's duplicates: a wider search, and the judge at once. Nothing changes in the tools. */
  scanDuplicates: (id: string) => request(`/api/items/${encodeURIComponent(id)}/duplicates/scan`, syncResponseSchema, { method: "POST" }),
  duplicateScan: (id: string): Promise<ItemScan> => request(`/api/items/${encodeURIComponent(id)}/duplicates/scan`, itemScanSchema),
  /** Drafts one change and applies it in the same request. */
  edit: async (edit: EditRequest): Promise<ApplyResult> => (await request("/api/edits", editResponseSchema, postJson(edit))).result,
  applyDrafts: async (body: ApplyRequest): Promise<ApplyResult[]> => (await request("/api/drafts/apply", applyResponseSchema, postJson(body))).results,
  discardDraft: (id: string) => request(`/api/drafts/${encodeURIComponent(id)}/discard`, discardedSchema, postJson({})),
  revertChange: (id: string): Promise<RevertResponse> => request(`/api/changes/${encodeURIComponent(id)}/revert`, revertResponseSchema, postJson({})),

  /** Drafts that wait for me: open, failed, or out of date. */
  drafts: (): Promise<DraftList> => request("/api/drafts?state=open,failed,out_of_date", draftListSchema),
  /** Keeps changes as drafts, to look at and apply later. Nothing reaches a tool. */
  createDrafts: (body: CreateDraftsRequest): Promise<CreateDraftsResponse> => request("/api/drafts", createDraftsResponseSchema, postJson(body)),
  editDraft: async (id: string, body: EditDraftRequest): Promise<DraftEntry> =>
    (await request(`/api/drafts/${encodeURIComponent(id)}`, draftResponseSchema, postJson(body, "PATCH"))).draft,
  /** Stores a file here until a draft sends it to its tool. Nothing reaches a tool. */
  uploadAttachment: async (file: File): Promise<AttachmentFile> => {
    const form = new FormData();
    form.append("file", file, file.name);
    return (await request("/api/attachments", uploadedSchema, { method: "POST", body: form })).file;
  },
  /** An edit in an item's details: it goes into the drafts that wait for the item. Nothing reaches a tool. */
  editItemFields: (itemId: string, body: FieldEditRequest): Promise<FieldEditResponse> =>
    request(`/api/items/${encodeURIComponent(itemId)}/draft`, fieldEditResponseSchema, postJson(body)),

  /** The general knowledge and whether it's read, every field of a work item with its agent and its memory where it has one, whether fields have their agents at all, and the file they're kept in (PLAN.md M30). */
  memories: (): Promise<MemoriesView> => request("/api/memories", memoriesViewSchema),
  /** Changes the general knowledge: the whole list. Changes nothing in a tool. */
  changeKnowledge: (change: KnowledgeChange): Promise<Knowledge> => request(`/api/memories/${KNOWLEDGE}`, knowledgeSchema, postJson(change, "PATCH")),
  /** Opens memories.jsonc in this computer's editor, made first when there's none yet. Only where sluis can open a file: `file.canOpen` of the memories says so. */
  openMemoriesFile: (): Promise<{ file: string }> => request("/api/memories/open", z.object({ file: z.string() }), { method: "POST" }),
  /** Defines a field's memory or changes it: its task, on or off, what it keeps in mind as the whole list. Changes nothing in a tool. */
  changeMemory: ({ field, change }: { field: AgentName; change: FieldMemoryChange }): Promise<FieldAgent> => request(`/api/memories/${encodeURIComponent(field)}`, fieldAgentSchema, postJson(change, "PATCH")),
  /** One change the chat agent proposed to a memory, as it is now: waiting, saved or not (PLAN.md M30, `remember`). */
  memoryChange: (id: string): Promise<MemoryChange> => request(`/api/memories/changes/${encodeURIComponent(id)}`, memoryChangeSchema),
  /** My click on Save: the memory becomes what the agent proposed, as it was shown. */
  saveMemoryChange: (id: string): Promise<MemoryChangeSaved> => request(`/api/memories/changes/${encodeURIComponent(id)}/save`, memoryChangeSavedSchema, { method: "POST" }),
  /** Don't save: the memory stays as it is. */
  dropMemoryChange: (id: string): Promise<MemoryChange> => request(`/api/memories/changes/${encodeURIComponent(id)}/drop`, memoryChangeSchema, { method: "POST" }),
  /** I looked at what the agent saved without asking. */
  memoryChangesSeen: (): Promise<{ seen: number }> => request("/api/memories/changes/seen", z.object({ seen: z.number() }), { method: "POST" }),
  /** Takes away what's kept for a field: its memory is gone, or back to how sluis came with it. */
  removeMemory: (field: AgentName): Promise<FieldAgent> => request(`/api/memories/${encodeURIComponent(field)}`, fieldAgentSchema, { method: "DELETE" }),

  /** Every skill in the skills folder, and what the agent wrote that wants looking at (PLAN.md M29). Which are on is the setting `ai.skills.on`. */
  skills: (): Promise<SkillsView> => request("/api/skills", skillsViewSchema),
  /** A skill's instructions, or another file of it, to read before it's switched on. */
  skill: (name: string, file?: string): Promise<SkillRead> => request(`/api/skills/${encodeURIComponent(name)}${file ? `?file=${encodeURIComponent(file)}` : ""}`, skillReadSchema),
  /** A skill's instructions for a question I name it in (/name): counted as used. Refused while it's off. */
  useSkill: (name: string): Promise<NamedSkill> => request(`/api/skills/${encodeURIComponent(name)}/use`, namedSkillSchema, { method: "POST" }),
  /** Opens the skills folder, made first when there's none yet, or a skill's SKILL.md. Only where sluis can open a file: `canOpen` of the skills says so. */
  openSkills: (name?: string): Promise<{ file: string }> => request(name ? `/api/skills/${encodeURIComponent(name)}/open` : "/api/skills/open", z.object({ file: z.string() }), { method: "POST" }),
  /** Takes a skill's folder away, with everything in it. Refused while it's on. */
  removeSkill: (name: string): Promise<{ removed: string }> => request(`/api/skills/${encodeURIComponent(name)}`, z.object({ removed: z.string() }), { method: "DELETE" }),
  /** One skill the agent wrote or changed, as it is now: waiting, saved or not. */
  skillChange: (id: string): Promise<SkillChange> => request(`/api/skills/changes/${encodeURIComponent(id)}`, skillChangeSchema),
  /** My click on Save: the skill becomes what the agent wrote, as it was shown. A new one is off until it's switched on. */
  saveSkillChange: (id: string): Promise<SkillChange> => request(`/api/skills/changes/${encodeURIComponent(id)}/save`, skillChangeSchema, { method: "POST" }),
  /** Don't save: the folder stays as it is. */
  dropSkillChange: (id: string): Promise<SkillChange> => request(`/api/skills/changes/${encodeURIComponent(id)}/drop`, skillChangeSchema, { method: "POST" }),
  /** I looked at what the agent saved without asking. */
  skillChangesSeen: (): Promise<{ seen: number }> => request("/api/skills/changes/seen", z.object({ seen: z.number() }), { method: "POST" }),

  /** The agent's conversations, newest first, without their messages. */
  chats: async (): Promise<ChatSummary[]> => (await request("/api/chats", chatListSchema)).chats,
  chat: (id: string): Promise<ChatThread> => request(`/api/chats/${encodeURIComponent(id)}`, chatThreadSchema),
  saveChat: (id: string, body: SaveChatRequest): Promise<ChatSummary> => request(`/api/chats/${encodeURIComponent(id)}`, chatSummarySchema, postJson(body, "PUT")),
  deleteChat: (id: string) => request(`/api/chats/${encodeURIComponent(id)}`, z.undefined(), { method: "DELETE" }),
  deleteChats: () => request("/api/chats", z.object({ deleted: z.number().int() }), { method: "DELETE" }),


  /** Same work or not, applied here at once. A pair in one tool gets the tool's link as a draft to apply. */
  decide: (pairId: string, decision: "same" | "different"): Promise<DuplicateDecisionResponse> =>
    request(`/api/duplicates/${encodeURIComponent(pairId)}/decision`, duplicateDecisionResponseSchema, postJson({ decision })),
};
