/** Reading request bodies: zod at every boundary (CLAUDE.md). */
import type { Context } from "hono";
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
