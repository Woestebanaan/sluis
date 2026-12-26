/**
 * The window itself never scrolls, only what's in it (apps/web/src/index.css; PLAN.md section
 * 15): not on a sideways or an up-and-down scroll over a strip with nothing to scroll in it (the
 * collapsed agent, the menu), not when a script scrolls it, on no page and at no size. In a
 * small window the views shrink, and what doesn't fit scrolls in the page beside the menu
 * (routes/_site/views.$type.tsx), so the graph's zoom buttons are still within reach.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

const PAGES = ["/views/graph?focus=jira:jira/SHOP-14", "/views/list?focus=jira:jira/SHOP-14", "/views/board?focus=jira:jira/SHOP-14", "/views/plan?focus=jira:jira/SHOP-14", "/activity", "/settings"];

/** Where the window is scrolled to, and how far it could be. */
const windowScroll = (page: Page) =>
  page.evaluate(() => {
    const root = document.scrollingElement!;
    return { x: root.scrollLeft, y: root.scrollTop, wider: root.scrollWidth - root.clientWidth, taller: root.scrollHeight - root.clientHeight };
  });

const STILL = { x: 0, y: 0, wider: 0, taller: 0 };

for (const [width, height] of [
  [1440, 900],
  [700, 400],
] as const) {
  test(`at ${width} × ${height} no page makes the window scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const path of PAGES) {
      await page.goto(path);
      await expect(page.locator("main")).not.toBeEmpty();
      expect(await windowScroll(page), path).toEqual(STILL);
    }
  });
}

test("a scroll over the collapsed agent or the menu, or from a script, doesn't move the window", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 520 });
  await page.goto("/views/list?focus=jira:jira/SHOP-14");
  await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
  // Something that sticks out past the window's edges, as some data makes something do.
  await page.evaluate(() => {
    const wide = document.createElement("div");
    wide.style.cssText = "position: absolute; left: 0; top: 0; width: 3000px; height: 2000px; pointer-events: none";
    document.querySelector("main")!.append(wide);
  });
  for (const strip of [page.getByRole("button", { name: "Expand the agent" }), page.getByRole("navigation").first()]) {
    const box = (await strip.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(400, 0);
    await page.mouse.wheel(0, 400);
  }
  await page.evaluate(() => {
    document.scrollingElement!.scrollLeft = 300;
    document.scrollingElement!.scrollTop = 300;
    document.querySelector('[data-row="jira:jira/SHOP-14"]')!.scrollIntoView({ block: "end", inline: "end" });
  });
  expect(await windowScroll(page)).toEqual(STILL);
});

test("in a small window the graph shrinks, and its zoom buttons are reached by scrolling the page, not the window", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 400 });
  await page.goto("/views/graph?focus=jira:jira/SHOP-14");
  const zoomIn = page.locator(".react-flow__controls-zoomin");
  await zoomIn.scrollIntoViewIfNeeded();
  await expect(zoomIn).toBeInViewport();
  await zoomIn.click();
  expect(await windowScroll(page)).toEqual(STILL);
});
