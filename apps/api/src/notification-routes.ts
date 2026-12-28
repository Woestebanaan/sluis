/**
 * Settings, Notifications (PLAN.md M27, step 8): POST /api/settings/notifications/test queues a
 * test through the worker's notify job, the way every notification goes, so it shows only if the
 * whole way works. The desktop app's shell shows them (apps/desktop/src/notifications.ts). Which
 * kinds show are settings like any other (PATCH /api/settings, milestone 28). The internal port
 * has no such route: the agent can't choose what I hear about.
 */
import type { Hono } from "hono";
import type { NotificationQueue } from "./jobs";

export interface NotificationRouteDeps {
  /** The notify queue. */
  notifications: NotificationQueue;
}

export function registerNotificationRoutes(app: Hono, deps: NotificationRouteDeps): void {
  app.post("/api/settings/notifications/test", async (c) => c.json({ status: await deps.notifications.queueNotification({ kind: "test" }) }, 202));
}
