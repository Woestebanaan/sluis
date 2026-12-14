/**
 * One turn holds a server at a time (PLAN.md M32, "One turn holds a server at a time"). A
 * browser can't be on two pages: a chat's turn or a field's press takes a server at its first
 * call and gives it back at its end (`release`). A call of another holder waits its turn, and
 * after `waitMs` it's answered that the server is busy. A hold that hasn't been used for
 * `lapseMs` lapses, so a turn that ended without giving it back holds nothing for long.
 */

interface Waiter {
  holder: string;
  resolve: (got: boolean) => void;
}

interface Held {
  holder: string;
  /** When its holder last used it, by the clock handed in. */
  usedAt: number;
}

export class Holds {
  readonly #held = new Map<string, Held>();
  readonly #waiting = new Map<string, Waiter[]>();
  readonly #lapseMs: number;
  readonly #now: () => number;

  constructor(options: { lapseMs: number; now?: () => number }) {
    this.#lapseMs = options.lapseMs;
    this.#now = options.now ?? Date.now;
  }

  /** Who holds a server now, if anyone does and the hold hasn't lapsed. */
  holderOf(server: string): string | undefined {
    const held = this.#held.get(server);
    if (!held) return undefined;
    if (this.#now() - held.usedAt <= this.#lapseMs) return held.holder;
    // Lapsed: the next in line gets it, or nobody holds it.
    this.#handOn(server);
    return this.#held.get(server)?.holder;
  }

  /** Takes a server for a holder, or waits for it at most `waitMs`. False: another held it all that time, or the wait was stopped. */
  take(server: string, holder: string, waitMs: number, signal?: AbortSignal): Promise<boolean> {
    const now = this.holderOf(server);
    if (now === undefined || now === holder) {
      this.#held.set(server, { holder, usedAt: this.#now() });
      return Promise.resolve(true);
    }
    if (signal?.aborted) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiter: Waiter = {
        holder,
        resolve: (got) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", stop);
          resolve(got);
        },
      };
      const leave = () => {
        const line = this.#waiting.get(server) ?? [];
        const at = line.indexOf(waiter);
        if (at >= 0) line.splice(at, 1);
      };
      const stop = () => {
        leave();
        waiter.resolve(false);
      };
      const timer = setTimeout(stop, waitMs);
      timer.unref?.();
      signal?.addEventListener("abort", stop, { once: true });
      this.#waiting.set(server, [...(this.#waiting.get(server) ?? []), waiter]);
    });
  }

  /** The holder used the server: its hold starts lapsing again from now. */
  touch(server: string, holder: string): void {
    const held = this.#held.get(server);
    if (held?.holder === holder) held.usedAt = this.#now();
  }

  /** The holder's turn ended: every server it held goes to the next in line. */
  release(holder: string): void {
    for (const [server, held] of this.#held) if (held.holder === holder) this.#handOn(server);
  }

  /** Nobody holds anything, and nobody waits any more: for when sluis stops. */
  clear(): void {
    for (const line of this.#waiting.values()) for (const waiter of line) waiter.resolve(false);
    this.#waiting.clear();
    this.#held.clear();
  }

  #handOn(server: string): void {
    this.#held.delete(server);
    const next = this.#waiting.get(server)?.shift();
    if (next) {
      // Every call of the same holder that waited goes with it.
      const line = this.#waiting.get(server) ?? [];
      this.#held.set(server, { holder: next.holder, usedAt: this.#now() });
      const same = line.filter((waiter) => waiter.holder === next.holder);
      this.#waiting.set(
        server,
        line.filter((waiter) => waiter.holder !== next.holder),
      );
      next.resolve(true);
      for (const waiter of same) waiter.resolve(true);
    }
  }
}
