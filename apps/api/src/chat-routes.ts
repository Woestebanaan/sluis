/**
 * The chat panel's stored conversations on the public port (PLAN.md section 9). They
 * hold what I asked and what the agent answered; nothing here reaches Jira, Azure
 * DevOps or the agent. The agent never calls these: its own port has no route to them.
 *
 * Each save and delete is announced to open pages (`chats.changed` on /api/events), so every
 * window keeps showing the same conversation.
 */
import { CHAT_LIMITS, chatIdSchema, saveChatRequestSchema, type PlannerEvent } from "@planner/core";
import { deleteAllChats, deleteChat, listChats, notifyEvent, readChat, safeErrorText, saveChat, type Db } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { jsonBody, problemsOf } from "./input";

export interface ChatRouteDeps {
  db: Db;
  now?: () => Date;
  /** Tells open pages, through Postgres to every api (the default). */
  announce?: (event: PlannerEvent) => Promise<void>;
}

const TOO_LONG = `This conversation is too long to save (over ${CHAT_LIMITS.bytes / 1_000_000} MB). Start a new one; this one stays on screen until you do.`;

export function registerChatRoutes(app: Hono, deps: ChatRouteDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  const notify = deps.announce ?? ((event: PlannerEvent) => notifyEvent(db, event));
  // A page that misses it catches up when its event stream comes back; the change itself stands.
  const announce = async (id?: string) => {
    try {
      await notify({ type: "chats.changed", ...(id ? { id } : {}) });
    } catch (error) {
      log.warn(`Couldn't tell open pages about a conversation: ${safeErrorText(error)}`);
    }
  };

  const idOf = (raw: string) => {
    const parsed = chatIdSchema.safeParse(raw);
    return parsed.success ? { id: parsed.data } : { problem: `That conversation id isn't valid. ${problemsOf(parsed.error)}` };
  };

  app.get("/api/chats", async (c) => c.json({ chats: await listChats(db) }));

  // Every one, not only the latest the list shows.
  app.delete("/api/chats", async (c) => {
    const deleted = await deleteAllChats(db);
    await announce();
    return c.json({ deleted });
  });

  app.get("/api/chats/:id", async (c) => {
    const id = idOf(c.req.param("id"));
    if ("problem" in id) return c.json({ error: id.problem }, 400);
    const chat = await readChat(db, id.id);
    if (!chat) return c.json({ error: "That conversation isn't stored. It may have been deleted; start a new one." }, 404);
    return c.json(chat);
  });

  app.put(
    "/api/chats/:id",
    bodyLimit({ maxSize: CHAT_LIMITS.bytes, onError: (c) => c.json({ error: TOO_LONG }, 413) }),
    async (c) => {
      const id = idOf(c.req.param("id"));
      if ("problem" in id) return c.json({ error: id.problem }, 400);
      const body = await jsonBody(c, saveChatRequestSchema, "conversation");
      if ("response" in body) return body.response;
      const saved = await saveChat(db, id.id, body.value, now());
      await announce(id.id);
      return c.json(saved);
    },
  );

  app.delete("/api/chats/:id", async (c) => {
    const id = idOf(c.req.param("id"));
    if ("problem" in id) return c.json({ error: id.problem }, 400);
    if (!(await deleteChat(db, id.id))) return c.json({ error: "That conversation isn't stored, so there's nothing to delete." }, 404);
    await announce(id.id);
    return c.body(null, 204);
  });
}
