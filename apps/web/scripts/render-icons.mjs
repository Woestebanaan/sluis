/**
 * Writes the mark's files from one drawing: public/favicon.svg and docs/logo.svg. Run it after
 * changing the mark. It also writes the desktop app's icon (apps/desktop/shell/src-tauri/icons/icon.png;
 * milestone 25), which since 2026-12-05 isn't the mark but a drawing of its own beside it,
 * icon.svg: run it after changing that one too. From that same file it writes
 * src/components/app-icon-drawing.json, the copy components/app-icon.tsx draws in the title bar
 * on Windows and Linux (the icon the window's title bar carries).
 *
 *   pnpm --filter @planner/web exec node scripts/render-icons.mjs
 *
 * The desktop app's other icon files are made from that one PNG, on a machine with Tauri's
 * command line, in apps/desktop/shell/src-tauri: `cargo tauri icon icons/icon.png -o icons`,
 * keeping icon.icns, icon.ico, 32x32.png, 128x128.png and 128x128@2x.png.
 *
 * It draws with Playwright's Chromium, which the end-to-end tests already use. The drawing is
 * src/components/logo-drawing.json, which the top bar's src/components/logo.tsx draws too.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** A wave in one stroke over a line: navy, fading to white where the crest curls in, on a coral sky. */
const drawing = JSON.parse(readFileSync(resolve(web, "src/components/logo-drawing.json"), "utf8"));
const BOX = drawing.box;

const sky = `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${drawing.sky[0]}"/><stop offset="1" stop-color="${drawing.sky[1]}"/></linearGradient></defs>`;
/** The stroke in its own colours, or all in `color`. The fade is the same stroke in short pieces, each a step lighter. */
const stroke = (color) =>
  `<g fill="none" stroke-width="${drawing.strokeWidth}"><path d="${drawing.line.d}" stroke="${color ?? drawing.line.color}" stroke-linecap="round" stroke-linejoin="round"/>` +
  drawing.fade.map((piece) => `<path d="${piece.d}" stroke="${color ?? piece.color}"/>`).join("") +
  `</g><circle cx="${drawing.tip.cx}" cy="${drawing.tip.cy}" r="${drawing.tip.r}" fill="${color ?? drawing.tip.color}"/>`;

/** The mark in a box with rounded corners (`radius` as a part of the box's side; 0 for a square). */
const tile = (radius, comment = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${BOX} ${BOX}">${comment}${sky}<rect width="${BOX}" height="${BOX}" rx="${radius * BOX}" fill="url(#sky)"/>${stroke()}</svg>\n`;

/**
 * For the Mac's Dock: the desktop app's own drawing (icon.svg beside the icons: a square that
 * fills its 1024 box, as an app icon is handed over), on Apple's icon grid. That has the tile at
 * 824 of 1024 with nothing around it and round corners, and the system adds no shape of its
 * own, so the drawing is made that much smaller and its corners are cut here.
 */
const MAC = { box: 1024, tile: 824, corner: 0.225 };
const macDrawing = readFileSync(resolve(web, "../desktop/shell/src-tauri/icons/icon.svg"), "utf8").trim();
if (!/^<svg[^>]*viewBox="0 0 1024 1024"/.test(macDrawing)) throw new Error("The desktop app's icon.svg should be one <svg> with viewBox=\"0 0 1024 1024\": the icon is cut from that box.");
const macEdge = (MAC.box - MAC.tile) / 2;
const mac =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAC.box} ${MAC.box}">` +
  `<defs><clipPath id="tile"><rect x="${macEdge}" y="${macEdge}" width="${MAC.tile}" height="${MAC.tile}" rx="${MAC.corner * MAC.tile}"/></clipPath></defs>` +
  `<g clip-path="url(#tile)">${macDrawing.replace("<svg ", `<svg x="${macEdge}" y="${macEdge}" `).replace(/width="1024" height="1024"/, `width="${MAC.tile}" height="${MAC.tile}"`)}</g></svg>`;

/** The desktop app's icon as the web draws it: the one copy is icon.svg (macDrawing above); this
 * holds what components/app-icon.tsx needs of it, and throws on a shape it doesn't know. */
const attr = (tag, name) => tag.match(new RegExp(`${name}="([^"]*)"`))?.[1];
const rect = macDrawing.match(/<rect\s[^>]*\/>/)?.[0];
const paths = [...macDrawing.matchAll(/<path\s[^>]*\/>/g)].map((match) => match[0]);
const [wave, line] = paths.map((path) => attr(path, "d"));
const strokeColor = attr(paths[0] ?? "", "stroke");
const strokeWidth = Number(attr(paths[0] ?? "", "stroke-width"));
if (!rect || paths.length !== 2 || !wave || !line || !strokeColor || !Number.isFinite(strokeWidth) || !attr(rect, "fill") || attr(paths[1], "stroke") !== strokeColor)
  throw new Error("icon.svg should be one <rect> and two <path> with the same stroke: the drawing app-icon-drawing.json holds.");
writeFileSync(resolve(web, "src/components/app-icon-drawing.json"), `${JSON.stringify({ box: 1024, background: attr(rect, "fill"), stroke: strokeColor, strokeWidth, wave, line }, null, 2)}\n`);

writeFileSync(resolve(web, "public/favicon.svg"), tile(1 / 4, "\n  <!-- The app's mark, as in src/components/logo.tsx. Written by scripts/render-icons.mjs. -->\n  "));
writeFileSync(resolve(web, "../../docs/logo.svg"), tile(15 / 64, "\n  <!-- sluis's mark: a wave in one stroke, navy fading to white, on a coral sky. Written by apps/web/scripts/render-icons.mjs. -->\n  "));

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
const png = async (name, size, svg) => {
  await page.setViewportSize({ width: size, height: size });
  // Only the outermost <svg> takes the size: the desktop app's drawing has one of its own inside.
  await page.setContent(`<body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" style="display:block" `)}</body>`);
  await page.screenshot({ path: name, omitBackground: true });
};
await png(resolve(web, "../desktop/shell/src-tauri/icons/icon.png"), 1024, mac);
await browser.close();
console.log("Wrote favicon.svg, docs/logo.svg, src/components/app-icon-drawing.json and the desktop app's icon.png.");
