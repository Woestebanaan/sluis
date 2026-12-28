/** An item's discussion in core: posting a comment as a change, and what the agent may propose. */
import { describe, expect, it } from "vitest";
import { agentDraftsRequestSchema } from "./agent";
import { sampleItems, sampleRelations } from "./sample";
import { draftOpInputSchema, type DraftOp } from "./schemas";
import { itemDetailSchema } from "./views";
import { conflictRows, itemToFocus, opProblem, systemOfOp, targetItemId } from "./drafts/apply";
import { draftLine } from "./drafts/copy";
import { inverseOf } from "./drafts/inverse";
import { checkDrafts, type DraftFacts } from "./drafts/validate";

const comment: DraftOp = { kind: "add-comment", itemId: "ado:azureDevOps/1207", body: "One retry after **30 seconds**, then show the error." };
const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;

describe("a comment as a change", () => {
  it("is about its item, in that item's tool, and opens it", () => {
    expect(targetItemId(comment)).toBe("ado:azureDevOps/1207");
    expect(systemOfOp(comment)).toBe("azure-devops");
    expect(itemToFocus(comment, { status: "applied" })).toBe("ado:azureDevOps/1207");
    expect(opProblem(comment)).toBeNull();
  });

  it("needs some text, and not too much", () => {
    expect(draftOpInputSchema.safeParse({ kind: "add-comment", itemId: "ado:azureDevOps/1207", body: "  " }).success).toBe(false);
    expect(draftOpInputSchema.safeParse({ kind: "add-comment", itemId: "ado:azureDevOps/1207", body: "x".repeat(30_001) }).success).toBe(false);
  });

  it("is checked against the item, and can't go on a draft item", () => {
    const facts: DraftFacts = { items: new Map(sampleItems.map((item) => [item.id, item])), relations: sampleRelations, projects: [], boards: [], placements: [], people: new Map(), sprints: new Map() };
    expect(checkDrafts([comment], facts)).toEqual([]);
    expect(checkDrafts([{ ...comment, itemId: "ado:azureDevOps/9999" }], facts)).toEqual([{ index: 0, message: expect.stringContaining("ado:azureDevOps/9999") }]);
    expect(opProblem({ ...comment, itemId: "new:dft_1" })).toMatch(/^new:dft_1 is a draft item/);
  });

  it("says its first words, never conflicts, and can't be reverted from here", () => {
    const long: DraftOp = { kind: "add-comment", itemId: shop14.id, body: `Line one\n\n${"word ".repeat(30)}` };
    expect(draftLine({ id: "d", batchId: "b", author: "me", createdAt: "2026-11-13T10:00:00.000Z", reason: "", op: long, state: "open" }, { items: new Map([[shop14.id, shop14]]) })).toMatch(
      /^SHOP-14 Show the delivery date on the cart page: comment "Line one word word .*…"\.$/,
    );
    expect(conflictRows(comment, shop14)).toEqual([]);
    expect(inverseOf({ id: "c", draftId: "d", system: "azure-devops", itemId: "ado:azureDevOps/1207", op: comment, before: {}, after: {} })).toEqual({
      revertible: false,
      reason: "This app doesn't delete comments. Edit or delete it in Azure DevOps itself.",
    });
  });
});

describe("the agent and comments", () => {
  it("can't propose one: the person posts them", () => {
    const request = { batchId: "bat_1", reason: "Asked.", ops: [comment] };
    const parsed = agentDraftsRequestSchema.safeParse(request);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("The agent can't propose comments: the person posts them from the item's discussion.");
  });
});

describe("an item's details", () => {
  it("have no comments when an older api leaves them out", () => {
    const detail = { item: shop14, relations: [], linked: [], history: [], drafts: [], changes: [], candidates: [] };
    expect(itemDetailSchema.parse(detail).comments).toEqual([]);
  });
});
