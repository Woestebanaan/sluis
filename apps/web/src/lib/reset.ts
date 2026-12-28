/**
 * Reset, in Settings › About, on the page's side (PLAN.md milestone 26, "Reset"; components/reset-settings.tsx):
 * this window's own choices, which only the page can forget, and the wait while sluis starts
 * again after a reset, which ends when another run answers GET /api/reset.
 */

/** Every key this page keeps starts with it (remembered.ts and the rest). */
const PREFIX = "planner.";
/** The menu's open or closed, as shadcn's sidebar keeps it (components/ui/sidebar.tsx). */
const SIDEBAR_COOKIE = "sidebar_state";

/**
 * Forgets what this window remembers by itself: the filters used last, each view's tools, panel
 * widths, the chat panel and the rest. The cookie that carries the app's key isn't a script's to touch,
 * and stays. Returns how many were forgotten.
 */
export function forgetWindowChoices(storages: readonly Storage[] = [localStorage, sessionStorage], page: { cookie: string } = document): number {
  let forgotten = 0;
  for (const storage of storages) {
    try {
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key?.startsWith(PREFIX) === true);
      for (const key of keys) storage.removeItem(key);
      forgotten += keys.length;
    } catch {
      // Storage that's blocked holds nothing of ours.
    }
  }
  page.cookie = `${SIDEBAR_COOKIE}=; path=/; max-age=0`;
  return forgotten;
}

/** What the reset did, said once on the page that opens after it. Kept for that page load only. */
const DONE_KEY = `${PREFIX}resetDone`;

export function noteResetDone(what: string, storage: Storage = sessionStorage): void {
  try {
    storage.setItem(DONE_KEY, what);
  } catch {
    // Then the page just doesn't say it.
  }
}

export function readResetDone(storage: Storage = sessionStorage): string | undefined {
  try {
    return storage.getItem(DONE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearResetDone(storage: Storage = sessionStorage): void {
  try {
    storage.removeItem(DONE_KEY);
  } catch {
    // Nothing kept.
  }
}

const POLL_MS = 500;
/** Long enough for a full sync to finish first: stopping lets running jobs end. */
export const RESET_WAIT_MS = 180_000;
export const RESET_TOO_LONG = "sluis didn't start again within three minutes. Quit it and open it again, then look whether what you picked is gone, and reset again if it isn't.";

export interface WaitDeps {
  /** GET /api/reset. While sluis is stopped nothing answers, and that's a failure here. */
  status: () => Promise<{ run: string }>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Waits until a run other than `before` answers: sluis stopped, cleared what was picked, and started again. */
export async function waitForNextRun(before: string, deps: WaitDeps): Promise<void> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = now() + RESET_WAIT_MS;
  while (now() < deadline) {
    await sleep(POLL_MS);
    const answer = await deps.status().catch(() => undefined);
    if (answer && answer.run !== before) return;
  }
  throw new Error(RESET_TOO_LONG);
}
