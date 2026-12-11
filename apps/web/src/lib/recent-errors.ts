/**
 * The errors this window met lately, for the bug report's technical details (PLAN.md section
 * 15, "Reporting a bug"): every request the api refused or didn't answer (the query client's
 * caches, main.tsx), and what the page itself threw and nobody caught. Only in memory, only the
 * last few, and only their words and when: the report shows them before anything leaves.
 */
import { errorMessage } from "./format";

export interface RecentError {
  /** When it happened last, as an ISO time. */
  at: string;
  message: string;
  /** How many times in a row it happened. */
  times: number;
}

/** How many are kept: the newest. */
const KEEP = 5;
/** Longer words are cut: one error shouldn't fill the report. */
const LONGEST = 300;

let kept: RecentError[] = [];

/** Notes an error. The same words again right after count up instead of taking another place. */
export function noteError(error: unknown, now: Date = new Date()): void {
  const words = errorMessage(error, String(error)).trim() || "An error with no words.";
  const message = words.length > LONGEST ? `${words.slice(0, LONGEST - 1)}…` : words;
  const at = now.toISOString();
  const last = kept.at(-1);
  if (last?.message === message) kept = [...kept.slice(0, -1), { at, message, times: last.times + 1 }];
  else kept = [...kept, { at, message, times: 1 }].slice(-KEEP);
}

/** The errors kept, oldest first. */
export const recentErrors = (): readonly RecentError[] => kept;

/** Forgets them all, for the tests. */
export function forgetErrors(): void {
  kept = [];
}

/** Notes what the page throws and nobody catches, from now on in this window. */
export function watchErrors(target: Window): void {
  target.addEventListener("error", (event) => noteError(event.error ?? event.message));
  target.addEventListener("unhandledrejection", (event) => noteError(event.reason));
}
