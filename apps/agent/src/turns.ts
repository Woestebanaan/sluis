/**
 * Turns that outlive their page (PLAN.md milestone 16). A question shouldn't stop being
 * answered because its window reloaded or closed: when the page goes away (or its connection
 * drops), the turn goes on to its end, with the model calls its context leaves room for and
 * at most MAX_ITERATIONS (last-step.ts), and the api hears that it ended unseen, so it can tell
 * me about the drafts it left.
 *
 * Stop is a request of its own (POST /agent/chat/stop), because to the agent a page that stops
 * reading looks the same as one that's gone. A new question in the same conversation stops the
 * turn still running there, and a turn nobody watches stops after UNSEEN_LIMIT_MS.
 *
 * The answer of a turn nobody saw isn't kept: the page saves conversations, and it wasn't there.
 * Its drafts are, as always, in the drafts.
 */
import { RUN_CANCEL_REASON } from "@tanstack/ai";

/** A turn nobody watches stops after this, so it can't hold the model's slot for long. */
const UNSEEN_LIMIT_MS = 10 * 60_000;

export interface Ending {
  /** The page went away before the end. */
  unseen: boolean;
  /** Stopped by Stop, a newer question, or the limit. */
  stopped: boolean;
  error?: unknown;
}

/**
 * Reads `source` to its end whatever happens to the reader of what it returns. While the page
 * reads, it gets every chunk; once it stops (the response is cancelled), the chunks go nowhere,
 * and the turn goes on. `onEnd` runs once, when the turn is over.
 */
export function keepRunning<T>(source: AsyncIterable<T>, hooks: { onUnseen?: () => void; onEnd: (ending: Omit<Ending, "stopped">) => void | Promise<void> }): AsyncIterable<T> {
  const queue: T[] = [];
  let done = false;
  let unseen = false;
  let failure: { error: unknown } | undefined;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };

  void (async () => {
    try {
      for await (const chunk of source) {
        if (!unseen) queue.push(chunk);
        notify();
      }
    } catch (error) {
      failure = { error };
    } finally {
      done = true;
      notify();
      await hooks.onEnd({ unseen, ...(failure ? { error: failure.error } : {}) });
    }
  })();

  return {
    [Symbol.asyncIterator]: () => ({
      next: async (): Promise<IteratorResult<T>> => {
        while (true) {
          if (queue.length > 0) return { value: queue.shift()!, done: false };
          if (done || unseen) {
            if (failure && !unseen) throw failure.error;
            return { value: undefined, done: true };
          }
          await new Promise<void>((resolve) => (wake = resolve));
        }
      },
      // The response was cancelled: the page is gone. Not the turn.
      return: async (): Promise<IteratorResult<T>> => {
        if (!done && !unseen) {
          unseen = true;
          queue.length = 0;
          hooks.onUnseen?.();
        }
        notify();
        return { value: undefined, done: true };
      },
    }),
  };
}

/** The turns running now, one per conversation, so Stop and a newer question can stop one. */
export class RunningTurns {
  private readonly running = new Map<string, { controller: AbortController; stopped: boolean }>();

  /** Starts keeping track of a turn; a turn still running in the conversation stops. Returns what to call when it ends. */
  start(threadId: string, controller: AbortController): { stopped: () => boolean; unseen: () => void; end: () => void } {
    this.stop(threadId);
    const entry = { controller, stopped: false };
    this.running.set(threadId, entry);
    let limit: ReturnType<typeof setTimeout> | undefined;
    return {
      stopped: () => entry.stopped,
      unseen: () => {
        limit = setTimeout(() => {
          entry.stopped = true;
          controller.abort(RUN_CANCEL_REASON);
        }, UNSEEN_LIMIT_MS);
        limit.unref?.();
      },
      end: () => {
        if (limit) clearTimeout(limit);
        if (this.running.get(threadId) === entry) this.running.delete(threadId);
      },
    };
  }

  /** Stops the conversation's turn, as Stop does. False when none is running. */
  stop(threadId: string): boolean {
    const entry = this.running.get(threadId);
    if (!entry) return false;
    entry.stopped = true;
    entry.controller.abort(RUN_CANCEL_REASON);
    this.running.delete(threadId);
    return true;
  }

  get size(): number {
    return this.running.size;
  }
}
