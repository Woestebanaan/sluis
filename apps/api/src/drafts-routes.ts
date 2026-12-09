/**
 * The drafts' routes on the public port (PLAN.md section 9): list, make by hand, edit and
 * read one, and an item's fields edited in its details, which go into its drafts. None of them change Jira or Azure DevOps; applying and discarding are in
 * apply/routes.ts. They change only this app's
 * drafts, so they sit behind the same checks as everything here.
 */
import { createDraftsRequestSchema, draftListParamsSchema, draftProblemText, editDraftRequestSchema, fieldEditRequestSchema } from "@planner/core";
import { draftEntries, editDraft, editItemFields, listDrafts, notifyEvent, readDrafts, safeErrorText, saveDrafts, type Clock, type Db } from "@planner/db";
import { log as defaultLog } from "@planner/telemetry";
import type { Hono } from "hono";
import { newId } from "./ids";
import { jsonBody, problemsOf } from "./input";

export interface DraftRouteDeps {
  db: Db;
  clock?: Clock;
  log?: (message: string) => void;
}

export function registerDraftRoutes(app: Hono, deps: DraftRouteDeps): void {
  const { db } = deps;
  const clock: Clock = deps.clock ?? { now: () => new Date(), newId: (prefix) => newId(prefix) };
  const log = deps.log ?? ((message: string) => defaultLog.info(message));

  const announce = async () => {
    try {
      await notifyEvent(db, { type: "drafts.changed" });
    } catch (error) {
      log(`Couldn't announce a change to open pages: ${safeErrorText(error)}`);
    }
  };

  app.get("/api/drafts", async (c) => {
    const params = draftListParamsSchema.safeParse(c.req.query());
    if (!params.success) return c.json({ error: `That drafts request isn't valid. ${problemsOf(params.error)}` }, 400);
    const { state, author, batch } = params.data;
    return c.json(
      await listDrafts(db, {
        ...(state ? { states: state } : {}),
        ...(author ? { author } : {}),
        ...(batch ? { batchId: batch } : {}),
      }),
    );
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

  // One draft, for a link to it.
  app.get("/api/drafts/:id", async (c) => {
    const [draft] = await readDrafts(db, [c.req.param("id")]);
    if (!draft) return c.json({ error: `There's no draft ${c.req.param("id")}.` }, 404);
    const { entries } = await draftEntries(db, [draft]);
    return c.json({ draft: entries[0] });
  });
}
