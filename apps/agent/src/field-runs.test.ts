import { changeFieldMemory, FIELD_AGENTS_OFF, fieldAgentOf, type AgentName, type CompactItem, type FieldAgentPress, type FieldMemoryChange, type FieldPress } from "@planner/core";
import type { ApiRefusal, InternalApi } from "@planner/tools";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeLlm, type FakeLlm } from "../test/fake-llm";
import { fieldAgentRunner } from "./field-runs";
import { llamaAdapter } from "./model";

const NOW = new Date("2026-02-04T09:12:00.000Z");

/** The field's agent with a memory that has this change made to it; no change is none, or as sluis comes with it. With the rules of the memories it follows, none unless given. */
function agentOf(field: AgentName, change: FieldMemoryChange | null, agentsOn = true, followed: FieldAgentPress["followed"] = []): FieldAgentPress {
  if (!change) return { ...fieldAgentOf(field, null), agentsOn, followed };
  const changed = changeFieldMemory(field, null, change, "me", NOW);
  if ("problem" in changed) throw new Error(changed.problem);
  return { ...fieldAgentOf(field, changed.stored), agentsOn, followed };
}

const ITEM: CompactItem = {
  id: "jira:jira/SHOP-25",
  kind: "bug",
  title: "Expired coupons",
  state: "To Do",
  status: "todo",
  project: "SHOP",
  type: "Bug",
  url: "https://example.atlassian.net/browse/SHOP-25",
  system: "jira",
  revision: "r1",
  labels: [],
  children: [],
  links: [],
  openDrafts: [],
  comments: [],
  commentCount: 0,
};

const notUsed = async (): Promise<never> => {
  throw new Error("A run doesn't ask the api this.");
};

function fakeApi(given: { agent?: FieldAgentPress | null; text?: { title: string; description: string } | ApiRefusal; press?: FieldPress | ApiRefusal }): InternalApi {
  return {
    meta: notUsed,
    model: notUsed,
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
    query: notUsed,
    count: notUsed,
    item: notUsed,
    traverse: notUsed,
    analyze: notUsed,
    tags: notUsed,
    drafts: notUsed,
    proposeDrafts: notUsed,
    editDraft: notUsed,
    turnUnseen: notUsed,
    mcpTools: async () => [],
    mcpCall: notUsed,
    mcpRelease: async () => {},
    sluisToolsOff: async () => [],
    fieldAgent: async (field) => {
      if (given.agent === null) throw new Error("The api didn't answer.");
      return given.agent ?? agentOf(field, null);
    },
    fieldText: async () => (given.text && "error" in given.text ? given.text : { value: { agent: agentOf("title", null), ...(given.text ?? { title: "", description: "" }) } }),
    fieldPress: async () => (given.press && "error" in given.press ? given.press : { value: given.press ?? { agent: agentOf("priority", { task: "Say how urgent it is." }), item: ITEM, takes: { kind: "choice", options: [] }, now: "none", calls: 2 } }),
    checkFieldValue: async () => ({ value: { ok: true, fields: { priority: 1 }, shown: "Critical", same: false } }),
  };
}

let llm: FakeLlm | undefined;
afterEach(async () => {
  await llm?.close();
  llm = undefined;
});

/** A runner on the scripted model, or on one that isn't there. */
async function runnerOn(api: InternalApi, model: "scripted" | "away" = "scripted") {
  await llm?.close();
  llm = await startFakeLlm();
  const url = model === "away" ? "http://127.0.0.1:9/v1" : llm.url;
  return fieldAgentRunner({ api, adapter: llamaAdapter(url, "fake"), today: () => "2026-02-04" });
}

describe("a field's agent made ready for the chat's run (PLAN.md M30)", () => {
  it("says in words why it can't run: field agents off, no agent, its agent off, or the api away", async () => {
    expect(await (await runnerOn(fakeApi({ agent: agentOf("title", null, false) })))("title")).toEqual({ error: FIELD_AGENTS_OFF });
    expect(await (await runnerOn(fakeApi({})))("priority")).toEqual({ error: expect.stringMatching(/^Priority has no agent yet/) });
    expect(await (await runnerOn(fakeApi({ agent: agentOf("title", { on: false }) })))("title")).toEqual({ error: expect.stringMatching(/^Title's agent is switched off/) });
    expect(await (await runnerOn(fakeApi({ agent: null })))("title")).toEqual({ error: expect.stringMatching(/can't reach the planner's api/) });
  });
});

describe("a press of the title's or the description's agent in a run", () => {
  const pressAt = async (field: "title" | "description", api: InternalApi, model: "scripted" | "away" = "scripted") => {
    const ready = await (await runnerOn(api, model))(field);
    if ("error" in ready) throw new Error(ready.error);
    return ready.press("jira:jira/SHOP-25");
  };

  it("writes from the item's description, and gives what it wrote as the value", async () => {
    expect(await pressAt("title", fakeApi({ text: { title: "Coupons", description: "Expired coupons still give a discount. Every customer gets it." } }))).toEqual({
      kind: "value",
      fields: { title: "Expired coupons still give a discount" },
      shown: "Expired coupons still give a discount",
      reason: "",
    });
    expect(await pressAt("description", fakeApi({ text: { title: "Coupons", description: "teh coupon is expired" } }))).toEqual({ kind: "value", fields: { description: "The coupon is expired." }, shown: "an improved description", reason: "" });
  });

  it("has nothing to suggest where there's nothing to write from, or what it wrote is there already", async () => {
    expect(await pressAt("title", fakeApi({ text: { title: "Coupons", description: " " } }))).toEqual({ kind: "nothing", why: "Write a description first: the title is made from it." });
    // Without a model call.
    expect(llm?.requests).toEqual([]);
    expect(await pressAt("title", fakeApi({ text: { title: "Expired coupons still give a discount", description: "Expired coupons still give a discount. More." } }))).toMatchObject({ kind: "nothing" });
    expect(await pressAt("description", fakeApi({ text: { title: "Coupons", description: "The coupon is expired." } }))).toEqual({ kind: "nothing", why: "Its wording needs no change." });
  });

  it("asks, as its button does, while its memory says it may ask first", async () => {
    const api = fakeApi({ agent: agentOf("title", { mayAsk: true }), text: { title: "Coupons", description: "It breaks somewhere." } });
    expect(await pressAt("title", api)).toEqual({ kind: "question", question: "Where does it happen?" });
  });

  it("fails as away when the model isn't there, and not when the item is gone", async () => {
    expect(await pressAt("title", fakeApi({ text: { title: "Coupons", description: "Expired coupons." } }), "away")).toEqual({ kind: "failed", error: expect.stringMatching(/couldn't be reached/), away: true });
    expect(await pressAt("title", fakeApi({ text: { error: "There's no item jira:jira/SHOP-25.", status: 404 } }))).toEqual({ kind: "failed", error: "There's no item jira:jira/SHOP-25." });
    expect(await pressAt("title", fakeApi({ text: { error: "The planner's api didn't answer." } }))).toMatchObject({ kind: "failed", away: true });
  });
});

describe("a press of another field's agent in a run", () => {
  it("is the button's press: the api hands over the item, and the value comes back as the api checked it", async () => {
    const api = fakeApi({ agent: agentOf("priority", { task: "Say how urgent it is." }) });
    await llm?.close();
    llm = await startFakeLlm({ script: (_messages, request) => (request.response_format ? { text: JSON.stringify({ answer: "value", reason: "Every customer gets the discount.", question: null, value: "Critical" }) } : { text: "I have what I need." }) });
    const ready = await fieldAgentRunner({ api, adapter: llamaAdapter(llm.url, "fake"), today: () => "2026-02-04" })("priority");
    if ("error" in ready) throw new Error(ready.error);
    expect(await ready.press("jira:jira/SHOP-25")).toEqual({ kind: "value", fields: { priority: 1 }, shown: "Critical", reason: "Every customer gets the discount." });
  });

  it("fails at an item the api can't hand over, and at one whose agent was switched off meanwhile", async () => {
    const gone = fakeApi({ agent: agentOf("priority", { task: "Say how urgent it is." }), press: { error: "There's no item jira:jira/SHOP-99.", status: 404 } });
    const ready = await (await runnerOn(gone))("priority");
    if ("error" in ready) throw new Error(ready.error);
    expect(await ready.press("jira:jira/SHOP-99")).toEqual({ kind: "failed", error: "There's no item jira:jira/SHOP-99." });

    const off = fakeApi({ agent: agentOf("priority", { task: "Say how urgent it is." }), press: { agent: agentOf("priority", { task: "Say how urgent it is.", on: false }), item: ITEM, takes: { kind: "choice", options: [] }, now: "none", calls: 2 } });
    const readyOff = await (await runnerOn(off))("priority");
    if ("error" in readyOff) throw new Error(readyOff.error);
    expect(await readyOff.press("jira:jira/SHOP-25")).toEqual({ kind: "failed", error: expect.stringMatching(/^Priority's agent is switched off/) });
  });
});
