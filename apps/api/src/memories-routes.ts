/**
 * The memories on the public port (PLAN.md M30): the general knowledge, and what each field's
 * agent does and keeps in mind. GET /api/memories lists them: the general knowledge and whether
 * the setting has the agent read it, every field
 * of a work item with its agent (a memory where it has one), the agent's changes that want
 * looking at, and the file they're kept in. GET /api/memories/:field is one field's.
 * PATCH /api/memories/knowledge changes the general knowledge: the whole list. Whether it's read
 * is the setting General knowledge (under AI), not this.
 * PATCH /api/memories/:field defines a field's memory or changes one: its task, on or off,
 * whether it may ask first, and what it keeps in mind as the whole list.
 * DELETE /api/memories/:field takes away what's kept for the field: its memory is gone, or, for
 * the title and the description, back to how sluis came with it. The list also says whether
 * fields have their agents at all, which is a setting (under AI).
 *
 * They're kept in memories.jsonc in the data folder (packages/memories), which is mine to edit
 * too: POST /api/memories/open opens it in this computer's editor, made first when there's none
 * yet. A change made in the file is announced like one made here. While the file can't be read,
 * nothing here writes in it, and the answer says so.
 *
 * What comes in here is me, in the app's own window, so a change is saved as mine. The rules
 * (sizes, nothing twice, no token) are core's field-agents.ts and knowledge.ts. A memory
 * changes nothing in Jira or Azure DevOps: it's only said to the chat model. Each change is
 * announced to open pages (`memories.changed` on /api/events).
 *
 * The click a change of the chat agent's waits for is held here, as Apply is for a draft
 * (`remember`; core's memory-changes.ts). The agent proposes on the internal port
 * (internal.ts), where nothing saves one; the list above carries what wants looking at
 * (`fromAgent`), and GET /api/memories/changes/:id is one change, for the conversation it was
 * proposed in. POST /api/memories/changes/:id/save makes it to the memory, as the agent's;
 * POST …/drop leaves the memory as it is. POST /api/memories/changes/seen says I looked at
 * what the agent saved while I had asking switched off.
 */
import { AGENT_NAMES, agentNameSchema, DEFAULT_SETTINGS, fieldMemoryChangeSchema, KNOWLEDGE, knowledgeChangeSchema, type AgentName, type MemoriesView, type PlannerEvent, type SettingsValues } from "@planner/core";
import { dropMemoryChange, listMemoryChangesToSee, markMemoryChangesSeen, notifyEvent, readMemoryChange, safeErrorText, saveMemoryChange, type Db } from "@planner/db";
import { listFieldAgents, MemoriesFileError, readFieldAgent, readKnowledge, removeFieldMemory, saveFieldMemory, saveKnowledge, type MemoriesStore } from "@planner/memories";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { jsonBody } from "./input";

export interface MemoryRouteDeps {
  db: Db;
  /** memories.jsonc in the data folder, or memories kept in memory for a test. */
  memories: MemoriesStore;
  /** Opens a file in whatever this computer opens it with: the desktop app's (open-file.ts). Without it, the page shows where the file is. */
  open?: (file: string) => Promise<void>;
  /** The settings in use, for whether fields have their agents at all ("Field agents", under AI). The defaults without it. */
  values?: () => SettingsValues;
  now?: () => Date;
  /** Tells open pages, through Postgres to every api (the default). */
  announce?: (event: PlannerEvent) => Promise<void>;
}

/** The field a route names, a work item's or one of the New item dialog's, or the answer that says which fields there are. */
function memoryFieldOf(c: Context): { field: AgentName } | { response: Response } {
  const parsed = agentNameSchema.safeParse(c.req.param("field"));
  if (parsed.success) return { field: parsed.data };
  return { response: c.json({ error: `There's no field "${c.req.param("field")}" to have a memory. The fields are: ${AGENT_NAMES.join(", ")}.` }, 404) };
}

export function registerMemoryRoutes(app: Hono, deps: MemoryRouteDeps): void {
  const { db, memories } = deps;
  const now = deps.now ?? (() => new Date());
  const notify = deps.announce ?? ((event: PlannerEvent) => notifyEvent(db, event));
  // A page that misses it catches up when its event stream comes back; the change itself stands.
  const announce = async () => {
    try {
      await notify({ type: "memories.changed" });
    } catch (error) {
      log.warn(`Couldn't tell open pages about a memory: ${safeErrorText(error)}`);
    }
  };
  // Whatever changed the file: a route here (told once more, which a page takes in its stride), or my editor.
  memories.onChange(() => void announce());

  const values = deps.values ?? (() => DEFAULT_SETTINGS);

  /** A change the file wouldn't take (it can't be read, or that memory has a mistake in it) is answered in its words; nothing was written. */
  const kept = async (c: Context, work: () => Promise<Response>): Promise<Response> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MemoriesFileError) return c.json({ error: error.message }, 409);
      throw error;
    }
  };

  app.get("/api/memories", async (c) => {
    const view: MemoriesView = {
      agentsOn: values()["ai.memories.enabled"],
      knowledgeOn: values()["ai.memories.knowledge"],
      knowledge: await readKnowledge(memories),
      fields: await listFieldAgents(memories),
      fromAgent: await listMemoryChangesToSee(db),
      file: { path: memories.file, canOpen: deps.open !== undefined, problems: memories.state().problems },
    };
    return c.json(view);
  });

  // Open memories.jsonc (the command menu's, and the page's): the file itself, in this
  // computer's editor, made first when there's none yet. Which file is the store's to say;
  // nothing in the request names one.
  app.post("/api/memories/open", async (c) => {
    if (!deps.open) return c.json({ error: `This sluis can't open a file for you. memories.jsonc is at ${memories.file}.` }, 404);
    try {
      await memories.create();
      await deps.open(memories.file);
    } catch (error) {
      return c.json({ error: `memories.jsonc couldn't be opened: ${safeErrorText(error)} It's at ${memories.file}.` }, 500);
    }
    return c.json({ file: memories.file });
  });

  const NO_CHANGE = "That change to a memory isn't kept anymore. Ask the agent again if you still want it.";

  app.get("/api/memories/changes/:id", async (c) => {
    const change = await readMemoryChange(db, c.req.param("id"));
    return change ? c.json(change) : c.json({ error: NO_CHANGE }, 404);
  });

  // My click: the memory becomes what the agent proposed, as it was shown. Refused in words when
  // the memory moved since, or when I dropped it before.
  app.post("/api/memories/changes/:id/save", (c) =>
    kept(c, async () => {
      const saved = await saveMemoryChange(db, memories, c.req.param("id"), now());
      if (!saved) return c.json({ error: NO_CHANGE }, 404);
      if ("problem" in saved) return c.json({ error: saved.problem }, 409);
      await announce();
      return c.json(saved);
    }),
  );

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

  // What the agent knows. Before the routes that take a field's name: "knowledge" is none.
  app.get(`/api/memories/${KNOWLEDGE}`, async (c) => c.json(await readKnowledge(memories)));

  app.patch(`/api/memories/${KNOWLEDGE}`, (c) =>
    kept(c, async () => {
      const body = await jsonBody(c, knowledgeChangeSchema, "change to the general knowledge");
      if ("response" in body) return body.response;
      const saved = await saveKnowledge(memories, body.value, "me", now());
      if ("problem" in saved) return c.json({ error: saved.problem }, 409);
      await announce();
      return c.json(saved.knowledge);
    }),
  );

  app.get("/api/memories/:field", async (c) => {
    const named = memoryFieldOf(c);
    if ("response" in named) return named.response;
    return c.json(await readFieldAgent(memories, named.field));
  });

  app.patch("/api/memories/:field", (c) =>
    kept(c, async () => {
      const named = memoryFieldOf(c);
      if ("response" in named) return named.response;
      const body = await jsonBody(c, fieldMemoryChangeSchema, "change to a memory");
      if ("response" in body) return body.response;
      const saved = await saveFieldMemory(memories, named.field, body.value, "me", now());
      if ("problem" in saved) return c.json({ error: saved.problem }, 409);
      await announce();
      return c.json(saved.agent);
    }),
  );

  app.delete("/api/memories/:field", (c) =>
    kept(c, async () => {
      const named = memoryFieldOf(c);
      if ("response" in named) return named.response;
      if (await removeFieldMemory(memories, named.field)) await announce();
      return c.json(await readFieldAgent(memories, named.field));
    }),
  );
}
