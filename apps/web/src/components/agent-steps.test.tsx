import { mcpCallProblemText, mcpNotOnText, mcpResultText } from "@planner/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { takeFieldRunProgress, useFieldRunProgress } from "@/lib/field-run-progress";
import { proposalIdsOf, StepLine, stepOf, type ToolCall } from "./agent-steps";

/** A run of a field's agent as the conversation holds it: running, or ended with what it answered. */
const runCall = (output?: unknown): ToolCall =>
  ({
    type: "tool-call",
    id: "call_1_0",
    name: "run_field_agent",
    arguments: JSON.stringify({ field: "title", itemIds: ["jira:jira/SHOP-14", "jira:jira/SHOP-15", "ado:azureDevOps/1207"] }),
    state: output === undefined ? "input-complete" : "complete",
    ...(output === undefined ? {} : { output }),
  }) as ToolCall;

const ended = (drafted: { itemId: string }[], more: Record<string, unknown> = {}) => ({
  field: "title",
  label: "Title",
  total: 3,
  drafted: drafted.map((one, index) => ({ ...one, shown: `Title ${index}`, draftId: `dft_${index}` })),
  asked: [],
  nothing: [],
  failed: [],
  notRun: [],
  note: "",
  ...more,
});

/** A call of remember as the conversation holds it, ended with what it answered. */
const rememberCall = (args: Record<string, unknown>, output?: unknown): ToolCall =>
  ({
    type: "tool-call",
    id: "call_2_0",
    name: "remember",
    arguments: JSON.stringify(args),
    state: output === undefined ? "input-complete" : "complete",
    ...(output === undefined ? {} : { output }),
  }) as ToolCall;

describe("the step of a change to a memory (PLAN.md M30)", () => {
  it("says whose memory it proposed a change to, with the way to Memories", () => {
    const proposed = stepOf(rememberCall({ action: "add", field: "title", text: "Titles are in Dutch." }, { id: "mch_1", field: "title", label: "Title", change: "…", waits: true, note: "" }));
    expect(proposed.text).toBe("Proposed a change to Title's memory");
    // The link opens Memories at the memory it's about.
    expect(proposed.link).toEqual({ to: "/memories", search: { memory: "title" }, label: "Memories" });
    expect(stepOf(rememberCall({ action: "switch_off", field: "title" }, { id: "mch_2", field: "title", label: "Title", change: "…", waits: false, note: "" })).text).toBe("Changed Title's memory");
    expect(stepOf(rememberCall({ action: "add", field: "title" })).text).toBe("Proposing a change to a memory…");
  });

  it("shows whole what a call proposed, and nothing for a look at the memories or a call that still runs", () => {
    const proposed = rememberCall({ action: "add", field: "title", text: "Titles are in Dutch." }, { id: "mch_1", field: "title", label: "Title", change: "…", waits: true, note: "" });
    expect(proposalIdsOf([proposed, rememberCall({ action: "show" }, { memories: [{ label: "Title" }] }), rememberCall({ action: "add", field: "title" })], "remember")).toEqual(["mch_1"]);
    // Another tool's proposals aren't this one's.
    expect(proposalIdsOf([proposed], "propose_skill")).toEqual([]);
  });

  it("says what the agent knows itself as its own, not as a field's", () => {
    const known = { id: "mch_3", field: "knowledge", label: "General knowledge", change: "…", note: "" };
    const proposed = stepOf(rememberCall({ action: "add", field: "knowledge", text: "Sprints run two weeks." }, { ...known, waits: true }));
    expect(proposed.text).toBe("Proposed a change to the general knowledge");
    expect(proposed.link).toEqual({ to: "/memories", search: { memory: "knowledge" }, label: "Memories" });
    expect(stepOf(rememberCall({ action: "remove", field: "knowledge", entry: 1 }, { ...known, waits: false })).text).toBe("Changed the general knowledge");
  });

  it("says that it looked, for show", () => {
    expect(stepOf(rememberCall({ action: "show" }, { whatYouKnow: { on: true, knows: [] }, memories: [{ label: "Title" }, { label: "Description" }] })).text).toBe("Looked at the memories");
    expect(stepOf(rememberCall({ action: "show", field: "title" }, { memories: [{ label: "Title" }] })).text).toBe("Looked at Title's memory");
    expect(stepOf(rememberCall({ action: "show" })).text).toBe("Looking at the memories…");
  });
});

describe("the step of a run of a field's agent at many items (PLAN.md M30)", () => {
  it("says how far it got while it runs", () => {
    expect(stepOf(runCall()).text).toBe("Running Title's agent at 3 items…");
    expect(stepOf(runCall(), undefined, { done: 2, total: 3 }).text).toBe("Running Title's agent: 2 of 3…");
  });

  it("says what it drafted and what else came of it, with the way to the drafts", () => {
    const many = stepOf(runCall(ended([{ itemId: "jira:jira/SHOP-14" }, { itemId: "jira:jira/SHOP-15" }], { asked: [{ itemId: "ado:azureDevOps/1207", question: "Which one?" }] })));
    expect(many.text).toBe("Ran Title's agent at 3 items: drafted 2, 1 question");
    expect(many.link).toEqual({ to: "/activity", label: "See the drafts" });
    const one = stepOf(runCall(ended([{ itemId: "jira:jira/SHOP-14" }], { nothing: [{ itemId: "x", why: "Fits." }], notRun: ["y"] })));
    expect(one.text).toBe("Ran Title's agent at 3 items: drafted 1, 1 with nothing to suggest, 1 not run");
    expect(one.link).toEqual({ focusId: "jira:jira/SHOP-14", label: "Open" });
    expect(stepOf(runCall(ended([]))).link).toBeUndefined();
  });

  it("says the problem when it couldn't run", () => {
    expect(stepOf(runCall({ error: "Field agents are switched off." }))).toMatchObject({ text: "Field agents are switched off.", tone: "problem" });
  });
});

describe("a run's progress from the chat's stream", () => {
  function Shown() {
    return <>{JSON.stringify([...useFieldRunProgress()])}</>;
  }
  const shown = () => JSON.parse(renderToStaticMarkup(<Shown />).replaceAll("&quot;", '"')) as unknown;

  it("keeps only a run's own event, by the tool call it's from, and the last one", () => {
    // Other events, broken values and one without its tool call are left alone.
    takeFieldRunProgress("something-else", { done: 1, total: 2 }, { toolCallId: "call_9" });
    takeFieldRunProgress("sluis.field-run-progress", { done: "one" }, { toolCallId: "call_9" });
    takeFieldRunProgress("sluis.field-run-progress", { done: 1, total: 2 }, {});
    expect(shown()).toEqual([]);
    // TanStack AI puts the tool call in the value too.
    takeFieldRunProgress("sluis.field-run-progress", { done: 1, total: 2, toolCallId: "call_9" }, {});
    takeFieldRunProgress("sluis.field-run-progress", { done: 2, total: 2 }, { toolCallId: "call_9" });
    expect(shown()).toEqual([["call_9", { done: 2, total: 2 }]]);
  });
});

describe("the step of a terminal the agent proposed (PLAN.md M31)", () => {
  const proposeCall = (output?: unknown): ToolCall =>
    ({
      type: "tool-call",
      id: "call_2_0",
      name: "propose_terminal",
      arguments: JSON.stringify({ task: "Fix it.", kind: "Claude Code", itemId: "jira:jira/SHOP-14" }),
      state: output === undefined ? "input-complete" : "complete",
      ...(output === undefined ? {} : { output }),
    }) as ToolCall;

  it("says it waits for my Start, and the card goes under the answer by the proposal's id", () => {
    expect(stepOf(proposeCall()).text).toBe("Proposing a terminal…");
    const proposed = proposeCall({ id: "tpr_1", kind: "Claude Code", item: "jira:jira/SHOP-14", note: "" });
    expect(stepOf(proposed).text).toBe("Proposed a Claude Code terminal for SHOP-14: it waits for your Start");
    expect(proposalIdsOf([proposed, proposeCall({ error: "Terminals are switched off." })], "propose_terminal")).toEqual(["tpr_1"]);
  });
});

describe("the step of a change to the settings the agent proposed (PLAN.md M33)", () => {
  const proposeCall = (output?: unknown): ToolCall =>
    ({
      type: "tool-call",
      id: "call_4_0",
      name: "propose_settings",
      arguments: JSON.stringify({ changes: [{ id: "terminals.removeAfterHours", value: 48 }], reason: "Two days." }),
      state: output === undefined ? "input-complete" : "complete",
      ...(output === undefined ? {} : { output }),
    }) as ToolCall;

  it("says it waits for my Apply, and the card goes under the answer by the proposal's id", () => {
    expect(stepOf(proposeCall()).text).toBe("Proposing a change to the settings…");
    const proposed = proposeCall({ id: "spr_1", lines: [{ id: "terminals.removeAfterHours", title: "Remove an ended terminal after", before: "24", after: "48" }] });
    expect(stepOf(proposed).text).toBe("Proposed a change to a setting: it waits for your Apply");
    const refused = proposeCall({ error: "Nothing was proposed. terminals.removeAfterHours is 48 already." });
    // A refusal shows in its own words, as every tool's does.
    expect(stepOf(refused)).toMatchObject({ text: "Nothing was proposed. terminals.removeAfterHours is 48 already.", tone: "problem" });
    expect(proposalIdsOf([proposed, refused], "propose_settings")).toEqual(["spr_1"]);
  });
});

describe("the step of a call of an MCP server's tool (PLAN.md M32)", () => {
  const serverCall = (output?: unknown, name = "web_search_query"): ToolCall =>
    ({
      type: "tool-call",
      id: "call_3_0",
      name,
      arguments: JSON.stringify({ query: "release date" }),
      state: output === undefined ? "input-complete" : "complete",
      ...(output === undefined ? {} : { output }),
    }) as ToolCall;

  it("says whose tool it was, from the servers' names while it runs and from its answer after, with what was sent", () => {
    // web_search's query, not web's search_query: the longest server's name it starts with.
    expect(stepOf(serverCall(), undefined, undefined, ["web", "web_search"])).toMatchObject({ text: "Using web_search's query…", sent: '{\n  "query": "release date"\n}' });
    expect(stepOf(serverCall()).text).toBe("Using web_search_query…");
    const answered = mcpResultText("web_search", "query", { content: [{ type: "text", text: "Friday" }] }).text;
    expect(stepOf(serverCall(answered))).toMatchObject({ text: "Used web_search's query", sent: '{\n  "query": "release date"\n}' });
    expect(stepOf(serverCall(answered)).tone).toBeUndefined();
  });

  it("says that it failed, and why in a line, or that the tool isn't on", () => {
    const failed = mcpResultText("web_search", "query", { content: [{ type: "text", text: "Rate limited.\nTry again in an hour." }], isError: true }).text;
    expect(stepOf(serverCall(failed))).toMatchObject({ text: "web_search's query failed: Rate limited.", tone: "problem" });
    expect(stepOf(serverCall(mcpCallProblemText("web_search", "query", "web_search took longer than 60 seconds.")))).toMatchObject({
      text: "web_search's query failed: web_search took longer than 60 seconds.",
      tone: "problem",
    });
    expect(stepOf(serverCall(mcpNotOnText("web_search", "query")))).toMatchObject({ text: "web_search's query isn't switched on", tone: "problem" });
    expect(stepOf(serverCall({ error: "The planner's api didn't answer." }), undefined, undefined, ["web_search"])).toMatchObject({ text: "web_search's query failed: The planner's api didn't answer.", tone: "problem" });
  });

  it("shows what was sent behind a click, and sluis's own tools as before", () => {
    const html = renderToStaticMarkup(<StepLine step={stepOf(serverCall(), undefined, undefined, ["web_search"])} />);
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).toContain("What was sent");
    expect(html).toContain("release date");
    expect(stepOf({ ...serverCall(), name: "search_work_items" } as ToolCall).text).toBe("Searching…");
  });
});
