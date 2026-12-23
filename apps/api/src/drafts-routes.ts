/**
 * The drafts' routes on the public port (PLAN.md section 9): list, make by hand and edit one,
 * and an item's fields edited in its details, which go into its drafts. None of them change Jira
 * or Azure DevOps; applying and discarding are in apply/routes.ts. They change only this app's
 * drafts, so they sit behind the same checks as everything here.
 */
import { createDraftsRequestSchema, draftListParamsSchema, draftProblemText, editDraftRequestSchema, fieldEditRequestSchema } from "@planner/core";
import { draftEntries, editDraft, editItemFields, listDrafts, notifyEvent, safeErrorText, saveDrafts, type Clock, type Db } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Hono } from "hono";
import { newId } from "./ids";
import { jsonBody, problemsOf } from "./input";

export function registerDraftRoutes(app: Hono, { db }: { db: Db }): void {
  const clock: Clock = { now: () => new Date(), newId };

  const announce = async () => {
    try {
      await notifyEvent(db, { type: "drafts.changed" });
    } catch (error) {
      log.info(`Couldn't announce a change to open pages: ${safeErrorText(error)}`);
    }
  };

  app.get("/api/drafts", async (c) => {
    const params = draftListParamsSchema.safeParse(c.req.query());
    if (!params.success) return c.json({ error: `That drafts request isn't valid. ${problemsOf(params.error)}` }, 400);
    const { state } = params.data;
    return c.json(await listDrafts(db, state ? { states: state } : {}));
  });

  app.post("/api/drafts", async (c) => {
    const body = await jsonBody(c, createDraftsRequestSchema, "list of drafts");
    if ("response" in body) return body.response;
    const saved = await saveDrafts(db, { author: "me", drafts: body.value.drafts, summary: body.value.summary }, clock);
    if (!saved.ok) return c.json({ error: draftProblemText(saved.problems, body.value.drafts.length), problems: saved.problems }, 400);
    await announce();
    const { entries } = await draftEntries(db, saved.drafts);
    return c.json({ batchId: saved.batchId, drafts: entries }, 201);
  });

  app.patch("/api/drafts/:id", async (c) => {
    const body = await jsonBody(c, editDraftRequestSchema, "draft change");
    if ("response" in body) return body.response;
    const edited = await editDraft(db, c.req.param("id"), body.value);
    if (!edited.ok) return c.json({ error: edited.error }, edited.status);
    await announce();
    const { entries } = await draftEntries(db, [edited.value]);
    return c.json({ draft: entries[0] });
  });

  // An edit in an item's details, draft first: into the drafts that wait for it (PLAN.md, M14).
  app.post("/api/items/:id/draft", async (c) => {
    const body = await jsonBody(c, fieldEditRequestSchema, "edit of the item's fields");
    if ("response" in body) return body.response;
    const edited = await editItemFields(db, c.req.param("id"), body.value, clock);
    if (!edited.ok) return c.json({ error: edited.error }, edited.status);
    await announce();
    const { entries } = await draftEntries(db, edited.value.drafts);
    return c.json({ drafts: entries, discarded: edited.value.discarded });
  });
}
