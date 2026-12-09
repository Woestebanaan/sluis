/**
 * The notifications that wait for the desktop app's shell (PLAN.md M27, step 8). The worker's
 * notify job adds each one here (apps/worker/src/notify.ts), with its words and where a click
 * goes. The shell asks GET /api/notifications with this run's key and waits there until one comes:
 * a long poll, so a notification shows within a moment, and nothing asks again and again while
 * none does (apps/desktop/shell/src-tauri/src/notifications.rs). They're numbered for the whole
 * process, so after a reset the next run carries on where the last left off.
 *
 * Kept in memory, and only the last few: sluis tells of what happens while it runs, and the shell
 * asks from the moment the backend answers. In a browser (pnpm dev) nothing asks, and the oldest
 * are dropped.
 */
import type { ShellNotification } from "@planner/core";
import type { Hono } from "hono";
import { z } from "zod";

/** How many wait for the shell at most: more than ever come at once. */
const KEPT = 20;
/** How long the shell's question waits for a notification before it's answered with none. Below the shell's own 40 s. */
const WAIT_MS = 25_000;

interface Waiting extends ShellNotification {
  seq: number;
}

/** What the shell gets: the ones after its number, and the number to ask after next. */
interface NotificationAnswer {
  notifications: Waiting[];
  next: number;
}

export interface Outbox {
  show(notification: ShellNotification): void;
  /** Those after `after`: at once if there are any, else when the next one comes, or none after `waitMs` or when `signal` ends. */
  after(after: number, options: { waitMs: number; signal?: AbortSignal | undefined }): Promise<NotificationAnswer>;
}

export function createOutbox(): Outbox {
  let last = 0;
  let kept: Waiting[] = [];
  const waiting = new Set<() => void>();
  const answer = (after: number): NotificationAnswer => {
    // A number beyond this process's (a shell that outlived its backend) gets all that's kept.
    const from = after > last ? 0 : after;
    const notifications = kept.filter((notification) => notification.seq > from);
    return { notifications, next: notifications.at(-1)?.seq ?? from };
  };
  return {
    show(notification) {
      last += 1;
      kept = [...kept, { ...notification, seq: last }].slice(-KEPT);
      for (const wake of [...waiting]) wake();
    },
    after(after, { waitMs, signal }) {
      const now = answer(after);
      if (now.notifications.length > 0 || signal?.aborted) return Promise.resolve(now);
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          waiting.delete(done);
          signal?.removeEventListener("abort", done);
          resolve(answer(after));
        };
        const timer = setTimeout(done, waitMs);
        waiting.add(done);
        signal?.addEventListener("abort", done, { once: true });
      });
    },
  };
}

const afterSchema = z.coerce.number().int().min(0).catch(0);

/**
 * GET /api/notifications?after=<n>, the desktop app's alone: behind this run's key like every
 * route, and a read, so a stop doesn't wait for it (writes.ts). A stop closes it with the port.
 */
export function notificationRoutes(app: Hono, outbox: Outbox, waitMs = WAIT_MS): void {
  app.get("/api/notifications", async (c) => c.json(await outbox.after(afterSchema.parse(c.req.query("after")), { waitMs, signal: c.req.raw.signal })));
}
