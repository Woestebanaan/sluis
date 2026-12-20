/**
 * The app's mark in the top bar, in a browser: the desktop app's own icon, a wave over a line in
 * cream on red, the drawing I gave on 2026-12-05. It's one drawing everywhere since 2026-12-18
 * ("use the desktop icon everywhere"): this shows public/app-icon.svg, the copy
 * apps/web/scripts/render-icons.mjs makes of apps/desktop/shell/src-tauri/icons/icon.svg, which
 * also writes the favicon and docs/logo.svg from it. Its colours are fixed, the same in the light
 * and the dark theme.
 */
import { cn } from "cn";

/**
 * Its line alone, without the red: the faint mark behind the start page (start-page.tsx), in the
 * text's own colour, so it's right in both themes. public/mark.svg, from the same drawing.
 */
export function MarkLine({ className }: { className?: string }) {
  return <div aria-hidden data-slot="mark-line" className={cn("aspect-702/566 bg-foreground mask-[url(/mark.svg)] mask-contain mask-center mask-no-repeat", className)} />;
}

/** The mark, as large as its box (give it a size and round its corners with a clipping parent). */
export function Logo({ className }: { className?: string }) {
  return <img src="/app-icon.svg" alt="" aria-hidden draggable={false} className={className} />;
}
