/**
 * What WebKit, the desktop app's window on a Mac and Linux, does differently from Chromium, in
 * which the other tests run (playwright.config.ts, the `webkit` project). A drag on the bug
 * report's screenshot selected the whole of it there, blue, instead of drawing a box
 * (components/screenshot-editor.tsx); and the window itself mustn't scroll (index.css).
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Report a bug" });
const selected = (page: Page) => page.evaluate(() => !getSelection()!.isCollapsed);

test("a drag on the bug report's screenshot draws a box and selects nothing, and Ctrl/⌘+Z takes it away", async ({ page }) => {
  await page.goto("/views/list");
  await expect(page.locator('[data-row="jira:SHOP-14"]')).toBeVisible();
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Report a bug" }).click();
  const stage = dialog(page).getByRole("img", { name: /^The screenshot to draw on/ });
  await stage.scrollIntoViewIfNeeded({ timeout: 15_000 });
  await stage.click({ trial: true });
  const area = (await stage.boundingBox())!;
  await page.mouse.move(area.x + area.width * 0.2, area.y + area.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.6, area.y + area.height * 0.7, { steps: 8 });
  expect(await selected(page)).toBe(false);
  await page.mouse.up();
  expect(await selected(page)).toBe(false);
  const counted = dialog(page).getByRole("status", { name: "Boxes on the screenshot" });
  await expect(counted).toHaveText("1 hidden");
  // The press left What happened?, so the undo is the box's.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(counted).toHaveText("");
});

test("a sideways scroll over the collapsed agent doesn't move the window", async ({ page }) => {
  await page.goto("/views/list?focus=jira:SHOP-14");
  await expect(page.locator('[data-row="jira:SHOP-14"]')).toBeVisible();
  // Something that sticks out past the window's edges, as some data makes something do.
  await page.evaluate(() => {
    const wide = document.createElement("div");
    wide.style.cssText = "position: absolute; left: 0; top: 0; width: 3000px; height: 2000px; pointer-events: none";
    document.querySelector("main")!.append(wide);
  });
  const strip = (await page.getByRole("button", { name: "Expand the agent" }).boundingBox())!;
  await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
  await page.mouse.wheel(400, 0);
  await page.mouse.wheel(0, 400);
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
});
