/**
 * The filter's Connection (PLAN.md M40, "Several connections of one tool"): there while a tool
 * has more than one connection, since two sites of a tool can each have a project of one key,
 * which Project alone takes together. The sample data is one Jira site's and one Azure DevOps
 * organization's; here the api's meta is answered as it is but for a second Jira connection,
 * which has no items, and the api itself filters by what the page asks.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./support";

const filters = (page: Page) => page.getByRole("group", { name: "Filters" });
const filterMenu = (page: Page) => page.getByRole("dialog", { name: "Filter" });
const count = (page: Page) => page.getByRole("group", { name: "View" }).getByRole("status");
const queryLine = (page: Page) => filters(page).getByRole("textbox", { name: "Query" });

/** The api's meta as it answers, with a second Jira connection called Work. */
async function withSecondJira(page: Page) {
  await page.route("**/api/meta", async (route) => {
    const response = await route.fetch();
    const meta = (await response.json()) as { connections: object[] };
    await route.fulfill({ response, json: { ...meta, connections: [...meta.connections, { name: "work", tool: "jira", title: "Work", writable: false, tokenExpiry: null }] } });
  });
}

test.describe("the filter's Connection", () => {
  test("isn't there while each tool has one connection", async ({ page }) => {
    await page.goto("/views/list");
    await expect(count(page)).toHaveText("24 items");
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await expect(filterMenu(page).getByRole("option", { name: /^Tool/ })).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: /^Connection/ })).toHaveCount(0);
  });

  test("is there with two of one tool, and shows one site's items alone", async ({ page }) => {
    await withSecondJira(page);
    await page.goto("/views/list");
    await expect(count(page)).toHaveText("24 items");

    // Every connection by what it's called.
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await filterMenu(page).getByRole("option", { name: /^Connection/ }).click();
    await expect(filterMenu(page).getByPlaceholder("Find a connection")).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: "Azure DevOps", exact: true })).toBeVisible();
    await expect(filterMenu(page).getByRole("option", { name: "Work", exact: true })).toBeVisible();

    // The first site's items: Jira's in the sample, and none of Azure DevOps'.
    await filterMenu(page).getByRole("option", { name: "Jira", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/connections/);
    await expect(count(page)).toHaveText(/^\d+ items/);
    await expect(count(page)).not.toHaveText("24 items");
    await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
    await expect(page.locator('[data-row^="ado:"]')).toHaveCount(0);
    await expect(filters(page).getByRole("button", { name: /Connection.*Jira/ })).toBeVisible();

    // The query line says it by the connection's name, and reads what it's called.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(queryLine(page)).toHaveValue("connection = jira");
    await queryLine(page).fill("connection = Work");
    await queryLine(page).press("Enter");
    await expect(page.locator("[data-row]")).toHaveCount(0);
    await queryLine(page).fill("connection = home");
    await queryLine(page).press("Enter");
    await expect(filters(page)).toContainText(`There's no connection "home".`);
  });

  test("stays to be cleared when a view from before names one, with one connection a tool", async ({ page }) => {
    await page.goto(`/views/list?query=${encodeURIComponent(JSON.stringify({ connections: ["azureDevOps"] }))}`);
    await expect(filters(page).getByRole("button", { name: /Connection/ })).toBeVisible();
    await expect(page.locator('[data-row^="jira:"]')).toHaveCount(0);
    await expect(page.locator('[data-row^="ado:"]').first()).toBeVisible();
  });
});
