/**
 * The app's mark: a wave in one stroke over a straight line, on a sky that goes from pale to
 * warm coral. The stroke is navy along the line and up the wave's back, and fades to white
 * where the crest curls back in. The drawing is mine, given as a file (App-icoon golf) on
 * 2026-11-25. Its colours are fixed, so it's the same in the light and the dark theme.
 *
 * The drawing itself is logo-drawing.json, the one copy: this draws it in the top bar, and
 * apps/web/scripts/render-icons.mjs writes the favicon and docs/logo.svg from it.
 */
import { useId } from "react";
import drawing from "./logo-drawing.json";

/** The mark, as large as its box (give it a size and round its corners with a clipping parent). */
export function Logo({ className }: { className?: string }) {
  const sky = useId();
  const { box, strokeWidth, line, fade, tip } = drawing;
  return (
    <svg viewBox={`0 0 ${box} ${box}`} aria-hidden className={className}>
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={drawing.sky[0]} />
          <stop offset="1" stopColor={drawing.sky[1]} />
        </linearGradient>
      </defs>
      <rect width={box} height={box} fill={`url(#${sky})`} />
      <g fill="none" strokeWidth={strokeWidth}>
        <path d={line.d} stroke={line.color} strokeLinecap="round" strokeLinejoin="round" />
        {/* The fade is the same stroke in short pieces, each a step lighter. */}
        {fade.map((piece) => (
          <path key={piece.d} d={piece.d} stroke={piece.color} />
        ))}
      </g>
      <circle cx={tip.cx} cy={tip.cy} r={tip.r} fill={tip.color} />
    </svg>
  );
}
