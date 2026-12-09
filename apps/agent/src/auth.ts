/**
 * Who the agent answers (PLAN.md section 14): only the app that started it, which sends the
 * internal token with every request. In the desktop app that's its one process, passing the
 * window's chat on (apps/desktop/src/web.ts); in development and Playwright, Vite's proxy. The
 * token only reads and drafts, the same as the agent's tools.
 */
import { timingSafeEqual } from "node:crypto";
import { AGENT_TOKEN_HEADER } from "@planner/core";
import type { MiddlewareHandler } from "hono";

export const NOT_MY_APP = "This agent only answers the app that started it. Use the chat in sluis itself.";

const sameToken = (got: string | undefined, want: string) => {
  const a = Buffer.from(got ?? "");
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function requireAppToken(token: string): MiddlewareHandler {
  return async (c, next) => (sameToken(c.req.header(AGENT_TOKEN_HEADER), token) ? next() : c.json({ error: NOT_MY_APP }, 401));
}
