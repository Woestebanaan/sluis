/**
 * Settings, Notifications (PLAN.md M27, step 8): GET and PUT /api/settings/notifications say and
 * save which kinds show and whether a comment's first words do, once for the app; POST
 * /api/settings/notifications/test queues a test through the worker's notify job, the way every
 * notification goes, so it shows only if the whole way works. The desktop app's shell shows them
 * (apps/desktop/src/notifications.ts). The internal port has none of these: the agent can't
 * choose what I hear about.
 */
import { notificationSettingsSchema } from "@planner/core";
import { readNotificationSettings, saveNotificationSettings, type Db } from "@planner/db";
import type { Hono } from "hono";
import { jsonBody } from "./input";
import { SyncUnavailableError, type NotificationQueue } from "./jobs";

export interface NotificationRouteDeps {
  db: Db;
  /** The worker's notify queue. Without it the settings still save, and there's no test. */
  notifications?: NotificationQueue | undefined;
  now?: () => Date;
}

const NO_QUEUE = "This api isn't connected to the worker's job queue, so it can't send a test. Check that the worker runs, then try again.";

export function registerNotificationRoutes(app: Hono, deps: NotificationRouteDeps): void {
  const now = deps.now ?? (() => new Date());

  app.get("/api/settings/notifications", async (c) => c.json(await readNotificationSettings(deps.db)));

  app.put("/api/settings/notifications", async (c) => {
    const body = await jsonBody(c, notificationSettingsSchema, "notification setting");
    if ("response" in body) return body.response;
    await saveNotificationSettings(deps.db, body.value, now());
    return c.json(body.value);
  });

  app.post("/api/settings/notifications/test", async (c) => {
    if (!deps.notifications) return c.json({ error: NO_QUEUE }, 503);
    try {
      return c.json({ status: await deps.notifications.queueNotification({ kind: "test" }) }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });
}
