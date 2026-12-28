/**
 * The bug report's screenshot (PLAN.md section 15, "Reporting a bug"). In the app's own window
 * the shell takes it: what the window's web view shows, pixel for pixel, from the web view itself
 * (the shell's screenshot.rs; no permission to record the screen). In a browser, which has no
 * shell, or if the shell's fails, the page draws itself instead with modern-screenshot (MIT),
 * which copies each element's computed style into an SVG: close, but not the same pixels, and the
 * dialog says so. Either way it's taken before the report's dialog opens, or while it's closed for
 * a retake, with tooltips hidden (index.css, `data-screenshot`), and once what's on its way out
 * has gone, such as the command menu it was asked from, fading. The image stays in this window
 * until I copy it, with the boxes I drew burnt into it (`withBoxes`).
 */
import { domToBlob } from "modern-screenshot";
import { errorText } from "@planner/core";
import { inDrawingOrder, frameOf, MARK_COLOR, markWidth, type Box, type Size } from "./screenshot-boxes";
import { shellInvoke } from "./shell";

export interface Screenshot extends Size {
  image: Blob;
  /** Why the page drew it rather than the window taking it, which makes it not quite the same pixels; nothing when the window took it. */
  drawn?: string;
}

/** Left out of the page's own drawing: open dialogs and the popups Radix places. */
function shown(node: Node): boolean {
  if (!(node instanceof HTMLElement)) return true;
  if (node.hasAttribute("data-radix-popper-content-wrapper")) return false;
  const slot = node.dataset.slot;
  return slot !== "dialog-overlay" && slot !== "dialog-content";
}

/** Two frames, so what the page just changed (a dialog closed, a tooltip hidden) is on screen. */
const painted = (target: Window) => new Promise<void>((done) => target.requestAnimationFrame(() => target.requestAnimationFrame(() => done())));

/**
 * Waits, a second at most, for what's moving and will stop (a dialog closing, a popup fading),
 * not for what goes on for ever (a spinner, a loading row). Whether there was any.
 */
async function settled(target: Window): Promise<boolean> {
  const ending = target.document.getAnimations().filter((animation) => {
    const end = animation.effect?.getComputedTiming().endTime;
    return animation.playState === "running" && typeof end === "number" && Number.isFinite(end);
  });
  if (ending.length === 0) return false;
  let timer: number | undefined;
  await Promise.race([
    Promise.all(ending.map((animation) => animation.finished.catch(() => undefined))),
    new Promise<void>((done) => {
      timer = target.setTimeout(done, 1_000);
    }),
  ]);
  target.clearTimeout(timer);
  return true;
}

/** The page drawn by itself, the whole window at the screen's sharpness, scrolled as it is. */
function drawPage(target: Window): Promise<Blob> {
  return domToBlob(target.document.body, {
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

/** What the shell's screenshot answers: the PNG's bytes. */
function pngOf(answer: unknown): Blob {
  if (answer instanceof ArrayBuffer) return new Blob([answer], { type: "image/png" });
  // Copied out, so the Blob holds a plain ArrayBuffer of its own whatever the view was over.
  if (ArrayBuffer.isView(answer)) return new Blob([new Uint8Array(answer.buffer, answer.byteOffset, answer.byteLength).slice()], { type: "image/png" });
  throw new Error("The window answered with something that isn't an image.");
}

async function sizeOf(image: Blob): Promise<Size> {
  const bitmap = await createImageBitmap(image);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}

/** The window as it shows now: the window's own pixels where there's a shell, else the page's drawing. */
export async function takeScreenshot(target: Window = window): Promise<Screenshot> {
  const root = target.document.documentElement;
  root.dataset.screenshot = "";
  try {
    await painted(target);
    // A dialog that's closing is unmounted once its animation ends, and then has to be painted away.
    if (await settled(target)) await painted(target);
    const invoke = shellInvoke(target);
    let drawn = "This browser has no way to copy the window, so the page drew itself: close to what you see, but not the same pixels.";
    if (invoke) {
      try {
        const image = pngOf(await invoke("screenshot"));
        return { image, ...(await sizeOf(image)) };
      } catch (error) {
        drawn = `The window's own screenshot failed (${errorText(error)}), so the page drew itself: close to what you see, but not the same pixels.`;
      }
    }
    const image = await drawPage(target);
    return { image, ...(await sizeOf(image)), drawn };
  } finally {
    delete root.dataset.screenshot;
  }
}

/** The screenshot with the boxes burnt in: every Hide filled black over the pixels, then every Mark's red frame. */
export async function withBoxes(image: Blob, boxes: readonly Box[]): Promise<Blob> {
  if (boxes.length === 0) return image;
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This window can't draw the boxes into the screenshot.");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  for (const box of inDrawingOrder(boxes)) {
    if (box.kind === "hide") {
      context.fillStyle = "#000000";
      context.fillRect(box.x, box.y, box.width, box.height);
    } else {
      const frame = frameOf(box, canvas.width);
      context.strokeStyle = MARK_COLOR;
      context.lineWidth = markWidth(canvas.width);
      context.strokeRect(frame.x, frame.y, frame.width, frame.height);
    }
  }
  return new Promise((done, failed) => canvas.toBlob((png) => (png ? done(png) : failed(new Error("The screenshot couldn't be written as a PNG."))), "image/png"));
}

/**
 * Puts a PNG on the clipboard, to paste into GitHub's form. Needs the click that asked for it; a
 * PNG still being made is handed over as a promise, which the clipboard waits for.
 */
export async function copyImage(image: Blob | Promise<Blob>): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) throw new Error("This window can't put an image on the clipboard.");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
}

/** Puts text on the clipboard. */
export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error("This window can't put text on the clipboard.");
  await navigator.clipboard.writeText(text);
}
