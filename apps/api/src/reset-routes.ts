/**
 * Reset on the settings page (PLAN.md milestone 26, "Reset", and M37): GET /api/reset says which run of
 * sluis is answering, and POST /api/reset asks for chosen parts or a factory reset (core's
 * reset.ts). Only the desktop app has these routes: it hands createPublicApp what does a reset,
 * which ends this run and starts another after clearing what was picked
 * (apps/desktop/src/desktop.ts). Playwright's api has none, so its page offers no Reset.
 *
 * Behind the same checks as every public route: in the desktop app, only its own window, which
 * carries this run's key. Nothing here changes Jira or Azure DevOps.
 */
import { resetRequestSchema, type ResetRequest, type ResetStatus } from "@planner/core";
import { log } from "@planner/telemetry";
import type { Hono } from "hono";

export interface ResetControl {
  /** This run of sluis. A reset ends it, and the page waits until another one answers. */
  run: string;
  /** Ends this run once the answer has gone, and starts another with the request done first. False while one is under way already. */
  request(request: ResetRequest): boolean;
}

export function registerResetRoutes(app: Hono, reset: ResetControl | undefined): void {
  if (!reset) return;

  app.get("/api/reset", (c) => c.json({ run: reset.run } satisfies ResetStatus));

  app.post("/api/reset", async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const parsed = resetRequestSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "That isn't a reset this app knows. Pick what to reset on the settings page." }, 400);
    if (!reset.request(parsed.data)) return c.json({ error: "A reset is already under way. Wait for sluis to start again, then reload the page." }, 409);
    log.info(parsed.data.kind === "factory" ? "A factory reset was asked for: sluis starts again with its data folder made new." : `A reset was asked for (${parsed.data.parts.join(", ")}): sluis starts again without them.`);
    return c.json({ run: reset.run } satisfies ResetStatus, 202);
  });
}
