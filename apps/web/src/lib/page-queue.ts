/**
 * Pages asked for while a view scrolls, sent together once a frame: the board's cells and
 * lanes (board/use-board.ts) and the list's rows and groups (list/use-list.ts). A page asked
 * for twice before its answer goes out once.
 */
import { useCallback, useRef } from "react";

/**
 * Returns `load(pages)`. `send` gets a frame's pages and `done`, to call when their answer came
 * or failed: until then, asking for the same page again does nothing.
 */
export function usePageQueue<Page>(send: (pages: Page[], done: () => void) => void): (pages: Page[]) => void {
  const inFlight = useRef(new Set<string>());
  const queue = useRef<Page[]>([]);
  const frame = useRef<number | null>(null);

  const flush = useCallback(() => {
    frame.current = null;
    const pages = queue.current;
    queue.current = [];
    if (pages.length === 0) return;
    send(pages, () => {
      for (const page of pages) inFlight.current.delete(JSON.stringify(page));
    });
  }, [send]);

  return useCallback(
    (pages: Page[]) => {
      for (const page of pages) {
        const id = JSON.stringify(page);
        if (inFlight.current.has(id)) continue;
        inFlight.current.add(id);
        queue.current.push(page);
      }
      if (frame.current === null && queue.current.length > 0) frame.current = requestAnimationFrame(flush);
    },
    [flush],
  );
}
