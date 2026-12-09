/**
 * "Sync now", for the top bar's button: asks the api for a sync, waits for the worker to say it
 * finished, and gives up waiting when that takes too long. It also keeps the page current
 * (live-updates.ts), so the layout uses it exactly once.
 */
import { lastSyncAt, type PlannerEvent } from "@planner/core";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { useLiveUpdates } from "./live-updates";
import { useMeta } from "./queries";

/** A sync usually takes seconds. This only stops waiting forever if the worker is down. */
const SYNC_WAIT_MS = 120_000;

export interface SyncNow {
  /** The app's settings and catalog have loaded, so `last` is known. */
  loaded: boolean;
  /** When the last sync finished, if one has. */
  last: string | null;
  syncing: boolean;
  problem: string | null;
  sync: () => void;
}

/** `onFinished` runs when the worker says a sync finished. Keep it stable (useCallback). */
export function useSyncNow(onFinished?: () => void): SyncNow {
  const { data: meta } = useMeta();
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useLiveUpdates(
    useCallback(
      (event: PlannerEvent) => {
        if (event.type !== "sync.finished") return;
        setWaiting(false);
        onFinished?.();
      },
      [onFinished],
    ),
  );

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setWaiting(false);
      setProblem("The sync is still queued. Check that the worker is running.");
    }, SYNC_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  const { mutate, isPending } = useMutation({
    mutationFn: api.sync,
    onMutate: () => setProblem(null),
    onSuccess: () => setWaiting(true),
    onError: (error) => setProblem(error.message),
  });
  const sync = useCallback(() => mutate(), [mutate]);

  return { loaded: meta !== undefined, last: meta ? lastSyncAt(meta) : null, syncing: isPending || waiting, problem, sync };
}
