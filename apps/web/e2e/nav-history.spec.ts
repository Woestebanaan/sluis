/**
 * The back and forward arrows in the top bar (components/nav-history.tsx), as VS Code's title
 * bar has them: they walk the pages visited, and each sits disabled at its end of the trail. The
 * pages are reached through the menu on the left, as a person would reach them.
 */
import { expect, test, type Page } from "@playwright/test";

const history = (page: Page) => page.locator('[data-slot="nav-history"]');
const back = (page: Page) => history(page).getByRole("button", { name: "Go back" });
const forward = (page: Page) => history(page).getByRole("button", { name: "Go forward" });
const view = (page: Page, name: string) => page.locator('nav[aria-label="Menu"]').getByRole("link", { name, exact: true });

test("the arrows sit disabled on a page nothing precedes, and walk the pages visited", async ({ page }) => {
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

  // A new page after going back throws the forward ones away, as a browser's own history does.
  await view(page, "Planning").click();
  await expect(page).toHaveURL(/\/views\/plan/);
  await expect(forward(page)).toBeDisabled();
});

test("Alt+Left and Alt+Right do the same, and do nothing at the ends, as in VS Code", async ({ page }) => {
  await page.goto("/views/list");
  await view(page, "Board").click();
  await view(page, "Graph").click();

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
});