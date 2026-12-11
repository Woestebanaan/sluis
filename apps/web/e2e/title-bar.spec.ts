/**
 * The top bar as the window's title bar, in the desktop app's own window (PLAN.md milestone 25;
 * docs/notes/desktop.md, "The top bar in the title bar" and "On Windows and Linux too"). The
 * shell says on which system on the root element before the page loads; here a script does the
 * same. The window itself, the Mac's three buttons and the dragging are the shell's and aren't in
 * a browser. On Windows and Linux the page draws the window's buttons at its right end and the
 * app's icon at its left, and a stand-in for the shell's invoke records what the buttons ask.
 */
import { expect, test, type Page } from "@playwright/test";

const bar = (page: Page) => page.locator('[data-slot="top-bar"]');
const search = (page: Page) => bar(page).getByRole("button", { name: /Search or run a command/ });
/** The window's third button ends 73 points from the left (the shell's WINDOW_BUTTONS). */
const BUTTONS_END = 73;

/** As the shell's own script does it (main.rs, TITLE_BAR): the root element may not be there yet. */
const markTitleBar = (page: Page, system: string) =>
  page.addInitScript((name) => {
    const mark = () => {
      document.documentElement.dataset.titleBar = name;
    };
    if (document.documentElement) mark();
    else
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        observer.disconnect();
        mark();
      }).observe(document, { childList: true });
  }, system);

test.describe("in the desktop app's window on a Mac", () => {
  test.beforeEach(async ({ page }) => {
    await markTitleBar(page, "mac");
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
    // The system's own buttons are there: the page draws none, and no mark either.
    await expect(bar(page).getByRole("button", { name: "Minimize" })).toHaveCount(0);
    await expect(bar(page).locator('[data-slot="title-bar-mark"]')).toHaveCount(0);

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

/** A stand-in for the shell's invoke: it records each command, and answers is_maximized from window.__maximized. */
const standInShell = (page: Page) =>
  page.addInitScript(() => {
    const calls: string[] = [];
    Object.assign(window, {
      __calls: calls,
      __maximized: false,
      __TAURI_INTERNALS__: {
        invoke: (command: string) => {
          calls.push(command);
          return Promise.resolve(command === "plugin:window|is_maximized" ? (window as unknown as { __maximized: boolean }).__maximized : undefined);
        },
      },
    });
  });
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls.filter((command) => command.startsWith("plugin:window|") && command !== "plugin:window|is_maximized"));
const windowButton = (page: Page, name: string) => page.locator('[data-slot="window-buttons"]').getByRole("button", { name, exact: true });

for (const system of ["windows", "linux"]) {
  test.describe(`in the desktop app's window on ${system === "windows" ? "Windows" : "Linux"}`, () => {
    test.beforeEach(async ({ page }) => {
      await markTitleBar(page, system);
      await standInShell(page);
    });

    test("the top bar is the title bar, with the app's icon at its left end and the window's three buttons at its right", async ({ page }) => {
      await page.goto("/views/list");
      await expect(bar(page)).toBeVisible();
      expect((await bar(page).boundingBox())?.height).toBe(38);
      await expect(bar(page)).toHaveAttribute("data-tauri-drag-region", "deep");
      await expect(bar(page).getByRole("link")).toHaveCount(0);

      // Minimize, Maximize and Close, 46 wide, from the bar's top to its border, the last at the window's edge.
      const width = page.viewportSize()!.width;
      const boxes = await Promise.all(["Minimize", "Maximize", "Close"].map(async (name) => (await windowButton(page, name).boundingBox())!));
      for (const box of boxes) {
        expect(box.width).toBe(46);
        expect(box.y).toBe(0);
        expect(box.height).toBe(37);
      }
      expect(boxes[2]!.x + boxes[2]!.width).toBe(width);
      expect(boxes[1]!.x).toBe(boxes[0]!.x + 46);

      // The app's icon at the left end, 8 points in (the bar's pl-2) and centred in the bar: the
      // corner a Windows or Linux title bar carries it in.
      const mark = page.locator('[data-slot="title-bar-mark"]');
      await expect(mark).toBeVisible();
      const markBox = (await mark.boundingBox())!;
      expect(markBox.x).toBe(8);
      expect(markBox.width).toBe(20);
      expect(markBox.height).toBe(20);
      expect(markBox.y).toBeGreaterThanOrEqual(7.5);
      expect(markBox.y).toBeLessThanOrEqual(9.5);

      // Small, as on a Mac, and the icon, the search and the sync button before the buttons.
      const field = (await search(page).boundingBox())!;
      expect(field.height).toBe(24);
      const sync = (await bar(page).getByRole("button", { name: /Sync now/ }).boundingBox())!;
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(field.x);
      expect(field.x + field.width).toBeLessThanOrEqual(sync.x);

      // Each asks the shell, for the window the page is in.
      await windowButton(page, "Minimize").click();
      await windowButton(page, "Maximize").click();
      await windowButton(page, "Close").click();
      expect(await calls(page)).toEqual(["plugin:window|minimize", "plugin:window|toggle_maximize", "plugin:window|close"]);

      // Once the window is maximized the middle one restores it: the page asks again when its size changes.
      await page.evaluate(() => Object.assign(window, { __maximized: true }));
      await page.setViewportSize({ width: width - 10, height: 700 });
      await expect(windowButton(page, "Restore")).toBeVisible();
      await expect(windowButton(page, "Maximize")).toHaveCount(0);

      // The search still opens.
      await search(page).click();
      await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
    });

    test("on a narrow window the icon, the search, the sync button and the window's buttons all fit", async ({ page }) => {
      await page.setViewportSize({ width: 520, height: 700 });
      await page.goto("/views/list");
      const field = (await search(page).boundingBox())!;
      const sync = (await bar(page).getByRole("button", { name: /Sync now/ }).boundingBox())!;
      const mark = page.locator('[data-slot="title-bar-mark"]');
      await expect(mark).toBeVisible();
      const markBox = (await mark.boundingBox())!;
      const close = (await windowButton(page, "Close").boundingBox())!;
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(field.x);
      expect(field.x).toBeGreaterThanOrEqual(0);
      expect(field.x + field.width).toBeLessThanOrEqual(sync.x);
      expect(sync.x + sync.width).toBeLessThanOrEqual(close.x - 2 * 46);
      expect(close.x + close.width).toBe(520);
    });

    test("a page without the top bar still has a bar to move the window by, with the icon and its buttons", async ({ page }) => {
      await page.goto("/nowhere-at-all");
      await expect(page.getByText("There's nothing at this address.")).toBeVisible();
      const bare = page.locator('[data-slot="bare-title-bar"]');
      await expect(bare).toHaveAttribute("data-tauri-drag-region", "deep");
      const mark = bare.locator('[data-slot="title-bar-mark"]');
      await expect(mark).toBeVisible();
      // At the bare bar's left end, as in the top bar.
      expect((await mark.boundingBox())!.x).toBe(8);
      await expect(windowButton(page, "Close")).toBeVisible();
    });
  });
}

test("in a browser the top bar keeps the mark and marks nothing to drag", async ({ page }) => {
  await page.goto("/views/list");
  await expect(bar(page).getByRole("link", { name: "sluis" })).toBeVisible();
  expect(await bar(page).getAttribute("data-tauri-drag-region")).toBeNull();
  expect((await search(page).boundingBox())!.height).toBe(36);
  await expect(page.locator('[data-slot="window-buttons"]')).toHaveCount(0);
  await expect(page.locator('[data-slot="title-bar-mark"]')).toHaveCount(0);
  await page.goto("/nowhere-at-all");
  await expect(page.getByText("There's nothing at this address.")).toBeVisible();
  await expect(page.locator('[data-slot="bare-title-bar"]')).toHaveCount(0);
});
