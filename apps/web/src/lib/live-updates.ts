/** Keeps the page current: the api forwards events from the worker over /api/events. */
import { plannerEventSchema, type PlannerEvent } from "@planner/core";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { queryKeys } from "./queries";

function parseEvent(data: string): PlannerEvent | undefined {
  try {
    return plannerEventSchema.parse(JSON.parse(data));
  } catch {
    return undefined; // A newer worker's event. The page just doesn't react to it.
  }
}

function refresh(client: QueryClient, event: PlannerEvent): void {
  // A conversation with the agent saved or deleted, here or in another window: the agent catches up (agent-sidebar.tsx).
  if (event.type === "chats.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.chats });
    return;
  }
  // A field's memory defined, changed or taken away: the fields' agent buttons follow (useFieldAgentOn).
  if (event.type === "memories.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.memories });
    return;
  }
  // A skill written, changed, used or taken away (PLAN.md M29): Settings, the menu's mark and what / offers follow.
  if (event.type === "skills.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.skills });
    return;
  }
  // A terminal started, came up, rang its bell, ended or was removed: the page and the menu's count follow.
  if (event.type === "terminals.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.terminals });
    return;
  }
  if (event.type === "duplicates.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.items });
    return;
  }
  if (event.type === "drafts.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.views });
    void client.invalidateQueries({ queryKey: queryKeys.items });
    void client.invalidateQueries({ queryKey: queryKeys.activity });
    void client.invalidateQueries({ queryKey: queryKeys.drafts });
    return;
  }
  // A setting or a secret changed, in the window or in settings.jsonc itself: the settings page (its settings and its
  // secrets, which share the key's start), what the app can change and the jobs follow.
  if (event.type === "settings.changed") {
    void client.invalidateQueries({ queryKey: queryKeys.settings });
    // Whether fields have their agents is a setting.
    void client.invalidateQueries({ queryKey: queryKeys.memories });
    void client.invalidateQueries({ queryKey: queryKeys.meta });
    void client.invalidateQueries({ queryKey: queryKeys.jobs });
    return;
  }
  void client.invalidateQueries({ queryKey: queryKeys.meta });
  void client.invalidateQueries({ queryKey: queryKeys.jobs });
  if (event.changed) {
    void client.invalidateQueries({ queryKey: queryKeys.views });
    void client.invalidateQueries({ queryKey: queryKeys.items });
    void client.invalidateQueries({ queryKey: queryKeys.activity });
    void client.invalidateQueries({ queryKey: queryKeys.drafts });
  }
}

export function useLiveUpdates(onEvent?: (event: PlannerEvent) => void): void {
  const client = useQueryClient();
  const callback = useRef(onEvent);
  callback.current = onEvent;

  useEffect(() => {
    // EventSource reconnects by itself, and anything sent in between is lost, so catch up on each return.
    let source: EventSource;
    let again: ReturnType<typeof setTimeout> | undefined;
    let connectedBefore = false;
    let done = false;
    const open = () => {
      source = new EventSource("/api/events");
      source.addEventListener("ready", () => {
        if (connectedBefore) void client.invalidateQueries();
        connectedBefore = true;
      });
      source.addEventListener("planner", (message) => {
        const event = parseEvent(message.data as string);
        if (!event) return;
        refresh(client, event);
        callback.current?.(event);
      });
      // By itself only after a break. An answer that's no stream ends it for good: `pnpm dev`'s proxy says "bad gateway"
      // while the backend restarts under watch. Then this asks again.
      source.onerror = () => {
        if (done || source.readyState !== EventSource.CLOSED) return;
        clearTimeout(again);
        again = setTimeout(open, 2000);
      };
    };
    open();
    return () => {
      done = true;
      clearTimeout(again);
      source.close();
    };
  }, [client]);
}
