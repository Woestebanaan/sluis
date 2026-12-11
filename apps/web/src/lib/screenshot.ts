/**
 * The bug report's screenshot (PLAN.md section 15, "Reporting a bug"): the page as it is in
 * this window, drawn into a PNG by the page itself with modern-screenshot (MIT), which copies
 * each element's computed style into an SVG and draws that. Nothing asks the shell, so it is
 * the same in the app's own window on every system and in a browser, and needs no permission
 * to record the screen. The report's own dialog and any tooltip are left out; what was scrolled
 * stays scrolled. The image stays in this window until I copy it.
 */
import { domToBlob } from "modern-screenshot";

/** Left out of the screenshot: open dialogs (the report's own, over the page) and the popups Radix places, like the bug button's tooltip. */
function shown(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return true;
  if (node.hasAttribute("data-radix-popper-content-wrapper")) return false;
  const slot = node.dataset.slot;
  return slot !== "dialog-overlay" && slot !== "dialog-content";
}

/** The page as it is now, in a PNG at the screen's own sharpness. Fails with the reason when the page can't be drawn. */
export async function takeScreenshot(target: Window = window): Promise<Blob> {
  const page = target.document.body;
  return domToBlob(page, {
    type: "image/png",
    width: target.innerWidth,
    height: target.innerHeight,
    scale: target.devicePixelRatio || 1,
    filter: shown,
    // What was scrolled stays scrolled: a list, the board's columns, the details. It's off unless asked.
    features: { restoreScrollPosition: true },
    // Drawn on its own, the body gets the browser's own margin back, which would push the page 8 pixels in.
    style: { margin: "0" },
    // An image that doesn't load is left empty rather than holding the screenshot up.
    timeout: 5_000,
  });
}

/** Puts a PNG on the clipboard, to paste into GitHub's form. Needs the click that asked for it. */
export async function copyImage(image: Blob): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("This window can't put an image on the clipboard.");
  await navigator.clipboard.write([new ClipboardItem({ [image.type || "image/png"]: image })]);
}

/** Puts text on the clipboard. */
export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error("This window can't put text on the clipboard.");
  await navigator.clipboard.writeText(text);
}
