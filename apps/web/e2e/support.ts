/**
 * What every browser spec starts from (docs/code-map.md, "Tests"): `test` puts the sample data
 * back before each test and fails a test whose page throws, so no spec says either by itself and
 * none leaves its changes to the next one. Also the e2e api's address, for its `/__test/*` routes
 * (apps/api/src/e2e-server.ts), and the few places on the page most specs look at.
 */
import { expect, test as base, type Page } from "@playwright/test";

/** The e2e api (playwright.config.ts), asked directly for what only a test may do. */
export const API = "http://127.0.0.1:18080";

export const test = base.extend<{ sampleData: void }>({
  sampleData: [
    async ({ page, request }, use) => {
      page.on("pageerror", (error) => {
        throw error;
      });
      expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
      await use();
    },
    { auto: true },
  ],
});

export { expect };

/** The details beside a view, of the item that's open. */
export const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
/** A field in the details, by its name in the code: "title", "points". */
export const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
/** The list with an item's details open. */
export const openItem = (page: Page, id: string) => page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
export const toast = (page: Page, text: string | RegExp) => page.locator('[data-slot="toast"]').filter({ hasText: text });
export const commandMenu = (page: Page) => page.getByRole("dialog", { name: "Search or run a command" });
/** A setting's row on the Settings page, by its id. */
export const settingRow = (page: Page, id: string) => page.getByRole("main").locator(`[data-setting="${id}"]`);
