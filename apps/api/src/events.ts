/**
 * The events the open pages hear (PLAN.md section 9): the hub hands each one the database
 * announced to every open /api/events stream, and `tellPages` is how a route announces one.
 */
import type { PlannerEvent } from "@planner/core";
import { safeErrorText } from "@planner/db";
import { log } from "@planner/telemetry";

type EventListener = (event: PlannerEvent) => void;

export interface EventHub {
  publish(event: PlannerEvent): void;
  /** Returns the function that stops listening. */
  subscribe(listener: EventListener): () => void;
}

/**
 * Announces a change to the open pages, and never fails the change for it: the change stands, and
 * a page that misses the event catches up when its event stream comes back. What went wrong is
 * logged in `couldnt`'s words, as a warning unless `say` puts it elsewhere.
 */
export async function tellPages(announce: () => Promise<unknown>, couldnt: string, say: (line: string) => void = (line) => log.warn(line)): Promise<void> {
  try {
    await announce();
  } catch (error) {
    say(`${couldnt}: ${safeErrorText(error)}`);
  }
}

export function createEventHub(): EventHub {
  const listeners = new Set<EventListener>();
  return {
    publish(event) {
      for (const listener of listeners) listener(event);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
