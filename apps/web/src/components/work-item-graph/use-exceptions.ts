/**
 * Adding and taking away exceptions from a view that reads the tree (PLAN.md M21): the graph and
 * the Planning view. An exception goes into the view's address without a step in the history,
 * since the view adds it on its own: for an item it was asked to show, or a card's children as
 * they're opened.
 */
import type { Query } from "@planner/core";
import { useCallback, useMemo, useRef } from "react";
import { useChanges } from "@/lib/changes";
import { EXCEPTIONS_FULL, hasException, withException, withoutException, type Exception } from "@/lib/exceptions";

export interface ExceptionControls {
  /** Shows an item, or a card's children, whatever the filters say. False when the view has its hundred. */
  add: (exception: Exception) => boolean;
  remove: (exception: Exception) => void;
  /** Whether the view has it now, also when asked later than it was rendered. */
  has: (exception: Exception) => boolean;
}

export function useExceptions<Spec extends { query: Query }>(spec: Spec, onChange: (spec: Spec, options?: { replace?: boolean }) => void): ExceptionControls {
  const { notice } = useChanges();
  // The latest view, for what's clicked later than it was rendered (a toast's Undo).
  const latest = useRef({ spec, onChange });
  latest.current = { spec, onChange };

  const add = useCallback(
    (exception: Exception): boolean => {
      const { spec: now, onChange: change } = latest.current;
      const query = withException(now.query, exception);
      if (query === null) {
        notice(EXCEPTIONS_FULL);
        return false;
      }
      if (query !== now.query) change({ ...now, query }, { replace: true });
      return true;
    },
    [notice],
  );
  const remove = useCallback((exception: Exception) => {
    const { spec: now, onChange: change } = latest.current;
    if (hasException(now.query, exception)) change({ ...now, query: withoutException(now.query, exception) }, { replace: true });
  }, []);
  const has = useCallback((exception: Exception) => hasException(latest.current.spec.query, exception), []);
  // One object for as long as the view lives, so what's built on it isn't made again on every render.
  return useMemo(() => ({ add, remove, has }), [add, remove, has]);
}
