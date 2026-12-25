/**
 * The island behind the top of the product page (PLAN.md section 15, "The product page"): the
 * start page's own, drawn by apps/web's lib/island-background.ts, in the app icon's red and
 * cream. Decoration, and without WebGL the plain red shows.
 */
import { useEffect, useRef } from "react";
import { createIslandBackground } from "../../web/src/lib/island-background.ts";

const COLORS = { background: "#b8352b", shade: "#d98873", light: "#f7f1e3", ink: "#b8352b" };

export function Island({ className }: { className: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const island = createIslandBackground(canvas.current, { colors: COLORS, seaTone: 0.35 });
    return () => island?.destroy();
  }, []);
  return <canvas ref={canvas} aria-hidden className={className} />;
}
