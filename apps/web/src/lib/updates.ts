/**
 * Updates, from the desktop app's shell (PLAN.md M27, step 9d; the shell's side is
 * apps/desktop/shell/src-tauri/src/updates.rs). Only in the app's own window: a browser has no
 * shell, and there useUpdates() is undefined, so nothing about updates shows.
 *
 * The page asks the shell with the `invoke` Tauri puts in its window (`__TAURI_INTERNALS__`, what
 * @tauri-apps/api's `invoke` calls), for four commands and no more, which the shell grants this
 * page alone (capabilities/default.json): the state, the mode, a look, and the restart. The shell
 * tells of each change with a `sluis:update` event on the window. What it sends is checked here,
 * as every answer from outside the page is.
 */
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { timeAgo } from "./format";

export const updateModeSchema = z.enum(["automatic", "start", "manual"]);
export type UpdateMode = z.infer<typeof updateModeSchema>;

const stateSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("off"), reason: z.string() }),
  z.object({ state: z.literal("idle") }),
  z.object({ state: z.literal("looking") }),
  z.object({ state: z.literal("upToDate") }),
  z.object({ state: z.literal("downloading"), version: z.string(), received: z.number(), total: z.number().nullable() }),
  z.object({ state: z.literal("ready"), version: z.string() }),
  z.object({ state: z.literal("available"), version: z.string() }),
  z.object({ state: z.literal("restarting"), version: z.string() }),
  z.object({ state: z.literal("failed"), reason: z.string(), offline: z.boolean() }),
]);

/** All the shell says: the version that runs, the mode, who installs, when a look last got an answer, and the state. */
const updateReportSchema = z
  .object({
    current: z.string(),
    mode: updateModeSchema,
    /** The app itself; the system's own updater (a `.deb` or `.rpm`); or nobody (state `off` says why). */
    installs: z.enum(["app", "system", "not"]),
    lastLook: z.number().nullable(),
  })
  .and(stateSchema);
export type UpdateReport = z.infer<typeof updateReportSchema>;

/** The mode's names and what each does, for Settings › Updates. */
export const UPDATE_MODES: Record<UpdateMode, { label: string; description: string }> = {
  automatic: {
    label: "Automatically",
    description: "sluis looks for a new version shortly after it starts and every 6 hours, and downloads it in the background.",
  },
  start: { label: "At start", description: "sluis looks for a new version shortly after it starts, and downloads it in the background. Not again until the next start." },
  manual: { label: "Only when I ask", description: "sluis asks nothing of the network until you press Check for updates, under About." },
};

/** Tauri's invoke, as the shell puts it in its window. */
type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The shell's invoke, or nothing in a browser. */
function shellInvoke(target: Window): Invoke | undefined {
  const internals = (target as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__;
  const invoke = internals?.invoke;
  return typeof invoke === "function" ? (command, args) => (invoke as Invoke).call(internals, command, args) : undefined;
}

export interface Updates {
  /** What the shell said last; nothing until it has. */
  report: UpdateReport | undefined;
  /** Check for updates. */
  look(): Promise<void>;
  /** Restart to update: sluis stops, and starts again as the new version. */
  restart(): Promise<void>;
  setMode(mode: UpdateMode): Promise<void>;
}

/** The shell's refusal, which comes as its own words, or whatever else went wrong. */
const refusal = (error: unknown): Error => new Error(typeof error === "string" ? error : error instanceof Error ? error.message : "The app didn't answer. Quit sluis and open it again.");

/**
 * The updates for one window: asks the shell the state once, and keeps what it says after. Made
 * once for the page (useUpdates); the tests make their own.
 */
export function createUpdates(target: Window): (Omit<Updates, "report"> & { subscribe(listener: () => void): () => void; current(): UpdateReport | undefined }) | undefined {
  const invoke = shellInvoke(target);
  if (!invoke) return undefined;
  let report: UpdateReport | undefined;
  const listeners = new Set<() => void>();
  const take = (value: unknown) => {
    const parsed = updateReportSchema.safeParse(value);
    if (!parsed.success) return;
    report = parsed.data;
    for (const listener of listeners) listener();
  };
  const ask = async (command: string, args?: Record<string, unknown>) => {
    try {
      take(await invoke(command, args));
    } catch (error) {
      throw refusal(error);
    }
  };
  target.addEventListener("sluis:update", (event) => take((event as CustomEvent<unknown>).detail));
  // Nothing to say if the first answer doesn't come: the parts that need it don't show.
  void ask("update_state").catch(() => undefined);
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current: () => report,
    look: () => ask("update_look"),
    restart: () => ask("update_restart"),
    setMode: (mode) => ask("update_mode", { mode }),
  };
}

let made: ReturnType<typeof createUpdates> | null = null;
const forThisWindow = () => (made === null ? (made = typeof window === "undefined" ? undefined : createUpdates(window)) : made);
const nothing = () => () => undefined;

/** Updates in the app's own window, or undefined in a browser, where nothing about them shows. */
export function useUpdates(): Updates | undefined {
  const updates = forThisWindow();
  const report = useSyncExternalStore(updates?.subscribe ?? nothing, () => updates?.current());
  return updates ? { report, look: updates.look, restart: updates.restart, setMode: updates.setMode } : undefined;
}

/** "45%", or how much came so far when the size isn't known. */
export function downloaded(received: number, total: number | null): string {
  if (total && total > 0) return `${Math.min(100, Math.floor((received / total) * 100))}%`;
  return `${(received / 1_000_000).toFixed(1)} MB so far`;
}

/** Whether a look can begin now: not while one is under way, and not once a version is on its way. */
export const canLook = (report: UpdateReport): boolean => ["idle", "upToDate", "available", "failed"].includes(report.state);

/** What About says, in a sentence or two. */
export function updateLine(report: UpdateReport, now: number): string {
  const looked = report.lastLook ? ` Looked ${timeAgo(new Date(report.lastLook).toISOString(), now)}.` : "";
  switch (report.state) {
    case "off":
      return report.reason;
    case "idle":
      return report.mode === "manual" ? "sluis looks for a new version when you press Check for updates." : "sluis looks for a new version shortly after it starts.";
    case "looking":
      return "Looking for a new version…";
    case "upToDate":
      return `sluis ${report.current} is the newest version.${looked}`;
    case "downloading":
      return `Downloading sluis ${report.version}: ${downloaded(report.received, report.total)}.`;
    case "ready":
      return `sluis ${report.version} is downloaded. Restart sluis to update: what's under way finishes first.`;
    case "available":
      return `sluis ${report.version} is out. Your system's own updater installs it (apt or dnf).${looked}`;
    case "restarting":
      return `Restarting as sluis ${report.version}…`;
    case "failed":
      return report.reason;
  }
}
