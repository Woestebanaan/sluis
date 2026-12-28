/**
 * What WebKit, the desktop app's window on a Mac and Linux, does differently from Chromium, in
 * which the other tests run (playwright.config.ts, the `webkit` project). A drag on the bug
 * report's screenshot selected the whole of it there, blue, instead of drawing a box
 * (components/screenshot-editor.tsx); the window itself mustn't scroll (index.css); and a long
 * title ran out of a graph card over the card below, since WebKit cuts no lines on a button
 * (components/work-item-graph/work-item-node.tsx). A click there doesn't focus a button either, so
 * a page's shortcut waited for keys it never got (components/shortcut-control.tsx). And a card's +
 * opened a New item dialog that was wider inside than out when the card's title was long, with
 * Save draft out of sight (components/new-item-dialog.tsx).
 */
import type { Page } from "@playwright/test";
import { API, expect, test } from "./support";

const LONG_TITLE = "Phantom high-watermark: manifest without segments makes a partition advertise a HWM it has no data for (observed after a topic reset)";

const dialog = (page: Page) => page.getByRole("dialog", { name: "Report a bug" });
const selected = (page: Page) => page.evaluate(() => !getSelection()!.isCollapsed);

test("a drag on the bug report's screenshot draws a box and selects nothing, and Ctrl/⌘+Z takes it away", async ({ page }) => {
  await page.goto("/views/list");
  await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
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
  await page.goto("/views/list?focus=jira:jira/SHOP-14");
  await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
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

test("a long title stays inside its card in the graph: two lines, and nothing of the card below it", async ({ page }) => {
  const title = LONG_TITLE;
  const changed = await page.request.post(`${API}/__test/synced-change`, { data: { itemId: "jira:jira/SHOP-1", title } });
  expect(changed.ok()).toBe(true);
  await page.goto("/views/graph");
  const card = page.locator('[data-node="jira:jira/SHOP-1"]');
  await expect(card.getByRole("button", { name: title })).toBeVisible();
  const sizes = await card.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const button = node.querySelector("button[title]")!;
    const parts = [...node.querySelectorAll("*")].map((part) => part.getBoundingClientRect()).filter((part) => part.height > 0);
    return { lines: button.getBoundingClientRect().height / parseFloat(getComputedStyle(button).lineHeight), below: Math.max(...parts.map((part) => part.bottom)) - box.bottom };
  });
  expect(sizes.lines).toBeGreaterThan(1.5);
  expect(sizes.lines).toBeLessThan(2.1);
  expect(sizes.below).toBeLessThanOrEqual(1);
});

test("New item from the + on a card with a long title stays inside its dialog, with Save draft in sight", async ({ page }) => {
  const changed = await page.request.post(`${API}/__test/synced-change`, { data: { itemId: "jira:jira/SHOP-1", title: LONG_TITLE } });
  expect(changed.ok()).toBe(true);
  await page.goto("/views/graph");
  const card = page.locator('[data-node="jira:jira/SHOP-1"]');
  await card.hover();
  await card.getByRole("button", { name: "New item under SHOP-1", exact: true }).click();
  const newItem = page.getByRole("dialog", { name: "New item" });
  await expect(newItem.getByRole("combobox", { name: "Parent" })).toContainText(LONG_TITLE);
  // A file's name can be as long as a title.
  await newItem.getByLabel("Files for the new item").setInputFiles({ name: `${"a-log-of-the-broker-".repeat(8)}.txt`, mimeType: "text/plain", buffer: Buffer.from("a line") });
  await expect(newItem.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(1);
  // It scrolls down when it must, never sideways.
  expect(await newItem.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
  await expect(newItem.getByRole("button", { name: "Save draft" })).toBeInViewport({ ratio: 1 });
  await expect(newItem.getByRole("button", { name: /^Take a-log-of-the-broker-/ })).toBeInViewport({ ratio: 1 });
});

test("a page's shortcut, clicked in Settings, takes the keys pressed next", async ({ page }) => {
  await page.goto("/settings?section=shortcuts");
  const setting = page.locator('[data-setting="shortcuts.activity"]');
  const keys = setting.getByRole("button", { name: /^Activity/ }).first();
  await keys.click();
  await expect(setting).toContainText("Press the keys…");
  await page.keyboard.press("Escape");
  await expect(setting).not.toContainText("Press the keys…");
  await keys.click();
  await page.keyboard.press("Meta+Shift+Y");
  await expect(setting).toContainText("Saved.");
  await expect(setting).not.toContainText("Press the keys…");
  await keys.click();
  await page.keyboard.press("Backspace");
  await expect(keys).toContainText("None");
});
