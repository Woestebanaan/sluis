/**
 * Notifications on the page (PLAN.md M27, step 8): Settings › Notifications, each kind a setting
 * saved once for the app (milestone 28), its Send a test in the app's own window, and a click on a notification opening what it's
 * about. The shell isn't here: in the app's window it brings the window forward and hands the
 * page a `sluis:open` event, which the tests send themselves; a stand-in `invoke` makes the page
 * take itself for the app's window. What the shell does is its own tests' (notifications.rs),
 * and the notify job's and the route the shell waits on are apps/worker's and apps/desktop's.
 */
import { expect, test, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

/** As in the app's own window: the shell's invoke is there, and says only what updates need. */
async function asTheAppsWindow(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (command: string) => {
          if (command === "update_state") return { current: "0.56.0", mode: "automatic", installs: "app", lastLook: null, state: "idle" };
          throw `The page may not ask for ${command}.`;
        },
      },
    });
  });
}

const section = (page: Page) => page.getByRole("main");
const kind = (page: Page, name: string) => section(page).getByRole("switch", { name });
/** What's in use, as the api says it: every notification setting, by its id. */
const saved = async (page: Page) => {
  const { values } = (await (await page.request.get("/api/settings")).json()) as { values: Record<string, unknown> };
  return Object.fromEntries(Object.entries(values).filter(([id]) => id.startsWith("notifications.")));
};

test("Settings › Notifications has every kind on and no comment's words, and saves a change for the app", async ({ page }) => {
  await page.goto("/settings?section=notifications");
  await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
  for (const name of ["Assigned to me", "Comments on mine", "The agent finished", "Sync trouble"]) await expect(kind(page, name)).toBeChecked();
  // Terminals' kind only while terminals are switched on.
  const kinds = page.getByRole("region", { name: "What sluis tells you about" });
  await expect(kinds.getByRole("switch", { name: "Sync trouble" })).toHaveCount(1);
  await expect(kinds.getByRole("switch", { name: "Terminals", exact: true })).toHaveCount(0);
  await expect(kind(page, "A comment's first words")).not.toBeChecked();

  await kind(page, "Comments on mine").click();
  await expect(kind(page, "Comments on mine")).not.toBeChecked();
  await kind(page, "A comment's first words").click();
  await expect(kind(page, "A comment's first words")).toBeChecked();
  await expect
    .poll(() => saved(page))
    .toEqual({ "notifications.assigned": true, "notifications.comment": false, "notifications.agent": true, "notifications.sync": true, "notifications.terminal": true, "notifications.commentPreview": true });
  // Each is a setting, saved as it's flipped: only the two that differ from the defaults are in settings.jsonc.
  const file = JSON.parse(((await (await page.request.get(`${API}/__test/settings-file`)).json()) as { text: string }).text) as Record<string, unknown>;
  expect(Object.fromEntries(Object.entries(file).filter(([id]) => id.startsWith("notifications.")))).toEqual({ "notifications.comment": false, "notifications.commentPreview": true });

  // Once for the app: another window, or the same one later, has it too.
  await page.reload();
  await expect(kind(page, "Comments on mine")).not.toBeChecked();
  await expect(kind(page, "A comment's first words")).toBeChecked();
  await expect(kind(page, "Assigned to me")).toBeChecked();
});

test("a browser shows no notifications and offers no test; the app's window sends one through the notify job", async ({ page }) => {
  await page.goto("/settings?section=notifications");
  await expect(section(page).getByText("This is a browser, which shows none")).toBeVisible();
  await expect(section(page).getByRole("button", { name: "Send a test" })).toHaveCount(0);

  await asTheAppsWindow(page);
  await page.reload();
  await expect(section(page).getByText("This is a browser, which shows none")).toHaveCount(0);
  await section(page).getByRole("button", { name: "Send a test" }).click();
  await expect(section(page).getByText("Sent. It shows in a moment")).toBeVisible();
});

test("a click on a notification opens its item, or the drafts, without loading the page again", async ({ page }) => {
  await asTheAppsWindow(page);
  await page.goto("/settings?section=notifications");
  // Kept on the window, as anything a full load would lose is.
  await page.evaluate(() => Object.assign(window, { stayed: true }));

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("sluis:open", { detail: { to: "item", id: "ado:1231" } })));
  await expect(page).toHaveURL(/\/views\/list\?.*focus=ado(%3A|:)1231/);
  await expect(page.getByRole("complementary", { name: "Work item details" })).toContainText("Show expected delivery date in the cart");

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("sluis:open", { detail: { to: "drafts" } })));
  await expect(page).toHaveURL(/\/activity$/);

  // Where it doesn't know, it stays.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("sluis:open", { detail: { to: "settings" } })));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("sluis:open", { detail: { to: "app" } })));
  await expect(page).toHaveURL(/\/activity$/);
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
});
