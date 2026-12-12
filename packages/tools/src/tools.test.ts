import { fieldAgentOf, querySchema, type AgentDraftsRequest, type AgentQuery, type CountRequest, type DraftEdit } from "@planner/core";
import { describe, expect, it } from "vitest";
import type { InternalApi } from "./internal-api";
import { agentTools, countWorkItemsInputSchema, editDraftDef, modelQuerySchema, serverTools, TOOL_NAMES, toDraftOp, toolParameters } from "./tools";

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
    fieldAgent: async (field) => ({ ...fieldAgentOf(field, null), agentsOn: true }),
    meta: async () => ({ projects: [], boards: [], sprints: [], people: [], me: [] }),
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

const run = async (tools: readonly { name: string }[], name: string, input: unknown) => {
  const tool = tools.find((candidate) => candidate.name === name) as { execute?: (input: unknown) => Promise<unknown> } | undefined;
  if (!tool?.execute) throw new Error(`No server tool ${name}`);
  return tool.execute(input);
};

describe("edit_draft", () => {
  it("changes a draft that waits, leaving out what the model left empty", async () => {
    edited.length = 0;
    const result = await run(serverTools(fakeApi(), { batchId: "bat_1" }), "edit_draft", { draftId: " dft_1 ", fields: { parentId: "ado:2001" }, remove: [], type: "", reason: "" });
    expect(edited).toEqual([{ id: "dft_1", change: { fields: { parentId: "ado:2001" } } }]);
    expect(result).toEqual({ draft: { id: "dft_1", summary: "New User Story: Export the report, parent #2001." }, note: expect.stringMatching(/changes nothing until the person applies it/) });
  });

  it("hands back the api's problem for the model to act on", async () => {
    const api = fakeApi({ editDraft: async () => ({ error: "That leaves the draft changing nothing." }) });
    expect(await run(serverTools(api, { batchId: "bat_1" }), "edit_draft", { draftId: "dft_1", remove: ["state"] })).toEqual({ error: "That leaves the draft changing nothing." });
  });
});

describe("the tool list", () => {
  it("reads and proposes, and has no tool that applies", () => {
    const names = agentTools(fakeApi(), { batchId: "bat_1" }).map((tool) => tool.name);
    expect(names).toEqual([...TOOL_NAMES]);
    for (const name of names) expect(name).not.toMatch(/apply|write|commit|save|sync|decide/);
  });

  it("leaves show_view to the client", () => {
    const show = agentTools(fakeApi(), { batchId: "bat_1" }).find((tool) => tool.name === "show_view") as { execute?: unknown };
    expect(show.execute).toBeUndefined();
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
    expect(Object.keys(parameters)).toEqual([...TOOL_NAMES.slice(0, 7), "propose_changes", "propose_work_item", "edit_draft", "show_view"]);
  });

  it("require only what a call can't do without", () => {
    expect(required("search_work_items")).toEqual([]);
    expect(required("count_work_items")).toEqual([]);
    expect(required("list_drafts")).toEqual([]);
    expect(required("get_work_item")).toEqual(["id"]);
    expect(required("show_view")).toEqual(["view"]);
    expect(required("edit_draft")).toEqual(["draftId"]);
    expect(required("propose_work_item")).toEqual(["reason", "target", "fields"]);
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
    expect(toDraftOp({ kind: "add-link", from: "jira:SHOP-14", to: "jira:SHOP-27", type: "blocks" })).toEqual({
      kind: "add-link",
      relation: { from: "jira:SHOP-14", to: "jira:SHOP-27", type: "blocks", source: { system: "jira", rawType: "blocks" } },
    });
    expect(toDraftOp({ kind: "add-link", from: "jira:SHOP-14", to: "ado:1231", type: "duplicates", comment: "Same work." })).toEqual({
      kind: "local-link",
      relation: { from: "jira:SHOP-14", to: "ado:1231", type: "duplicates", comment: "Same work.", source: { system: "app", rawType: "duplicates" } },
    });
    expect(toDraftOp({ kind: "add-link", from: "ado:1207", to: "https://example.com/spec", type: "link" })).toMatchObject({
      kind: "add-link",
      relation: { source: { system: "azure-devops", rawType: "Hyperlink" } },
    });
  });
});

describe("the server tools", () => {
  it("put every draft of a turn in the turn's batch", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "bat_turn", threadId: "thread-1", summary: "Tidy SHOP" });
    const changed = await run(tools, "propose_changes", { reason: "Shipped.", ops: [{ kind: "update", itemId: "jira:SHOP-14", fields: { state: "Done" } }] });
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
    const result = await run(serverTools(api, { batchId: "bat_1" }), "propose_changes", { reason: "x", ops: [{ kind: "update", itemId: "jira:SHOP-14", fields: { state: "Doen" } }] });
    expect(result).toEqual({ problems: [{ change: 1, message: '"Doen" isn\'t a status.' }] });
  });

  it("take the empty values the model fills every field with, and leave them out", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    // As the model sent it: every field, with "" and [] where it means none.
    const filled = { sources: ["jira", "azure-devops"], projects: [], kinds: [], status: [], assigneeIds: [], sprintIds: [], text: "", parentId: "", updatedSince: "", includeDrafts: true, limit: 50 };
    await run(tools, "search_work_items", filled);
    await run(tools, "search_work_items", { ...filled, around: { id: "", depth: 1, links: [] }, updatedSince: "2026-11-01T00:00:00Z" });
    await run(tools, "search_work_items", { ...filled, around: { id: "jira:SCRUM-1", depth: 1, links: ["parent"] } });
    // The chat checks the input before the tool runs: the api's own schema refused the empty date.
    expect(querySchema.safeParse(filled).success).toBe(false);
    expect(modelQuerySchema.safeParse(filled).success).toBe(true);
    expect(modelQuerySchema.safeParse({ ...filled, updatedSince: "last week" }).error?.issues[0]?.message).toMatch(/date and time such as/);
    expect(api.queries).toEqual([
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50 },
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50, updatedSince: "2026-11-01T00:00:00Z" },
      { sources: ["jira", "azure-devops"], includeDrafts: true, limit: 50, around: { id: "jira:SCRUM-1", depth: 1, links: ["parent"] } },
    ]);
  });

  it("send a where as the text the model wrote, and leave an empty one out", async () => {
    const api = fakeApi();
    const tools = serverTools(api, { batchId: "b" });
    await run(tools, "search_work_items", { kinds: ["bug"], where: "  assignee = me or tag = urgent ", also: { ids: ["jira:SHOP-14"], childrenOf: [] } });
    await run(tools, "search_work_items", { kinds: ["bug"], where: "   ", also: { ids: [], childrenOf: [] } });
    expect(api.queries).toEqual([{ kinds: ["bug"], where: "assignee = me or tag = urgent", also: { ids: ["jira:SHOP-14"] } }, { kinds: ["bug"] }]);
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
    await run(tools, "list_drafts", { itemId: "jira:SCRUM-1" });
    expect(api.draftsAsked).toEqual([undefined, "jira:SCRUM-1"]);
  });

  it("pass the api's problems on as they are", async () => {
    expect(await run(serverTools(fakeApi(), { batchId: "b" }), "get_work_item", { id: "jira:SHOP-999" })).toEqual({ error: "There's no item jira:SHOP-999." });
  });
});
