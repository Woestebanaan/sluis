/**
 * Attachments (PLAN.md section 15, "Attachments"): the files the sync read from the tools, and the
 * files I added here that wait to go to their tool.
 *
 * A file I add is stored here first (attachment_files), then a draft names it: a new item's create
 * draft, an add-attachment change to an item in its tool, or an image in a description. Applying that draft sends the file,
 * and the apply path deletes it here once the tool has it. Nothing here reaches a tool.
 */
import { descriptionImageIds, type AttachmentFile, type ItemAttachment } from "@planner/core";
import { and, asc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import type { Db } from "./client";
import { attachmentFiles, drafts, workItemAttachments } from "./schema";

/** The files attached to an item as the sync stored them, oldest first. */
export async function readItemAttachments(db: Db, itemId: string): Promise<ItemAttachment[]> {
  const rows = await db
    .select()
    .from(workItemAttachments)
    .where(eq(workItemAttachments.itemId, itemId))
    .orderBy(sql`${workItemAttachments.createdAt} ASC NULLS FIRST`, asc(workItemAttachments.name), asc(workItemAttachments.id));
  return rows.map(
    (row): ItemAttachment => ({
      id: row.id,
      itemId: row.itemId,
      name: row.name,
      ...(row.size !== null ? { size: row.size } : {}),
      ...(row.mimeType ? { mimeType: row.mimeType } : {}),
      url: row.url,
      ...(row.authorName ? { author: { name: row.authorName, ...(row.authorId ? { id: row.authorId } : {}) } } : {}),
      ...(row.createdAt ? { createdAt: row.createdAt.toISOString() } : {}),
    }),
  );
}

/** A file to keep here until a draft sends it. */
export interface NewAttachmentFile {
  id: string;
  name: string;
  contentType: string;
  content: Uint8Array;
  createdAt: Date;
}

/** Stores a file I added, and says how drafts name it. */
export async function storeAttachmentFile(db: Db, file: NewAttachmentFile): Promise<AttachmentFile> {
  await db.insert(attachmentFiles).values({ id: file.id, name: file.name, contentType: file.contentType, size: file.content.byteLength, content: file.content, createdAt: file.createdAt });
  return { id: file.id, name: file.name, size: file.content.byteLength, contentType: file.contentType };
}

/** A stored file with its bytes, or null when it's gone. */
export async function readAttachmentFile(db: Db, id: string): Promise<(AttachmentFile & { content: Uint8Array }) | null> {
  const [row] = await db.select().from(attachmentFiles).where(eq(attachmentFiles.id, id));
  return row ? { id: row.id, name: row.name, size: row.size, contentType: row.contentType, content: row.content } : null;
}

/** Which of these files are stored here, for checking the drafts that name them. */
export async function storedAttachmentFileIds(db: Db, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db.select({ id: attachmentFiles.id }).from(attachmentFiles).where(inArray(attachmentFiles.id, [...ids]));
  return new Set(rows.map((row) => row.id));
}

/** Deletes stored files, once their tool has them. */
export async function deleteAttachmentFiles(db: Db, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(attachmentFiles).where(inArray(attachmentFiles.id, [...ids]));
}

/** How long a file waits for a draft to name it, or after its draft went nowhere, before it's cleared away. */
export const ATTACHMENT_FILE_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Clears away stored files that no waiting draft names (open, failed or out of date, which can
 * still be edited and applied) and that are older than a day: a draft that was discarded, or a
 * file uploaded that never made it into a draft. Returns how many went.
 */
export async function pruneAttachmentFiles(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - ATTACHMENT_FILE_GRACE_MS);
  const named = await db
    .select({ op: drafts.op })
    .from(drafts)
    .where(
      and(
        inArray(drafts.state, ["open", "failed", "out_of_date"]),
        sql`(${drafts.op} ->> 'kind' = 'add-attachment' OR (${drafts.op} ->> 'kind' = 'create' AND ${drafts.op} -> 'attachments' IS NOT NULL) OR ${drafts.op} -> 'fields' ->> 'description' LIKE '%/api/attachments/%')`,
      ),
    );
  const keep = named.flatMap(({ op }) => [
    ...(op.kind === "add-attachment" ? [op.file.id] : op.kind === "create" ? (op.attachments ?? []).map((file) => file.id) : []),
    // Images in a description, until Apply sends them (core's description-images.ts).
    ...(op.kind === "create" || op.kind === "update" ? descriptionImageIds(op.fields.description) : []),
  ]);
  const removed = await db
    .delete(attachmentFiles)
    .where(and(lt(attachmentFiles.createdAt, cutoff), keep.length > 0 ? notInArray(attachmentFiles.id, keep) : undefined))
    .returning({ id: attachmentFiles.id });
  return removed.length;
}
