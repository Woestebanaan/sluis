import {
  changeFieldMemory,
  changeKnowledge,
  FIELD_AGENTS,
  fieldAgentOf,
  fieldAgentsOf,
  knowledgeOf,
  memoryLabel,
  modelQuerySchema,
  querySchema,
  SLUIS_TOOL_NAMES,
  type AgentDraftsRequest,
  type AgentQuery,
  type CountRequest,
  type DraftEdit,
  type Knowledge,
  type MemoryChange,
  type MemoryName,
  type MemoryProposalRequest,
  type TerminalProposalRequest,
} from "@planner/core";
import { describe, expect, it } from "vitest";
import type { InternalApi } from "./internal-api";
import { mcpServerTools } from "./mcp-tools";
import { agentTools, countWorkItemsInputSchema, editDraftDef, fieldAgentTools, proposeTerminalDef, proposeTerminalTool, rememberDef, rememberTool, runFieldAgentDef, runFieldAgentTool, serverTools, suggestFieldDef, suggestFieldTool, toDraftOp, toolParameters, type FieldAgentRunner, type FieldRunAnswer } from "./tools";

/** The changes to drafts the tools asked the api for. */
const edited: { id: string; change: DraftEdit }[] = [];

function fakeApi(overrides: Partial<InternalApi> = {}): InternalApi & { proposed: AgentDraftsRequest[]; queries: AgentQuery[]; counts: CountRequest[]; draftsAsked: (string | undefined)[] } {
  const proposed: AgentDraftsRequest[] = [];
  const queries: AgentQuery[] = [];
  const counts: CountRequest[] = [];
  const draftsAsked: (string | undefined)[] = [];
  return {
    proposed,
    queries,
    counts,
    draftsAsked,
    model: async () => ({ chat: null }),
    fieldAgent: async (field) => ({ ...fieldAgentOf(field, null), agentsOn: true, followed: [] }),
    memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowledgeOf(null), fields: fieldAgentsOf([]), fromAgent: [] }),
    fieldPress: async () => ({ error: "No press in this test." }),
    fieldText: async () => ({ error: "No text in this test." }),
    checkFieldValue: async () => ({ error: "No press in this test." }),
    proposeMemoryChange: async (field, request) => ({ id: "mch_1", field, label: memoryLabel(field), words: `${request.action} at ${field}`, waits: true }),
    proposeTerminal: async (request) => ({ id: "tpr_1", kind: request.kind, ...(request.itemId ? { item: request.itemId } : {}) }),
    lookBack: async () => ({ error: "No conversation in this test." }),
    terminalKinds: async () => null,
    readSettings: async (section) => ({ error: `No settings in this test${section ? ` (${section})` : ""}.` }),
    proposeSettings: async () => ({ error: "No settings to propose in this test." }),
    askTerminalRead: async () => ({ error: "No terminals in this test." }),
    waitTerminalRead: async () => ({ error: "No terminals in this test." }),
    cancelTerminalRead: async () => undefined,
    skills: async () => ({ enabled: true, asks: true, skills: [] }),
    skill: async () => ({ error: "No skill in this test." }),
    proposeSkillChange: async () => ({ error: "No skill in this test." }),
    meta: async () => ({ tools: [], projects: [], boards: [], sprints: [], people: [], me: [] }),
    query: async (query) => {
      queries.push(query);
      return { rows: [], truncated: false };
    },
    count: async (request) => {
      counts.push(request);
      return { totalItems: 3, groups: [{ assignee: "Sanne de Vries", assigneeId: "sanne@example.com", items: 3 }], groupCount: 1, truncated: false };
    },
    item: async (id) => ({ error: `There's no item ${id}.` }),
    traverse: async () => ({ nodes: [], edges: [], truncated: false }),
    analyze: async () => ({ candidates: [] }),
    drafts: async (itemId) => {
      draftsAsked.push(itemId);
      return { drafts: [], truncated: false };
    },
    proposeDrafts: async (request) => {
      proposed.push(request);
      return { ok: true, batchId: request.batchId, drafts: request.ops.map((_, index) => ({ id: `dft_${index}`, summary: `change ${index}` })) };
    },
    editDraft: async (id, change) => {
      edited.push({ id, change });
      return { draft: { id, summary: "New User Story: Export the report, parent #2001." } };
    },
    turnUnseen: async () => ({ notified: false }),
    mcpTools: async () => [],
    mcpCall: async () => ({ error: "No MCP server in this test." }),
    mcpRelease: async () => {},
    sluisToolsOff: async () => [],
    tags: async () => ({
      tags: [
        { name: "payments", source: "azure-devops", project: "Phoenix", items: 4, openItems: 4, color: { background: "#fbfd52" } },
        { name: "Reliability", source: "azure-devops", project: "Phoenix", items: 1, openItems: 1 },
        { name: "reliability", source: "azure-devops", project: "Phoenix", items: 1, openItems: 1 },
      ],
    }),
    ...overrides,
  };
}

/** No field's agent: these tests don't run one. */
const noRunner: FieldAgentRunner = async () => ({ error: "No field's agent in this test." });

const run = async (tools: readonly { name: string }[], name: string, input: unknown) => {
  const tool = tools.find((candidate) => candidate.name === name) as { execute?: (input: unknown) => Promise<unknown> } | undefined;
  if (!tool?.execute) throw new Error(`No server tool ${name}`);
  return tool.execute(input);
};

describe("an MCP server's tools (PLAN.md M32)", () => {
  const tool = (name: string) => ({ name: `playwright_${name}`, server: "playwright", tool: name, description: "Navigate to a URL", inputSchema: { type: "object", properties: { url: { type: "string" } } } });

  it("ask the api for each call, with who makes it, and hand back its text, or what went wrong in words", async () => {
    const calls: Parameters<InternalApi["mcpCall"]>[0][] = [];
    const api = fakeApi({
      mcpCall: async (call) => {
        calls.push(call);
        return call.tool === "browser_close" ? { error: "The planner's api didn't answer." } : { text: "framed text", failed: false };
      },
    });
    const tools = mcpServerTools(api, [tool("browser_navigate"), tool("browser_close")], { holder: "bat_1", by: "field", itemId: "jira:jira/SHOP-14", field: "priority" });
    expect(tools.map((one) => [one.name, one.description])).toEqual([
      ["playwright_browser_navigate", "A tool of playwright, an MCP server outside sluis. Navigate to a URL"],
      ["playwright_browser_close", "A tool of playwright, an MCP server outside sluis. Navigate to a URL"],
    ]);
    expect(await run(tools, "playwright_browser_navigate", { url: "https://example.com" })).toBe("framed text");
    expect(await run(tools, "playwright_browser_close", undefined)).toEqual({ error: "The planner's api didn't answer." });
    expect(calls).toEqual([
      { server: "playwright", tool: "browser_navigate", input: { url: "https://example.com" }, holder: "bat_1", by: "field", itemId: "jira:jira/SHOP-14", field: "priority" },
      { server: "playwright", tool: "browser_close", input: {}, holder: "bat_1", by: "field", itemId: "jira:jira/SHOP-14", field: "priority" },
    ]);
    // With the cut the model's context sets, asked at each call.
    calls.length = 0;
    const cut = mcpServerTools(api, [tool("browser_navigate")], { holder: "bat_2", by: "chat" }, { resultChars: async () => 39_000 });
    await run(cut, "playwright_browser_navigate", { url: "https://example.com" });
    expect(calls).toEqual([{ server: "playwright", tool: "browser_navigate", input: { url: "https://example.com" }, holder: "bat_2", by: "chat", maxChars: 39_000 }]);
  });
});

describe("edit_draft", () => {
  it("changes a draft that waits, leaving out what the model left empty", async () => {
    edited.length = 0;
    const result = await run(serverTools(fakeApi(), { batchId: "bat_1" }), "edit_draft", { draftId: " dft_1 ", fields: { parentId: "ado:azureDevOps/2001" }, remove: [], type: "", reason: "" });
    expect(edited).toEqual([{ id: "dft_1", change: { fields: { parentId: "ado:azureDevOps/2001" } } }]);
    expect(result).toEqual({ draft: { id: "dft_1", summary: "New User Story: Export the report, parent #2001." }, note: expect.stringMatching(/changes nothing until the person applies it/) });
  });

  it("hands back the api's problem for the model to act on", async () => {
    const api = fakeApi({ editDraft: async () => ({ error: "That leaves the draft changing nothing." }) });
    expect(await run(serverTools(api, { batchId: "bat_1" }), "edit_draft", { draftId: "dft_1", remove: ["state"] })).toEqual({ error: "That leaves the draft changing nothing." });
  });
});

/** What the chat gives the tools for skills. */
const SKILLS = { resultChars: async () => 10_000 };

/** The chat's tools with skills and terminals on, in the order the model gets them: the prompt's prefix stays the same while this does. */
const CHAT_TOOL_NAMES = [
  "search_work_items",
  "count_work_items",
  "get_work_item",
  "traverse",
  "analyze_item",
  "list_drafts",
  "list_tags",
  "propose_changes",
  "propose_work_item",
  "edit_draft",
  "show_view",
  "remember",
  "load_skill",
  "propose_skill",
  "run_field_agent",
  "read_settings",
  "show_setting",
  "propose_settings",
  "read_terminal",
  "propose_terminal",
];

describe("the tool list", () => {
  it("reads and proposes, and has no tool that applies", () => {
    const names = agentTools(fakeApi(), { batchId: "bat_1" }, noRunner, { terminals: true, skills: SKILLS }).map((tool) => tool.name);
    expect(names).toEqual(CHAT_TOOL_NAMES);
    for (const name of names) expect(name).not.toMatch(/apply|write|commit|save|sync|decide|start|stop|remove/);
  });

  it("is in core's list of sluis's own tool names, which no MCP server's tool may take (PLAN.md M32)", () => {
    const names = [...agentTools(fakeApi(), { batchId: "bat_1" }, noRunner, { terminals: true, skills: SKILLS }), ...fieldAgentTools(fakeApi()), suggestFieldTool(fakeApi())].map((tool) => tool.name);
    expect([...new Set(names)].sort()).toEqual([...SLUIS_TOOL_NAMES].sort());
  });

  it("names every tool sluis reads where a description lists them, and GitHub's id among the ids (PLAN.md M34)", () => {
    const tools = [...agentTools(fakeApi(), { batchId: "bat_1" }, noRunner, { terminals: true, skills: SKILLS }), ...fieldAgentTools(fakeApi()), suggestFieldTool(fakeApi())];
    const said = JSON.stringify([tools.map((tool) => tool.description), toolParameters()]);
    expect(said).not.toMatch(/Jira (and|or) Azure DevOps|both tools/);
    const described = (name: string) => tools.find((tool) => tool.name === name)?.description ?? "";
    expect(described("search_work_items")).toMatch(/^Finds work items in Jira, Azure DevOps and GitHub\. /);
    expect(described("propose_changes")).toContain("nothing changes in Jira, Azure DevOps or GitHub.");
    expect(described("remember")).toContain("It changes nothing in Jira, Azure DevOps or GitHub.");
    expect(described("list_tags")).toMatch(/^The tags \(Azure DevOps\) and labels \(Jira, GitHub\) in use/);
    expect(JSON.stringify(toolParameters().get_work_item)).toContain("An item id: jira:jira/SHOP-14, ado:azureDevOps/1207 or gh:acme/shop#12.");
  });

  it("has read_terminal and propose_terminal only while terminals are on and a skill's two only while skills are, and the MCP endpoint's none of them", () => {
    const names = (options: Parameters<typeof agentTools>[3]) => agentTools(fakeApi(), { batchId: "bat_1" }, noRunner, options).map((tool) => tool.name);
    const terminal = (name: string) => name.endsWith("_terminal");
    expect(names({ skills: SKILLS, terminals: true })).toEqual(CHAT_TOOL_NAMES);
    expect(names({ skills: SKILLS })).toEqual(CHAT_TOOL_NAMES.filter((name) => !terminal(name)));
    expect(names({})).toEqual(CHAT_TOOL_NAMES.filter((name) => !terminal(name) && !name.endsWith("_skill")));
    expect(serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name).join()).not.toContain("skill");
    expect(serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name).join()).not.toContain("terminal");
    expect(fieldAgentTools(fakeApi()).map((tool) => tool.name).join()).not.toContain("terminal");
  });

  describe("read_terminal (PLAN.md M33)", () => {
    const readTool = (api: InternalApi) => agentTools(api, { batchId: "bat_1", threadId: "thr_1" }, noRunner, { terminals: true }).find((tool) => tool.name === "read_terminal") as unknown as {
      execute: (input: unknown, context?: { toolCallId?: string; abortSignal?: AbortSignal; emitCustomEvent?: (name: string, value: unknown) => void }) => Promise<unknown>;
    };
    const waiting = { id: "read_1", status: "waiting" as const, terminal: "Qwen Code", note: "Waiting." };

    it("asks with its conversation and call, and waits until the person answered", async () => {
      const asked: unknown[] = [];
      let waits = 0;
      const api = fakeApi({
        askTerminalRead: async (request) => (asked.push(request), waiting),
        waitTerminalRead: async () => (++waits < 3 ? waiting : { ...waiting, status: "allowed", note: "Allowed, this once.", screen: "<<<\nok\n>>>", lines: 1 }),
      });
      const sent: [string, unknown][] = [];
      expect(await readTool(api).execute({ terminal: "ab12", lines: 20 }, { toolCallId: "call_7", emitCustomEvent: (name, value) => void sent.push([name, value]) })).toMatchObject({ status: "allowed", screen: "<<<\nok\n>>>" });
      expect(asked).toEqual([{ terminal: "ab12", lines: 20, threadId: "thr_1", call: "call_7" }]);
      expect(waits).toBe(3);
      // One event down the chat's stream before each wait, so a silent stream isn't given up on.
      expect(sent).toEqual(Array.from({ length: 3 }, () => ["sluis.terminal-read-waiting", { id: "read_1" }]));
    });

    it("tells the api when the conversation is stopped while it waits, and reads nothing", async () => {
      const stop = new AbortController();
      const stopped: string[] = [];
      const api = fakeApi({
        askTerminalRead: async () => waiting,
        waitTerminalRead: async (_id, signal) => {
          stop.abort();
          return signal?.aborted ? { error: "The request was stopped." } : waiting;
        },
        cancelTerminalRead: async (id) => void stopped.push(id),
      });
      expect(await readTool(api).execute({ terminal: "ab12" }, { abortSignal: stop.signal, emitCustomEvent: () => undefined })).toMatchObject({ status: "stopped", note: "The conversation was stopped while it waited, so nothing was read." });
      expect(stopped).toEqual(["read_1"]);
    });

    it("gives the api's refusal back as it is", async () => {
      expect(await readTool(fakeApi({ askTerminalRead: async () => ({ error: "There's no terminal zz on the list." }) })).execute({ terminal: "zz" })).toEqual({ error: "There's no terminal zz on the list." });
    });
  });

  it("leaves show_view to the client", () => {
    const show = agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).find((tool) => tool.name === "show_view") as { execute?: unknown };
    expect(show.execute).toBeUndefined();
  });

  it("gives the chat read_settings, show_setting and propose_settings, and the MCP endpoint and the fields' agents none (PLAN.md M33)", () => {
    expect(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).map((tool) => tool.name)).toEqual(expect.arrayContaining(["read_settings", "show_setting", "propose_settings"]));
    for (const names of [serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name), fieldAgentTools(fakeApi()).map((tool) => tool.name)]) {
      for (const name of ["read_settings", "show_setting", "propose_settings"]) expect(names).not.toContain(name);
    }
    const show = agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).find((tool) => tool.name === "show_setting") as { execute?: unknown };
    expect(show.execute).toBeUndefined();
  });
});

describe("read_settings (PLAN.md M33)", () => {
  it("asks the api for the section, or for none, and hands the model what it answers", async () => {
    const asked: (string | undefined)[] = [];
    const api = fakeApi({
      readSettings: async (section) => {
        asked.push(section);
        return { now: "2026-12-18T12:00:00.000Z", sections: [{ section: "jobs", title: "Background jobs", settings: 6, wrong: ["Nightly full sync: its last run failed."] }], file: [] };
      },
    });
    const tools = agentTools(api, { batchId: "bat_1" }, noRunner);
    expect(await run(tools, "read_settings", {})).toMatchObject({ sections: [{ section: "jobs", wrong: ["Nightly full sync: its last run failed."] }] });
    await run(tools, "read_settings", { section: "terminals" });
    expect(asked).toEqual([undefined, "terminals"]);
  });

  it("hands on what the api refused, in its words", async () => {
    expect(await run(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner), "read_settings", { section: "ai" })).toEqual({ error: "No settings in this test (ai)." });
  });
});

describe("propose_settings (PLAN.md M33)", () => {
  it("sends the lines and the reason with the conversation, and hands the model the proposal's lines in words", async () => {
    const sent: unknown[] = [];
    const api = fakeApi({
      proposeSettings: async (request) => {
        sent.push(request);
        return { id: "spr_1", lines: [{ id: "terminals.removeAfterHours", title: "Remove an ended terminal after", before: "24", after: "48" }] };
      },
    });
    const tools = agentTools(api, { batchId: "bat_1", threadId: "thr_1" }, noRunner);
    const answer = await run(tools, "propose_settings", { changes: [{ id: "terminals.removeAfterHours", value: 48 }], reason: "Keep them two days." });
    expect(answer).toEqual({ id: "spr_1", lines: [{ id: "terminals.removeAfterHours", title: "Remove an ended terminal after", before: "24", after: "48" }] });
    expect(sent).toEqual([{ changes: [{ id: "terminals.removeAfterHours", value: 48 }], reason: "Keep them two days.", threadId: "thr_1" }]);
  });

  it("hands on what the api refused, in its words", async () => {
    expect(await run(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner), "propose_settings", { changes: [{ id: "planning.days", reset: true }], reason: "Back." })).toEqual({ error: "No settings to propose in this test." });
  });
});

describe("list_tags", () => {
  it("finds a tag the way people mean it: tech-debt finds tech debt", async () => {
    const api = fakeApi({ tags: async () => ({ tags: [{ name: "tech debt", source: "azure-devops", project: "Phoenix", items: 2, openItems: 2 }] }) });
    expect(await run(serverTools(api, { batchId: "bat_1" }), "list_tags", { text: "tech-debt" })).toMatchObject({ tags: [{ name: "tech debt" }] });
  });

  it("lists the tags in use without their colors, narrowed by text in any case", async () => {
    const tools = serverTools(fakeApi(), { batchId: "bat_1" });
    expect(await run(tools, "list_tags", { text: "" })).toMatchObject({ tags: [{ name: "payments", tool: "azure-devops", project: "Phoenix", items: 4, openItems: 4 }, {}, {}], truncated: false });
    expect(await run(tools, "list_tags", { text: "RELI" })).toEqual({
      tags: [
        { name: "Reliability", tool: "azure-devops", project: "Phoenix", items: 1, openItems: 1 },
        { name: "reliability", tool: "azure-devops", project: "Phoenix", items: 1, openItems: 1 },
      ],
      truncated: false,
    });
  });
});

describe("search_work_items with tags", () => {
  it("takes an empty labelsMatch as any, also written as the quote marks themselves", async () => {
    const api = fakeApi();
    await run(serverTools(api, { batchId: "bat_1" }), "search_work_items", modelQuerySchema.parse({ labels: ["payments"], labelsMatch: "", unlabeled: false }));
    await run(serverTools(api, { batchId: "bat_1" }), "search_work_items", modelQuerySchema.parse({ labels: ["payments", "refunds"], labelsMatch: "all" }));
    // What the chat's model sent on 2026-12-05, refused three times in one question.
    await run(serverTools(api, { batchId: "bat_1" }), "count_work_items", countWorkItemsInputSchema.parse({ labels: ["payments"], labelsMatch: '""', measure: "None", order: "", top: 0 }));
    expect(api.queries).toEqual([{ labels: ["payments"] }, { labels: ["payments", "refunds"], labelsMatch: "all" }]);
    expect(api.counts).toEqual([{ query: { labels: ["payments"] } }]);
  });
});

describe("the tools' own schemas, as the chat model gets them", () => {
  const parameters = toolParameters();
  const required = (tool: string) => (parameters[tool]?.required as string[] | undefined) ?? [];

  it("are there for every tool", () => {
    // And suggest_field, which a conversation has only when a field's agent started it with a question.
    expect(Object.keys(parameters)).toEqual([...CHAT_TOOL_NAMES.slice(0, 7), "propose_changes", "propose_work_item", "edit_draft", "show_view", "remember", "load_skill", "propose_skill", "run_field_agent", "suggest_field", "propose_terminal", "read_settings", "show_setting", "propose_settings", "read_terminal"]);
  });

  it("require only what a call can't do without", () => {
    expect(required("search_work_items")).toEqual([]);
    expect(required("count_work_items")).toEqual([]);
    expect(required("list_drafts")).toEqual([]);
    expect(required("get_work_item")).toEqual(["id"]);
    expect(required("show_view")).toEqual(["view"]);
    expect(required("read_settings")).toEqual([]);
    expect(required("show_setting")).toEqual(["id"]);
    expect(required("propose_settings")).toEqual(["changes", "reason"]);
    expect(required("edit_draft")).toEqual(["draftId"]);
    expect(required("propose_work_item")).toEqual(["reason", "target", "fields"]);
    expect(required("remember")).toEqual(["action"]);
    expect(required("load_skill")).toEqual(["name"]);
    expect(required("propose_skill")).toEqual(["action", "name"]);
    // The field is one of the names, for the model to pick from.
    const field = (parameters.remember?.properties as { field: { enum?: string[] } }).field;
    expect(field.enum).toContain("assigneeId");
    // A field of a draft is never "or null" by the adapter's doing: null there clears it.
    const fields = (parameters.edit_draft?.properties as { fields: { required?: string[] } }).fields;
    expect(fields.required ?? []).toEqual([]);
  });
});

describe("edit_draft", () => {
  it("keeps the type and the reason when the model wrote None for them", async () => {
    const edits: unknown[] = [];
    const api = fakeApi({
      editDraft: async (id, edit) => {
        edits.push(edit);
        return { draft: { id, summary: "Changed." } };
      },
    });
    await run(serverTools(api, { batchId: "b" }), "edit_draft", editDraftDef.inputSchema.parse({ draftId: "dft_1", fields: { description: "As a customer…" }, remove: [], type: "None", reason: '""' }));
    expect(edits).toEqual([{ fields: { description: "As a customer…" } }]);
  });
});

describe("a query with unlabeled: false", () => {
  it("comes back with a note that it filters nothing, unless tags are asked for", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "bat_1" });
    const note = "unlabeled: false filters nothing. If only items that have a tag were asked for, that's where: tag is not empty.";
    expect(await run(tools, "search_work_items", modelQuerySchema.parse({ kinds: ["story"], unlabeled: false }))).toMatchObject({ note });
    expect(await run(tools, "count_work_items", countWorkItemsInputSchema.parse({ kinds: ["story"], unlabeled: false }))).toMatchObject({ note });
    expect(await run(tools, "search_work_items", modelQuerySchema.parse({ labels: ["payments"], unlabeled: false }))).not.toHaveProperty("note");
    expect(await run(tools, "search_work_items", modelQuerySchema.parse({ kinds: ["story"] }))).not.toHaveProperty("note");
    // The flag itself still doesn't reach the api.
    expect(api.queries[0]).toEqual({ kinds: ["story"] });
  });
});

describe("toDraftOp", () => {
  it("fills in a link's source: the tool for links within one, this app for links between them", () => {
    expect(toDraftOp({ kind: "add-link", from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-27", type: "blocks" })).toEqual({
      kind: "add-link",
      relation: { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-27", type: "blocks", source: { system: "jira", rawType: "blocks" } },
    });
    expect(toDraftOp({ kind: "add-link", from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1231", type: "duplicates", comment: "Same work." })).toEqual({
      kind: "local-link",
      relation: { from: "jira:jira/SHOP-14", to: "ado:azureDevOps/1231", type: "duplicates", comment: "Same work.", source: { system: "app", rawType: "duplicates" } },
    });
    // Two connections of one tool are two sites, which can't hold a link to each other's items either (PLAN.md M40).
    expect(toDraftOp({ kind: "add-link", from: "jira:jira/SHOP-14", to: "jira:work/SHOP-14", type: "relates" })).toEqual({
      kind: "local-link",
      relation: { from: "jira:jira/SHOP-14", to: "jira:work/SHOP-14", type: "relates", source: { system: "app", rawType: "relates" } },
    });
    expect(toDraftOp({ kind: "add-link", from: "ado:azureDevOps/1207", to: "https://example.com/spec", type: "link" })).toMatchObject({
      kind: "add-link",
      relation: { source: { system: "azure-devops", rawType: "Hyperlink" } },
    });
  });
});

describe("the server tools", () => {
  it("put every draft of a turn in the turn's batch", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "bat_turn", threadId: "thread-1", summary: "Tidy SHOP" });
    const changed = await run(tools, "propose_changes", { reason: "Shipped.", ops: [{ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Done" } }] });
    expect(changed).toEqual({ batchId: "bat_turn", drafts: [{ id: "dft_0", summary: "change 0" }], note: expect.stringMatching(/change nothing until the person applies/) });
    const created = await run(tools, "propose_work_item", { reason: "Asked for.", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Stored cards" } });
    // Its draft, and no id to name the new item by: no other draft can.
    expect(created).toEqual({ batchId: "bat_turn", drafts: [{ id: expect.any(String), summary: expect.any(String) }], note: expect.any(String) });
    expect(api.proposed.map((request) => [request.batchId, request.threadId, request.summary])).toEqual([
      ["bat_turn", "thread-1", "Tidy SHOP"],
      ["bat_turn", "thread-1", "Tidy SHOP"],
    ]);
    // The api gives the new item its id.
    expect(api.proposed[1]?.ops[0]).toEqual({ kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Stored cards" } });
  });

  it("hand problems back numbered from 1, for the model to fix", async () => {
    const api = fakeApi({ proposeDrafts: async () => ({ ok: false, problems: [{ index: 0, message: '"Doen" isn\'t a status.' }] }) });
    const result = await run(serverTools(api, { batchId: "bat_1" }), "propose_changes", { reason: "x", ops: [{ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Doen" } }] });
    expect(result).toEqual({ problems: [{ change: 1, message: '"Doen" isn\'t a status.' }] });
  });

  it("take the empty values the model fills every field with, and leave them out", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    // As the model sent it: every field, with "" and [] where it means none.
    const filled = { sources: ["jira", "azure-devops"], projects: [], kinds: [], status: [], assigneeIds: [], sprintIds: [], text: "", parentId: "", updatedSince: "", includeDrafts: true, limit: 50 };
    await run(tools, "search_work_items", filled);
    await run(tools, "search_work_items", { ...filled, around: { id: "", depth: 1, links: [] }, updatedSince: "2026-11-01T00:00:00Z" });
    await run(tools, "search_work_items", { ...filled, around: { id: "jira:jira/SCRUM-1", depth: 1, links: ["parent"] } });
    // The chat checks the input before the tool runs: the api's own schema refused the empty date.
    expect(querySchema.safeParse(filled).success).toBe(false);
    expect(modelQuerySchema.safeParse(filled).success).toBe(true);
    expect(modelQuerySchema.safeParse({ ...filled, updatedSince: "last week" }).error?.issues[0]?.message).toMatch(/date and time such as/);
    expect(api.queries).toEqual([
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50 },
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50, updatedSince: "2026-11-01T00:00:00Z" },
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50, around: { id: "jira:jira/SCRUM-1", depth: 1, links: ["parent"] } },
    ]);
  });

  it("send a where as the text the model wrote, and leave an empty one out", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    await run(tools, "search_work_items", { kinds: ["bug"], where: "  assignee = me or tag = urgent ", also: { ids: ["jira:jira/SHOP-14"], childrenOf: [] } });
    await run(tools, "search_work_items", { kinds: ["bug"], where: "   ", also: { ids: [], childrenOf: [] } });
    expect(api.queries).toEqual([{ kinds: ["bug"], where: "assignee = me or tag = urgent", also: { ids: ["jira:jira/SHOP-14"] } }, { kinds: ["bug"] }]);
    // The model's query has no tree to fill in: where is text.
    expect(modelQuerySchema.safeParse({ where: { field: "kind", in: ["bug"] } }).success).toBe(false);
  });

  it("count with the filters of a search, and how to group and add up", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    // As the model sends it: every field, with "" and [] and 0 where it means the default.
    const filled = { sources: [], projects: [], kinds: [], status: ["todo", "in_progress"], assigneeIds: [], sprintIds: [], text: "", parentId: "", updatedSince: "", where: "", groupBy: ["assignee"], measure: "", order: "", top: 0 };
    expect(await run(tools, "count_work_items", filled)).toEqual({ totalItems: 3, groups: [{ assignee: "Sanne de Vries", assigneeId: "sanne@example.com", items: 3 }], groupCount: 1, truncated: false });
    await run(tools, "count_work_items", { ...filled, groupBy: ["project", "status"], measure: "points", order: "fewest", top: 5, where: "kind != bug" });
    await run(tools, "count_work_items", { groupBy: [] });
    expect(api.counts).toEqual([
      { query: { status: ["todo", "in_progress"] }, groupBy: ["assignee"] },
      { query: { status: ["todo", "in_progress"], where: "kind != bug" }, groupBy: ["project", "status"], measure: "points", order: "fewest", limit: 5 },
      { query: {} },
    ]);
  });

  it("list the drafts that wait, or one item's", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    expect(await run(tools, "list_drafts", { itemId: "" })).toEqual({ drafts: [], truncated: false });
    await run(tools, "list_drafts", { itemId: "jira:jira/SCRUM-1" });
    expect(api.draftsAsked).toEqual([undefined, "jira:jira/SCRUM-1"]);
  });

  it("pass the api's problems on as they are", async () => {
    expect(await run(serverTools(fakeApi(), { batchId: "b" }), "get_work_item", { id: "jira:jira/SHOP-999" })).toEqual({ error: "There's no item jira:jira/SHOP-999." });
  });
});

describe("suggest_field", () => {
  const hand = (api: InternalApi, input: unknown) => run([suggestFieldTool(api)], "suggest_field", input);

  it("isn't among the chat's tools or the MCP endpoint's: only a field's question has it", () => {
    expect(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).map((tool) => tool.name)).not.toContain("suggest_field");
    expect(serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name)).not.toContain("suggest_field");
    expect(suggestFieldDef.description).toContain("It drafts nothing");
    expect(toolParameters().suggest_field?.required).toEqual(["field", "itemId", "value"]);
  });

  it("hands over a value the api checked for that item, as Use would draft it, and drafts nothing", async () => {
    const checks: unknown[] = [];
    const api = fakeApi({
      checkFieldValue: async (field, item, value) => {
        checks.push({ field, item, value });
        return { value: { ok: true, fields: { assigneeId: "sanne@example.com" }, shown: "Sanne de Vries", same: false } };
      },
    });
    const reason = "She built the cart page and knows the delivery dates better than anyone else on the whole team does.";
    expect(await hand(api, { field: "assigneeId", itemId: "jira:jira/SHOP-14", value: " Sanne de Vries ", reason })).toEqual({
      kind: "value",
      field: "assigneeId",
      itemId: "jira:jira/SHOP-14",
      fields: { assigneeId: "sanne@example.com" },
      shown: "Sanne de Vries",
      // Cut to the words a press's reason gets.
      reason: expect.stringMatching(/^She built the cart page .*…$/),
      note: expect.stringContaining("Nothing is drafted"),
    });
    expect(checks).toEqual([{ field: "assigneeId", item: { itemId: "jira:jira/SHOP-14" }, value: "Sanne de Vries" }]);
    expect(api.proposed).toEqual([]);
  });

  it("sends tags as a list and points as a number", async () => {
    const values: unknown[] = [];
    const api = fakeApi({
      checkFieldValue: async (_field, _item, value) => {
        values.push(value);
        return { value: { ok: true, fields: {}, shown: "x", same: false } };
      },
    });
    await hand(api, { field: "labels", itemId: "ado:azureDevOps/1207", value: "checkout, payments" });
    await hand(api, { field: "points", itemId: "ado:azureDevOps/1207", value: "5" });
    expect(values).toEqual([["checkout", "payments"], 5]);
  });

  it("says that the field has the value already", async () => {
    const api = fakeApi({ checkFieldValue: async () => ({ value: { ok: true, fields: { priority: 2 }, shown: "High", same: true } }) });
    expect(await hand(api, { field: "priority", itemId: "jira:jira/SHOP-14", value: "High", reason: "Customers can't pay." })).toEqual({
      kind: "same",
      field: "priority",
      itemId: "jira:jira/SHOP-14",
      shown: "High",
      reason: "Customers can't pay.",
      note: "Priority is High already. Tell the person that what's there fits.",
    });
  });

  it("gives a refused value back with what the field takes for that item", async () => {
    const api = fakeApi({
      checkFieldValue: async () => ({ value: { ok: false, problem: `There's no person "Sam" that Jira can assign. Use an id from the list you were given, or "nobody".` } }),
      fieldPress: async () => ({
        value: { agent: { ...fieldAgentOf("assigneeId", null), agentsOn: true, followed: [] }, item: { id: "jira:jira/SHOP-14" } as never, takes: { kind: "choice", options: [{ value: "sanne@example.com", label: "Sanne de Vries" }], none: "nobody" }, now: "Nobody", calls: 3 },
      }),
    });
    expect(await hand(api, { field: "assigneeId", itemId: "jira:jira/SHOP-14", value: "Sam" })).toEqual({
      error: `That value can't be used: There's no person "Sam" that Jira can assign. Use an id from the list you were given, or "nobody".\nAssignee takes one of these, by what stands before the colon:\n- sanne@example.com: Sanne de Vries\n- nobody: to leave it empty`,
    });
    // Without a press to read, the problem alone.
    const bare = fakeApi({ checkFieldValue: async () => ({ value: { ok: false, problem: "Not that." } }) });
    expect(await hand(bare, { field: "priority", itemId: "jira:jira/SHOP-14", value: "Soon" })).toEqual({ error: "That value can't be used: Not that." });
  });

  it("says in words what the api refused: an item that's gone, a field whose agent is off", async () => {
    const api = fakeApi({ checkFieldValue: async () => ({ error: "There's no item jira:jira/SHOP-99." }) });
    expect(await hand(api, { field: "priority", itemId: "jira:jira/SHOP-99", value: "High" })).toEqual({ error: "There's no item jira:jira/SHOP-99." });
  });

  it("hands a field I write its text, cleaned as the writing buttons clean theirs, without asking the api", async () => {
    const api = fakeApi({
      checkFieldValue: async () => {
        throw new Error("A text isn't checked as a value.");
      },
    });
    expect(await hand(api, { field: "title", itemId: "jira:jira/SHOP-14", value: 'Title: "Show the delivery date on the cart page."' })).toEqual({
      kind: "text",
      field: "title",
      itemId: "jira:jira/SHOP-14",
      text: "Show the delivery date on the cart page",
      note: expect.stringContaining("opens where the field is edited"),
    });
    expect(await hand(api, { field: "description", itemId: "new:dft_1", value: "```markdown\nThe checkout breaks.\n\n- On the cart page\n```" })).toMatchObject({ kind: "text", text: "The checkout breaks.\n\n- On the cart page" });
    expect(await hand(api, { field: "title", itemId: "jira:jira/SHOP-14", value: '""' })).toEqual({ error: "That leaves Title without words. Give the text itself in value." });
  });
});

describe("remember", () => {
  const NOW = new Date("2026-12-12T09:00:00.000Z");
  const titleWith = (...texts: string[]) => {
    const made = changeFieldMemory("title", null, { entries: texts.map((text) => ({ text })) }, "me", NOW);
    if ("problem" in made || !made.stored) throw new Error("problem" in made ? made.problem : "Nothing to keep.");
    return made.stored;
  };
  /** The general knowledge, with these sentences as mine. */
  const knowing = (texts: string[]): Knowledge => {
    const made = changeKnowledge(null, { entries: texts.map((text) => ({ text })) }, "me", NOW);
    if ("problem" in made) throw new Error(made.problem);
    return knowledgeOf(made.stored);
  };
  const waitingChange = (field: MemoryName, words: string): MemoryChange => ({
    id: "mch_9",
    field,
    label: memoryLabel(field),
    op: { op: "add", text: "No abbreviations." },
    words,
    was: null,
    becomes: "No abbreviations.",
    reason: null,
    status: "waiting",
    seen: false,
    createdAt: NOW.toISOString(),
    decidedAt: null,
    threadId: null,
  });
  /** An api that records what was proposed. */
  function memoryApi(overrides: Partial<InternalApi> = {}) {
    const proposals: { field: MemoryName; request: MemoryProposalRequest }[] = [];
    const api = fakeApi({
      proposeMemoryChange: async (field, request) => {
        proposals.push({ field, request });
        return { id: "mch_1", field, label: memoryLabel(field), words: 'Keep in mind for Title: "Titles are in Dutch."', waits: true };
      },
      ...overrides,
    });
    // As the chat runs a tool: its input checked first, which is where a field's name is read.
    return { api, proposals, remember: (input: unknown, threadId?: string) => run([rememberTool(api, { batchId: "bat_1", threadId })], "remember", rememberDef.inputSchema.parse(input)) };
  }

  it("is the chat's, and not among the tools the MCP endpoint offers", () => {
    expect(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).map((tool) => tool.name)).toContain("remember");
    expect(serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name)).not.toContain("remember");
  });

  it("shows every memory, what it keeps in mind numbered, and which fields have none", async () => {
    const { remember } = memoryApi({
      memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowing(["Sprints run two weeks.", "The checkout team is called Kassa."]), fields: fieldAgentsOf([titleWith("Titles are in Dutch.", "No abbreviations.")]), fromAgent: [] }),
    });
    const shown = (await remember({ action: "show" })) as { whatYouKnow: unknown; memories: { field: string; keepsInMind: unknown[]; task: string; on: boolean }[]; fieldsWithoutAgent: string[] };
    // What the agent knows itself comes first, numbered as its prompt numbers it.
    expect(shown.whatYouKnow).toEqual({
      on: true,
      knows: [
        { number: 1, text: "Sprints run two weeks." },
        { number: 2, text: "The checkout team is called Kassa." },
      ],
    });
    // The item's fields, then the New item dialog's two, which sluis comes with a memory for too.
    expect(shown.memories.map((memory) => memory.field)).toEqual(["title", "description", "newTitle", "newDescription"]);
    expect(shown.memories[0]).toMatchObject({
      label: "Title",
      on: true,
      task: expect.stringMatching(/^You write titles/),
      keepsInMind: [
        { number: 1, text: "Titles are in Dutch." },
        { number: 2, text: "No abbreviations." },
      ],
    });
    expect(shown.fieldsWithoutAgent).toEqual(["type", "state", "assigneeId", "priority", "sprintId", "labels", "points", "parentId", "startDate", "endDate", "newParent"]);
    expect(shown).not.toHaveProperty("note");
    expect(shown).not.toHaveProperty("waitingForThePerson");
  });

  it("shows the memories a memory follows, by their labels, and nothing for one that follows none", async () => {
    const kept = (made: ReturnType<typeof changeFieldMemory>) => {
      if ("problem" in made || !made.stored) throw new Error("problem" in made ? made.problem : "Nothing to keep.");
      return made.stored;
    };
    const follows = kept(changeFieldMemory("newDescription", null, { follows: ["description", "title"], entries: [{ text: "Always a ## Steps heading." }] }, "me", NOW));
    const none = kept(changeFieldMemory("newTitle", null, { follows: [] }, "me", NOW));
    const { remember } = memoryApi({
      memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowing([]), fields: fieldAgentsOf([titleWith("Titles are in Dutch."), follows, none]), fromAgent: [] }),
    });
    const shown = (await remember({ action: "show" })) as { memories: { field: string; follows?: string[] }[] };
    expect(shown.memories.map(({ field, follows }) => ({ field, follows }))).toEqual([
      { field: "title", follows: undefined },
      { field: "description", follows: undefined },
      { field: "newTitle", follows: undefined },
      { field: "newDescription", follows: ["Description", "Title"] },
    ]);
    expect(shown.memories[0]).not.toHaveProperty("follows");
    // One asked for alone, as sluis comes: the New item dialog's title follows the item's Title.
    expect(await memoryApi().remember({ action: "show", field: "New item title" })).toEqual({
      memories: [
        {
          field: "newTitle",
          label: "New item title",
          on: true,
          task: expect.stringMatching(/^You write titles/),
          // The rules it comes with, numbered as any.
          keepsInMind: FIELD_AGENTS.newTitle.rules.map((text, index) => ({ number: index + 1, text })),
          follows: ["Title"],
        },
      ],
    });
  });

  it("shows one field's, with what waits for my click and whether field agents are off", async () => {
    const { remember } = memoryApi({
      memories: async () => ({
        agentsOn: false,
        knowledgeOn: true,
        knowledge: knowing(["Sprints run two weeks."]),
        fields: fieldAgentsOf([titleWith("Titles are in Dutch.")]),
        fromAgent: [waitingChange("title", 'Keep in mind for Title: "No abbreviations."'), waitingChange("description", "Switch Description's agent off"), waitingChange("knowledge", 'Know from now on: "No abbreviations."')],
      }),
    });
    expect(await remember({ action: "show", field: "title", text: "", entry: 0, reason: "" })).toEqual({
      memories: [{ field: "title", label: "Title", on: true, task: expect.any(String), keepsInMind: [{ number: 1, text: "Titles are in Dutch." }] }],
      waitingForThePerson: ['Keep in mind for Title: "No abbreviations."'],
      note: expect.stringMatching(/^Field agents are switched off in Settings, under AI/),
    });
  });

  it("shows the general knowledge alone when that's asked, with what waits for it and no word on the fields", async () => {
    const { remember } = memoryApi({
      memories: async () => ({
        agentsOn: false,
        knowledgeOn: true,
        knowledge: knowing(["Sprints run two weeks."]),
        fields: fieldAgentsOf([titleWith("Titles are in Dutch.")]),
        fromAgent: [waitingChange("title", 'Keep in mind for Title: "No abbreviations."'), waitingChange("knowledge", 'Know from now on: "No abbreviations."')],
      }),
    });
    // Field agents being off says nothing about what the agent knows.
    expect(await remember({ action: "show", field: "knowledge" })).toEqual({
      whatYouKnow: { on: true, knows: [{ number: 1, text: "Sprints run two weeks." }] },
      memories: [],
      waitingForThePerson: ['Know from now on: "No abbreviations."'],
    });
  });

  it("says that the setting General knowledge is off, where the person switches it on, and that it knows nothing yet as an empty list", async () => {
    const off = memoryApi({ memories: async () => ({ agentsOn: true, knowledgeOn: false, knowledge: knowing(["Sprints run two weeks."]), fields: fieldAgentsOf([]), fromAgent: [] }) });
    expect(await off.remember({ action: "show", field: "knowledge" })).toEqual({
      whatYouKnow: { on: false, knows: [{ number: 1, text: "Sprints run two weeks." }] },
      memories: [],
      note: "What you know is switched off: you aren't told it until the person switches General knowledge on, in Settings under AI, Memories.",
    });
    // Shown whole, it says the same of what it knows, and nothing of a note it only gives for the list alone.
    expect(await off.remember({ action: "show" })).toMatchObject({ whatYouKnow: { on: false, knows: [{ number: 1, text: "Sprints run two weeks." }] } });
    expect(await off.remember({ action: "show" })).not.toHaveProperty("note");
    expect(await memoryApi().remember({ action: "show", field: "knowledge" })).toEqual({ whatYouKnow: { on: true, knows: [] }, memories: [] });
  });

  it("says that a field has no agent yet, with the task proposed for it", async () => {
    const { remember } = memoryApi();
    expect(await remember({ action: "show", field: "priority" })).toEqual({
      memories: [],
      note: 'Priority has no agent yet. The task proposed for it: "Say how urgent the item is, from what the description says is at stake." To give it one, propose that task or the person\'s own with action set_task.',
    });
  });

  it("proposes a change, in this conversation, and says that it waits", async () => {
    const { remember, proposals } = memoryApi();
    const result = await remember({ action: "add", field: "title", text: " Titles are in Dutch. ", reason: "You said so." }, "chat_7");
    expect(proposals).toEqual([{ field: "title", request: { action: "add", text: "Titles are in Dutch.", reason: "You said so.", threadId: "chat_7" } }]);
    expect(result).toEqual({ id: "mch_1", field: "title", label: "Title", change: 'Keep in mind for Title: "Titles are in Dutch."', waits: true, note: expect.stringMatching(/^Proposed, not saved: it waits for the person's click on Save/) });
  });

  it("proposes a change to the general knowledge, by the name it has or one a model gives it", async () => {
    const { remember, proposals } = memoryApi({
      proposeMemoryChange: async (field, request) => {
        proposals.push({ field, request });
        return { id: "mch_3", field, label: memoryLabel(field), words: 'Know from now on: "Sprints run two weeks."', waits: true };
      },
    });
    const result = await remember({ action: "add", field: "knowledge", text: "Sprints run two weeks.", reason: "You said how sprints run." }, "chat_7");
    expect(result).toEqual({ id: "mch_3", field: "knowledge", label: "General knowledge", change: 'Know from now on: "Sprints run two weeks."', waits: true, note: expect.stringMatching(/^Proposed, not saved/) });
    await remember({ action: "remove", field: "me", entry: 2 });
    await remember({ action: "change", field: "General", entry: 1, text: "Sprints run three weeks." });
    await remember({ action: "remove", field: "What you know", entry: 1 });
    expect(proposals).toEqual([
      { field: "knowledge", request: { action: "add", text: "Sprints run two weeks.", reason: "You said how sprints run.", threadId: "chat_7" } },
      { field: "knowledge", request: { action: "remove", entry: 2 } },
      { field: "knowledge", request: { action: "change", entry: 1, text: "Sprints run three weeks." } },
      { field: "knowledge", request: { action: "remove", entry: 1 } },
    ]);
  });

  it("passes on that the general knowledge has no task, isn't removed whole, and isn't switched by the agent", async () => {
    const asked: { field: MemoryName; action: string }[] = [];
    const setting = "Whether you read what you know is a setting, General knowledge, in Settings under AI, Memories: only the person changes it there. Say so if they ask.";
    const { remember } = memoryApi({
      // As the api answers these for the general knowledge (core's resolveMemoryProposal).
      proposeMemoryChange: async (field, request) => {
        asked.push({ field, action: request.action });
        return { error: request.action === "set_task" ? "What you know has no task: it's a list of sentences." : request.action === "forget" ? "What you know isn't removed whole." : setting };
      },
    });
    expect(await remember({ action: "set_task", field: "knowledge", text: "Know everything." })).toEqual({ error: expect.stringMatching(/has no task/) });
    expect(await remember({ action: "forget", field: "knowledge" })).toEqual({ error: expect.stringMatching(/isn't removed whole/) });
    expect(await remember({ action: "switch_off", field: "What you know" })).toEqual({ error: setting });
    expect(await remember({ action: "switch_on", field: "knowledge" })).toEqual({ error: setting });
    expect(asked).toEqual([
      { field: "knowledge", action: "set_task" },
      { field: "knowledge", action: "forget" },
      { field: "knowledge", action: "switch_off" },
      { field: "knowledge", action: "switch_on" },
    ]);
  });

  it("says so when it was saved at once, because I switched asking off", async () => {
    const { remember } = memoryApi({ proposeMemoryChange: async (field) => ({ id: "mch_2", field, label: "Title", words: "Switch Title's agent off", waits: false }) });
    expect(await remember({ action: "switch_off", field: "title" })).toMatchObject({ waits: false, note: expect.stringMatching(/^Saved as yours: the person switched asking off/) });
  });

  it("takes a field by what the app calls it, and leaves out what the model filled in for nothing", async () => {
    const { remember, proposals } = memoryApi();
    await remember({ action: "remove", field: "Status", text: "", entry: 2, reason: "None" });
    await remember({ action: "switch_off", field: "assignee", text: "  ", entry: 0, reason: "" });
    await remember({ action: "set_task", field: "tags", text: "Say which tags fit.", entry: null });
    await remember({ action: "forget", field: "Start date" });
    expect(proposals).toEqual([
      { field: "state", request: { action: "remove", entry: 2 } },
      { field: "assigneeId", request: { action: "switch_off" } },
      { field: "labels", request: { action: "set_task", text: "Say which tags fit." } },
      { field: "startDate", request: { action: "forget" } },
    ]);
  });

  it("takes the New item dialog's agents by their names or by what the app calls them, apart from the item's Title and Description", async () => {
    const { remember, proposals } = memoryApi();
    await remember({ action: "add", field: "newTitle", text: "Start with a verb." });
    await remember({ action: "add", field: "New item title", text: "Start with a verb." });
    await remember({ action: "switch_off", field: "new_title" });
    await remember({ action: "remove", field: "New item description", entry: 1 });
    await remember({ action: "forget", field: "newDescription" });
    await remember({ action: "set_task", field: "new-item-description", text: "Write a first description." });
    // The item's own still go by theirs.
    await remember({ action: "add", field: "Title", text: "Titles are in Dutch." });
    await remember({ action: "add", field: "description", text: "No headings." });
    expect(proposals.map(({ field }) => field)).toEqual(["newTitle", "newTitle", "newTitle", "newDescription", "newDescription", "newDescription", "title", "description"]);
    expect(proposals[0]).toEqual({ field: "newTitle", request: { action: "add", text: "Start with a verb." } });
    expect(proposals[3]).toEqual({ field: "newDescription", request: { action: "remove", entry: 1 } });
    for (const field of ["newTitle", "New item title", "newDescription", "New item description"]) expect([field, rememberDef.inputSchema.safeParse({ action: "show", field }).success]).toEqual([field, true]);
  });

  it("asks for the field, and for a task that fits, in words", async () => {
    const { remember, proposals } = memoryApi();
    expect(await remember({ action: "add", text: "Titles are in Dutch." })).toEqual({ error: expect.stringMatching(/^Say which memory to change: field is knowledge for what you know yourself, or one of title, description, /) });
    expect(await remember({ action: "add", field: "", text: "Titles are in Dutch." })).toMatchObject({ error: expect.stringMatching(/Say which memory/) });
    expect(await remember({ action: "set_task", field: "title", text: "a".repeat(2_001) })).toEqual({ error: "A task is at most 2,000 characters; this is 2,001. Say it shorter." });
    expect(proposals).toEqual([]);
    // A field there isn't is refused by the check, which names the ones there are.
    expect(rememberDef.inputSchema.safeParse({ action: "add", field: "colour", text: "x" }).success).toBe(false);
    expect(rememberDef.inputSchema.safeParse({ action: "apply", field: "title" }).success).toBe(false);
  });

  it("passes the api's problem on, for the model to act on", async () => {
    const { remember } = memoryApi({
      proposeMemoryChange: async () => ({ error: "Title's agent keeps one thing in mind; there's no number 3. Call remember with action show to see them." }),
      memories: async () => ({ error: "The planner's api didn't answer. Say so, and don't guess what it would have said." }),
    });
    expect(await remember({ action: "remove", field: "title", entry: 3 })).toEqual({ error: expect.stringMatching(/there's no number 3/) });
    expect(await remember({ action: "show" })).toEqual({ error: expect.stringMatching(/didn't answer/) });
  });
});

describe("propose_terminal (PLAN.md M31)", () => {
  function terminalApi(overrides: Partial<InternalApi> = {}) {
    const asked: TerminalProposalRequest[] = [];
    const api = fakeApi({
      proposeTerminal: async (request) => {
        asked.push(request);
        return { id: "tpr_1", kind: "Claude Code", ...(request.itemId ? { item: request.itemId } : {}) };
      },
      ...overrides,
    });
    return { asked, propose: (input: unknown, threadId?: string) => run([proposeTerminalTool(api, { batchId: "bat_1", threadId })], "propose_terminal", proposeTerminalDef.inputSchema.parse(input)) };
  }

  it("proposes a terminal, in this conversation, and says that it waits for the person's Start", async () => {
    const { asked, propose } = terminalApi();
    const result = await propose({ task: "Fix the rounding in the checkout.", kind: "claude code", itemId: " jira:jira/SHOP-14 " }, "chat_7");
    expect(asked).toEqual([{ task: "Fix the rounding in the checkout.", kind: "claude code", itemId: "jira:jira/SHOP-14", threadId: "chat_7" }]);
    expect(result).toEqual({ id: "tpr_1", kind: "Claude Code", item: "jira:jira/SHOP-14", note: expect.stringMatching(/^Proposed, not started: it waits for the person's Start/) });
  });

  it("names no item when the model filled in nothing, and takes no folder or secret", async () => {
    const { asked, propose } = terminalApi();
    await propose({ task: "Look around.", kind: "Shell", itemId: "none" });
    expect(asked).toEqual([{ task: "Look around.", kind: "Shell" }]);
    expect(() => proposeTerminalDef.inputSchema.parse({ task: "Look around.", kind: "Shell", folders: ["/Users"] })).toThrow();
    expect(() => proposeTerminalDef.inputSchema.parse({ task: "Look around.", kind: "Shell", secrets: ["jira.read"] })).toThrow();
  });

  it("hands back the api's problem for the model to say", async () => {
    const { propose } = terminalApi({ proposeTerminal: async () => ({ error: "Terminals are switched off, so there's no terminal to propose." }) });
    expect(await propose({ task: "Look around.", kind: "Shell" })).toEqual({ error: "Terminals are switched off, so there's no terminal to propose." });
  });
});

describe("what a field's agent may read (PLAN.md M30)", () => {
  it("is what the chat reads of items and tags, and nothing that drafts, remembers or opens a view", () => {
    const names = fieldAgentTools(fakeApi()).map((tool) => tool.name);
    expect(names).toEqual(["search_work_items", "count_work_items", "get_work_item", "traverse", "list_tags"]);
    // Each is one the chat has too, so it's sent with its own schema (toolParameters) and described as there.
    for (const name of names) expect(CHAT_TOOL_NAMES).toContain(name);
    for (const name of names) expect(name).not.toMatch(/propose|edit|remember|show|draft|analyze/);
  });

  it("asks the api as the chat's tools do", async () => {
    const api = fakeApi();
    const [search] = fieldAgentTools(api);
    await search.execute?.({ text: "coupon", limit: 5 } as never, undefined as never);
    expect(api.queries).toEqual([{ text: "coupon", limit: 5 }]);
    expect(api.proposed).toEqual([]);
  });
});

describe("run_field_agent (PLAN.md M30, a field's agent at many items)", () => {
  /** A runner whose presses answer from a list, by item, and remember the order they were made in. */
  function runnerOf(answers: Record<string, FieldRunAnswer>, ready: { error: string } | null = null) {
    const pressed: string[] = [];
    const runner: FieldAgentRunner = async () =>
      ready ?? {
        press: async (itemId) => {
          pressed.push(itemId);
          return answers[itemId] ?? { kind: "failed", error: `No answer for ${itemId} in this test.` };
        },
      };
    return { runner, pressed };
  }

  /** The tool as the chat runs it: its input checked first, and a context with the turn's signal and the progress it sends. */
  async function runAt(api: InternalApi, runner: FieldAgentRunner, input: unknown, signal?: AbortSignal) {
    const progress: unknown[] = [];
    const tool = runFieldAgentTool(api, { batchId: "bat_turn", threadId: "thread-1", summary: "Titles for the list" }, runner) as unknown as {
      execute: (input: unknown, context: unknown) => Promise<unknown>;
    };
    const context = { ...(signal ? { abortSignal: signal } : {}), emitCustomEvent: (name: string, value: unknown) => progress.push({ name, value }) };
    return { result: (await tool.execute(runFieldAgentDef.inputSchema.parse(input), context)) as Record<string, unknown>, progress };
  }

  it("is the chat's, not the MCP endpoint's, and says it drafts and changes nothing in the tools", () => {
    expect(agentTools(fakeApi(), { batchId: "bat_1" }, noRunner).map((tool) => tool.name)).toContain("run_field_agent");
    expect(serverTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name)).not.toContain("run_field_agent");
    expect(runFieldAgentDef.description).toContain("Every value it gives is drafted");
    expect(runFieldAgentDef.description).toContain("nothing changes in Jira, Azure DevOps or GitHub");
    expect(toolParameters().run_field_agent?.required).toEqual(["field", "itemIds"]);
  });

  it("presses the field's agent at each item in turn and drafts each value as the agent's, in this turn's batch", async () => {
    const api = fakeApi();
    const { runner, pressed } = runnerOf({
      "jira:jira/SHOP-14": { kind: "value", fields: { title: "Pay with a gift card at checkout" }, shown: "Pay with a gift card at checkout", reason: "" },
      "jira:jira/SHOP-15": { kind: "question", question: "Is this about the web shop or the app?" },
      "ado:azureDevOps/1207": { kind: "nothing", why: "It has no description to write a title from." },
      "ado:azureDevOps/1208": { kind: "value", fields: { title: "Export the report as CSV" }, shown: "Export the report as CSV", reason: "" },
    });
    const { result, progress } = await runAt(api, runner, { field: "Title", itemIds: ["jira:jira/SHOP-14", "jira:jira/SHOP-15", " ado:azureDevOps/1207", "ado:azureDevOps/1208", "jira:jira/SHOP-14"] });
    // Each item once, in the order given.
    expect(pressed).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15", "ado:azureDevOps/1207", "ado:azureDevOps/1208"]);
    expect(api.proposed).toEqual([
      { batchId: "bat_turn", threadId: "thread-1", summary: "Titles for the list", reason: "Title's agent wrote it from the description.", ops: [{ kind: "update", itemId: "jira:jira/SHOP-14", fields: { title: "Pay with a gift card at checkout" } }] },
      { batchId: "bat_turn", threadId: "thread-1", summary: "Titles for the list", reason: "Title's agent wrote it from the description.", ops: [{ kind: "update", itemId: "ado:azureDevOps/1208", fields: { title: "Export the report as CSV" } }] },
    ]);
    expect(result).toMatchObject({
      field: "title",
      label: "Title",
      total: 4,
      drafted: [
        { itemId: "jira:jira/SHOP-14", shown: "Pay with a gift card at checkout", draftId: "dft_0" },
        { itemId: "ado:azureDevOps/1208", shown: "Export the report as CSV", draftId: "dft_0" },
      ],
      asked: [{ itemId: "jira:jira/SHOP-15", question: "Is this about the web shop or the app?" }],
      nothing: [{ itemId: "ado:azureDevOps/1207", why: "It has no description to write a title from." }],
      failed: [],
      notRun: [],
    });
    expect(result.note).toMatch(/^Drafted 2: they change nothing until the person applies them/);
    expect(result.note).toMatch(/asked instead of answering at 1/);
    expect(progress).toEqual([1, 2, 3, 4].map((done) => ({ name: "sluis.field-run-progress", value: { done, total: 4 } })));
  });

  it("gives a value the reason its agent said, and changes a draft item in the draft that makes it, as Use does", async () => {
    edited.length = 0;
    const api = fakeApi();
    const { runner } = runnerOf({
      "jira:jira/SHOP-14": { kind: "value", fields: { priority: 2 }, shown: "High", reason: "Checkout fails for every customer." },
      "new:dft_7": { kind: "value", fields: { type: "Bug" }, shown: "Bug", reason: "It describes something broken." },
    });
    const { result } = await runAt(api, runner, { field: "priority", itemIds: ["jira:jira/SHOP-14", "new:dft_7"] });
    expect(api.proposed.map((one) => one.reason)).toEqual(["Priority's agent: Checkout fails for every customer."]);
    expect(edited).toEqual([{ id: "dft_7", change: { type: "Bug" } }]);
    expect(result).toMatchObject({ drafted: [{ itemId: "jira:jira/SHOP-14", shown: "High" }, { itemId: "new:dft_7", shown: "Bug", draftId: "dft_7" }] });
  });

  it("says what couldn't be drafted, and that an item has the value already, without stopping", async () => {
    const api = fakeApi({
      proposeDrafts: async (request) => {
        const [op] = request.ops;
        if (op?.kind === "update" && op.itemId === "jira:jira/SHOP-14") return { ok: false, problems: [{ index: 0, message: "SHOP-14 has been removed." }] };
        return { ok: true, batchId: request.batchId, drafts: [] };
      },
    });
    const { runner, pressed } = runnerOf({
      "jira:jira/SHOP-14": { kind: "value", fields: { points: 3 }, shown: "3", reason: "Like SHOP-12." },
      "jira:jira/SHOP-15": { kind: "value", fields: { points: 5 }, shown: "5", reason: "Like SHOP-13." },
    });
    const { result } = await runAt(api, runner, { field: "story points", itemIds: ["jira:jira/SHOP-14", "jira:jira/SHOP-15"] });
    expect(pressed).toHaveLength(2);
    expect(result).toMatchObject({
      field: "points",
      drafted: [],
      failed: [{ itemId: "jira:jira/SHOP-14", error: "What Points's agent gave couldn't be drafted: SHOP-14 has been removed." }],
      nothing: [{ itemId: "jira:jira/SHOP-15", why: "It has 5 already." }],
    });
    expect(result.note).toMatch(/^Nothing was drafted\./);
  });

  it("gives up after two items in a row the model didn't answer in time, and runs on after other failures", async () => {
    const api = fakeApi();
    const away: FieldRunAnswer = { kind: "failed", error: "The model took too long to answer.", away: true };
    const { runner, pressed } = runnerOf({
      a: { kind: "failed", error: "There's no item a." },
      b: { kind: "failed", error: "There's no item b." },
      c: away,
      d: { kind: "nothing", why: "Fits." },
      e: away,
      f: away,
    });
    const { result } = await runAt(api, runner, { field: "priority", itemIds: ["a", "b", "c", "d", "e", "f", "g", "h"] });
    expect(pressed).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(result).toMatchObject({ notRun: ["g", "h"] });
    expect(result.note).toMatch(/gave up after 2 items in a row/);
  });

  it("stops when the person stops the turn: what wasn't pressed, and the item it was at, weren't run", async () => {
    const stop = new AbortController();
    const pressed: string[] = [];
    const runner: FieldAgentRunner = async () => ({
      press: async (itemId) => {
        pressed.push(itemId);
        if (itemId === "jira:jira/SHOP-15") stop.abort();
        return { kind: "value", fields: { title: `Title of ${itemId}` }, shown: `Title of ${itemId}`, reason: "" };
      },
    });
    const api = fakeApi();
    const { result } = await runAt(api, runner, { field: "title", itemIds: ["jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-16"] }, stop.signal);
    expect(pressed).toEqual(["jira:jira/SHOP-14", "jira:jira/SHOP-15"]);
    expect(api.proposed).toHaveLength(1);
    expect(result).toMatchObject({ drafted: [{ itemId: "jira:jira/SHOP-14" }], notRun: ["jira:jira/SHOP-15", "jira:jira/SHOP-16"] });
    expect(result.note).toMatch(/The person stopped it before 2 items/);
  });

  it("says in words what it can't run, and runs nothing then", async () => {
    const api = fakeApi();
    const off = runnerOf({}, { error: "Priority's agent is switched off, so its button has nothing to do." });
    expect((await runAt(api, off.runner, { field: "priority", itemIds: ["jira:jira/SHOP-14"] })).result).toEqual({ error: "Priority's agent is switched off, so its button has nothing to do." });
    const many = runnerOf({});
    const ids = Array.from({ length: 11 }, (_, index) => `jira:jira/SHOP-${index + 1}`);
    expect((await runAt(api, many.runner, { field: "description", itemIds: ids })).result).toEqual({ error: "Description's agent runs at 10 items at most in one call; these are 11. Run it at the first 10, then at the rest." });
    expect(many.pressed).toEqual([]);
    expect(api.proposed).toEqual([]);
    expect(() => runFieldAgentDef.inputSchema.parse({ field: "title", itemIds: Array.from({ length: 51 }, (_, index) => `jira:jira/SHOP-${index}`) })).toThrow();
  });
});
