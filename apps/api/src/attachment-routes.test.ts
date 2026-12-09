/** Files I add on the public port: stored here, given back safely, and sent by the draft that names them. */
import { ATTACHMENT_SIZE_LIMIT, attachmentFileSchema, itemDetailSchema } from "@planner/core";
import { seedSampleData, type Db } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createFakeWriters } from "./apply/writers";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";

const env: ApiEnv = {};

let db: Db;
let close: () => Promise<void>;
let app: ReturnType<typeof createPublicApp>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  await seedSampleData(db);
  const applier = createApplier({ db, writers: createFakeWriters(db), log: () => {} });
  app = createPublicApp({ db, env, events: createEventHub(), sync: { requestSync: async () => "queued", stop: async () => {} }, applier });
});

afterEach(async () => {
  await close();
});

const uploadedSchema = z.object({ file: attachmentFileSchema });

function upload(name: string, content: string | Uint8Array<ArrayBuffer>, type = "image/png") {
  const form = new FormData();
  form.append("file", new File([content], name, { type }));
  return app.request("/api/attachments", { method: "POST", body: form });
}

const json = (method: string, path: string, body: unknown) => app.request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("adding a file", () => {
  it("stores it and says how a draft names it, then gives it back as it was", async () => {
    const response = await upload("declined payment.png", new Uint8Array([137, 80, 78, 71]));
    expect(response.status).toBe(201);
    const { file } = uploadedSchema.parse(await response.json());
    expect(file).toEqual({ id: expect.stringMatching(/^att_/), name: "declined payment.png", size: 4, contentType: "image/png" });

    const back = await app.request(`/api/attachments/${file.id}`);
    expect(back.status).toBe(200);
    expect([...new Uint8Array(await back.arrayBuffer())]).toEqual([137, 80, 78, 71]);
    expect(back.headers.get("content-type")).toBe("image/png");
    expect(back.headers.get("content-disposition")).toBe(`inline; filename="declined payment.png"; filename*=UTF-8''declined%20payment.png`);
    expect(back.headers.get("x-content-type-options")).toBe("nosniff");
    expect(back.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("gives back a page or a picture that could run scripts as a download, never as a page here", async () => {
    for (const [name, type] of [
      ["page.html", "text/html"],
      ["drawing.svg", "image/svg+xml"],
    ] as const) {
      const { file } = uploadedSchema.parse(await (await upload(name, "<script>alert(1)</script>", type)).json());
      const back = await app.request(`/api/attachments/${file.id}`);
      expect(back.headers.get("content-type")).toBe("application/octet-stream");
      expect(back.headers.get("content-disposition")).toMatch(/^attachment; /);
    }
  });

  it("keeps only the file's own name, without a folder", async () => {
    const { file } = uploadedSchema.parse(await (await upload("C:\\Users\\me\\notes.txt", "hello", "text/plain")).json());
    expect(file.name).toBe("notes.txt");
  });

  it("refuses no file, an empty one, and one larger than the app takes", async () => {
    const form = new FormData();
    form.append("other", "x");
    const none = await app.request("/api/attachments", { method: "POST", body: form });
    expect(none.status).toBe(400);
    expect(await none.json()).toEqual({ error: 'There\'s no file in that upload. Send it in the field "file".' });

    const empty = await upload("empty.txt", "", "text/plain");
    expect(empty.status).toBe(400);
    expect(await empty.json()).toEqual({ error: '"empty.txt" is empty. Neither tool takes an empty file.' });

    const large = await upload("huge.bin", new Uint8Array(ATTACHMENT_SIZE_LIMIT + 1), "application/octet-stream");
    expect(large.status).toBe(413);
    expect(await large.json()).toEqual({ error: "That file is larger than 25 MB, the most this app takes. Make it smaller, or attach it in the tool itself." });
  });

  it("says when a file isn't here any more", async () => {
    const response = await app.request("/api/attachments/att_gone");
    expect(response.status).toBe(404);
  });
});

describe("attaching the file", () => {
  it("to an item in its tool goes at once, and the item's details list it", async () => {
    const { file } = uploadedSchema.parse(await (await upload("flow.png", new Uint8Array([1, 2, 3]))).json());
    const response = await json("POST", "/api/edits", { op: { kind: "add-attachment", itemId: "jira:SHOP-14", file } });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ result: { status: "applied" } });
    const detail = itemDetailSchema.parse(await (await app.request("/api/items/jira:SHOP-14")).json());
    expect(detail.attachments.map((one) => one.name)).toEqual(["carrier-api.pdf", "flow.png"]);
    // The tool has it now, so this app's copy went.
    expect((await app.request(`/api/attachments/${file.id}`)).status).toBe(404);
  });

  it("to a draft item waits in its create draft, which shows it until Apply creates the item", async () => {
    const made = await json("POST", "/api/drafts", { drafts: [{ op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Pay later" } } }] });
    const { drafts } = (await made.json()) as { drafts: { id: string; op: Record<string, unknown> }[] };
    const create = drafts[0]!;
    const { file } = uploadedSchema.parse(await (await upload("flow.png", new Uint8Array([1, 2, 3]))).json());
    expect((await json("PATCH", `/api/drafts/${create.id}`, { op: { ...create.op, attachments: [file] } })).status).toBe(200);

    const tempId = create.op.tempId as string;
    const draftItem = itemDetailSchema.parse(await (await app.request(`/api/items/${encodeURIComponent(tempId)}`)).json());
    expect(draftItem.drafts[0]?.op).toMatchObject({ kind: "create", attachments: [file] });
    // Nothing is in the tool yet; the file opens from here.
    expect(draftItem.attachments).toEqual([]);
    expect((await app.request(`/api/attachments/${file.id}`)).status).toBe(200);

    const applied = (await (await json("POST", "/api/drafts/apply", { draftIds: [create.id] })).json()) as { results: { status: string; itemId: string }[] };
    expect(applied.results[0]).toMatchObject({ status: "applied" });
    const created = itemDetailSchema.parse(await (await app.request(`/api/items/${encodeURIComponent(applied.results[0]!.itemId)}`)).json());
    expect(created.attachments.map((one) => one.name)).toEqual(["flow.png"]);
  });
});
