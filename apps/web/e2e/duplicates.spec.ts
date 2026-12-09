/**
 * Milestone 7's flows: possible duplicates with the judge's verdict in an item's details,
 * and deciding on each pair. The decision stays in this app; "Same work" on two items of one
 * tool drafts that tool's Duplicate link, which reaches it only once applied.
 */
import { expect, test, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const PAIR = "ado:1231~jira:SHOP-14";

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

const toast = (page: Page, text: string | RegExp) => page.locator('[data-slot="toast"]').filter({ hasText: text });
/** The selected item, in the sidebar beside every page. */
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });

test("an item's details show the judge's verdict and reason, and 'Same work' links the pair here", async ({ page, request }) => {
  await request.post(`${API}/__test/verdict`, { data: { pairId: PAIR, verdict: "duplicate", confidence: 0.93, reason: "Both show the expected delivery date in the cart." } });
  await page.goto("/views/list?focus=jira:SHOP-14");
  await details(page).getByRole("tab", { name: "Links" }).click();
  const pair = details(page).locator(`[data-pair="${PAIR}"]`);
  await expect(pair).toContainText("#1231");
  await expect(pair).toContainText("Duplicate93%");
  await expect(pair).toContainText("Between the tools");
  await expect(pair).toContainText("Both show the expected delivery date in the cart.");

  await pair.getByRole("button", { name: "Same work" }).click();
  await expect(toast(page, "Marked as the same work")).toContainText("SHOP-14 and #1231");
  await expect(pair).toHaveCount(0);
  // Stored here as a link between the tools, not in Jira or Azure DevOps: in the links above it.
  const links = details(page).getByRole("region", { name: "Links" });
  await expect(links).toContainText("#1231");
  await expect(links).toContainText("Cross-tool");
});

test("'Same work' on two items of one tool drafts that tool's Duplicate link, which its toast applies", async ({ page, request }) => {
  const pairId = "ado:1207~ado:1231";
  await request.post(`${API}/__test/verdict`, { data: { pairId, verdict: "duplicate", confidence: 0.9, reason: "Both are about the same work." } });
  await page.goto("/views/list?focus=ado:1231");
  await details(page).getByRole("tab", { name: "Links" }).click();
  await details(page).locator(`[data-pair="${pairId}"]`).getByRole("button", { name: "Same work" }).click();

  // A draft for Azure DevOps, not a link kept here: outlined as an added link until it's applied.
  const shown = toast(page, "Marked as the same work");
  await expect(shown).toContainText("Drafted for Azure DevOps");
  const links = details(page).getByRole("region", { name: "Links" });
  await expect(links.locator('[data-drafted="added"]')).toContainText("#1207");
  await shown.getByRole("button", { name: "Apply" }).click();
  await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
  await expect(links.locator("[data-drafted]")).toHaveCount(0);
  await expect(links).toContainText("Duplicates");
  await expect(links).toContainText("#1207");
  await expect(links).not.toContainText("Kept in this app");
});

test("a link this app keeps between two items of one tool says so, and is drafted into the tool from beside it", async ({ page, request }) => {
  const kept = await request.post(`${API}/__test/local-link`, { data: { from: "ado:1207", to: "ado:1231", type: "duplicates", source: { system: "app", rawType: "duplicates" } } });
  expect(kept.ok()).toBe(true);
  await page.goto("/views/list?focus=ado:1207");
  await details(page).getByRole("tab", { name: "Links" }).click();
  const links = details(page).getByRole("region", { name: "Links" });
  await expect(links).toContainText("Kept in this app, not in Azure DevOps");

  await links.getByRole("button", { name: "Add the link to Azure DevOps: Duplicates #1231" }).click();
  await expect(links).toContainText("Kept in this app, drafted for Azure DevOps");
  await details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / }).click();
  await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
  // The tool has it now, and the copy here is gone.
  await expect(links).toContainText("#1231");
  await expect(links).not.toContainText("Kept in this app");
});

test("'Scan for duplicates' shows the closest at once, then the judge's verdicts, and pairs it didn't suggest stay within reach", async ({ page, request }) => {
  await request.post(`${API}/__test/verdict`, { data: { pairId: PAIR, verdict: "different", confidence: 0.8, reason: "One shows the date, the other changes it." } });
  await page.goto("/views/list?focus=jira:SHOP-14");
  await details(page).getByRole("tab", { name: "Links" }).click();
  const section = details(page).getByRole("region", { name: "Possible duplicates" });
  // The judge said different: not suggested, folded away, and still mine to decide.
  await expect(section.locator(`[data-pair="${PAIR}"]`)).toBeHidden();
  await section.getByText("Compared, not suggested").click();
  const pair = section.getByRole("list", { name: "Compared, not suggested" }).locator(`[data-pair="${PAIR}"]`);
  await expect(pair).toContainText("Different80%");
  await expect(pair).toContainText("One shows the date, the other changes it.");
  await expect(pair.getByRole("button", { name: "Same work" })).toBeVisible();

  await section.getByRole("button", { name: "Scan for duplicates" }).click();
  await expect(section.getByRole("button", { name: "Scanning…" })).toBeDisabled();
  // The search's closest show first, while the judge looks at them...
  await expect(section.getByRole("list", { name: "Being judged" }).locator(`[data-pair="${PAIR}"]`)).toBeVisible();
  await expect(section).toContainText("The closest, while the AI judge looks at them…");
  // ...then with its verdict.
  const judged = section.locator(`[data-pair="${PAIR}"]`).filter({ hasText: "Duplicate90%" });
  await expect(judged).toContainText("Judged by the e2e api's judge.");
  await expect(section.getByRole("list", { name: "Being judged" })).toHaveCount(0);
  // What the judge found, in a sentence: the e2e api's judge calls every pair a duplicate.
  await expect(section.getByRole("status")).toContainText(/^Compared with the (\d+ )?closest: \d+ duplicates?\. Scanned just now\.$/);
  await expect(section.getByRole("button", { name: "Scan again" })).toBeEnabled();
});
