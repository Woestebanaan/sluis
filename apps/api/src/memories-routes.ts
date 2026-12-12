/**
 * The fields' memories on the public port (PLAN.md M30): what each field's agent does and keeps
 * in mind. GET /api/memories lists every field of a work item with its agent, a memory where
 * it has one; GET /api/memories/:field is one of them. PATCH /api/memories/:field defines a
 * memory or changes one: its task, on or off, whether it may ask first, and what it keeps in
 * mind as the whole list. DELETE /api/memories/:field takes away what's kept for the field: its
 * memory is gone, or, for the title and the description, back to how sluis came with it. The
 * list also says whether fields have their agents at all, which is a setting (under AI).
 *
 * What comes in here is me, in the app's own window, so a change is saved as mine. The rules
 * (sizes, nothing twice, no token) are core's field-agents.ts. A memory changes nothing in
 * Jira or Azure DevOps: it's only said to the chat model when that field's button is pressed.
 * Each change is announced to open pages (`memories.changed` on /api/events).
 *
 * The click a change of the chat agent's waits for is held here, as Apply is for a draft
 * (`remember`; core's memory-changes.ts). The agent proposes on the internal port
 * (internal.ts), where nothing saves one; the list above carries what wants looking at
 * (`fromAgent`), and GET /api/memories/changes/:id is one change, for the conversation it was
 * proposed in. POST /api/memories/changes/:id/save makes it to the memory, as the agent's;
 * POST …/drop leaves the memory as it is. POST /api/memories/changes/seen says I looked at
 * what the agent saved while I had asking switched off.
 */
import { DEFAULT_SETTINGS, fieldMemoryChangeSchema, fieldNameSchema, type FieldName, type PlannerEvent, type SettingsValues } from "@planner/core";
import {
  dropMemoryChange,
  listFieldAgents,
  listMemoryChangesToSee,
  markMemoryChangesSeen,
  notifyEvent,
  readFieldAgent,
  readMemoryChange,
  removeFieldMemory,
  safeErrorText,
  saveFieldMemory,
  saveMemoryChange,
  type Db,
} from "@planner/db";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { jsonBody } from "./input";

export interface MemoryRouteDeps {
  db: Db;
  /** The settings in use, for whether fields have their agents at all ("Field agents", under AI). The defaults without it. */
  values?: () => SettingsValues;
  now?: () => Date;
  /** Tells open pages, through Postgres to every api (the default). */
  announce?: (event: PlannerEvent) => Promise<void>;
}

/** The field a route names, or the answer that says which fields there are. */
function memoryFieldOf(c: Context): { field: FieldName } | { response: Response } {
  const parsed = fieldNameSchema.safeParse(c.req.param("field"));
  if (parsed.success) return { field: parsed.data };
  return { response: c.json({ error: `There's no field "${c.req.param("field")}" to have a memory. The fields are: ${fieldNameSchema.options.join(", ")}.` }, 404) };
}

export function registerMemoryRoutes(app: Hono, deps: MemoryRouteDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const notify = deps.announce ?? ((event: PlannerEvent) => notifyEvent(db, event));
  // A page that misses it catches up when its event stream comes back; the change itself stands.
  const announce = async () => {
    try {
      await notify({ type: "memories.changed" });
    } catch (error) {
      log.warn(`Couldn't tell open pages about a field's memory: ${safeErrorText(error)}`);
    }
  };

  const values = deps.values ?? (() => DEFAULT_SETTINGS);

  app.get("/api/memories", async (c) => c.json({ agentsOn: values()["ai.memories.enabled"], fields: await listFieldAgents(db), fromAgent: await listMemoryChangesToSee(db) }));

  const NO_CHANGE = "That change to a memory isn't kept anymore. Ask the agent again if you still want it.";

  app.get("/api/memories/changes/:id", async (c) => {
    const change = await readMemoryChange(db, c.req.param("id"));
    return change ? c.json(change) : c.json({ error: NO_CHANGE }, 404);
  });

  // My click: the memory becomes what the agent proposed, as it was shown. Refused in words when
  // the memory moved since, or when I dropped it before.
  app.post("/api/memories/changes/:id/save", async (c) => {
    const saved = await saveMemoryChange(db, c.req.param("id"), now());
    if (!saved) return c.json({ error: NO_CHANGE }, 404);
    if ("problem" in saved) return c.json({ error: saved.problem }, 409);
    await announce();
    return c.json(saved);
  });

  app.post("/api/memories/changes/:id/drop", async (c) => {
    const dropped = await dropMemoryChange(db, c.req.param("id"), now());
    if (!dropped) return c.json({ error: NO_CHANGE }, 404);
    await announce();
    return c.json(dropped);
  });

  // I looked at what the agent saved without asking: the menu's mark for those goes.
  app.post("/api/memories/changes/seen", async (c) => {
    const seen = await markMemoryChangesSeen(db, now());
    if (seen > 0) await announce();
    return c.json({ seen });
  });

  app.get("/api/memories/:field", async (c) => {
    const named = memoryFieldOf(c);
    if ("response" in named) return named.response;
    return c.json(await readFieldAgent(db, named.field));
  });

  app.patch("/api/memories/:field", async (c) => {
    const named = memoryFieldOf(c);
    if ("response" in named) return named.response;
    const body = await jsonBody(c, fieldMemoryChangeSchema, "change to a memory");
    if ("response" in body) return body.response;
    const saved = await saveFieldMemory(db, named.field, body.value, "me", now());
    if ("problem" in saved) return c.json({ error: saved.problem }, 409);
    await announce();
    return c.json(saved.agent);
  });

  app.delete("/api/memories/:field", async (c) => {
    const named = memoryFieldOf(c);
    if ("response" in named) return named.response;
    if (await removeFieldMemory(db, named.field)) await announce();
    return c.json(await readFieldAgent(db, named.field));
  });
}
