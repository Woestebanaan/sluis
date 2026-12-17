/** The tools of a look back (look-back-tools.ts; PLAN.md M29, step 2): what they are, the sentences alone that `remember` changes there, and three proposals at most. */
import { memoryLabel, type MemoryProposalRequest, type SkillProposalRequest } from "@planner/core";
import { describe, expect, it } from "vitest";
import type { InternalApi } from "./internal-api";
import { lookBackTools } from "./look-back-tools";

function setUp(skills = true) {
  const proposed: (MemoryProposalRequest | SkillProposalRequest)[] = [];
  const read: unknown[] = [];
  const api = {
    skill: async (name: string, options: unknown) => (read.push(options), { name, text: "Open it.", files: [] }),
    proposeMemoryChange: async (field: "knowledge", request: MemoryProposalRequest) =>
      request.text === "refused" ? { error: "It knows that." } : (proposed.push(request), { id: `mch_${proposed.length}`, field, label: memoryLabel(field), words: "…", waits: true }),
    proposeSkillChange: async (name: string, request: SkillProposalRequest) => (proposed.push(request), { id: `skc_${proposed.length}`, name, op: request.action, waits: false, on: false }),
  } as unknown as InternalApi;
  const { tools, proposals } = lookBackTools(api, { threadId: "chat_7", skills, resultChars: async () => 1_000 });
  const run = async (name: string, input: unknown) => (tools.find((tool) => tool.name === name) as { execute?: (input: unknown) => Promise<unknown> } | undefined)!.execute!(input);
  return { tools, proposals, proposed, read, run };
}
const fact = (text: string) => ({ action: "add", field: "knowledge", text });

describe("a look back's tools", () => {
  it("are three, and the one for memories alone while the agent uses no skills", () => {
    expect(setUp().tools.map((tool) => tool.name)).toEqual(["remember", "load_skill", "propose_skill"]);
    expect(setUp(false).tools.map((tool) => tool.name)).toEqual(["remember"]);
  });

  it("propose for the conversation it's about, and name each proposal by kind and id", async () => {
    const { run, proposals, proposed } = setUp();
    expect(await run("remember", fact("Sprints run two weeks."))).toMatchObject({ waits: true, note: expect.stringMatching(/^Kept\. Only if something else/) });
    await run("propose_skill", { action: "new", name: "web", description: "Pages.", instructions: "Open it." });
    expect(proposals).toEqual([
      { kind: "memory", id: "mch_1" },
      { kind: "skill", id: "skc_2" },
    ]);
    expect(proposed).toEqual([expect.objectContaining({ threadId: "chat_7" }), expect.objectContaining({ threadId: "chat_7" })]);
  });

  it("take three at most, and don't count what couldn't be kept", async () => {
    const { run, proposals, proposed } = setUp();
    expect(await run("remember", fact("refused"))).toEqual({ error: "It knows that." });
    for (const text of ["one", "two", "three"]) await run("remember", fact(text));
    expect(await run("remember", fact("four"))).toEqual({ error: "3 is the most. Answer: Done." });
    expect(proposals).toHaveLength(3);
    expect(proposed).toHaveLength(3);
  });

  it("change sentences alone: never a task, a switch or a whole memory", async () => {
    const { run, proposed } = setUp();
    for (const action of ["set_task", "switch_on", "switch_off", "forget"]) expect(await run("remember", { action, field: "title", text: "x" })).toEqual({ error: expect.stringMatching(/^Only show, add, change, remove here/) });
    expect(proposed).toEqual([]);
  });

  it("read a skill without counting it as used", async () => {
    const { run, read } = setUp();
    expect(await run("load_skill", { name: "web" })).toMatchObject({ text: "Open it." });
    expect(read).toEqual([{ continued: true }]);
  });
});
