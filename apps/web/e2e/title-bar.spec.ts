/**
 * The top bar as the window's title bar, in the desktop app's own window (PLAN.md milestone 25;
 * docs/notes/desktop.md, "The top bar in the title bar" and "On Windows and Linux too"). The
 * shell says on which system on the root element before the page loads; here a script does the
 * same. The window itself and the Mac's three buttons are the shell's and aren't in a browser. On
 * Windows and Linux the page draws the window's buttons at its right end and the app's icon at
 * its left, and a stand-in for the shell records what the buttons ask, and what a press on the
 * bar asks by the rule of Tauri's own drag script.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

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

/**
 * A stand-in for the shell: its invoke records each command, and answers is_maximized from
 * window.__maximized. And the rule of the drag script Tauri puts in the window
 * (tauri-2.12.7/src/window/scripts/drag.js): a press with the left button inside
 * `data-tauri-drag-region="deep"` asks start_dragging, the second of a double click
 * internal_toggle_maximize, unless a link, a button, a field, something in the tab order or
 * something with a control's role lies between it and the region.
 */
const standInShell = (page: Page) =>
  page.addInitScript(() => {
    const calls: string[] = [];
    const invoke = (command: string) => {
      calls.push(command);
      return Promise.resolve(command === "plugin:window|is_maximized" ? (window as unknown as { __maximized: boolean }).__maximized : undefined);
    };
    Object.assign(window, { __calls: calls, __maximized: false, __TAURI_INTERNALS__: { invoke } });

    const clickable = (element: HTMLElement) =>
      ["A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "LABEL", "SUMMARY"].includes(element.tagName) ||
      (element.hasAttribute("contenteditable") && element.getAttribute("contenteditable") !== "false") ||
      (element.hasAttribute("tabindex") && element.getAttribute("tabindex") !== "-1") ||
      ["button", "link", "menuitem", "tab", "checkbox", "radio", "switch", "option"].includes(element.getAttribute("role") ?? "");
    const inDragRegion = (path: EventTarget[]) => {
      for (const element of path) {
        if (!(element instanceof HTMLElement)) continue;
        const region = element.getAttribute("data-tauri-drag-region");
        if (region === null) {
          if (clickable(element)) return false;
          continue;
        }
        if (region === "false") return false;
        if (region === "deep") return true;
        if (region === "" || region === "true") return element === path[0];
      }
      return false;
    };
    document.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || (event.detail !== 1 && event.detail !== 2) || !inDragRegion(event.composedPath())) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void invoke(event.detail === 2 ? "plugin:window|internal_toggle_maximize" : "plugin:window|start_dragging");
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

      // The shell's icon, served with the page.
      await expect.poll(() => mark.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);

      // Small, as on a Mac, and the icon, the search and the sync button before the buttons.
      const field = (await search(page).boundingBox())!;
      expect(field.height).toBe(24);
      const sync = (await bar(page).getByRole("button", { name: /Sync now/ }).boundingBox())!;
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(field.x);
      expect(field.x + field.width).toBeLessThanOrEqual(sync.x);
      expect(sync.x + sync.width).toBeLessThanOrEqual(boxes[0]!.x);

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

    test("a click on the app's icon does nothing, and a drag on it moves the window as the bar does", async ({ page }) => {
      await page.goto("/views/list");
      const mark = page.locator('[data-slot="title-bar-mark"]');
      await expect(mark).toBeVisible();
      // A plain picture: not a link or a button, not in the tab order, and not one the browser drags.
      expect(await mark.evaluate((image) => image.tagName)).toBe("IMG");
      await expect(mark).toHaveAttribute("alt", "");
      await expect(mark).toHaveAttribute("draggable", "false");
      expect(await mark.getAttribute("tabindex")).toBeNull();
      expect(await mark.getAttribute("role")).toBeNull();

      // A press on it starts the window's move, as anywhere else on the bar; a click goes nowhere and opens nothing.
      const address = page.url();
      await mark.click();
      expect(await calls(page)).toEqual(["plugin:window|start_dragging"]);
      expect(page.url()).toBe(address);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(mark).not.toBeFocused();

      // A double click maximizes the window, as on the rest of the bar.
      await mark.dblclick();
      expect(await calls(page)).toEqual(["plugin:window|start_dragging", "plugin:window|start_dragging", "plugin:window|internal_toggle_maximize"]);

      // The stand-in's rule leaves the bar's buttons to themselves.
      await windowButton(page, "Minimize").click();
      expect((await calls(page)).at(-1)).toBe("plugin:window|minimize");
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
      // At the bare bar's left end, as in the top bar, and a press on it moves the window there too.
      expect((await mark.boundingBox())!.x).toBe(8);
      await mark.click();
      expect(await calls(page)).toEqual(["plugin:window|start_dragging"]);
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
