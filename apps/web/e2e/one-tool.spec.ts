/**
 * The app with one tool in use (PLAN.md M40, part 2: "One tool alone"): it names no tool beside
 * an item and offers none to filter or group by, and calls things by that tool's own words.
 * The sample data is Jira's and Azure DevOps'; here the api's meta is answered as it is but for
 * the tools in use, which is all the app goes by.
 */
import type { Page } from "@playwright/test";
import { details, expect, test } from "./support";

const filters = (page: Page) => page.getByRole("group", { name: "Filters" });
const filterMenu = (page: Page) => page.getByRole("dialog", { name: "Filter" });
const viewTools = (page: Page) => page.getByRole("group", { name: "View" });
const fieldNames = (page: Page) => details(page).locator("dt");

/** The api's meta as it answers, with these as the tools in use. */
async function withToolsInUse(page: Page, tools: string[]) {
  await page.route("**/api/meta", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...((await response.json()) as object), tools } });
  });
}

test.describe("the tools in use", () => {
  test("with two, a tool is there to filter by, to group by and to show, and only those two", async ({ page }) => {
    await page.goto("/views/list");
    await expect(viewTools(page).getByRole("status")).toHaveText("24 items");

    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await filterMenu(page).getByRole("option", { name: /^Tool/ }).click();
    await expect(filterMenu(page).getByRole("option", { name: "Jira", exact: true })).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: "Azure DevOps", exact: true })).toBeVisible();
    // GitHub isn't connected and has no items here, so it isn't offered.
    await expect(filterMenu(page).getByRole("option", { name: "GitHub", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");

    await viewTools(page).getByRole("button", { name: "Columns" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Tool", exact: true })).toBeVisible();
    // Jira says sprint and labels, Azure DevOps iteration and tags: where they differ, the app's own words.
    await expect(page.getByRole("menuitemcheckbox", { name: "Sprint", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitemcheckbox", { name: "Tags", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await expect(fieldNames(page).filter({ hasText: /^Project$/ })).toHaveCount(1);
    await expect(fieldNames(page).filter({ hasText: /^Tool$/ })).toHaveCount(1);
  });

  test("with one, no tool is named: not in the filter, the list's menus or an item's details", async ({ page }) => {
    await withToolsInUse(page, ["jira"]);
    await page.goto("/views/list");
    await expect(viewTools(page).getByRole("status")).toHaveText("24 items");

    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await expect(filterMenu(page).getByRole("option", { name: /^Project/ })).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: /^Tool/ })).toHaveCount(0);
    // Jira's own words: a sprint and labels.
    await expect(filterMenu(page).getByRole("option", { name: /^Sprint/ })).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: /^Labels/ })).toBeVisible();
    await page.keyboard.press("Escape");

    await viewTools(page).getByRole("button", { name: "Columns" }).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Project", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitemcheckbox", { name: "Tool", exact: true })).toHaveCount(0);
    await expect(page.getByRole("menuitemcheckbox", { name: "Labels", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    await viewTools(page).getByRole("combobox", { name: "Group by" }).click();
    await expect(page.getByRole("option", { name: "Project", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Tool", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The dot that says whose an item is, before its id, is gone.
    await expect(page.locator('[data-row="jira:jira/SHOP-14"] [title="Jira"]')).toHaveCount(0);

    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await expect(fieldNames(page).filter({ hasText: /^Project$/ })).toHaveCount(1);
    await expect(fieldNames(page).filter({ hasText: /^Tool$/ })).toHaveCount(0);
  });

  test("with one that calls a sprint an iteration, the filter and the list's column do too", async ({ page }) => {
    await withToolsInUse(page, ["azure-devops"]);
    await page.goto("/views/list");
    await expect(viewTools(page).getByRole("status")).toHaveText("24 items");

    await expect(page.getByRole("columnheader", { name: "Iteration" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Sprint" })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "Tags" })).toBeVisible();

    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await filterMenu(page).getByRole("option", { name: /^Iteration/ }).click();
    await expect(filterMenu(page).getByPlaceholder("Find an iteration")).toBeVisible();
  });

  test("a filter on a tool from before stays to be cleared, with one tool in use", async ({ page }) => {
    await withToolsInUse(page, ["jira"]);
    await page.goto(`/views/list?query=${encodeURIComponent(JSON.stringify({ sources: ["azure-devops"] }))}`);
    await expect(filters(page).getByRole("button", { name: /Tool/ })).toBeVisible();
  });
});
