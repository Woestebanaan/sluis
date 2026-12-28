/** What the two pretend tools do differently (fake-tool.ts's table), where the applier's tests don't reach. */
import { describe, expect, it } from "vitest";
import { SOURCE_SLOT, toolId, type Relation, type WorkflowState, type WorkItem } from "@planner/core";
import { createFakeTool, type PretendSystem } from "./fake-tool";

const STATES: Record<string, WorkflowState[]> = {
  Story: [
    { name: "To Do", category: "todo" },
    { name: "Done", category: "done" },
  ],
  Bug: [
    { name: "New", category: "todo" },
    { name: "Done", category: "done" },
  ],
};

/** An item's own id in each tool. */
const KEY: Record<PretendSystem, (number: number) => string> = { jira: (number) => `SHOP-${number}`, "azure-devops": String };

function setup(system: PretendSystem) {
  const id = (number: number) => toolId(system, SOURCE_SLOT[system], KEY[system](number));
  const item = (number: number): WorkItem => ({
    id: id(number),
    kind: "story",
    title: `Item ${number}`,
    status: "todo",
    labels: [],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    source: { system, project: "SHOP", externalId: KEY[system](number), url: "https://example.com", type: "Story", state: "To Do", revision: "1" },
  });
  const items = new Map([1, 2].map((number) => [id(number), item(number)]));
  const tool = createFakeTool(system, {
    load: async (itemId) => (items.has(itemId) ? { item: items.get(itemId)!, relations: [], placements: [] } : null),
    boards: async () => [],
    typeInfo: async (_project, type) => (STATES[type] ? { kind: "story", states: STATES[type] } : null),
  });
  const read = async (number: number) => (await tool.readItem(KEY[system](number)))!;
  const link = (type: Relation["type"]): Relation => ({ from: id(1), to: id(2), type, source: { system, rawType: type } });
  return { tool, read, link, context: { person: () => undefined } };
}

describe("a type that changes", () => {
  it("keeps its status in Jira, which refuses when the new type's workflow lacks it", async () => {
    const { tool, read, context } = setup("jira");
    await expect(tool.update(await read(1), { type: "Bug", state: "New" }, context)).rejects.toThrow("Jira didn't change the type: the workflow of Bug doesn't have the status To Do.");
  });

  it("takes the state sent along in Azure DevOps, which refuses one the new type lacks", async () => {
    const { tool, read, context } = setup("azure-devops");
    expect((await tool.update(await read(1), { type: "Bug", state: "New" }, context)).item?.workItem.source).toMatchObject({ type: "Bug", state: "New" });
    await expect(tool.update(await read(2), { type: "Bug" }, context)).rejects.toThrow("Azure DevOps refused the state To Do: Bug has no such state.");
  });
});

describe("a link that tests", () => {
  it("is refused by Jira, which has no such link, and taken by Azure DevOps", async () => {
    const jira = setup("jira");
    await expect(jira.tool.addLink(await jira.read(1), jira.link("tests"))).rejects.toThrow('Jira has no "tests" link type.');
    expect((await jira.tool.addLink(await jira.read(1), jira.link("relates"))).relation?.type).toBe("relates");
    const ado = setup("azure-devops");
    expect((await ado.tool.addLink(await ado.read(1), ado.link("tests"))).relation?.type).toBe("tests");
  });
});
