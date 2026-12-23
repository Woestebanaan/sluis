/**
 * The back and forward arrows in the top bar (components/nav-history.tsx), as VS Code's title
 * bar has them: they walk the trail behind, and each sits disabled at its end of the trail. The
 * pages are reached through the menu on the left, as a person would reach them.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

/** The start page, which a page that isn't there links to. */
const START = /:14173\/$/;
const history = (page: Page) => page.getByRole("group", { name: "Page history" });
const back = (page: Page) => history(page).getByRole("button", { name: "Go back" });
const forward = (page: Page) => history(page).getByRole("button", { name: "Go forward" });
const view = (page: Page, name: string) => page.locator('nav[aria-label="Menu"]').getByRole("link", { name, exact: true });

test("the arrows sit disabled on a page nothing precedes, and walk the trail behind", async ({ page }) => {
  await page.goto("/views/list");
  await expect(history(page)).toBeVisible();
  await expect(back(page)).toBeDisabled();
  await expect(forward(page)).toBeDisabled();

  // Beside the search field, as VS Code's command center has them: after the mark, before the field.
  const arrows = (await history(page).boundingBox())!;
  const mark = (await page.getByRole("link", { name: "sluis" }).boundingBox())!;
  const field = (await page.getByRole("button", { name: /Search or run a command/ }).boundingBox())!;
  expect(mark.x + mark.width).toBeLessThanOrEqual(arrows.x);
  expect(arrows.x + arrows.width).toBeLessThanOrEqual(field.x);

  // Board, then Graph, through the menu: each push leaves the trail behind, and nothing forward.
  await view(page, "Board").click();
  await expect(page).toHaveURL(/\/views\/board/);
  await expect(back(page)).toBeEnabled();
  await expect(forward(page)).toBeDisabled();
  await view(page, "Graph").click();
  await expect(page).toHaveURL(/\/views\/graph/);
  await expect(back(page)).toBeEnabled();
  await expect(forward(page)).toBeDisabled();

  // Back walks the trail, Graph to Board to List; forward follows it again.
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/board/);
  await expect(forward(page)).toBeEnabled();
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/list/);
  await expect(back(page)).toBeDisabled();
  await forward(page).click();
  await expect(page).toHaveURL(/\/views\/board/);
  await forward(page).click();
  await expect(page).toHaveURL(/\/views\/graph/);
  await expect(forward(page)).toBeDisabled();

  // A new page after going back throws the forward ones away, as a browser's own history does:
  // from Board with Graph forward, Planning opens and forward closes; back lands on Board, not Graph.
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/board/);
  await expect(forward(page)).toBeEnabled();
  await view(page, "Planning").click();
  await expect(page).toHaveURL(/\/views\/plan/);
  await expect(forward(page)).toBeDisabled();
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/board/);
});

test("the mark follows a push from the page without the bar, so forward sits disabled when the bar comes back", async ({ page }) => {
  await page.goto("/views/gantt");
  const nothing = page.getByText("There's nothing at this address.");
  await expect(nothing).toBeVisible();

  // Into the app at the start page, on to Graph and Board, and back to the page without the bar: the trail lies behind, the rest forward.
  await page.getByRole("link", { name: "Open the start page" }).click();
  await expect(page).toHaveURL(START);
  await view(page, "Graph").click();
  await expect(page).toHaveURL(/\/views\/graph/);
  await view(page, "Board").click();
  await expect(page).toHaveURL(/\/views\/board/);
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/graph/);
  await expect(forward(page)).toBeEnabled();
  await back(page).click();
  await expect(page).toHaveURL(START);
  await back(page).click();
  await expect(nothing).toBeVisible();

  // Out again: the push drops the forward entries, all of them, so nothing lies forward
  // when the bar comes back — however high the mark sat while the bar was away.
  await page.getByRole("link", { name: "Open the start page" }).click();
  await expect(page).toHaveURL(START);
  await expect(forward(page)).toBeDisabled();
});

test("Alt+Left and Alt+Right do the same, and do nothing at the ends, as in VS Code", async ({ page }) => {
  await page.goto("/views/list");
  await view(page, "Board").click();
  await expect(page).toHaveURL(/\/views\/board/);
  await view(page, "Graph").click();
  await expect(page).toHaveURL(/\/views\/graph/);

  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page).toHaveURL(/\/views\/board/);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page).toHaveURL(/\/views\/list/);
  await expect(back(page)).toBeDisabled();
  // At the start of the trail, back has nowhere to go and stays put.
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page).toHaveURL(/\/views\/list/);

  await page.keyboard.press("Alt+ArrowRight");
  await expect(page).toHaveURL(/\/views\/board/);
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page).toHaveURL(/\/views\/graph/);
  await expect(forward(page)).toBeDisabled();
  // At the end of the trail, forward has nowhere to go and stays put.
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page).toHaveURL(/\/views\/graph/);
});

test("the keys stay out of a text field, where Alt+Left is the cursor's own", async ({ page }) => {
  await page.goto("/views/list");
  await view(page, "Board").click();
  await expect(page).toHaveURL(/\/views\/board/);

  // Open the menu the way a person does, by the search field in the bar.
  await page.getByRole("button", { name: /Search or run a command/ }).click();
  // The field is the dialog's combobox, the role cmdk gives the input; its own aria-labelledby
  // overrides the aria-label, so a label here would match the dialog's title, not the field.
  const field = page.getByRole("dialog").getByRole("combobox");
  // In the field the keys move the cursor (Option+Left on a Mac), not the page.
  await field.fill("checkout");
  await field.press("Alt+ArrowLeft");
  await expect(field).toHaveValue("checkout");
  await expect(page).toHaveURL(/\/views\/board/);
});

test("in the desktop app's window the arrows sit in the title bar, small and still walking the trail", async ({ page }) => {
  // As the shell's own script does it (main.rs, TITLE_BAR); the root element may not be there yet.
  await page.addInitScript(() => {
    const mark = () => {
      document.documentElement.dataset.titleBar = "linux";
    };
    if (document.documentElement) mark();
    else
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        observer.disconnect();
        mark();
      }).observe(document, { childList: true });
  });
  await page.goto("/views/list");
  await view(page, "Board").click();
  await expect(page).toHaveURL(/\/views\/board/);

  // Small as the sync button in the title bar, and the arrows still walk the trail.
  expect((await back(page).boundingBox())!.height).toBe(24);
  await back(page).click();
  await expect(page).toHaveURL(/\/views\/list/);
});