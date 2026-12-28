/**
 * Report a bug (PLAN.md section 15, "Reporting a bug"): the top bar's bug takes a screenshot of
 * the window and opens the report, Open GitHub issue form opens sluis's new-issue form with the
 * report in its address and copies the screenshot, with the report left open as it was, and
 * closing keeps the report, with a dot on the bug, until Discard.
 * In a browser the page draws itself; in the app's window the shell takes the window's own
 * pixels, and a stand-in takes the shell's place here (`__TAURI_INTERNALS__`, as in
 * updates.spec.ts), answering with a plain white image. Hide and Mark boxes are drawn on that, in the report, and
 * looked for, pixel by pixel, in what reaches the clipboard. GitHub isn't asked: its address
 * answers with a stand-in page here.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

declare global {
  interface Window {
    /** The stand-in shell's screenshots: for each, whether tooltips were hidden while it was taken, and how many dialogs were on the page, a closing one too. */
    screenshots: { hidden: boolean; dialogs: number }[];
  }
}

const bugButton = (page: Page) => page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Report a bug" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Report a bug" });
const happened = (page: Page) => dialog(page).getByLabel("What happened?");
const preview = (page: Page) => dialog(page).getByRole("img", { name: "The window as it was when the report started" });

/** The stand-in shell's screenshot: this size, white all over. */
const SHOT = { width: 400, height: 300 };

/** A stand-in for the shell in the window, which answers only the screenshot. */
async function withShell(page: Page) {
  await page.addInitScript((size) => {
    window.screenshots = [];
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (command: string) => {
          if (command !== "screenshot") throw `The page may not ask for ${command}.`;
          window.screenshots.push({ hidden: "screenshot" in document.documentElement.dataset, dialogs: document.querySelectorAll('[data-slot="dialog-content"]').length });
          const canvas = new OffscreenCanvas(size.width, size.height);
          const context = canvas.getContext("2d")!;
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, size.width, size.height);
          return (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer();
        },
      },
    });
  }, SHOT);
}

/** Draws a box on the report's screenshot, between two points given as parts of its width and height. */
async function drawBox(page: Page, from: [number, number], to: [number, number]) {
  const stage = dialog(page).getByRole("img", { name: /^The screenshot to draw on/ });
  // Brings it into sight in the report, and waits for the dialog to stop moving in.
  await stage.scrollIntoViewIfNeeded();
  await stage.click({ trial: true });
  const area = (await stage.boundingBox())!;
  await page.mouse.move(area.x + area.width * from[0], area.y + area.height * from[1]);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * to[0], area.y + area.height * to[1], { steps: 5 });
  await page.mouse.up();
}

/** The PNG on the clipboard: its size, and its pixels at these points and along this row. */
const clipboardPixels = (page: Page, points: [number, number][], row: { y: number; from: number; to: number }) =>
  page.evaluate(
    async ({ points, row }) => {
      const [item] = await navigator.clipboard.read();
      const bitmap = await createImageBitmap(await item!.getType("image/png"));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
      return {
        width: bitmap.width,
        height: bitmap.height,
        points: points.map(([x, y]) => at(x, y)),
        row: Array.from({ length: row.to - row.from }, (_, index) => at(row.from + index, row.y)),
      };
    },
    { points, row },
  );

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>GitHub</title>" }));
});

async function openList(page: Page) {
  await page.goto("/views/list");
  await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
}

test("in a browser the page draws itself for the screenshot, says so, and the report has the technical details", async ({ page }) => {
  await openList(page);
  await bugButton(page).click();
  // The screenshot comes first, then the dialog, straight to what happened.
  await expect(dialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(happened(page)).toBeFocused();
  await expect(preview(page)).toBeVisible();
  // The whole window, at the screen's own sharpness.
  const size = await preview(page).evaluate((image: HTMLImageElement) => ({ width: image.naturalWidth, height: image.naturalHeight }));
  const window = await page.evaluate(() => ({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio }));
  expect(size).toEqual(window);
  await expect(dialog(page).getByText(/the page drew itself: close to what you see, but not the same pixels/)).toBeVisible();

  await dialog(page).getByText("Technical details").click();
  const details = dialog(page).getByLabel("Technical details");
  await expect(details).toContainText("- Window: a browser");
  await expect(details).toContainText("- Page: /views/list");
  await expect(details).toContainText("Last sync:");
});

test("in the app's window the shell takes the screenshot, with tooltips hidden, and Retake takes it again", async ({ page }) => {
  await withShell(page);
  await openList(page);
  await bugButton(page).click();
  await expect(preview(page)).toBeVisible({ timeout: 15_000 });
  // The shell's own pixels, as they came, and nothing said about the page drawing itself.
  expect(await preview(page).evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([SHOT.width, SHOT.height]);
  await expect(dialog(page).getByText(/not the same pixels/)).toHaveCount(0);
  expect(await page.evaluate(() => window.screenshots)).toEqual([{ hidden: true, dialogs: 0 }]);
  expect(await page.evaluate(() => "screenshot" in document.documentElement.dataset)).toBe(false);

  await happened(page).fill("The board's columns overlap.");
  await dialog(page).getByRole("button", { name: "Retake screenshot" }).click();
  await expect(happened(page)).toHaveValue("The board's columns overlap.");
  // The report steps aside for it.
  expect(await page.evaluate(() => window.screenshots)).toEqual([
    { hidden: true, dialogs: 0 },
    { hidden: true, dialogs: 0 },
  ]);
});

test("the command menu's Report a bug starts a report, once the menu has gone from the screenshot", async ({ page }) => {
  await withShell(page);
  await openList(page);
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  const menu = page.getByRole("dialog", { name: "Search or run a command" });
  await menu.getByRole("combobox").fill("report a bug");
  await menu.getByRole("option", { name: "Report a bug", exact: true }).click();
  await expect(happened(page)).toBeFocused({ timeout: 15_000 });
  await expect(preview(page)).toBeVisible();
  await expect(menu).toBeHidden();
  expect(await page.evaluate(() => window.screenshots)).toEqual([{ hidden: true, dialogs: 0 }]);
});

test("Hide and Mark boxes are drawn on the screenshot, can be undone, and are in the image that's copied", async ({ page }) => {
  await withShell(page);
  await openList(page);
  await bugButton(page).click();
  await expect(preview(page)).toBeVisible({ timeout: 15_000 });
  const counted = dialog(page).getByRole("status", { name: "Boxes on the screenshot" });

  // Hide is what a box does first.
  await drawBox(page, [0.1, 0.1], [0.5, 0.5]);
  await expect(counted).toHaveText("1 hidden");
  await dialog(page).getByRole("radio", { name: "Mark" }).click();
  await drawBox(page, [0.6, 0.6], [0.9, 0.9]);
  await expect(counted).toHaveText("1 hidden, 1 marked");
  // A click isn't a box.
  await drawBox(page, [0.3, 0.8], [0.3, 0.8]);
  await expect(counted).toHaveText("1 hidden, 1 marked");

  // Undo, while no field has the focus; in a field it's the field's own.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(counted).toHaveText("1 hidden");
  await happened(page).fill("Boxes");
  await happened(page).press("ControlOrMeta+z");
  await expect(counted).toHaveText("1 hidden");
  // There are no Undo or Clear buttons: Ctrl/⌘+Z is the undo.
  await expect(dialog(page).getByRole("button", { name: /^(Undo|Clear)$/ })).toHaveCount(0);
  await drawBox(page, [0.6, 0.6], [0.9, 0.9]);
  await expect(counted).toHaveText("1 hidden, 1 marked");

  await dialog(page).getByRole("button", { name: "Copy screenshot" }).click();
  await expect(dialog(page).getByRole("status").filter({ hasText: "The screenshot is copied" })).toBeVisible();
  // The hidden part is black in the image itself; the rest is as it was; the mark's red frame runs along its box's left edge, about 240 pixels in.
  const copied = await clipboardPixels(
    page,
    [
      [120, 90],
      [20, 15],
      [300, 225],
    ],
    { y: 225, from: 225, to: 255 },
  );
  expect([copied.width, copied.height]).toEqual([SHOT.width, SHOT.height]);
  expect(copied.points).toEqual([BLACK, WHITE, WHITE]);
  expect(copied.row.some(([red, green, blue]) => red! > 200 && green! < 120 && blue! < 120)).toBe(true);
});

test("Open GitHub issue form opens sluis's form with the report, copies the screenshot, and keeps the report open", async ({ page }) => {
  await openList(page);
  await bugButton(page).click();
  await expect(dialog(page).getByRole("button", { name: "Copy screenshot" })).toBeVisible({ timeout: 15_000 });
  await dialog(page).getByLabel("Summary").fill("The list stays empty");
  await happened(page).fill("No rows after a sync.");
  await dialog(page).getByLabel("Steps to reproduce (optional)").fill("1. Sync now\n2. Open the list");

  const popup = page.waitForEvent("popup");
  await dialog(page).getByRole("link", { name: "Open GitHub issue form" }).click();
  const github = new URL((await popup).url());
  expect(`${github.origin}${github.pathname}`).toBe("https://github.com/smeding-cloud/sluis/issues/new");
  expect(github.searchParams.get("title")).toBe("The list stays empty");
  // Nothing that needs a permission on sluis's repository: GitHub would answer 404.
  expect([...github.searchParams.keys()]).toEqual(["title", "body"]);
  const body = github.searchParams.get("body") ?? "";
  expect(body).toContain("### What happened?\n\nNo rows after a sync.");
  expect(body).toContain("### Steps to reproduce\n\n1. Sync now\n2. Open the list");
  expect(body).toContain("### Screenshot\n\n<!-- Paste the screenshot here");
  expect(body).toContain("### Technical details\n\n- sluis ");

  // The button says the screenshot is copied, for a moment, and the report stays as it was.
  await expect(dialog(page).getByRole("link", { name: "Screenshot copied" })).toBeVisible();
  await expect(dialog(page).getByRole("link", { name: "Open GitHub issue form" })).toBeVisible({ timeout: 10_000 });
  const copied = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  expect(copied).toContain("image/png");
  await expect(dialog(page).getByLabel("Summary")).toHaveValue("The list stays empty");
  await expect(happened(page)).toHaveValue("No rows after a sync.");
  await expect(dialog(page).getByRole("button", { name: "Copy screenshot" })).toBeVisible();

  // Closed, the bug has a dot while the report is kept; Discard takes both away.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId("bug-report-kept")).toBeVisible();
  await expect(bugButton(page)).toHaveAccessibleName("Report a bug: yours is kept");
  await bugButton(page).click();
  await expect(happened(page)).toHaveValue("No rows after a sync.");
  await dialog(page).getByRole("button", { name: "Discard" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByTestId("bug-report-kept")).toHaveCount(0);
  await expect(bugButton(page)).toHaveAccessibleName("Report a bug");
});

test("closing keeps the report, Discard empties it, and the shortcut opens the form", async ({ page }) => {
  await openList(page);
  await bugButton(page).click();
  await expect(happened(page)).toBeVisible({ timeout: 15_000 });
  await happened(page).fill("The board's columns overlap.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();

  await bugButton(page).click();
  await expect(happened(page)).toHaveValue("The board's columns overlap.");
  await dialog(page).getByRole("button", { name: "Copy report" }).click();
  await expect(dialog(page).getByRole("status").filter({ hasText: "The report is copied" })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text.startsWith("# The board's columns overlap.\n\n### What happened?")).toBe(true);

  // The screenshot can go, and come back.
  await dialog(page).getByRole("button", { name: "Remove screenshot" }).click();
  await expect(dialog(page).getByText("No screenshot: the report goes without one.")).toBeVisible();

  const popup = page.waitForEvent("popup");
  await happened(page).press("Control+Enter");
  const body = new URL((await popup).url()).searchParams.get("body") ?? "";
  expect(body).toContain("The board's columns overlap.");
  expect(body).not.toContain("### Screenshot");
  // Without a screenshot, the button says only that the form is open.
  await expect(dialog(page).getByRole("link", { name: "Form opened" })).toBeVisible();
  await expect(happened(page)).toHaveValue("The board's columns overlap.");

  await happened(page).fill("Something else");
  await dialog(page).getByRole("button", { name: "Discard" }).click();
  await expect(dialog(page)).toBeHidden();
  await bugButton(page).click();
  await expect(happened(page)).toHaveValue("", { timeout: 15_000 });
});
