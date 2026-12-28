/** Attachments in core: a file as a change, a new item's files, what's checked, and what the agent may propose. */
import { describe, expect, it } from "vitest";
import { agentDraftsRequestSchema } from "./agent";
import { sampleItems, sampleRelations } from "./sample";
import { ATTACHMENT_SIZE_LIMIT, ATTACHMENTS_PER_DRAFT, draftOpInputSchema, type AttachmentFile, type DraftOp, type WorkItem } from "./schemas";
import { itemDetailSchema } from "./views";
import { conflictRows, itemToFocus, opProblem, systemOfOp, targetItemId } from "./drafts/apply";
import { draftLine } from "./drafts/copy";
import { inverseOf } from "./drafts/inverse";
import { reconcileDrafts } from "./drafts/reconcile";
import { checkDrafts, type DraftFacts } from "./drafts/validate";

const file: AttachmentFile = { id: "att_1", name: "declined.png", size: 18_432, contentType: "image/png" };
const attach: DraftOp = { kind: "add-attachment", itemId: "ado:azureDevOps/1207", file };
const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;
const create: DraftOp = {
  kind: "create",
  tempId: "new:dft_1",
  target: { system: "azure-devops", project: "Phoenix", type: "User Story" },
  fields: { title: "Show the retry" },
  attachments: [file, { ...file, id: "att_2", name: "flow.pdf", contentType: "application/pdf" }],
};

function facts(files: string[] | undefined, items: WorkItem[] = sampleItems): DraftFacts {
  return {
    items: new Map(items.map((item) => [item.id, item])),
    relations: sampleRelations,
    projects: [{ source: "azure-devops", connection: "azureDevOps", key: "Phoenix", types: [{ name: "User Story", states: [] }] }],
    boards: [],
    placements: [],
    people: new Map(),
    sprints: new Map(),
    ...(files ? { files: new Set(files) } : {}),
  };
}

describe("a file as a change", () => {
  it("is about its item, in that item's tool, and opens it", () => {
    expect(targetItemId(attach)).toBe("ado:azureDevOps/1207");
    expect(systemOfOp(attach)).toBe("azure-devops");
    expect(itemToFocus(attach, { status: "applied" })).toBe("ado:azureDevOps/1207");
    expect(opProblem(attach)).toBeNull();
  });

  it("names a stored file of at most the app's size, with a name", () => {
    expect(draftOpInputSchema.safeParse(attach).success).toBe(true);
    expect(draftOpInputSchema.safeParse({ ...attach, file: { ...file, size: ATTACHMENT_SIZE_LIMIT + 1 } }).success).toBe(false);
    expect(draftOpInputSchema.safeParse({ ...attach, file: { ...file, name: "  " } }).success).toBe(false);
  });

  it("is checked against the item and the files stored here", () => {
    expect(checkDrafts([attach], facts(["att_1"]))).toEqual([]);
    expect(checkDrafts([attach], facts([]))).toEqual([{ index: 0, message: 'The file "declined.png" isn\'t stored here any more. Add it again.' }]);
    expect(checkDrafts([{ ...attach, itemId: "ado:azureDevOps/9999" }], facts(["att_1"]))).toEqual([{ index: 0, message: expect.stringContaining("ado:azureDevOps/9999") }]);
    // Without the stored files, only the item is checked.
    expect(checkDrafts([attach], facts(undefined))).toEqual([]);
  });

  it("goes in a draft item's own draft, not on the item", () => {
    expect(opProblem({ ...attach, itemId: "new:dft_1" })).toBe("new:dft_1 is a draft item, so its files go in the draft that makes it, and are attached when it's created. Add them in its details.");
  });

  it("says the file's name, never conflicts, and can't be reverted from here", () => {
    const draft = { id: "d", batchId: "b", author: "me" as const, createdAt: "2026-11-13T10:00:00.000Z", reason: "", op: { ...attach, itemId: shop14.id }, state: "open" as const };
    expect(draftLine(draft, { items: new Map([[shop14.id, shop14]]) })).toBe('SHOP-14 Show the delivery date on the cart page: attach "declined.png".');
    expect(conflictRows(attach, shop14)).toEqual([]);
    expect(inverseOf({ id: "c", draftId: "d", system: "jira", itemId: "jira:jira/SHOP-14", op: attach, before: {}, after: {} })).toEqual({
      revertible: false,
      reason: "This app doesn't remove attachments. Delete the file in Jira itself.",
    });
  });

  it("goes out of date when its item is gone from the tool", () => {
    const item = sampleItems.find((one) => one.id === "ado:azureDevOps/1207")!;
    const draft = { id: "d", batchId: "b", author: "me" as const, createdAt: "2026-11-13T10:00:00.000Z", reason: "", op: attach, state: "failed" as const };
    expect(reconcileDrafts([draft], { items: new Map([[item.id, item]]), relations: [], placements: [], versions: new Map() })).toEqual([]);
    expect(reconcileDrafts([draft], { items: new Map([[item.id, { ...item, status: "removed" }]]), relations: [], placements: [], versions: new Map() })).toEqual([
      { draftId: "d", state: "out_of_date", note: "ado:azureDevOps/1207 is gone from Azure DevOps." },
    ]);
  });
});

describe("a new item's files", () => {
  it("are part of its create draft, and said with it", () => {
    expect(draftOpInputSchema.safeParse(create).success).toBe(true);
    const draft = { id: "dft_1", batchId: "b", author: "me" as const, createdAt: "2026-11-13T10:00:00.000Z", reason: "", op: create, state: "open" as const };
    expect(draftLine(draft, { items: new Map() })).toBe('New work item in Phoenix (User Story): "Show the retry"; attach 2 files.');
    expect(draftLine({ ...draft, op: { ...create, attachments: [file] } }, { items: new Map() })).toBe('New work item in Phoenix (User Story): "Show the retry"; attach "declined.png".');
  });

  it("are stored here, each once, and at most a few", () => {
    expect(checkDrafts([create], facts(["att_1", "att_2"]))).toEqual([]);
    expect(checkDrafts([create], facts(["att_1"]))).toEqual([{ index: 0, message: 'The file "flow.pdf" isn\'t stored here any more. Add it again.' }]);
    const twice: DraftOp = { ...create, attachments: [file, file] };
    expect(checkDrafts([twice], facts(["att_1"]))).toEqual([{ index: 0, message: "The same file is attached twice. Take one out." }]);
    const many = Array.from({ length: ATTACHMENTS_PER_DRAFT + 1 }, (_, index) => ({ ...file, id: `att_${index}` }));
    expect(draftOpInputSchema.safeParse({ ...create, attachments: many }).success).toBe(false);
  });
});

describe("the agent and files", () => {
  it("can't attach one, or give a new item files: the person adds them", () => {
    const refused = "The agent can't attach files: the person adds them from the item's details.";
    for (const ops of [[attach], [create]]) {
      const parsed = agentDraftsRequestSchema.safeParse({ batchId: "bat_1", reason: "Asked.", ops });
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues[0]?.message).toBe(refused);
    }
    const { attachments: _files, ...plain } = create as Extract<DraftOp, { kind: "create" }>;
    expect(agentDraftsRequestSchema.safeParse({ batchId: "bat_1", reason: "Asked.", ops: [plain] }).success).toBe(true);
  });
});

describe("an item's details", () => {
  it("have no attachments when an older api leaves them out", () => {
    const detail = { item: shop14, relations: [], linked: [], history: [], drafts: [], changes: [], candidates: [] };
    expect(itemDetailSchema.parse(detail).attachments).toEqual([]);
  });
});
