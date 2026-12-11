/**
 * The boxes I draw on a bug report's screenshot (PLAN.md section 15, "Reporting a bug";
 * components/screenshot-editor.tsx): Hide, a black box that covers what shouldn't be shared, and
 * Mark, a red frame around the problem. They're kept in the image's own pixels, drawn over it
 * where it shows, and burnt into the PNG that's copied (`withBoxes` in lib/screenshot.ts), hides
 * first, so the pixels under a Hide are gone from what leaves the window.
 */

export type BoxKind = "hide" | "mark";

export interface Box {
  kind: BoxKind;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Mark's red: Tailwind's red-500, plain enough to read on a light and a dark page. */
export const MARK_COLOR = "#ef4444";

/** A box narrower or lower than this many of the image's pixels is a click, not a box. */
const SMALLEST = 4;

/** How thick Mark's frame is, in the image's pixels: about 3 points on a 2× screen, never under 2. */
export const markWidth = (imageWidth: number): number => Math.max(2, Math.round(imageWidth / 400));

const within = (value: number, most: number) => Math.min(Math.max(value, 0), most);

/** The box between two corners, kept inside the image; nothing when it's too small to be one. */
export function boxBetween(kind: BoxKind, from: Point, to: Point, image: Size): Box | undefined {
  const [left, right] = [within(Math.min(from.x, to.x), image.width), within(Math.max(from.x, to.x), image.width)];
  const [top, bottom] = [within(Math.min(from.y, to.y), image.height), within(Math.max(from.y, to.y), image.height)];
  if (right - left < SMALLEST || bottom - top < SMALLEST) return undefined;
  return { kind, x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

/** The order they're drawn in: every Hide, then every Mark, so a frame around a hidden part still shows. */
export const inDrawingOrder = (boxes: readonly Box[]): Box[] => [...boxes.filter((box) => box.kind === "hide"), ...boxes.filter((box) => box.kind === "mark")];

/** A Mark's frame, inside its box: where its line runs, half its width in from the edge. */
export function frameOf(box: Box, imageWidth: number): Box {
  const inset = markWidth(imageWidth) / 2;
  return { ...box, x: box.x + inset, y: box.y + inset, width: Math.max(0, box.width - 2 * inset), height: Math.max(0, box.height - 2 * inset) };
}
