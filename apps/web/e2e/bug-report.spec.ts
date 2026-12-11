/**
 * Report a bug (PLAN.md section 15, "Reporting a bug"): the top bar's bug opens the dialog with a
 * screenshot of the page, Open GitHub issue form opens sluis's new-issue form with the report in
 * its address and copies the screenshot, and closing keeps the report until Discard. GitHub
 * isn't asked: its address answers with a stand-in page here.
 */
import { expect, test, type Page } from "@playwright/test";

const bugButton = (page: Page) => page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Report a bug" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Report a bug" });
const happened = (page: Page) => dialog(page).getByLabel("What happened?");

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.route("https://github.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>GitHub</title>" }));
  await page.goto("/views/list");
  await expect(page.locator('[data-row="jira:SHOP-14"]')).toBeVisible();
});

test("the bug opens a report with a screenshot of the page and the technical details", async ({ page }) => {
  await bugButton(page).click();
  await expect(dialog(page)).toBeVisible();
  // Straight to what happened.
  await expect(happened(page)).toBeFocused();
  const shot = dialog(page).getByRole("img", { name: "The page as it was when the report started" });
  await expect(shot).toBeVisible({ timeout: 15_000 });
  // The whole window, at the screen's own sharpness.
  const size = await shot.evaluate((image: HTMLImageElement) => ({ width: image.naturalWidth, height: image.naturalHeight }));
  const window = await page.evaluate(() => ({ width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio }));
  expect(size).toEqual(window);

  await dialog(page).getByText("Technical details").click();
  const details = dialog(page).getByLabel("Technical details");
  await expect(details).toContainText("- Window: a browser");
  await expect(details).toContainText("- Page: /views/list");
  await expect(details).toContainText("Last sync:");
});

test("Open GitHub issue form opens sluis's form with the report, copies the screenshot, and starts a new report", async ({ page }) => {
  await bugButton(page).click();
  await expect(dialog(page).getByRole("button", { name: "Copy screenshot" })).toBeVisible({ timeout: 15_000 });
  await dialog(page).getByLabel("Summary").fill("The list stays empty");
  await happened(page).fill("No rows after a sync.");
  await dialog(page).getByLabel("Steps to reproduce (optional)").fill("1. Sync now\n2. Open the list");

  const popup = page.waitForEvent("popup");
  await dialog(page).getByRole("link", { name: "Open GitHub issue form" }).click();
  const github = new URL((await popup).url());
  expect(`${github.origin}${github.pathname}`).toBe("https://github.com/Woestebanaan/sluis/issues/new");
  expect(github.searchParams.get("title")).toBe("The list stays empty");
  // Nothing that needs a permission on sluis's repository: GitHub would answer 404.
  expect([...github.searchParams.keys()]).toEqual(["title", "body"]);
  const body = github.searchParams.get("body") ?? "";
  expect(body).toContain("### What happened?\n\nNo rows after a sync.");
  expect(body).toContain("### Steps to reproduce\n\n1. Sync now\n2. Open the list");
  expect(body).toContain("### Screenshot\n\n<!-- Paste the screenshot here");
  expect(body).toContain("### Technical details\n\n- sluis ");

  await expect(page.getByText("GitHub's issue form is open in your browser")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  const copied = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap((item) => item.types));
  expect(copied).toContain("image/png");

  // It's GitHub's now: the next report starts empty.
  await bugButton(page).click();
  await expect(happened(page)).toHaveValue("");
  await expect(dialog(page).getByLabel("Summary")).toHaveValue("");
});

test("closing keeps the report, Discard empties it, and the shortcut opens the form", async ({ page }) => {
  await bugButton(page).click();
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
  await dialog(page).getByRole("button", { name: "Remove screenshot" }).click({ timeout: 15_000 });
  await expect(dialog(page).getByText("No screenshot: the report goes without one.")).toBeVisible();

  const popup = page.waitForEvent("popup");
  await happened(page).press("ControlOrMeta+Enter");
  const body = new URL((await popup).url()).searchParams.get("body") ?? "";
  expect(body).toContain("The board's columns overlap.");
  expect(body).not.toContain("### Screenshot");
  await expect(dialog(page)).toBeHidden();

  await bugButton(page).click();
  await happened(page).fill("Something else");
  await dialog(page).getByRole("button", { name: "Discard" }).click();
  await expect(dialog(page)).toBeHidden();
  await bugButton(page).click();
  await expect(happened(page)).toHaveValue("");
});
