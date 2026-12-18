/** `load_skill` and `propose_skill` (skill-tools.ts; PLAN.md M29): what the model is given of a skill, and what it can propose to one. */
import type { SkillProposalRequest, SkillRead } from "@planner/core";
import { describe, expect, it } from "vitest";
import type { InternalApi } from "./internal-api";
import { asksInstructions, loadSkillDef, loadSkillTool, skillsGiven, proposeSkillDef, proposeSkillTool } from "./skill-tools";

type Run = { execute?: (input: unknown) => Promise<unknown> };

function skillApi(files: Record<string, string>, answer: { waits: boolean; on: boolean } = { waits: true, on: false }) {
  const asked: [string, unknown][] = [];
  const proposed: { name: string; request: SkillProposalRequest }[] = [];
  const api = {
    skill: async (name: string, options: { file?: string } = {}): Promise<SkillRead | { error: string }> => {
      asked.push([name, options]);
      const text = files[options.file ?? "SKILL.md"];
      return text === undefined ? { error: `No file ${options.file}.` } : { name, text, files: Object.keys(files).filter((file) => file !== "SKILL.md") };
    },
    proposeSkillChange: async (name: string, request: SkillProposalRequest) => {
      proposed.push({ name, request });
      return { id: "skc_1", name, op: request.action, ...answer };
    },
  } as unknown as InternalApi;
  return { api, asked, proposed };
}

const load = (api: InternalApi, input: unknown, given?: Map<string, string>, resultChars = 1_000) =>
  (loadSkillTool(api, { ...(given ? { given } : {}), resultChars: async () => resultChars }) as Run).execute!(loadSkillDef.inputSchema.parse(input));
const write = (api: InternalApi, input: unknown) => (proposeSkillTool(api, { threadId: "chat_7" }) as Run).execute!(proposeSkillDef.inputSchema.parse(input));

describe("load_skill", () => {
  it("gives the instructions with the names of the other files, and one of those when asked", async () => {
    const { api, asked } = skillApi({ "SKILL.md": "Do it.", "references/sites.md": "Sites" });
    expect(await load(api, { name: " web " })).toEqual({ skill: "web", text: "Do it.", files: ["references/sites.md"] });
    expect(await load(api, { name: "web", file: "references/sites.md" })).toEqual({ skill: "web", file: "references/sites.md", text: "Sites" });
    // What a model writes where it has nothing to say: the instructions.
    expect(await load(api, { name: "web", file: "", from: 0 })).toMatchObject({ text: "Do it." });
    expect(await load(api, { name: "web", file: "SKILL.md" })).toMatchObject({ text: "Do it." });
    expect(await load(api, { name: "web", file: "none.md" })).toEqual({ error: "No file none.md." });
    expect(asked[0]).toEqual(["web", {}]);
  });

  it("cuts a long one to what the model reads, says where the rest starts, and gives that", async () => {
    const { api, asked } = skillApi({ "SKILL.md": "abcdefghij" });
    expect(await load(api, { name: "web" }, undefined, 4)).toEqual({ skill: "web", text: "abcd", note: "Cut here. To read on, call load_skill again with from 4." });
    expect(await load(api, { name: "web", from: 8 }, undefined, 4)).toEqual({ skill: "web", from: 8, text: "ij" });
    // Reading on isn't using it again.
    expect(asked.at(-1)).toEqual(["web", { continued: true }]);
    expect(await load(api, { name: "web", from: 10 })).toEqual({ error: "There's nothing more: it's 10 characters." });
  });

  it("gives the same instructions once in a conversation: in this turn, an earlier one, or with a question that named it", async () => {
    const { api } = skillApi({ "SKILL.md": "Do it.", "a.md": "A" });
    const again = { skill: "web", text: "", note: expect.stringContaining("You have this already") };
    const turn = new Map<string, string>();
    const first = await load(api, { name: "web" }, turn);
    expect(await load(api, { name: "web" }, turn)).toEqual(again);
    // Another file of it is given each time it's asked for: it may have been cleared since.
    const file = await load(api, { name: "web", file: "a.md" }, turn);
    expect(file).toMatchObject({ text: "A" });
    expect(await load(api, { name: "web", file: "a.md" }, turn)).toMatchObject({ text: "A" });
    expect(await load(api, { name: "web", file: "a.md" }, skillsGiven([{ role: "tool", content: JSON.stringify(file) }]))).toMatchObject({ text: "A" });

    const messages = [{ role: "tool", content: JSON.stringify(first) }, { role: "tool", content: '{"skill":' }, { role: "user", content: "x" }];
    expect(await load(api, { name: "web" }, skillsGiven(messages))).toEqual(again);
    expect(await load(api, { name: "web" }, skillsGiven([], [{ name: "web", text: "Do it." }]))).toEqual(again);
    expect(await load(api, { name: "web" }, skillsGiven([], [{ name: "web", text: "Do it as before." }]))).toMatchObject({ text: "Do it." });
  });
});

it("tells a call for a skill's instructions from one for another file of it", () => {
  expect(['{"name":"web"}', '{"name":"web","file":""}', '{"name":"web","file":"SKILL.md"}', '{"name":"web","from":4000}'].map(asksInstructions)).toEqual([true, true, true, true]);
  expect(['{"name":"web","file":"references/sites.md"}', '{"name":'].map(asksInstructions)).toEqual([false, false]);
});

describe("propose_skill", () => {
  it("proposes a new one, for the turn's conversation, and says that it waits and is off", async () => {
    const { api, proposed } = skillApi({});
    const answer = await write(api, { action: "new", name: "web", description: " Reading a page. ", instructions: "1. Open it.", find: "", replace: "", reason: "You asked." });
    expect(proposed).toEqual([{ name: "web", request: { action: "new", description: "Reading a page.", instructions: "1. Open it.", reason: "You asked.", threadId: "chat_7" } }]);
    expect(answer).toMatchObject({ id: "skc_1", waits: true, note: expect.stringMatching(/^Proposed, not saved.*It's off until the person switches it on/) });
  });

  it("changes a passage, keeping an empty replacement, which takes it out", async () => {
    const { api, proposed } = skillApi({}, { waits: false, on: true });
    expect(await write(api, { action: "change", name: "web", find: "2. Wait.\n", replace: "", instructions: "2. Wait.\n" })).toMatchObject({ note: expect.stringMatching(/^Saved: .*counts from the next question/) });
    expect(proposed[0]?.request).toEqual({ action: "change", find: "2. Wait.\n", replace: "", threadId: "chat_7" });
    // Left out, it isn't made up: the api says to give it, and nothing is taken out.
    await write(api, { action: "change", name: "web", find: "2. Wait." });
    expect(proposed[1]?.request).toEqual({ action: "change", find: "2. Wait.", threadId: "chat_7" });
  });
});
