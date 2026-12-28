/**
 * A click on one of sluis's notifications, from the desktop app's shell (PLAN.md M27, step 8;
 * apps/desktop/shell/src-tauri/src/notifications.rs): the shell brings the window forward and
 * hands the page a `sluis:open` event that says where to go. The page goes there as a link
 * would (main.tsx), without loading again, so nothing open in it is lost. What the event says is
 * checked, as everything from outside the page is; anything else is left alone.
 */
import { notificationTargetSchema } from "@planner/core";
import type { z } from "zod";

/** Where a click leads. Not the app itself: for that the window coming forward is all there is. */
type Where = Exclude<z.infer<typeof notificationTargetSchema>, { to: "app" }>;

/** Listens on `target` for the shell's `sluis:open`, and hands `go` where to go. Returns the function that stops listening. */
export function listenForOpen(target: Window, go: (where: Where) => void): () => void {
  const listener = (event: Event) => {
    const parsed = notificationTargetSchema.safeParse((event as CustomEvent<unknown>).detail);
    if (parsed.success && parsed.data.to !== "app") go(parsed.data);
  };
  target.addEventListener("sluis:open", listener);
  return () => target.removeEventListener("sluis:open", listener);
}
