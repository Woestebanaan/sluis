/**
 * Draws the picture behind the icons of the Mac's disk image, disk-image.png beside this file
 * (PLAN.md milestone 27, "My Mac"; docs/notes/desktop.md, "The disk image's window"). Run it on a
 * Mac after changing it or the places in disk-image-window.mjs, and commit what it wrote:
 *
 *   pnpm --filter @planner/desktop exec node shell/draw-disk-image.mjs
 *
 * Two halves in the icon's red and cream, with an arrow from the app to Applications. On the red
 * the app sits on the start page's island, drawn by apps/web's lib/island-background.ts, which
 * keeps a red icon from sinking into it, and its name gets a light place. Drawn with Playwright's
 * Chromium, which the end-to-end tests already use.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { build } from "esbuild";
import { WINDOW } from "./disk-image-window.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const picture = path.join(here, "disk-image.png");
/** The icon's own two colours. */
const RED = "#b8352b";
const CREAM = "#f7f1e3";
/** What the island is drawn with; any three numbers for `seed` give another. */
const ISLAND = { colors: { background: RED, shade: "#d98873", light: CREAM, ink: RED }, seed: [33.3, 11.7, 45.9], size: 0.46, fullness: 0.3, seaTone: 0.45 };

const { width, height, app, applications, label } = WINDOW;
const half = width / 2;
/** The island's middle, a little above the icon's: the name takes up room below it. */
const land = { x: app.x - 2, y: app.y - 10 };
/** The canvas has the island in its middle, and reaches past the red half, which cuts it off. */
const canvas = { width: 660, height: 600 };
/** The name's light place, for "sluis.app". */
const plate = { width: 76, height: 20 };
/** The arrow lies over the line between the halves, and has on each the other's colour: drawn twice, each cut off at the line. */
const arrow = (side, from, color) =>
  `<clipPath id="${side}"><rect x="${from}" width="${half}" height="${height}"/></clipPath><g clip-path="url(#${side})">` +
  `<path transform="translate(${half} ${(app.y + applications.y) / 2})" d="M-19 0H19M5 -14L19 0L5 14" fill="none" stroke="${color}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></g>`;

const page = `<body style="margin:0;position:relative;width:${width}px;height:${height}px;overflow:hidden;background:linear-gradient(90deg, ${RED} 50%, ${CREAM} 50%)">
<div style="position:absolute;inset:0 ${half}px 0 0;overflow:hidden;mask-image:radial-gradient(ellipse 230px 210px at ${land.x}px ${land.y}px, #000 55%, transparent 100%)">
<canvas style="position:absolute;left:${land.x - canvas.width / 2}px;top:${land.y - canvas.height / 2}px;width:${canvas.width}px;height:${canvas.height}px"></canvas></div>
<svg width="${width}" height="${height}" style="position:absolute;inset:0">
<rect x="${app.x - plate.width / 2}" y="${app.y + label - plate.height / 2}" width="${plate.width}" height="${plate.height}" rx="${plate.height / 2}" fill="${CREAM}"/>
${arrow("left", 0, CREAM)}${arrow("right", half, RED)}
</svg></body>`;

const { outputFiles } = await build({
  stdin: { contents: `export { createIslandBackground } from "./island-background.ts";`, resolveDir: path.join(here, "../../web/src/lib") },
  bundle: true,
  format: "iife",
  globalName: "islands",
  write: false,
});

const browser = await chromium.launch();
try {
  // Two pixels to a point, for a sharp screen.
  const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  await tab.setContent(page);
  await tab.addScriptTag({ content: outputFiles[0].text });
  const drawn = await tab.evaluate((options) => {
    const island = globalThis.islands.createIslandBackground(globalThis.document.querySelector("canvas"), { ...options, paused: true, preserveDrawingBuffer: true });
    island?.draw(0);
    return Boolean(island);
  }, ISLAND);
  if (!drawn) throw new Error("Chromium has no WebGL here, which the island is drawn with. Run this on a Mac with a screen.");
  await tab.screenshot({ path: picture });
} finally {
  await browser.close();
}
const sips = (...args) => execFileSync("sips", [...args, picture], { stdio: ["ignore", "ignore", "inherit"] });
sips("--embedProfile", "/System/Library/ColorSync/Profiles/sRGB Profile.icc");
// The Finder takes a picture's size in points from this: without it, the picture would show twice as large.
sips("-s", "dpiWidth", "144", "-s", "dpiHeight", "144");
console.log("Wrote apps/desktop/shell/disk-image.png.");
