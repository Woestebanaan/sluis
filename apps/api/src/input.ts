/**
 * Reading what a request sends, and two answers several routes give alike: zod at every boundary
 * (CLAUDE.md, Conventions; PLAN.md section 9).
 */
import { safeErrorText } from "@planner/db";
import type { Context, Hono } from "hono";
import type { z } from "zod";

export const problemsOf = (error: z.ZodError) =>
  error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "request"}: ${issue.message}`)
    .join("; ");

/** Reads and validates a JSON body. Returns either the value or the response to send. */
export async function jsonBody<T extends z.ZodType>(c: Context, schema: T, what: string): Promise<{ value: z.output<T> } | { response: Response }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { response: c.json({ error: `That ${what} isn't valid JSON.` }, 400) };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { response: c.json({ error: `That ${what} isn't valid. ${problemsOf(parsed.error)}` }, 400) };
  return { value: parsed.data };
}

/** The field a route names by `:field`, one of `names`, or the answer that says which fields there are. */
export function fieldOf<T extends string>(c: Context, names: z.ZodType<T> & { options: readonly T[] }): { field: T } | { response: Response } {
  const parsed = names.safeParse(c.req.param("field"));
  if (parsed.success) return { field: parsed.data };
  return { response: c.json({ error: `There's no field "${c.req.param("field")}" to have a memory. The fields are: ${names.options.join(", ")}.` }, 404) };
}

/**
 * POST `path` opens a file of the data folder that's mine to edit (`name`) in this computer's
 * editor, made first when there's none yet. Which file is its store's to say; nothing in the
 * request names one. Without `open` (the desktop app's open-file.ts) the answer says where it is.
 */
export function registerOpenFile(app: Hono, path: string, name: string, store: { readonly file: string; create(): Promise<unknown> }, open: ((file: string) => Promise<void>) | undefined): void {
  app.post(path, async (c) => {
    if (!open) return c.json({ error: `This sluis can't open a file for you. ${name} is at ${store.file}.` }, 404);
    try {
      await store.create();
      await open(store.file);
    } catch (error) {
      return c.json({ error: `${name} couldn't be opened: ${safeErrorText(error)} It's at ${store.file}.` }, 500);
    }
    return c.json({ file: store.file });
  });
}
