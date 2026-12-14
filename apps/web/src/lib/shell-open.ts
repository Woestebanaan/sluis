/**
 * A click on one of sluis's notifications, from the desktop app's shell (PLAN.md M27, step 8;
 * apps/desktop/shell/src-tauri/src/notifications.rs): the shell brings the window forward and
 * hands the page a `sluis:open` event that says where to go. The page goes there as a link
 * would, through `/?item=<id>` or `/?open=drafts` (routes/_site/index.tsx), or to a terminal on
 * `/terminals?terminal=<id>`, without loading again, so nothing open in it is lost. What the event says is checked, as everything from
 * outside the page is; anything else is left alone.
 */
import { notificationTargetSchema } from "@planner/core";

type Where = { item: string } | { open: "drafts" } | { terminal: string };

/** Listens on `target` for the shell's `sluis:open`, and hands `go` where to go. Returns the function that stops listening. */
export function listenForOpen(target: Window, go: (where: Where) => void): () => void {
  const listener = (event: Event) => {
    const parsed = notificationTargetSchema.safeParse((event as CustomEvent<unknown>).detail);
    if (!parsed.success) return;
    if (parsed.data.to === "item") go({ item: parsed.data.id });
    if (parsed.data.to === "drafts") go({ open: "drafts" });
    if (parsed.data.to === "terminal") go({ terminal: parsed.data.id });
  };
  target.addEventListener("sluis:open", listener);
  return () => target.removeEventListener("sluis:open", listener);
}
