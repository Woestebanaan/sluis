/**
 * Files I add to an item (PLAN.md section 15, "Attachments"), on the public port. A file is stored
 * here first; a draft then names it, and applying that draft sends it to the tool (apply/). These
 * routes change only this app's own files, never a tool, so they sit behind the same checks as
 * the drafts' routes.
 *
 * - POST /api/attachments takes one file as a multipart form (field "file") and says how drafts name it.
 * - GET /api/attachments/:id gives a stored file back, for its link in the details. A file someone
 *   could have written to run as a page here (HTML, SVG and the like) downloads instead, and none
 *   runs scripts: the response is sandboxed.
 */
import { ATTACHMENT_SIZE_LIMIT, type AttachmentFile } from "@planner/core";
import { pruneAttachmentFiles, readAttachmentFile, safeErrorText, storeAttachmentFile, type Db } from "@planner/db";
import { log as defaultLog } from "@planner/telemetry";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { newId as defaultNewId } from "./ids";

export interface AttachmentRouteDeps {
  db: Db;
  now?: () => Date;
  newId?: (prefix: string) => string;
  log?: (message: string) => void;
}

const MEGABYTES = Math.round(ATTACHMENT_SIZE_LIMIT / (1024 * 1024));
const TOO_LARGE = `That file is larger than ${MEGABYTES} MB, the most this app takes. Make it smaller, or attach it in the tool itself.`;
/** Room for the form around the file. */
const FORM_OVERHEAD = 64 * 1024;

/** Types a browser shows without running anything. Everything else downloads. */
const SHOWN_INLINE = /^(image\/(png|jpeg|gif|webp|avif|bmp)|application\/pdf|text\/plain|video\/(mp4|webm|ogg)|audio\/[\w.+-]+)$/i;

/** A file's name as the browser sent it, without a folder some browsers put before it. */
function nameOf(raw: string): string {
  const name = raw.split(/[\\/]/).at(-1)?.trim() ?? "";
  // No control characters: the name goes into a header when the file is given back.
  return Array.from(name)
    .filter((char) => char.charCodeAt(0) >= 0x20 && char.charCodeAt(0) !== 0x7f)
    .join("")
    .slice(0, 255);
}

/** A plain media type, or the generic one. */
function typeOf(raw: string): string {
  const type = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  return /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "application/octet-stream";
}

export function registerAttachmentRoutes(app: Hono, deps: AttachmentRouteDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? ((prefix: string) => defaultNewId(prefix, now()));
  const log = deps.log ?? ((message: string) => defaultLog.info(message));

  app.post("/api/attachments", bodyLimit({ maxSize: ATTACHMENT_SIZE_LIMIT + FORM_OVERHEAD, onError: (c) => c.json({ error: TOO_LARGE }, 413) }), async (c) => {
    let body: Record<string, unknown>;
    try {
      body = await c.req.parseBody();
    } catch {
      return c.json({ error: "That upload isn't a form with a file in it. Send the file as multipart/form-data, in the field \"file\"." }, 400);
    }
    const file = body.file;
    if (!(file instanceof File)) return c.json({ error: 'There\'s no file in that upload. Send it in the field "file".' }, 400);
    if (file.size > ATTACHMENT_SIZE_LIMIT) return c.json({ error: TOO_LARGE }, 413);
    if (file.size === 0) return c.json({ error: `"${file.name}" is empty. Neither tool takes an empty file.` }, 400);
    const name = nameOf(file.name);
    if (!name) return c.json({ error: "That file has no name. Give it one, then add it again." }, 400);

    const stored: AttachmentFile = await storeAttachmentFile(db, {
      id: newId("att"),
      name,
      contentType: typeOf(file.type),
      content: new Uint8Array(await file.arrayBuffer()),
      createdAt: now(),
    });
    // Files nothing waits for any more go a day after they were added. Never fails an upload.
    await pruneAttachmentFiles(db, now()).catch((error: unknown) => log(`Couldn't clear away files nothing waits for: ${safeErrorText(error)}`));
    return c.json({ file: stored }, 201);
  });

  app.get("/api/attachments/:id", async (c) => {
    const file = await readAttachmentFile(db, c.req.param("id"));
    if (!file) {
      return c.json({ error: "That file isn't stored here any more. Once a file is in its tool, open it from the item there; a file no draft waits for goes after a day." }, 404);
    }
    const inline = SHOWN_INLINE.test(file.contentType);
    const encoded = encodeURIComponent(file.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    const ascii = file.name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return c.body(file.content.slice(), 200, {
      "content-type": inline ? file.contentType : "application/octet-stream",
      "content-length": String(file.content.byteLength),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`,
      "x-content-type-options": "nosniff",
      // Whatever the file holds, it runs nothing here.
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
      // A file never changes under its id.
      "cache-control": "private, max-age=86400, immutable",
    });
  });
}
