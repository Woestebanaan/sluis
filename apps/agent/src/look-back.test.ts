/** Looking back at a conversation (look-back.ts; PLAN.md M29, step 2), at /learn. The model is the scripted one. */
import { AGENT_TOKEN_HEADER, knowledgeOf, memoryLabel, type MemoryProposalRequest, type SkillProposalRequest } from "@planner/core";
import type { InternalApi } from "@planner/tools";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm, type FakeMessage } from "../test/fake-llm";
import { createAgentApp } from "./app";
import { lookBack, LookBackError } from "./look-back";
import { llamaAdapter, type ChatModelInUse } from "./model";

let llm: FakeLlm;
beforeAll(async () => void (llm = await startFakeLlm()));
afterAll(() => llm.close());

const modelAt = (url: string, contextTokens?: number): ChatModelInUse => ({ adapter: llamaAdapter(url, "fake", {}), reasoningEffort: "low", ...(contextTokens ? { context: async () => contextTokens } : {}) });

function fakeApi(said = "The person: Next time, sprints run two weeks.", { skills = true } = {}) {
  const state = { asked: [] as unknown[], memories: [] as MemoryProposalRequest[], skills: [] as SkillProposalRequest[] };
  const api = {
    lookBack: async (threadId: string, maxChars: number) => {
      state.asked.push([threadId, maxChars]);
      return threadId === "gone" ? { error: "There's no such conversation.", status: 404 } : { value: { threadId, title: "Sprints", said, proposed: ["A new skill: web (the person didn't save it)"] } };
    },
    memories: async () => ({ agentsOn: true, knowledgeOn: true, knowledge: knowledgeOf(null), fields: [], fromAgent: [] }),
    skills: async () => ({ enabled: skills, asks: true, skills: skills ? [{ name: "bug-report", description: "Bugs." }] : [] }),
    proposeMemoryChange: async (field: "knowledge", request: MemoryProposalRequest) => (state.memories.push(request), { id: "mch_1", field, label: memoryLabel(field), words: "…", waits: true }),
    proposeSkillChange: async (name: string, request: SkillProposalRequest) => (state.skills.push(request), { id: "skc_1", name, op: request.action, waits: true, on: false }),
  } as unknown as InternalApi;
  return { api, state };
}
const back = (api: InternalApi, options: Partial<Parameters<typeof lookBack>[2]> = {}, model = modelAt(llm.url)) => lookBack(api, model, { threadId: "a", ...options });

describe("a look back", () => {
  it("proposes what's worth keeping in the conversation, of at most half the model's context", async () => {
    const { api, state } = fakeApi("The person: Next time, sprints run two weeks.\nThe person: Next time, the steps for web-pages: open it, then search it.");
    const before = llm.requests.length;
    expect(await back(api, {}, modelAt(llm.url, 32_768))).toEqual({ proposals: [{ kind: "memory", id: "mch_1" }, { kind: "skill", id: "skc_1" }] });
    expect(state.asked).toEqual([["a", 49_152]]);
    expect(state.memories).toEqual([expect.objectContaining({ action: "add", text: "sprints run two weeks.", threadId: "a" })]);
    expect(state.skills).toEqual([expect.objectContaining({ action: "new", instructions: "open it, then search it.", threadId: "a" })]);
    const [first] = llm.requests.slice(before) as { messages: FakeMessage[]; tools: { function: { name: string } }[] }[];
    expect(first!.tools.map((tool) => tool.function.name)).toEqual(["remember", "load_skill", "propose_skill"]);
    expect(String(first!.messages[0]!.content)).toContain("- bug-report: Bugs.");
    expect(String(first!.messages[1]!.content)).toContain("- A new skill: web (the person didn't save it)");
  });

  it("is one model call where there's nothing to keep, and none where I said nothing", async () => {
    const before = llm.requests.length;
    expect(await back(fakeApi("The person: How many bugs?").api)).toEqual({ proposals: [] });
    expect(llm.requests.length - before).toBe(1);
    expect(await back(fakeApi("").api)).toEqual({ proposals: [] });
    expect(llm.requests.length - before).toBe(1);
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

  it("stops when it's told to", async () => {
    const { api, state } = fakeApi("The person: Take your time.\nThe person: Next time, less.");
    const controller = new AbortController();
    const running = back(api, { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    expect(await running).toEqual({ proposals: [], stopped: true });
    expect(state.memories).toEqual([]);
  });

  it("says what went wrong: no such conversation, no model, or one that takes too long", async () => {
    await expect(back(fakeApi().api, { threadId: "gone" })).rejects.toMatchObject({ status: 404 });
    await expect(back(fakeApi().api, {}, modelAt("http://127.0.0.1:9/v1"))).rejects.toMatchObject({ status: 502 });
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

  it("looks back at the conversation it's given, and answers with the proposals", async () => {
    const { api, state } = fakeApi();
    const response = await appOf(api)("/agent/learn", { threadId: "a" });
    expect([response.status, await response.json()]).toEqual([200, { proposals: [{ kind: "memory", id: "mch_1" }] }]);
    expect(state.asked).toEqual([["a", expect.any(Number)]]);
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
