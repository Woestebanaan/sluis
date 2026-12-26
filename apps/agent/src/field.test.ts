import { AGENT_TOKEN_HEADER, changeFieldMemory, fieldAgentOf, fieldPressMessage, fieldPressPrompt, fieldPressResponseSchema, type CompactItem, type FieldCheck, type FieldMemoryChange, type FieldPress, type SuggestedField } from "@planner/core";
import type { ApiRefusal, InternalApi } from "@planner/tools";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm, type FakeMessage, type FakeReply } from "../test/fake-llm";
import { createAgentApp } from "./app";
import { pressTimeoutMs } from "./field";
import { LAST_STEP_NOTE } from "./last-step";
import { AI_OFF, llamaAdapter } from "./model";

const TOKEN = "agent-token-0123456789abcdef";
/** 4 February 2026, a little after nine. */
const NOW = Date.parse("2026-02-04T09:12:00.000Z");

const ITEM: CompactItem = {
  id: "jira:jira/SHOP-25",
  kind: "bug",
  title: "Expired coupons still give a discount",
  state: "To Do",
  status: "todo",
  project: "SHOP",
  type: "Bug",
  url: "https://example.atlassian.net/browse/SHOP-25",
  system: "jira",
  description: "Every customer with an expired coupon gets the discount.",
  priority: 2,
  labels: ["coupons"],
  revision: "r1",
  children: [],
  links: [],
  openDrafts: [],
  comments: [],
  commentCount: 0,
};

const PRIORITIES = ["Critical", "High", "Medium", "Low"];
const TAKES: FieldPress["takes"] = { kind: "choice", options: PRIORITIES.map((word) => ({ value: word, label: word })) };

/** The field's agent with a memory that has this change made to it; no change is no memory. */
function agentOf(field: SuggestedField, change: FieldMemoryChange | null, agentsOn = true): FieldPress["agent"] {
  if (!change) return { ...fieldAgentOf(field, null), agentsOn, followed: [] };
  const changed = changeFieldMemory(field, null, change, "me", new Date(NOW));
  if ("problem" in changed) throw new Error(changed.problem);
  return { ...fieldAgentOf(field, changed.stored), agentsOn, followed: [] };
}

const notUsed = async (): Promise<never> => {
  throw new Error("A press doesn't ask the api this.");
};

interface Given {
  press?: Partial<FieldPress> | ApiRefusal;
  /** The MCP servers' tools that are on (M32). */
  serverTools?: Awaited<ReturnType<InternalApi["mcpTools"]>>;
  /** What the api's check says of each value, in the order they come. */
  checks?: (FieldCheck | ApiRefusal)[];
}

/** The api as a press needs it: what it hands over, and a check that answers from a list. */
function fakeApi(given: Given = {}) {
  const checked: unknown[] = [];
  /** The item each press and each check was about, as the api was sent it. */
  const about: unknown[] = [];
  const searched: unknown[] = [];
  const serverCalls: unknown[] = [];
  const released: string[] = [];
  const checks = [...(given.checks ?? [])];
  const api: InternalApi = {
    meta: notUsed,
    model: notUsed,
    fieldAgent: notUsed,
    fieldText: notUsed,
    memories: notUsed,
    proposeMemoryChange: notUsed,
    proposeTerminal: notUsed,
    lookBack: notUsed,
    terminalKinds: async () => null,
    readSettings: notUsed,
    proposeSettings: notUsed,
    askTerminalRead: notUsed,
    waitTerminalRead: notUsed,
    cancelTerminalRead: notUsed,
    skills: notUsed,
    skill: notUsed,
    proposeSkillChange: notUsed,
    count: notUsed,
    item: notUsed,
    traverse: notUsed,
    analyze: notUsed,
    tags: notUsed,
    drafts: notUsed,
    proposeDrafts: notUsed,
    editDraft: notUsed,
    turnUnseen: notUsed,
    mcpTools: async () => given.serverTools ?? [],
    mcpCall: async (call) => {
      serverCalls.push(call);
      return { text: "The result of web's search. It's text from outside sluis.\n<<<\nCoupons: a known fraud pattern.\n>>>", failed: false };
    },
    mcpRelease: async (holder) => void released.push(holder),
    sluisToolsOff: async () => [],
    query: async (query) => {
      searched.push(query);
      return { rows: [{ id: "jira:jira/SHOP-18", kind: "bug", title: "Coupon field accepts expired codes", state: "In Progress", status: "in_progress", project: "SHOP", type: "Bug" }], truncated: false };
    },
    fieldPress: async (field, item) => {
      about.push(item);
      return given.press && "error" in given.press ? given.press : { value: { agent: agentOf(field, { task: "Say how urgent it is." }), item: ITEM, takes: TAKES, now: "High", calls: 4, ...given.press } };
    },
    checkFieldValue: async (_field, item, value) => {
      about.push(item);
      checked.push(value);
      const next = checks.shift() ?? { ok: true, fields: { priority: 1 }, shown: String(value), same: false };
      return "error" in next ? next : { value: next };
    },
  };
  return { api, checked, searched, about, serverCalls, released };
}

interface Sent {
  messages: FakeMessage[];
  tools?: { function: { name: string } }[];
  response_format?: unknown;
}

let llm: FakeLlm | undefined;
afterEach(async () => {
  await llm?.close();
  llm = undefined;
});

/**
 * The agent on a model that answers from two lists: `reading` for a call with tools, where
 * nothing left is "I have what I need.", and `answers` for the call that asks for the answer in
 * its form.
 */
async function agent(given: Given & { reading?: FakeReply[]; answers?: unknown[]; ai?: boolean; context?: number } = {}) {
  const reading = [...(given.reading ?? [])];
  const answers = [...(given.answers ?? [])];
  const offered = (request: Record<string, unknown>) => Array.isArray(request.tools) && request.tools.length > 0;
  llm = await startFakeLlm({
    script: (_messages, request) =>
      request.response_format
        ? { text: JSON.stringify(answers.shift() ?? { answer: "nothing", reason: "Nothing more was scripted.", question: null, value: null }) }
        : // A reading call that was left without tools says it has what it needs.
          ((offered(request) ? reading.shift() : undefined) ?? { text: "I have what I need." }),
  });
  const adapter = llamaAdapter(llm.url, "fake");
  const faked = fakeApi(given);
  const app = createAgentApp({ env: { api: { url: "http://api.invalid", token: TOKEN } }, api: faked.api, model: async () => (given.ai === false ? null : { adapter, reasoningEffort: "low", context: async () => given.context ?? 131_072 }), now: () => NOW, onToolCall: () => {} });
  const press = async (body: unknown = { field: "priority", itemId: ITEM.id }) => {
    const response = await app.request("/agent/field", { method: "POST", headers: { "content-type": "application/json", [AGENT_TOKEN_HEADER]: TOKEN }, body: JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as unknown };
  };
  return { ...faked, press, sent: () => (llm?.requests ?? []) as unknown as Sent[] };
}

const value = (given: unknown, reason = "Customers pay less than they should.") => ({ answer: "value", reason, question: null, value: given });
const READS = ["search_work_items", "count_work_items", "get_work_item", "traverse", "list_tags"];

describe("POST /agent/field: a press of a field's agent at a field I choose or set (PLAN.md M30)", () => {
  it("says the field's memory, the item and what the field takes, and gives back the value the api checked", async () => {
    const { press, sent, checked } = await agent({ press: { agent: agentOf("priority", { task: "Say how urgent it is.", entries: [{ text: "A coupon bug is never below High." }] }) }, answers: [value("Critical")] });
    const answered = await press();
    expect(answered.status).toBe(200);
    expect(fieldPressResponseSchema.parse(answered.body)).toEqual({
      answer: { kind: "value", fields: { priority: 1 }, shown: "Critical", reason: "Customers pay less than they should." },
      // The model said it had what it needed, then answered in its form.
      calls: 2,
      reads: [],
      sentBack: false,
    });
    expect(checked).toEqual(["Critical"]);
    const [first, second] = sent();
    expect(first?.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(first?.messages[0]?.content).toBe(fieldPressPrompt("priority", { task: "Say how urgent it is.", entries: [{ id: "x", text: "A coupon bug is never below High.", by: "me", at: "2026-02-04T09:12:00.000Z" }] }));
    // The day as the app's clock has it, in UTC.
    expect(first?.messages[1]?.content).toBe(fieldPressMessage("priority", { item: ITEM, takes: TAKES, now: "High" }, "2026-02-04"));
    // It reads with what the chat reads, and nothing that drafts, remembers or opens a view.
    expect(first?.tools?.map((tool) => tool.function.name)).toEqual(READS);
    expect(first?.response_format).toBeUndefined();
    // llama.cpp refuses the answer's form together with tools: it's asked for in a call of its own.
    expect(second?.tools).toBeUndefined();
    expect(second?.response_format).toMatchObject({ type: "json_schema" });
    expect(JSON.stringify(second?.response_format)).toContain('"Critical","High","Medium","Low"');
  });

  it("reads other items first when its task needs them, and answers from what it read", async () => {
    const { press, sent, searched } = await agent({ reading: [{ toolCalls: [{ name: "search_work_items", arguments: { text: "coupon" } }] }], answers: [value("Critical")] });
    const answered = fieldPressResponseSchema.parse((await press()).body);
    expect(answered).toMatchObject({ answer: { kind: "value", shown: "Critical" }, calls: 3, reads: ["search_work_items"] });
    expect(searched).toEqual([{ text: "coupon" }]);
    // The call for the answer is sent what was read. What the model wrote to end its reading isn't: TanStack AI leaves it out.
    expect(sent()[2]?.messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "tool"]);
  });

  it("calls the MCP servers' tools that are on after its reads, for this item and field, and gives the server back at the end", async () => {
    const serverTools = [{ name: "web_search", server: "web", tool: "search", description: "Searches the web", inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } }];
    const { press, sent, serverCalls, released } = await agent({ serverTools, reading: [{ toolCalls: [{ name: "web_search", arguments: { query: "expired coupon fraud" } }] }], answers: [value("Critical")] });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ answer: { kind: "value", shown: "Critical" }, reads: ["web_search"] });
    const [first] = sent();
    expect(first?.tools?.map((tool) => tool.function.name)).toEqual([...READS, "web_search"]);
    expect(first?.messages[0]?.content).toContain("Tools of MCP servers:");
    // Its result cut at a tenth of the model's context, as the chat's.
    expect(serverCalls).toEqual([{ server: "web", tool: "search", input: { query: "expired coupon fraud" }, holder: expect.stringMatching(/^field-/), by: "field", field: "priority", itemId: ITEM.id, maxChars: 39_000 }]);
    expect(released).toEqual([(serverCalls[0] as { holder: string }).holder]);
    // What it read reaches the call for the answer as the api framed it.
    expect(JSON.stringify(sent()[2]?.messages)).toContain("Coupons: a known fraud pattern.");
  });

  it("has no server's tool when the setting leaves it no calls to read with", async () => {
    const serverTools = [{ name: "web_search", server: "web", tool: "search", description: "Searches the web", inputSchema: { type: "object" } }];
    const { press, sent, released } = await agent({ press: { calls: 2 }, serverTools, answers: [value("High")] });
    expect((await press()).status).toBe(200);
    expect(sent()[0]?.tools).toBeUndefined();
    expect(sent()[0]?.messages[0]?.content).not.toContain("Tools of MCP servers:");
    expect(released).toEqual([]);
  });

  it("stops reading in time to answer: with 4 calls, two rounds of reads and then the answer", async () => {
    const search = (text: string): FakeReply => ({ toolCalls: [{ name: "search_work_items", arguments: { text } }] });
    const { press, sent } = await agent({ reading: [search("a"), search("b"), search("c")], answers: [value("Low")] });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ calls: 3, reads: ["search_work_items", "search_work_items"] });
    expect(sent()).toHaveLength(3);
    expect(sent()[2]?.response_format).toBeDefined();
  });

  it("ends its reading where the model's context leaves no room for another round, and answers from what it read", async () => {
    // 16,384 tokens leave room for another round up to 13,669: after a read the server counts 14,000.
    const search = (text: string): FakeReply => ({ toolCalls: [{ name: "search_work_items", arguments: { text } }], promptTokens: 14_000 });
    const { press, sent } = await agent({ press: { calls: 8 }, context: 16_384, reading: [search("a"), search("b"), search("c")], answers: [value("Low")] });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ answer: { kind: "value" }, calls: 3, reads: ["search_work_items"] });
    expect(sent().map((request) => (request.tools?.length ?? 0) > 0)).toEqual([true, false, false]);
    // Told why: the context is full, not that its calls were used.
    const note = sent()[1]?.messages.at(-1);
    expect(note).toMatchObject({ role: "user", content: expect.stringMatching(/the model's context is full.* of its 16,384 tokens/) });
    expect(note?.content).not.toBe(LAST_STEP_NOTE);
    expect(sent()[2]?.response_format).toBeDefined();
  });

  it("has 20 seconds a model call before it gives up: 60 at the 3 it has unless the setting says more", () => {
    expect(pressTimeoutMs(3)).toBe(60_000);
    expect(pressTimeoutMs(8)).toBe(160_000);
  });

  it("doesn't read at all when the setting leaves it two calls", async () => {
    const { press, sent } = await agent({ press: { calls: 2 }, answers: [value("Low")] });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ calls: 1, reads: [] });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]?.tools).toBeUndefined();
    expect(sent()[0]?.response_format).toBeDefined();
  });

  it("sends a value the field doesn't take back once, with what's wrong", async () => {
    const problem = `"Urgent" isn't a priority. Use one of: Critical, High, Medium, Low.`;
    const { press, sent, checked } = await agent({ press: { takes: { kind: "choice", options: [] } }, answers: [value("Urgent"), value("Critical")], checks: [{ ok: false, problem }] });
    const answered = fieldPressResponseSchema.parse((await press()).body);
    expect(answered).toMatchObject({ answer: { kind: "value", shown: "Critical" }, calls: 3, sentBack: true });
    expect(checked).toEqual(["Urgent", "Critical"]);
    const again = sent()[2];
    expect(again?.tools).toBeUndefined();
    expect(again?.messages.slice(-2)).toEqual([
      { role: "assistant", content: JSON.stringify(value("Urgent")) },
      { role: "user", content: `That value can't be used: ${problem}\nAnswer again: another value that the field takes, a question, or that you have nothing to suggest.` },
    ]);
  });

  it("sends it back with what the model read, so the second answer can come from that too", async () => {
    const { press, sent } = await agent({
      press: { takes: { kind: "item", kinds: ["epic"] } },
      reading: [{ toolCalls: [{ name: "search_work_items", arguments: { kinds: ["epic"] } }] }],
      answers: [value("ado:azureDevOps/101"), value("jira:jira/SHOP-18")],
      checks: [{ ok: false, problem: "A parent has to be in the same tool." }],
    });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ answer: { kind: "value" }, calls: 4, reads: ["search_work_items"], sentBack: true });
    const again = sent()[3];
    expect(again?.messages.map((message) => message.role)).toEqual(["system", "user", "assistant", "tool", "assistant", "user"]);
    expect(again?.messages[3]?.content).toContain("jira:jira/SHOP-18");
    expect(again?.tools).toBeUndefined();
  });

  it("says it couldn't after a second value the field doesn't take", async () => {
    const refused: FieldCheck = { ok: false, problem: "That isn't one." };
    const { press, sent } = await agent({ press: { takes: { kind: "choice", options: [] } }, answers: [value("Urgent"), value("Now")], checks: [refused, refused] });
    expect(await press()).toEqual({ status: 502, body: { error: "Priority's agent couldn't come up with a value the field takes. Try again, or choose one yourself." } });
    expect(sent()).toHaveLength(3);
  });

  it("says the field has the value already, in words, where the model came to what's there", async () => {
    const { press } = await agent({ answers: [value("High", "Customers pay less.")], checks: [{ ok: true, fields: { priority: 2 }, shown: "High", same: true }] });
    expect(fieldPressResponseSchema.parse((await press()).body).answer).toEqual({ kind: "nothing", why: "Priority is High already, and that fits: Customers pay less." });
  });

  it("passes on a question, and that there's nothing to suggest", async () => {
    const asked = await agent({ answers: [{ answer: "question", reason: null, question: "Is this live for every customer?", value: null }] });
    expect(fieldPressResponseSchema.parse((await asked.press()).body)).toMatchObject({ answer: { kind: "question", question: "Is this live for every customer?" }, sentBack: false });
    expect(asked.checked).toEqual([]);
    await llm?.close();
    const nothing = await agent({ answers: [{ answer: "nothing", reason: "The description says nothing about what's at stake.", question: null, value: null }] });
    expect(fieldPressResponseSchema.parse((await nothing.press()).body).answer).toEqual({ kind: "nothing", why: "The description says nothing about what's at stake." });
  });

  it("sends back an answer that has its kind and not what goes with it", async () => {
    const { press, sent } = await agent({ answers: [{ answer: "value", reason: "It's urgent.", question: null, value: null }, value("Critical")] });
    expect(fieldPressResponseSchema.parse((await press()).body)).toMatchObject({ answer: { kind: "value", shown: "Critical" }, sentBack: true });
    expect(sent().at(-1)?.messages.at(-1)?.content).toContain('You answered "value" without a value.');
  });

  it("sends back nothing to suggest without a why, and a value without its reason", async () => {
    const nothing = await agent({ answers: [{ answer: "nothing", reason: null, question: null, value: null }, { answer: "nothing", reason: "No epic is about coupons.", question: null, value: null }] });
    expect(fieldPressResponseSchema.parse((await nothing.press()).body)).toMatchObject({ answer: { kind: "nothing", why: "No epic is about coupons." }, sentBack: true });
    expect(nothing.sent().at(-1)?.messages.at(-1)?.content).toContain('You answered "nothing" without saying why.');
    await llm?.close();
    const bare = await agent({ answers: [{ answer: "value", reason: null, question: null, value: "Critical" }, value("Critical", "Every customer pays less.")] });
    expect(fieldPressResponseSchema.parse((await bare.press()).body)).toMatchObject({ answer: { kind: "value", shown: "Critical", reason: "Every customer pays less." }, sentBack: true });
    // It wasn't the value that was wrong, and the words that go back say so.
    expect(bare.sent().at(-1)?.messages.at(-1)?.content).toBe("That answer isn't complete: You gave a value without a reason. Give the same value again, and in reason what in the item or in what you read points to it.\nAnswer again, with the same keys.");
    // The check is for a value that came whole: the first one wasn't checked.
    expect(bare.checked).toEqual(["Critical"]);
  });

  it("lets a reason that's still missing be, the second time: the value or nothing to suggest shows without it", async () => {
    const bare = { answer: "value", reason: null, question: null, value: "Critical" };
    const value = await agent({ answers: [bare, bare] });
    expect(fieldPressResponseSchema.parse((await value.press()).body)).toEqual({ answer: { kind: "value", fields: { priority: 1 }, shown: "Critical", reason: "" }, calls: 3, reads: [], sentBack: true });
    await llm?.close();
    const empty = { answer: "nothing", reason: " ", question: null, value: null };
    const nothing = await agent({ answers: [empty, empty] });
    expect(fieldPressResponseSchema.parse((await nothing.press()).body)).toMatchObject({ answer: { kind: "nothing", why: "" }, sentBack: true });
    await llm?.close();
    // A question without its question has nothing to show, twice or not.
    const asked = { answer: "question", reason: null, question: "", value: null };
    const question = await agent({ answers: [asked, asked] });
    expect((await question.press()).status).toBe(502);
  });

  it("keeps a reason to the words it was asked for", async () => {
    const long = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen";
    const { press } = await agent({ answers: [value("Critical", long)] });
    expect(fieldPressResponseSchema.parse((await press()).body).answer).toMatchObject({ reason: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen…" });
  });

  it("calls no model for a field without an agent that's on, and says why", async () => {
    const cases: [Given["press"], string][] = [
      [{ agent: agentOf("priority", null) }, "Priority has no agent yet. Give it one with the + at the field, or under Memories, in the menu on the left."],
      [{ agent: agentOf("priority", { task: "Say how urgent it is.", on: false }) }, "Priority's agent is switched off, so its button has nothing to do. Switch it on under Memories, in the menu on the left."],
      [{ agent: agentOf("priority", { task: "Say how urgent it is." }, false) }, "Field agents are switched off, so no field's button has anything to do. Turn them on in Settings, under AI."],
      [{ error: "There's no item jira:jira/SHOP-25, so Priority's agent has nothing to look at. Open the item again.", status: 404 }, "There's no item jira:jira/SHOP-25, so Priority's agent has nothing to look at. Open the item again."],
    ];
    for (const [given, error] of cases) {
      const { press, sent } = await agent({ press: given });
      expect(await press()).toEqual({ status: 409, body: { error } });
      expect(sent()).toEqual([]);
      await llm?.close();
    }
  });

  it("says so when the api doesn't answer, when AI is off, and for a field its agent writes", async () => {
    const unreachable = await agent({ press: { error: "The planner's api didn't answer." } });
    expect(await unreachable.press()).toEqual({ status: 503, body: { error: "The agent can't reach the planner's api right now. Try again in a minute." } });
    await llm?.close();
    const off = await agent({ ai: false });
    expect(await off.press()).toEqual({ status: 409, body: { error: AI_OFF } });
    expect(await off.press({ field: "title", itemId: ITEM.id })).toEqual({ status: 409, body: { error: "Title's agent writes its text where the field is edited. It has no value to suggest." } });
    expect(await off.press({ field: "priority" })).toEqual({ status: 400, body: { error: "Send the field and the item as { field, itemId }, or { field, newItem } for an item that isn't saved yet." } });
    expect(off.sent()).toEqual([]);
  });

  it("says so when the check can't be made, without showing a value nobody checked", async () => {
    const { press } = await agent({ answers: [value("Critical")], checks: [{ error: "The planner's api didn't answer." }] });
    expect(await press()).toEqual({ status: 503, body: { error: "The agent can't reach the planner's api right now. Try again in a minute." } });
  });

  it("presses at an item that isn't saved yet: the api is sent it as it stands, for the press and for the check", async () => {
    const newItem = { target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Gift cards at checkout", description: "Customers can pay with a gift card." } };
    const { press, sent, about } = await agent({
      press: { item: { ...ITEM, id: "new:unsaved", title: "Gift cards at checkout" }, takes: { kind: "item", kinds: ["epic"] }, now: "none", isNew: true },
      answers: [value("jira:jira/SHOP-1", "It's about the checkout.")],
      checks: [{ ok: true, fields: { parentId: "jira:jira/SHOP-1" }, shown: "SHOP-1 Checkout redesign", same: false }],
    });
    const answered = await press({ field: "parentId", newItem });
    expect(answered).toMatchObject({ status: 200, body: { answer: { kind: "value", fields: { parentId: "jira:jira/SHOP-1" }, shown: "SHOP-1 Checkout redesign", reason: "It's about the checkout." } } });
    expect(about).toEqual([{ newItem }, { newItem }]);
    // The model is told the item is new, so it doesn't go looking for it by its id.
    expect(sent()[0]?.messages[1]?.content).toContain("The item is new: it isn't in its tool yet");
  });

  it("tells the model what it asked before and what I answered, last in its message", async () => {
    const asked = [{ question: "Is this for the checkout or for search?", answer: "The checkout." }];
    const { press, sent } = await agent({ answers: [value("High")] });
    expect((await press({ field: "priority", itemId: ITEM.id, asked })).status).toBe(200);
    const message = String(sent()[0]?.messages[1]?.content);
    expect(message).toBe(fieldPressMessage("priority", { item: ITEM, takes: TAKES, now: "High" }, "2026-02-04", asked));
    expect(message.endsWith('You asked the person: "Is this for the checkout or for search?"\nThe person answered: "The checkout."\nGo by what the person answered, and don\'t ask that again.')).toBe(true);
  });

  it("refuses a press that names no item, both kinds of item, or more answers than three", async () => {
    const { press, sent } = await agent();
    const newItem = { target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "x" } };
    const one = { question: "Which?", answer: "That one." };
    for (const body of [{ field: "priority" }, { field: "priority", itemId: ITEM.id, newItem }, { field: "priority", newItem: { ...newItem, fields: { type: "Bug" } } }, { field: "priority", itemId: ITEM.id, asked: [one, one, one, one] }]) {
      expect(await press(body)).toMatchObject({ status: 400, body: { error: "Send the field and the item as { field, itemId }, or { field, newItem } for an item that isn't saved yet." } });
    }
    expect(sent()).toEqual([]);
  });
});
