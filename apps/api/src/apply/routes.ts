/**
 * The public port's routes that change things (PLAN.md section 9; CLAUDE.md, hard rules 1 and
 * 2). They answer only the app's own window, like every route on that port: behind the key
 * made at each start in the desktop app (milestone 26), and behind the same-origin check.
 * The agent's internal port (milestone 6) gets none of these.
 */
import { applyRequestSchema, duplicateDecisionRequestSchema, editRequestSchema } from "@planner/core";
import type { Hono } from "hono";
import { jsonBody } from "../input";
import type { Applier } from "./applier";

export function registerApplyRoutes(app: Hono, applier: Applier): void {
  app.post("/api/edits", async (c) => {
    const body = await jsonBody(c, editRequestSchema, "edit");
    if ("response" in body) return body.response;
    return c.json({ result: await applier.edit(body.value) });
  });

  app.post("/api/drafts/apply", async (c) => {
    const body = await jsonBody(c, applyRequestSchema, "list of drafts");
    if ("response" in body) return body.response;
    return c.json({ results: await applier.apply(body.value) });
  });

  app.post("/api/drafts/:id/discard", async (c) => {
    const result = await applier.discard(c.req.param("id"));
    return result.ok ? c.json({ status: "discarded" }) : c.json({ error: result.error }, result.status);
  });

  // Nothing here reaches a tool: the decision and a link this app keeps are applied here, and
  // a pair in one tool gets the tool's own link as a draft that waits for Apply.
  app.post("/api/duplicates/:pairId/decision", async (c) => {
    const body = await jsonBody(c, duplicateDecisionRequestSchema, "decision");
    if ("response" in body) return body.response;
    const pairId = c.req.param("pairId");
    if (pairId.split("~").length !== 2) return c.json({ error: `"${pairId}" isn't a pair of items.` }, 400);
    return c.json(await applier.decide(pairId, body.value.decision));
  });

  app.post("/api/changes/:id/revert", async (c) => {
    const result = await applier.revert(c.req.param("id"));
    return result.ok ? c.json(result.value, 201) : c.json({ error: result.error }, result.status);
  });
}
