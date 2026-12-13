/**
 * The changes under way (PLAN.md M27, step 9c): the requests that change something, counted so
 * that a stop lets them finish before the ports and the database close. A stop is quitting the
 * app, a restart for an update, or Settings' Reset. Before, closing the port cut an apply off
 * halfway: the change made in the tool, its draft still waiting, and the next Apply would make it
 * a second time.
 *
 * What counts is every request but GET, HEAD and OPTIONS, apart from the agent's chat on the
 * public port (`/agent/`): it streams for as long as the model writes, and changes nothing itself.
 * The drafts the agent proposes come in on its own port, and count there.
 *
 * A terminal's start goes on after its request was answered (PLAN.md M31): the copies go in,
 * and the container is told to go on. That work is counted too (`track`), so a stop doesn't
 * leave a container waiting for files that never come.
 */
import type { MiddlewareHandler } from "hono";

export interface Writes {
  /** Counts the changes that come in, and refuses them once the stop has begun. */
  middleware: MiddlewareHandler;
  /** Counts work that goes on after its request was answered, until it's over. */
  track(work: Promise<unknown>): void;
  /**
   * The stop begins: a change that comes in from now on is refused. Resolves once the ones under
   * way are done, with 0, or after `deadlineMs` with how many still weren't.
   */
  finish(deadlineMs: number): Promise<number>;
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

export function trackWrites(): Writes {
  let underWay = 0;
  let stopping = false;
  let allDone: (() => void) | undefined;
  const over = () => {
    underWay -= 1;
    if (underWay === 0) allDone?.();
  };
  return {
    middleware: async (c, next) => {
      if (READS.has(c.req.method) || c.req.path.startsWith("/agent/")) return next();
      if (stopping) return c.json({ error: "sluis is stopping, so nothing was changed. Do it again once sluis is back." }, 503);
      underWay += 1;
      try {
        await next();
      } finally {
        over();
      }
    },
    track: (work) => {
      underWay += 1;
      void work.then(over, over);
    },
    finish: (deadlineMs) => {
      stopping = true;
      if (underWay === 0) return Promise.resolve(0);
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(underWay), deadlineMs);
        allDone = () => {
          clearTimeout(timer);
          resolve(0);
        };
      });
    },
  };
}
