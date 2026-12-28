/**
 * Page cursors: where the next page of a view starts, as text the web app hands back unread.
 * The board, the list, the graph and Activity each have their own shape; this is the wrapping.
 */
import { Buffer } from "node:buffer";
import type { z } from "zod";

/**
 * A request that was valid when the page made it and doesn't fit any more: a cursor from before
 * the view changed, a lane or column that's gone. The route answers 400 with the message.
 */
export class StaleRequestError extends Error {}

export const encodeCursor = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Null when the text isn't a cursor of this shape. */
export function decodeCursor<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(Buffer.from(text, "base64url").toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The cursor a page's `after` holds. Throws what `stale` makes when this api didn't make it: the view's own error, which says how to load the view again. */
export function readCursor<T>(schema: z.ZodType<T>, text: string, stale: () => StaleRequestError): T {
  const cursor = decodeCursor(schema, text);
  if (cursor === null) throw stale();
  return cursor;
}
