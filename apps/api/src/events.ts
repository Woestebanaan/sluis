/** Hands each event from Postgres to every open /api/events stream. */
import type { PlannerEvent } from "@planner/core";

type EventListener = (event: PlannerEvent) => void;

export interface EventHub {
  publish(event: PlannerEvent): void;
  /** Returns the function that stops listening. */
  subscribe(listener: EventListener): () => void;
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
