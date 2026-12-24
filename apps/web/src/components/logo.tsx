/**
 * The app's mark in the top bar, in a browser, and in the start page's corner: the desktop app's
 * own icon, a wave over a line in cream on red, the drawing I gave on 2026-12-05. It's one drawing everywhere since 2026-12-18
 * ("use the desktop icon everywhere"): this shows public/app-icon.svg, the copy
 * apps/web/scripts/render-icons.mjs makes of apps/desktop/shell/src-tauri/icons/icon.svg, which
 * also writes the favicon and docs/logo.svg from it. Its colours are fixed, the same in the light
 * and the dark theme.
 */

/** The mark, as large as its box (give it a size and round its corners with a clipping parent). */
export function Logo({ className }: { className?: string }) {
  return <img src="/app-icon.svg" alt="" aria-hidden draggable={false} className={className} />;
}
