/**
 * Notifications (PLAN.md milestone 16), in the worker: what a sync finds to tell me about, the
 * sync kind (reads that keep failing, tokens that run out), and the `notify` queue they go into.
 * The queue's job (showNotification, PLAN.md M27 step 8) leaves out the kinds Settings,
 * Notifications turned off, puts the words together and hands them to the desktop app, whose
 * shell shows them as the system's own notifications. A notification
 * only reads and points into the app: no buttons, no token (CLAUDE.md, hard rule 1).
 */
import { DAY_MS, notificationOf, notificationSettingsOf, notificationWanted, notifyJobSchema, SYNC_FAILURES_TO_NOTIFY, tokenWarnings, type NotifyJob, type SettingsValues, type ShellNotification, type TokenExpiry } from "@planner/core";
import { z } from "zod";
import type { SyncSummary } from "./jobs";

/** What the notify queue carries. */
export const notifyRunSchema = z.object({ job: notifyJobSchema });

/** Where a notification goes to be shown: the desktop app's, for its shell (apps/desktop/src/notifications.ts). */
export interface NotificationShower {
  show(notification: ShellNotification): void;
}

/**
 * The notify job: one notification, shown if Settings wants its kind. Says what it did, for the
 * job's run on the settings page: its kind, never its words.
 */
export function showNotification(deps: { settings: SettingsValues; shower: NotificationShower }, job: NotifyJob): string {
  const what = job.kind === "sync" ? `sync (${job.reason})` : job.kind;
  const settings = notificationSettingsOf(deps.settings);
  if (!notificationWanted(job, settings)) return `Found one (${what}), a kind that's off in Settings, Notifications.`;
  const { title, body, open } = notificationOf(job, { commentPreview: settings.commentPreview });
  deps.shower.show({ title, body, open });
  return `Showed one (${what}).`;
}

// ---------------------------------------------------------------------------
// Where the sync kind comes from
// ---------------------------------------------------------------------------

/** The notify job's options for the sync kind: one per key a day (pg-boss throttling, by UTC day). */
export const ONCE_A_DAY = { singletonSeconds: DAY_MS / 1000 } as const;

/**
 * Counts each project's reads that failed in a row, polls and full syncs alike. From the third,
 * each read that fails asks for a notification; ONCE_A_DAY keeps it to one a day. A read that
 * works starts the count again. Counted in memory: a restarted worker counts from zero.
 */
export class SyncTrouble {
  private readonly failures = new Map<string, number>();

  after(summary: Pick<SyncSummary, "projects">): { key: string; job: NotifyJob }[] {
    const ask: { key: string; job: NotifyJob }[] = [];
    for (const project of summary.projects) {
      if (project.busy) continue;
      // By connection: two of one tool can each have a project of this key (PLAN.md M40).
      const key = `sync:${project.connection}/${project.project}`;
      if (!project.error) {
        this.failures.delete(key);
        continue;
      }
      const polls = (this.failures.get(key) ?? 0) + 1;
      this.failures.set(key, polls);
      if (polls >= SYNC_FAILURES_TO_NOTIFY) ask.push({ key, job: { kind: "sync", reason: "failing", tool: project.source, connection: project.connection, project: project.project, polls } });
    }
    return ask;
  }
}

/** notify.daily: tokens of the connections this worker reads that run out within a week, each connection's its own (PLAN.md M40). */
export function dailyCheck(deps: { tokens: readonly TokenExpiry[]; connections: readonly string[]; now?: () => Date }): { key: string; job: NotifyJob }[] {
  const now = (deps.now ?? (() => new Date()))();
  const tokens = deps.tokens.filter((token) => deps.connections.includes(token.connection));
  return tokenWarnings(tokens, now).map((job) => ({ key: job.kind === "sync" && job.reason === "token" ? `token:${job.connection ?? job.tool}/${job.token}` : job.kind, job }));
}
