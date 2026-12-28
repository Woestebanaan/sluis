/** Files I add here until a draft sends them, and the files the sync stored with each item. */
import type { AttachmentFile } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ATTACHMENT_FILE_GRACE_MS, deleteAttachmentFiles, pruneAttachmentFiles, readAttachmentFile, readItemAttachments, storeAttachmentFile, storedAttachmentFileIds } from "./attachments";
import type { Connection } from "./client";
import { editDraft, saveDrafts, type Clock } from "./draft-store";
import { readItemDetail } from "./items";
import { seedSampleData } from "./seed";
import { createTestDb } from "./test-support";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

const NOW = new Date("2026-11-13T12:00:00.000Z");
const DAY = ATTACHMENT_FILE_GRACE_MS;
let ids = 0;
const clock: Clock = { now: () => NOW, newId: (prefix) => `${prefix}_${String(++ids).padStart(6, "0")}` };

beforeEach(async () => {
  connection = await createTestDb();
  await seedSampleData(db());
});

afterEach(async () => {
  await connection.close();
});

const store = (id: string, createdAt: Date, name = `${id}.png`): Promise<AttachmentFile> =>
  storeAttachmentFile(db(), { id, name, contentType: "image/png", content: new Uint8Array([137, 80, 78, 71, 13, 10]), createdAt });

describe("a file I add", () => {
  it("is stored with its bytes, and gone once deleted", async () => {
    expect(await store("att_1", NOW, "declined payment.png")).toEqual({ id: "att_1", name: "declined payment.png", size: 6, contentType: "image/png" });
    const read = await readAttachmentFile(db(), "att_1");
    expect(read).toMatchObject({ id: "att_1", name: "declined payment.png", size: 6, contentType: "image/png" });
    expect([...read!.content]).toEqual([137, 80, 78, 71, 13, 10]);
    expect(await storedAttachmentFileIds(db(), ["att_1", "att_2"])).toEqual(new Set(["att_1"]));

    await deleteAttachmentFiles(db(), ["att_1"]);
    expect(await readAttachmentFile(db(), "att_1")).toBeNull();
  });

  it("is named by a draft only while it's stored", async () => {
    const file = await store("att_1", NOW);
    const saved = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "add-attachment", itemId: "ado:azureDevOps/1207", file } }] }, clock);
    expect(saved.ok).toBe(true);
    const missing = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "add-attachment", itemId: "ado:azureDevOps/1207", file: { ...file, id: "att_gone" } } }] }, clock);
    expect(missing).toEqual({ ok: false, problems: [{ index: 0, message: 'The file "att_1.png" isn\'t stored here any more. Add it again.' }] });
  });

  it("goes into a draft item's create draft, which keeps it when it's edited", async () => {
    const first = await store("att_1", NOW);
    const target = { system: "azure-devops" as const, project: "Phoenix", type: "User Story" };
    const saved = await saveDrafts(db(), { author: "me", drafts: [{ op: { kind: "create", target, fields: { title: "Retry" } } }] }, clock);
    if (!saved.ok) throw new Error("not saved");
    const [create] = saved.drafts;
    if (create?.op.kind !== "create") throw new Error("not a create");
    const edited = await editDraft(db(), create.id, { op: { ...create.op, attachments: [first] } });
    expect(edited.ok && edited.value.op.kind === "create" && edited.value.op.attachments).toEqual([first]);
    const refused = await editDraft(db(), create.id, { op: { ...create.op, attachments: [first, { ...first, id: "att_gone", name: "gone.png" }] } });
    expect(refused).toEqual({ ok: false, status: 400, error: 'The file "gone.png" isn\'t stored here any more. Add it again.' });
  });

  it("is cleared away a day after no waiting draft names it", async () => {
    const old = new Date(NOW.getTime() - DAY - 1_000);
    const waiting = await store("att_waiting", old);
    const forDraftItem = await store("att_new_item", old);
    await store("att_never_used", old);
    await store("att_just_added", new Date(NOW.getTime() - 60_000));
    // Images in a description wait for Apply too, in a change and in a new item.
    await store("att_in_description", old);
    await store("att_in_new_description", old);
    const target = { system: "azure-devops" as const, project: "Phoenix", type: "User Story" };
    const saved = await saveDrafts(
      db(),
      {
        author: "me",
        drafts: [
          { op: { kind: "add-attachment", itemId: "ado:azureDevOps/1207", file: waiting } },
          { op: { kind: "create", target, fields: { title: "Retry" }, attachments: [forDraftItem] } },
          { op: { kind: "update", itemId: "ado:azureDevOps/1211", fields: { description: "See ![image.png](/api/attachments/att_in_description)" } } },
          { op: { kind: "create", target, fields: { title: "Flow", description: "![flow.png](/api/attachments/att_in_new_description)" } } },
        ],
      },
      clock,
    );
    expect(saved.ok).toBe(true);

    expect(await pruneAttachmentFiles(db(), NOW)).toBe(1);
    expect(await storedAttachmentFileIds(db(), ["att_waiting", "att_new_item", "att_never_used", "att_just_added", "att_in_description", "att_in_new_description"])).toEqual(
      new Set(["att_waiting", "att_new_item", "att_just_added", "att_in_description", "att_in_new_description"]),
    );
  });
});

describe("an item's files from the tool", () => {
  it("come with its details, and a draft item has none of its own yet", async () => {
    expect((await readItemAttachments(db(), "ado:azureDevOps/1207")).map((file) => file.name)).toEqual(["declined-payment.png"]);
    const detail = await readItemDetail(db(), "jira:jira/SHOP-14");
    expect(detail?.attachments).toEqual([
      {
        id: "jira:jira/SHOP-14/10010",
        itemId: "jira:jira/SHOP-14",
        name: "carrier-api.pdf",
        size: 2_457_600,
        mimeType: "application/pdf",
        url: "https://example.atlassian.net/rest/api/3/attachment/content/10010",
        author: { id: "sanne@example.com", name: "Sanne de Vries" },
        createdAt: "2026-11-04T09:58:00.000Z",
      },
    ]);
  });
});
