/**
 * Tags (PLAN.md M17) against the sample data, whose Azure DevOps board colors "payments" and
 * "tech debt": chips in every view, the tag filter, a chip that filters, and editing an item's
 * tags in the details as a draft that Apply saves.
 */
import { expect, test, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const search = (value: unknown) => encodeURIComponent(JSON.stringify(value));

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const rows = (page: Page) => page.locator("[data-row]");
const filters = (page: Page) => page.getByRole("group", { name: "Filters" });
/** The filter bar's tags to tick: Filter, then Tags. */
async function tagPicker(page: Page) {
  await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Filter" });
  await picker.getByRole("option", { name: /^Tags/ }).click();
  return picker;
}
/** The list's query, as the address has it. */
const listQuery = (page: Page) => JSON.parse(new URL(page.url()).searchParams.get("query") ?? "{}") as Record<string, unknown>;
const labelsOf = async (page: Page, id: string) => ((await (await page.request.get(`${API}/api/items/${id}`)).json()) as { item: { labels: string[] } }).item.labels;

test("tags show as chips in the list and on board cards, in their board's colors", async ({ page }) => {
  await page.goto("/views/list");
  const row = page.locator('[data-row="ado:1207"]');
  await expect(page.getByRole("columnheader", { name: "Tags" })).toBeVisible();
  await expect(row.locator('[data-tag="payments"]')).toBeVisible();
  // The board's tag color (#fbfd52), made light: a pale yellow fill with dark yellow text. A tag without a color is neutral.
  await expect(row.locator('[data-tag="payments"]')).toHaveCSS("background-color", "rgb(252, 252, 222)");
  await expect(row.locator('[data-tag="payments"]')).toHaveCSS("color", "rgb(115, 116, 6)");
  await expect(row.locator('[data-tag="reliability"]')).not.toHaveCSS("background-color", "rgb(252, 252, 222)");

  await page.goto("/views/board");
  await page.getByRole("list", { name: "In progress, All cards" }).locator('[data-stack="ado:101"]').getByRole("button", { expanded: false }).click();
  await expect(page.locator('[data-card="ado:1207"] [data-tag="payments"]')).toBeVisible();
});

test.describe("on the graph", () => {
  // Only the cards on screen are in the page.
  test.use({ viewport: { width: 1920, height: 1600 } });

  test("a node shows its tags and keeps its height", async ({ page }) => {
    await page.goto("/views/graph");
    await page.getByRole("button", { name: "Expand 4 children of #140" }).click();
    const node = page.locator('[data-node="ado:1230"]');
    await expect(node.locator('[data-tag="payments"]')).toBeVisible();
    await expect(node.locator('[data-tag="payments"]')).toHaveCSS("background-color", "rgb(252, 252, 222)");
    // Tags take the assignee's name's place; the avatar still names them on hover.
    await expect(node).not.toContainText("Lucas Jansen");
    expect((await node.boundingBox())?.height).toBe(112);
  });

  test("a dark tag color makes a light chip that can be read, and long tags cut their text short instead of lying over each other", async ({ page }) => {
    // What a real board can have and the sample doesn't: a dark color with black text or none, and tags too long for a card's line.
    const long = ["customer onboarding flow", "regulatory compliance 2026", "payments"];
    await page.route("**/api/tags", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { tags: unknown[] };
      const tag = { source: "azure-devops", project: "Phoenix", items: 1, openItems: 1 };
      body.tags.push({ ...tag, name: long[0], color: { background: "#00008b", text: "#000000" } }, { ...tag, name: long[1], color: { background: "#5c2d91" } });
      await route.fulfill({ response, json: body });
    });
    const relabel = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(relabel);
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (record.id === "ado:1230" && Array.isArray(record.labels)) record.labels = long;
      Object.values(record).forEach(relabel);
    };
    await page.route("**/api/tree/**", async (route) => {
      // The api takes a POST only from the app itself, which a request passed on from here has to say.
      const response = await route.fetch({ headers: { ...(await route.request().allHeaders()), "sec-fetch-site": "same-origin" } });
      const body: unknown = await response.json();
      relabel(body);
      await route.fulfill({ response, json: body });
    });

    await page.goto("/views/graph");
    await page.getByRole("button", { name: "Expand 4 children of #140" }).click();
    const node = page.locator('[data-node="ado:1230"]');
    const [first, second] = [node.locator(`[data-tag="${long[0]}"]`), node.locator(`[data-tag="${long[1]}"]`)];
    // Navy (#00008b) as a pale blue chip with navy text, not a navy chip with black text; purple the same way.
    await expect(first).toHaveCSS("background-color", "rgb(211, 211, 251)");
    await expect(first).toHaveCSS("color", "rgb(8, 8, 145)");
    await expect(second).toHaveCSS("background-color", "rgb(232, 221, 244)");
    await expect(second).toHaveCSS("color", "rgb(74, 36, 117)");
    // On a dark page the chip is deep with light text.
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(first).toHaveCSS("background-color", "rgb(24, 24, 71)");
    await expect(first).toHaveCSS("color", "rgb(161, 161, 247)");
    await page.emulateMedia({ colorScheme: "light" });

    // Each chip ends before the next begins, and all of them stay on the card.
    const [card, a, b, more] = await Promise.all([node.boundingBox(), first.boundingBox(), second.boundingBox(), node.getByText("+1", { exact: false }).first().boundingBox()]);
    expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x);
    expect(b!.x + b!.width).toBeLessThanOrEqual(more!.x);
    expect(more!.x + more!.width).toBeLessThanOrEqual(card!.x + card!.width);
    // Cut short, with the whole tag on hover.
    expect(a!.width).toBeGreaterThan(30);
    await expect(first).toHaveAttribute("title", long[0]!);
    expect(card!.height).toBe(112);
  });
});

test("a chip in the list shows only that tag's items, and the filter bar picks any or all of several", async ({ page }) => {
  await page.goto("/views/list");
  await page.locator('[data-row="jira:SHOP-18"]').getByRole("button", { name: "Show only items tagged coupons" }).click();
  await expect.poll(() => listQuery(page)).toMatchObject({ labels: ["coupons"] });
  await expect(rows(page)).toHaveCount(3);
  await expect(filters(page).getByRole("button", { name: "Tags: coupons" })).toBeVisible();

  // Two tags from the filter bar: any of them, then all of them.
  await page.goto(`/views/list?query=${search({})}`);
  const picker = await tagPicker(page);
  await picker.getByPlaceholder("Find a tag").fill("pay");
  await picker.getByRole("option", { name: /payments/ }).click();
  await picker.getByPlaceholder("Find a tag").fill("refunds");
  await picker.getByRole("option", { name: /refunds/ }).click();
  // payments: #1207, #1215, #1211, #1230 and SHOP-21; refunds: #1211 and SHOP-27.
  await expect(rows(page)).toHaveCount(6);
  await picker.getByRole("radio", { name: "all of them" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('[data-row="ado:1211"]')).toBeVisible();
  expect(listQuery(page)).toMatchObject({ labels: ["payments", "refunds"], labelsMatch: "all" });
  await expect(filters(page).getByRole("button", { name: "Tags: all of payments, refunds" })).toBeVisible();
});

test("No tags shows the items without any", async ({ page }) => {
  await page.goto(`/views/list?query=${search({ status: ["todo", "in_progress"] })}`);
  await (await tagPicker(page)).getByRole("option", { name: "No tags" }).click();
  await expect(rows(page).first()).toBeVisible();
  await expect(rows(page).locator("[data-tag]")).toHaveCount(0);
  expect(listQuery(page)).toMatchObject({ unlabeled: true });
});

test("the details edit tags as chips into a draft: remove, add from those in use, and Apply saves them", async ({ page }) => {
  await page.goto(`/views/list?focus=${encodeURIComponent("ado:1231")}`);
  const field = details(page).locator('[data-field="labels"]');
  await expect(field.locator("[data-tag]")).toHaveText(["checkout", "ux"]);

  await field.getByRole("button", { name: "Remove the tag ux" }).click();
  await expect(field).toHaveAttribute("data-drafted", "");
  await expect(field.locator("[data-tag]")).toHaveText(["checkout"]);

  await field.getByRole("button", { name: "Add a tag" }).click();
  const picker = page.getByRole("dialog");
  // What the tool won't take can't be added.
  await picker.getByPlaceholder("Find or add a tag").fill("a;b");
  await expect(picker.getByRole("alert")).toContainText("doesn't allow , or ;");
  await expect(picker.getByRole("option", { name: /Add “a;b”/ })).toHaveCount(0);
  // A tag in use in another case says so.
  await picker.getByPlaceholder("Find or add a tag").fill("RELIABILITY");
  await expect(picker.getByRole("option", { name: /Add “RELIABILITY” \(“[Rr]eliability” is in use\)/ })).toBeVisible();
  // Most used first, with how many items have it.
  await picker.getByPlaceholder("Find or add a tag").fill("pay");
  await picker.getByRole("option", { name: /payments/ }).click();
  await page.keyboard.press("Escape");
  await expect(field.locator("[data-tag]")).toHaveText(["checkout", "payments"]);
  expect(await labelsOf(page, "ado:1231")).toEqual(["checkout", "ux"]);

  await details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / }).click();
  await expect.poll(() => labelsOf(page, "ado:1231")).toEqual(["checkout", "payments"]);
  await expect(field).not.toHaveAttribute("data-drafted", "");
});

test("a chip in the details shows the view with only that tag's items", async ({ page }) => {
  await page.goto(`/views/board?focus=${encodeURIComponent("ado:1231")}`);
  await details(page).locator('[data-field="labels"]').getByRole("button", { name: "Show only items tagged checkout" }).click();
  await expect(page).toHaveURL(/\/views\/board\?/);
  await expect.poll(() => listQuery(page)).toMatchObject({ labels: ["checkout"] });
  // The details stay open on the item.
  await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show expected delivery date in the cart");
});
