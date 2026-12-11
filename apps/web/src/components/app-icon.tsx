/**
 * The desktop app's icon in the window's title bar on Windows and Linux (window-buttons.tsx,
 * TitleBarMark): a wave in one stroke over a straight line, in cream on a flat red square
 * (App-icoon rood stempel, given 2026-12-05). Its colours are fixed, so it's the same in the
 * light and the dark theme.
 *
 * The drawing's one copy is apps/desktop/shell/src-tauri/icons/icon.svg, which the web may not
 * import (dependency-cruiser's desktop-is-a-leaf); scripts/render-icons.mjs reads that file and
 * writes app-icon-drawing.json, the copy this draws. Run the script after changing icon.svg.
 */
import drawing from "./app-icon-drawing.json";

/** The app's icon, as large as its box (give it a size and round its corners with a clipping parent). */
export function AppIcon({ className }: { className?: string }) {
  const { box, background, stroke, strokeWidth, wave, line } = drawing;
  return (
    <svg viewBox={`0 0 ${box} ${box}`} aria-hidden className={className}>
      <rect width={box} height={box} fill={background} />
      <g fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
        <path d={wave} />
        <path d={line} />
      </g>
    </svg>
  );
}