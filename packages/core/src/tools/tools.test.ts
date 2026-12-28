/** The tools' descriptions hold together: no two share what has to tell them apart (PLAN.md M40, part 3). */
import { describe, expect, it } from "vitest";
import { exampleItemId, typedItemId } from "../ids";
import { sourceSchema, systemOfItemId, type Source } from "../schemas";
import { byTool, TOOLS } from "./index";

const all = Object.values(TOOLS);

describe("the tools' descriptions", () => {
  it("has one for every tool sluis knows, and no other", () => {
    expect(Object.keys(TOOLS).sort()).toEqual([...sourceSchema.options].sort());
  });

  it("gives each tool a name, a place and a start of its ids that no other has", () => {
    for (const own of [all.map((tool) => tool.label), all.map((tool) => String(tool.order)), all.map((tool) => tool.id.prefix)]) {
      expect(new Set(own).size).toBe(all.length);
    }
    // An id's start ends at its colon, so no start may hold one or be the start of another.
    for (const tool of all) expect(tool.id.prefix).toMatch(/^[a-z]+$/);
  });

  it("reads a typed id as one tool's alone, and back as that tool writes it", () => {
    const typed = { "SHOP-14": "jira:jira/SHOP-14", "shop-14": "jira:jira/SHOP-14", "#1207": "ado:azureDevOps/1207", "1207": "ado:azureDevOps/1207", "acme/shop#12": "gh:acme/shop#12" };
    for (const [text, id] of Object.entries(typed)) {
      expect(typedItemId(text), text).toBe(id);
      expect(all.filter((tool) => tool.id.typed(text) !== undefined), text).toHaveLength(1);
      expect(systemOfItemId(id), id).toBeDefined();
    }
    for (const not of ["", "checkout", "SHOP", "#", "acme/shop", "https://example.com/1", "new:1"]) expect(typedItemId(not), not).toBeUndefined();
  });

  it("has an example id that is one of its own, typed as the tool writes it", () => {
    for (const [name, tool] of Object.entries(TOOLS)) expect(typedItemId(tool.id.shown(tool.id.example)), tool.label).toBe(exampleItemId(name as Source));
  });

  it("says what a delete is wherever one is offered, and why it can't be taken back everywhere", () => {
    expect(byTool((tool) => tool.delete.offered !== null)).toEqual({ jira: true, "azure-devops": true, github: false });
    for (const tool of all) expect(tool.delete.done).not.toBe("");
  });

  it("names a link to an address only where the tool's links have one", () => {
    for (const tool of all) expect(tool.links.types.includes("link")).toBe(tool.links.toAddress !== null);
  });
});
