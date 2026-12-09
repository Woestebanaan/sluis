/**
 * The top bar as the window's title bar, in the desktop app's own window on a Mac (PLAN.md
 * milestone 25; docs/notes/desktop.md, "The top bar in the title bar"). The shell says so on the
 * root element before the page loads; here a script does the same. The window itself, its three
 * buttons and the dragging are the shell's and aren't in a browser.
 */
import { expect, test, type Page } from "@playwright/test";

const bar = (page: Page) => page.locator('[data-slot="top-bar"]');
const search = (page: Page) => bar(page).getByRole("button", { name: /Search or run a command/ });
/** The window's third button ends 73 points from the left (the shell's WINDOW_BUTTONS). */
const BUTTONS_END = 73;

test.describe("in the desktop app's window on a Mac", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // As the shell's own script does it (main.rs, TITLE_BAR): the root element may not be there yet.
      const mark = () => {
        document.documentElement.dataset.titleBar = "mac";
      };
      if (document.documentElement) mark();
      else
        new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          observer.disconnect();
          mark();
        }).observe(document, { childList: true });
    });
  });

  test("the top bar is the title bar: no mark, room for the window's buttons, and it moves the window", async ({ page }) => {
    await page.goto("/views/list");
    await expect(bar(page)).toBeVisible();
    // The height the shell centres the window's buttons on.
    expect((await bar(page).boundingBox())?.height).toBe(38);
    // The shell's script moves the window from anywhere in the bar that isn't a button or a link.
    await expect(bar(page)).toHaveAttribute("data-tauri-drag-region", "deep");
    await expect(bar(page).getByRole("link")).toHaveCount(0);
    await expect(bar(page).locator("svg[data-logo], [data-slot='logo']")).toHaveCount(0);

    // Small, as in the installed web app's title bar, and clear of the buttons.
    const field = (await search(page).boundingBox())!;
    expect(field.height).toBe(24);
    expect(field.x).toBeGreaterThan(BUTTONS_END + 8);
    const sync = (await bar(page).getByRole("button", { name: /Sync now/ }).boundingBox())!;
    expect(sync.height).toBe(24);
    expect(sync.y + sync.height).toBeLessThanOrEqual(38);

    // The search still opens, and the page under the bar is as it was.
    await search(page).click();
    await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("navigation").first()).toBeVisible();
  });

  test("on a narrow window the search still stays clear of the window's buttons", async ({ page }) => {
    await page.setViewportSize({ width: 520, height: 700 });
    await page.goto("/views/list");
    const field = (await search(page).boundingBox())!;
    expect(field.x).toBeGreaterThan(BUTTONS_END + 8);
    const sync = (await bar(page).getByRole("button", { name: /Sync now/ }).boundingBox())!;
    expect(sync.x + sync.width).toBeLessThanOrEqual(520);
    expect(field.x + field.width).toBeLessThanOrEqual(sync.x);
  });
});

test("in a browser the top bar keeps the mark and marks nothing to drag", async ({ page }) => {
  await page.goto("/views/list");
  await expect(bar(page).getByRole("link", { name: "sluis" })).toBeVisible();
  expect(await bar(page).getAttribute("data-tauri-drag-region")).toBeNull();
  expect((await search(page).boundingBox())!.height).toBe(36);
});
