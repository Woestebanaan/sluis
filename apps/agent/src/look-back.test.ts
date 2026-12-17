/** Looking back at a conversation (look-back.ts; PLAN.md M29, step 2): at /learn, by itself, and what it gives way to. The model is the scripted one. */
import { AGENT_TOKEN_HEADER, knowledgeOf, LOOK_BACK_AFTER_MS, memoryLabel, type LookBackDue, type MemoryProposalRequest, type SkillProposalRequest } from "@planner/core";
import type { InternalApi } from "@planner/tools";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm, type FakeMessage } from "../test/fake-llm";
import { createAgentApp } from "./app";
import { learnByItself, lookBack, LookBackError } from "./look-back";
import { llamaAdapter, type ChatModelInUse } from "./model";
import { ModelUse } from "./model-use";

let llm: FakeLlm;
beforeAll(async () => void (llm = await startFakeLlm()));
afterAll(() => llm.close());

const modelAt = (url: string, contextTokens?: number): ChatModelInUse => ({ adapter: llamaAdapter(url, "fake", {}), reasoningEffort: "low", ...(contextTokens ? { context: async () => contextTokens } : {}) });

function fakeApi(said = "The person: Next time, sprints run two weeks.", { skills = true, due = { threadId: "a", busy: false } as LookBackDue } = {}) {
  const state = { due, asked: [] as unknown[], read: [] as [string, string][], memories: [] as MemoryProposalRequest[], skills: [] as SkillProposalRequest[] };
  const api = {
    lookBackDue: async () => state.due,
    lookBack: async (threadId: string, options: unknown) => {
      state.asked.push([threadId, options]);
      return threadId === "gone" ? { error: "There's no such conversation.", status: 404 } : { value: { threadId, title: "Sprints", said, to: "m9", proposed: ["A new skill: web (the person didn't save it)"] } };
    },
    lookedBack: async (threadId: string, to: string) => void state.read.push([threadId, to]),
    memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowledgeOf(null), fields: [], fromAgent: [] }),
    skills: async () => ({ enabled: skills, asks: true, skills: skills ? [{ name: "bug-report", description: "Bugs." }] : [] }),
    proposeMemoryChange: async (field: "knowledge", request: MemoryProposalRequest) => (state.memories.push(request), { id: "mch_1", field, label: memoryLabel(field), words: "…", waits: true }),
    proposeSkillChange: async (name: string, request: SkillProposalRequest) => (state.skills.push(request), { id: "skc_1", name, op: request.action, waits: true, on: false }),
  } as unknown as InternalApi;
  return { api, state };
}
const back = (api: InternalApi, options: Partial<Parameters<typeof lookBack>[2]> = {}, model = modelAt(llm.url)) => lookBack(api, model, { threadId: "a", all: true, ...options });

describe("a look back", () => {
  it("proposes what's worth keeping in the conversation, and says how far it read", async () => {
    const { api, state } = fakeApi("The person: Next time, sprints run two weeks.\nThe person: Next time, the steps for web-pages: open it, then search it.");
    const before = llm.requests.length;
    expect(await back(api, {}, modelAt(llm.url, 32_768))).toEqual({ proposals: [{ kind: "memory", id: "mch_1" }, { kind: "skill", id: "skc_1" }] });
    expect(state.asked).toEqual([["a", { maxChars: 49_152, all: true }]]);
    expect(state.read).toEqual([["a", "m9"]]);
    expect(state.memories).toEqual([expect.objectContaining({ action: "add", text: "sprints run two weeks.", threadId: "a" })]);
    expect(state.skills).toEqual([expect.objectContaining({ action: "new", instructions: "open it, then search it.", threadId: "a" })]);
    const [first] = llm.requests.slice(before) as { messages: FakeMessage[]; tools: { function: { name: string } }[] }[];
    expect(first!.tools.map((tool) => tool.function.name)).toEqual(["remember", "load_skill", "propose_skill"]);
    expect(String(first!.messages[0]!.content)).toContain("- bug-report: Bugs.");
    expect(String(first!.messages[1]!.content)).toContain("- A new skill: web (the person didn't save it)");
  });

  it("is one model call where there's nothing to keep, and none where nothing is new", async () => {
    const nothing = fakeApi("The person: How many bugs?");
    const before = llm.requests.length;
    expect(await back(nothing.api)).toEqual({ proposals: [] });
    expect(llm.requests.length - before).toBe(1);
    expect(nothing.state.read).toEqual([["a", "m9"]]);
    const empty = fakeApi("");
    expect(await back(empty.api)).toEqual({ proposals: [] });
    expect(llm.requests.length - before).toBe(1);
    expect(empty.state.read).toEqual([["a", "m9"]]);
  });

  it("makes four model calls at most, against a model that keeps calling", async () => {
    const stubborn = await startFakeLlm({ script: () => ({ toolCalls: [{ name: "remember", arguments: { action: "show" } }] }) });
    try {
      await back(fakeApi().api, {}, modelAt(stubborn.url));
      expect(stubborn.requests).toHaveLength(4);
    } finally {
      await stubborn.close();
    }
  });

  it("stops when it's told to, and isn't counted as read", async () => {
    const { api, state } = fakeApi("The person: Take your time.\nThe person: Next time, less.");
    const controller = new AbortController();
    const running = back(api, { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    expect(await running).toEqual({ proposals: [], stopped: true });
    expect([state.read, state.memories]).toEqual([[], []]);
  });

  it("says what went wrong: no such conversation, no model, or one that takes too long", async () => {
    await expect(back(fakeApi().api, { threadId: "gone" })).rejects.toMatchObject({ status: 404 });
    await expect(back(fakeApi().api, {}, modelAt("http://127.0.0.1:9/v1"))).rejects.toMatchObject({ status: 502, to: "m9" });
    const slow = back(fakeApi("The person: Take your time.").api, { timeoutMs: 200 });
    await expect(slow).rejects.toBeInstanceOf(LookBackError);
    await expect(slow).rejects.toMatchObject({ status: 504 });
  });
});

describe("POST /agent/learn", () => {
  const TOKEN = "agent-token-0123456789abcdef";
  const appOf = (api: InternalApi, model: ChatModelInUse | null = modelAt(llm.url)) => {
    const app = createAgentApp({ env: { api: { url: "http://127.0.0.1:9", token: TOKEN } } as never, api, model: async () => model, onToolCall: () => {} });
    return (path: string, body: unknown) => app.request(path, { method: "POST", headers: { [AGENT_TOKEN_HEADER]: TOKEN, "content-type": "application/json" }, body: JSON.stringify(body) });
  };

  it("looks back at the conversation it's given, all of it, and answers with the proposals", async () => {
    const { api, state } = fakeApi();
    const response = await appOf(api)("/agent/learn", { threadId: "a" });
    expect([response.status, await response.json()]).toEqual([200, { proposals: [{ kind: "memory", id: "mch_1" }] }]);
    expect(state.asked).toEqual([["a", expect.objectContaining({ all: true })]]);
  });

  it("stops at Stop, as an answer does", async () => {
    const ask = appOf(fakeApi("The person: Take your time.").api);
    const running = ask("/agent/learn", { threadId: "a" });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await (await ask("/agent/chat/stop", { threadId: "a" })).json()).toEqual({ stopped: true });
    expect(await (await running).json()).toEqual({ proposals: [], stopped: true });
  });

  it("says why it can't: no conversation named, none there, or AI off", async () => {
    expect((await appOf(fakeApi().api)("/agent/learn", {})).status).toBe(400);
    expect((await appOf(fakeApi().api)("/agent/learn", { threadId: "gone" })).status).toBe(404);
    expect((await appOf(fakeApi().api, null)("/agent/learn", { threadId: "a" })).status).toBe(409);
  });
});

describe("by itself", () => {
  const quiet = { info: () => {}, warn: () => {} };
  const learner = (api: InternalApi, { use = new ModelUse(), url = llm.url, now = () => 0 }: { use?: ModelUse; url?: string; now?: () => number } = {}) => {
    const learning = learnByItself({ api, model: async () => modelAt(url), use, now, log: quiet }, { everyMs: 1_000_000, watchMs: 50 });
    return { tick: learning.tick, stop: learning.stop, use };
  };

  it("looks back at the conversation that's due, at what's new in it", async () => {
    const { api, state } = fakeApi();
    await learner(api).tick();
    expect(state.asked).toEqual([["a", expect.objectContaining({ all: false })]]);
    expect(state.read).toEqual([["a", "m9"]]);
  });

  it("doesn't while nothing is due, a scan runs, or somebody is at the model", async () => {
    for (const due of [{ threadId: null, busy: false }, { threadId: "a", busy: true }]) {
      const { api, state } = fakeApi(undefined, { due });
      await learner(api).tick();
      expect(state.asked).toEqual([]);
    }
    const { api, state } = fakeApi();
    const { tick, use } = learner(api);
    const leave = use.begin();
    await tick();
    expect(state.asked).toEqual([]);
    leave();
    await tick();
    expect(state.asked).toHaveLength(1);
  });

  it("gives way to a question and to a scan, and is made later", async () => {
    const { api, state } = fakeApi("The person: Take your time.\nThe person: Next time, less.");
    const { tick, use } = learner(api);
    const started = Date.now();
    const first = tick();
    setTimeout(() => use.begin()(), 200);
    await first;
    const second = tick();
    setTimeout(() => (state.due = { threadId: "a", busy: true }), 200);
    await second;
    expect(Date.now() - started).toBeLessThan(3_000);
    expect([state.asked.length, state.read, state.memories]).toEqual([2, [], []]);
  });

  it("waits half an hour after one that failed, and lets a conversation be that failed twice", async () => {
    const { api, state } = fakeApi();
    let now = 0;
    const { tick } = learner(api, { url: "http://127.0.0.1:9/v1", now: () => now });
    await tick();
    await tick();
    expect([state.asked.length, state.read]).toEqual([1, []]);
    now += 3 * LOOK_BACK_AFTER_MS;
    await tick();
    expect([state.asked.length, state.read]).toEqual([2, [["a", "m9"]]]);
  });
});
