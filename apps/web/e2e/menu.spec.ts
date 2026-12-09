/**
 * The menu on the left: Activity, with how many drafts wait for me, and the count following a
 * change.
 */
import { expect, test } from "@playwright/test";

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

test("Activity says how many drafts wait for me, and follows a draft made elsewhere", async ({ page, request }) => {
  // Open drafts, and failed ones that want a Try again or a Discard, as on the activity page.
  const waiting = async () =>
    ((await (await request.get(`${API}/api/drafts?state=open,failed,out_of_date`)).json()) as { drafts: { state: string }[] }).drafts.filter((draft) => draft.state === "open" || draft.state === "failed").length;
  const named = (count: number) => (count === 0 ? "Activity" : `Activity: ${count} ${count === 1 ? "draft" : "drafts"} waiting for you`);

  // The page has to be listening before a draft is made elsewhere, and have read the drafts once:
  // with none waiting the menu says "Activity" from the start, so its name alone says neither.
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  const read = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/drafts" && response.request().method() === "GET");
  await page.goto("/views/board");
  await Promise.all([listening, read]);
  const activity = page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Activity/ });
  const before = await waiting();
  await expect(activity).toHaveAccessibleName(named(before));
  await expect(activity.getByTestId("activity-count")).toHaveCount(before === 0 ? 0 : 1);

  // A draft made elsewhere, as the agent does: the live update brings it to the count.
  const made = await request.post(`${API}/api/drafts`, { data: { drafts: [{ op: { kind: "update", itemId: "jira:SHOP-14", fields: { title: "Retitled in a draft" } }, reason: "Clearer." }] } });
  expect(made.ok()).toBe(true);
  await expect(activity).toHaveAccessibleName(named(before + 1));
  await expect(activity.getByTestId("activity-count")).toHaveText(String(before + 1));

  // The page it opens lists them first, with the same number.
  await activity.click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(activity).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("main").getByRole("heading", { name: /^Waiting for you/ })).toHaveText(`Waiting for you${before + 1}`);
});
