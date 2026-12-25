/**
 * The island behind the start page (PLAN.md section 15, "The start page and the pages'
 * shortcuts"): the canvas that lib/island-background.ts draws on, for as long as this is on the
 * page, in the theme's colours, and still while the window isn't the one in use. Decoration: it
 * takes no click and isn't announced. Without WebGL nothing is drawn, and the page's plain
 * background shows.
 */
import { useEffect, useRef } from "react";
import { createIslandBackground, ISLAND_COLORS, type IslandBackground as Island } from "@/lib/island-background";
import { useTheme } from "@/lib/theme";

/** `logo` is the element the sea lines flow around. */
export function IslandBackground({ logo }: { logo: Element | null }) {
  const theme = useTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  const island = useRef<Island | undefined>(undefined);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    // The last frame is kept, or the bug report's drawing of the page (lib/screenshot.ts), which copies canvases between two frames, has nothing here.
    const made = createIslandBackground(element, { colors: ISLAND_COLORS[theme], logo, preserveDrawingBuffer: true });
    island.current = made;
    const rest = () => made?.setPaused(true);
    const move = () => made?.setPaused(false);
    window.addEventListener("blur", rest);
    window.addEventListener("focus", move);
    return () => {
      window.removeEventListener("blur", rest);
      window.removeEventListener("focus", move);
      made?.destroy();
      island.current = undefined;
      // Off the page for good: give its WebGL context back now, as a browser keeps only a few and frees them late. Not when React's development mode mounts this twice, on the same canvas.
      if (!element.isConnected) element.getContext("webgl")?.getExtension("WEBGL_lose_context")?.loseContext();
    };
    // Made once: the theme and the logo follow below.
  }, []);
  useEffect(() => island.current?.setColors(ISLAND_COLORS[theme]), [theme]);
  useEffect(() => island.current?.setLogo(logo), [logo]);

  return <canvas ref={canvas} aria-hidden data-slot="island" className="pointer-events-none absolute inset-0 size-full" />;
}
