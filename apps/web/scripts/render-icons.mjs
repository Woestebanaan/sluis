/**
 * Writes the app's icon files from one drawing, the desktop app's icon.svg
 * (apps/desktop/shell/src-tauri/icons/icon.svg: a wave over a line, cream on red, a square that
 * fills its 1024 box). It's the one drawing everywhere since 2026-12-18 ("use the desktop icon
 * everywhere"); until then the web's mark was a drawing of its own, a navy wave on a coral sky.
 * From it come the Mac's icon.png beside it (milestone 25), public/app-icon.svg (a copy as it is,
 * which the top bar shows, components/logo.tsx, and the title bar on Windows and Linux,
 * components/window-buttons.tsx), public/mark.svg (its line alone, behind the start page),
 * public/favicon.svg and docs/logo.svg (the drawing with its
 * corners cut round). Run it after changing icon.svg:
 *
 *   pnpm --filter @planner/web exec node scripts/render-icons.mjs
 *
 * The desktop app's other icon files are made from that one PNG, on a machine with Tauri's
 * command line, in apps/desktop/shell/src-tauri: `cargo tauri icon icons/icon.png -o icons`,
 * keeping icon.icns, icon.ico, 32x32.png, 128x128.png and 128x128@2x.png.
 *
 * It draws with Playwright's Chromium, which the end-to-end tests already use.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * For the Mac's Dock: the desktop app's own drawing (icon.svg beside the icons: a square that
 * fills its 1024 box, as an app icon is handed over), on Apple's icon grid. That has the tile at
 * 824 of 1024 with nothing around it and round corners, and the system adds no shape of its
 * own, so the drawing is made that much smaller and its corners are cut here.
 */
const MAC = { box: 1024, tile: 824, corner: 0.225 };
const macDrawing = readFileSync(resolve(web, "../desktop/shell/src-tauri/icons/icon.svg"), "utf8").trim();
if (!/^<svg[^>]*viewBox="0 0 1024 1024"/.test(macDrawing)) throw new Error("The desktop app's icon.svg should be one <svg> with viewBox=\"0 0 1024 1024\": the icon is cut from that box.");
/** The drawing in its whole box, with its corners cut round (`radius` as a part of the box's side), and a comment saying what it is. */
const rounded = (radius, comment) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAC.box} ${MAC.box}">\n  <!-- ${comment} Written by apps/web/scripts/render-icons.mjs from apps/desktop/shell/src-tauri/icons/icon.svg. -->\n  ` +
  `<defs><clipPath id="tile"><rect width="${MAC.box}" height="${MAC.box}" rx="${radius * MAC.box}"/></clipPath></defs>` +
  `<g clip-path="url(#tile)">${macDrawing}</g></svg>\n`;
const macEdge = (MAC.box - MAC.tile) / 2;
const mac =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAC.box} ${MAC.box}">` +
  `<defs><clipPath id="tile"><rect x="${macEdge}" y="${macEdge}" width="${MAC.tile}" height="${MAC.tile}" rx="${MAC.corner * MAC.tile}"/></clipPath></defs>` +
  `<g clip-path="url(#tile)">${macDrawing.replace("<svg ", `<svg x="${macEdge}" y="${macEdge}" `).replace(/width="1024" height="1024"/, `width="${MAC.tile}" height="${MAC.tile}"`)}</g></svg>`;

/** The desktop app's icon for the top bar in a browser (components/logo.tsx) and the title bar on
 * Windows and Linux (components/window-buttons.tsx, TitleBarMark): icon.svg as it is, with a line
 * that says where it comes from. The web may not import the desktop's files (dependency-cruiser's
 * desktop-is-a-leaf), so it gets a copy. */
const appIcon = `${macDrawing.replace(/^<svg[^>]*>/, (open) => `${open}\n  <!-- The desktop app's icon, a copy of apps/desktop/shell/src-tauri/icons/icon.svg for the top bar and the title bar. Written by scripts/render-icons.mjs. -->`)}\n`;

/** The drawing's line alone, without its square, cut to the line's own box: the start page's faint mark, which gives it a colour (components/logo.tsx, MarkLine). */
const line = macDrawing
  .replace(/^<svg[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="152 227 702 566">\n  <!-- The line of the app's icon, for the start page. Written by apps/web/scripts/render-icons.mjs from apps/desktop/shell/src-tauri/icons/icon.svg. -->`)
  .replace(/\n\s*<title>.*?<\/title>/, "")
  .replace(/\n\s*<rect [^>]*\/>/, "");
if (line.includes("<rect")) throw new Error("The desktop app's icon.svg has more than one <rect>: the start page's mark should be its line alone.");

writeFileSync(resolve(web, "public/mark.svg"), `${line}\n`);
writeFileSync(resolve(web, "public/favicon.svg"), rounded(1 / 4, "The app's icon in the browser's tab."));
writeFileSync(resolve(web, "public/app-icon.svg"), appIcon);
writeFileSync(resolve(web, "../../docs/logo.svg"), rounded(15 / 64, "sluis's icon: a wave over a line, cream on red."));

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
console.log("Wrote mark.svg, favicon.svg, app-icon.svg, docs/logo.svg and the desktop app's icon.png.");
