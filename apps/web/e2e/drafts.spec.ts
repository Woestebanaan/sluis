/**
 * Milestone 5's flows against the pretend tools: draft changes by hand, see them in each
 * view (unless the Filter menu's Drafts is at Hide; at Only, nothing else), and apply or discard one where it
 * waits: in its item's activity or on the activity page, or for a new item, in the draft item's details.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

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

const toast = (page: Page, text: string | RegExp) => page.locator('[data-slot="toast"]').filter({ hasText: text });
/** Picks what the view does with drafts: the Drafts row, last in the filter bar's Filter menu. */
async function draftsTo(page: Page, mode: "Show" | "Only" | "Hide") {
  await page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("dialog", { name: "Filter" }).getByRole("radiogroup", { name: "Drafts in this view" }).getByRole("radio", { name: mode }).click();
  await page.keyboard.press("Escape");
}
/** The filter bar's chip that says drafts are hidden. */
const draftsHidden = (page: Page) => page.getByRole("group", { name: "Filters" }).getByRole("button", { name: "Drafts are hidden: show them again" });
/** The selected item, in the sidebar beside every page. It says whether it's collapsed (`data-state`), and it's hidden while nothing is selected. */
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
/** Opens an item's details, beside the list. */
const openItem = (page: Page, id: string) => page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
/** An item's activity, in its details. */
const activity = (page: Page) => details(page).getByRole("region", { name: "Activity" });

type Made = { batchId: string; drafts: { id: string; op: { kind: string; tempId?: string } }[] };

/** Drafts made the way the agent or another tab would: straight through the api. */
async function makeDrafts(request: APIRequestContext, drafts: unknown[], summary?: string): Promise<Made> {
  const response = await request.post(`${API}/api/drafts`, { data: { drafts, ...(summary ? { summary } : {}) } });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as Made;
}

/** The id the api gave a new item: new:<its draft's id>. */
function newItemOf(made: Made): string {
  const id = made.drafts.find((draft) => draft.op.kind === "create")?.op.tempId;
  expect(id).toMatch(/^new:dft_/);
  return id!;
}

const retitle = (itemId: string, title: string, reason = "Clearer.") => ({ op: { kind: "update", itemId, fields: { title } }, reason });

test.describe("drafting by hand", () => {
  test("an edit in the details is a draft, and the tool doesn't change", async ({ page, request }) => {
    await openItem(page, "jira:SHOP-14");
    await details(page).getByRole("button", { name: /^Title: / }).click();
    await details(page).getByRole("textbox", { name: "Title" }).fill("Delivery date in the cart");
    await details(page).getByRole("textbox", { name: "Title" }).press("Enter");

    // The details show the drafted title, with what Jira has on hover; Jira keeps its own.
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Delivery date in the cart");
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveAttribute("title", /^Jira has: Show the delivery date on the cart page\. Drafted by you, /);
    expect(((await (await request.get(`${API}/api/items/jira:SHOP-14`)).json()) as { item: { title: string } }).item.title).toBe("Show the delivery date on the cart page");

    // It waits in the item's activity, with who drafted it and why.
    await details(page).getByRole("tab", { name: "Activity" }).click();
    const draft = activity(page).locator("[id^=draft-]");
    await expect(draft).toContainText("change the title to Delivery date in the cart");
    await expect(draft).toContainText("Drafted here");
    await expect(draft.getByRole("button", { name: "Apply" })).toBeVisible();
  });

  test("the New item dialog and a link can be saved as drafts too", async ({ page }) => {
    await page.goto("/views/list");
    // New item is in the command menu, from the search field in the top bar.
    await page.getByRole("button", { name: "Search or run a command" }).click();
    await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
    const dialog = page.getByRole("dialog", { name: "New item" });
    await dialog.getByRole("textbox", { name: "Title" }).fill("Show stored cards at checkout");
    await dialog.getByRole("textbox", { name: "Description" }).fill("Cards saved for next time.");
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(dialog).toBeHidden();
    await expect(toast(page, "Saved as a draft")).toContainText('"Show stored cards at checkout"');
    // The new draft item opens, and the list shows it, since views show drafts.
    await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show stored cards at checkout");
    await expect(page.locator("tr[data-draft]").filter({ hasText: "Show stored cards at checkout" })).toContainText("Draft");

    await openItem(page, "jira:SHOP-14");
    await details(page).getByRole("tab", { name: "Links" }).click();
    await details(page).getByRole("button", { name: "Add a link" }).click();
    await details(page).getByRole("combobox", { name: "Item", exact: true }).click();
    await page.getByRole("combobox", { name: "Search for an item to link" }).fill("SHOP-27");
    await page.getByRole("option", { name: /SHOP-27 Partial refunds/ }).click();
    await details(page).getByRole("button", { name: "Save draft" }).click();
    await expect(details(page).locator('[data-drafted="added"]')).toContainText("SHOP-27");
    await details(page).getByRole("tab", { name: "Activity" }).click();
    await expect(activity(page)).toContainText('add a "relates" link to Jira SHOP-27');
  });
});

test.describe("drafts that wait, on the activity page", () => {
  test("have Apply and Discard there, as in an item's details", async ({ page, request }) => {
    const made = await makeDrafts(request, [retitle("jira:SHOP-14", "Delivery date in the cart"), retitle("jira:SHOP-23", "Gift wrap at checkout")]);
    const giftWrap = made.drafts[1]!.id;
    await page.goto("/activity");
    const waiting = page.getByRole("main").getByRole("region", { name: /Waiting for you/ });
    const draftOf = (text: string) => waiting.getByRole("listitem").filter({ hasText: text });
    await expect(waiting.getByRole("listitem")).toHaveCount(2);
    // Outlined like a draft on the board and the graph: an orange dashed line.
    await expect(draftOf("Gift wrap at checkout")).toHaveCSS("outline-style", "dashed");
    await expect(draftOf("Gift wrap at checkout")).toHaveCSS("outline-width", "2px");

    // Discarded, it leaves the drafts that wait and shows among what happened.
    await draftOf("Gift wrap at checkout").getByRole("button", { name: "Discard", exact: true }).click();
    await expect(toast(page, "Discarded the draft")).toBeVisible();
    await expect(waiting.getByRole("listitem")).toHaveCount(1);
    await expect(page.locator(`#draft-${giftWrap}`)).toContainText("Discarded");

    // Applied, Jira has it, and nothing waits any more.
    await draftOf("Delivery date in the cart").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(waiting).toHaveCount(0);
    expect(((await (await request.get(`${API}/api/items/jira:SHOP-14`)).json()) as { item: { title: string } }).item.title).toBe("Delivery date in the cart");
  });

  test("open their item from their line, whose details have Apply and Discard too", async ({ page, request }) => {
    await makeDrafts(request, [retitle("ado:1207", "Retry declined card payments")]);
    await page.goto("/activity");
    const waiting = page.getByRole("main").getByRole("region", { name: /Waiting for you/ });
    await expect(waiting.getByRole("listitem")).toHaveCount(1);

    await waiting.getByRole("link").first().click();
    await expect(page).toHaveURL(/focus=ado(%3A|:)1207/);
    await details(page).getByRole("tab", { name: "Activity" }).click();
    for (const name of ["Apply", "Discard"]) await expect(activity(page).getByRole("button", { name, exact: true })).toBeVisible();
    // A draft has no form of its own: what it does changes in the item's fields.
    await expect(activity(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  });
});

test.describe("drafts in the views", () => {
  test("show as ghosts on the board, in the list and on the graph", async ({ page, request }) => {
    const made = await makeDrafts(request, [
      { op: { kind: "move", itemId: "jira:SHOP-14", boardId: "jira:42", column: "Done" }, reason: "Shipped." },
      { op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Show stored cards at checkout", parentId: "jira:SHOP-1" } } },
      retitle("ado:1207", "Retry declined card payments"),
    ]);
    const newId = newItemOf(made);

    // A closed stack says how many of its cards a draft changes; open, each card shows its own.
    await page.goto(`/views/board?query=${search({ sources: ["jira"] })}`);
    const stack = page.getByRole("list", { name: "To Do, All cards" }).locator('[data-stack="jira:SHOP-1"]');
    await expect(stack).toContainText("1 with a draft");
    await stack.getByRole("button", { expanded: false }).click();
    await expect(page.locator("[data-card='jira:SHOP-14']")).toContainText("a draft moves it");
    await expect(stack).not.toContainText("with a draft");

    // On unless turned off: the card stays where Jira has it; a faded one shows where the draft takes it. The order is
    // the cell's own with the stacks off.
    await page.goto(`/views/board?query=${search({ sources: ["jira"] })}&unstacked=true`);
    await expect(draftsHidden(page)).toHaveCount(0);
    const ghost = page.locator("[data-ghost='jira:SHOP-14']");
    await expect(ghost).toBeVisible();
    await expect(page.getByRole("list", { name: "Done, All cards" }).locator("[data-ghost='jira:SHOP-14']")).toBeVisible();
    await expect(page.locator("[data-card='jira:SHOP-14']")).toContainText("a draft moves it");
    await expect(page.locator(`[data-ghost='${newId}']`)).toContainText("Show stored cards at checkout");
    await expect(page.locator(`[data-ghost='${newId}']`)).toContainText("Draft");
    // Drafts sit on top of every cell: the faded cards, then cards with a draft waiting, then the rest in Jira's order.
    const done = page.getByRole("list", { name: "Done, All cards" });
    const todo = page.getByRole("list", { name: "To Do, All cards" });
    const cardsIn = (cell: typeof todo) => cell.locator("[data-card]").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-card")));
    await expect(done.getByRole("listitem").first()).toHaveAttribute("data-ghost", "jira:SHOP-14");
    await expect(todo.getByRole("listitem").first()).toHaveAttribute("data-ghost", newId);
    expect(await cardsIn(todo)).toEqual(["jira:SHOP-14", "jira:SHOP-25", "jira:SHOP-23", "jira:SHOP-27"]);

    // Off, the board is what the tools have, and the address keeps it off.
    await draftsTo(page, "Hide");
    await expect(page).toHaveURL(/includeDrafts%22%3Afalse/);
    await expect(page.locator("[data-ghost]")).toHaveCount(0);
    expect(await cardsIn(todo)).toEqual(["jira:SHOP-25", "jira:SHOP-14", "jira:SHOP-23", "jira:SHOP-27"]);
    await page.reload();
    await expect(draftsHidden(page)).toBeVisible();
    await expect(page.locator("[data-card='jira:SHOP-14']")).not.toContainText("a draft moves it");

    // With a filter that takes none off: a view opened without any would get the last ones back.
    await page.goto(`/views/list?query=${search({ includeDrafts: true })}`);
    const newRow = page.locator("tr[data-draft]").filter({ hasText: "Show stored cards at checkout" });
    await expect(newRow).toContainText("Draft");
    await expect(page.locator("tr[data-draft]").filter({ hasText: "Retry declined card payments" })).toContainText("Drafted");
    // A draft item opens in the details like any item.
    await newRow.getByRole("link", { name: "Show stored cards at checkout" }).click();
    await expect(page).toHaveURL(new RegExp(`[?&]focus=${encodeURIComponent(newId)}`));
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show stored cards at checkout");

    await page.goto(`/views/graph?query=${search({ sources: ["jira"] })}&focus=${encodeURIComponent(newId)}`);
    const node = page.locator(`[data-node='${newId}']`);
    await expect(node).toBeVisible();
    await expect(node).toContainText("Draft");
    await expect(details(page)).toContainText("isn't in Jira until you apply it");
    // On the graph, its parent comes from the tree, and changes in its own draft, not by the graph's moves.
    await details(page).getByRole("tab", { name: "Parent and children" }).click();
    await expect(details(page).getByRole("link", { name: /SHOP-1 Checkout redesign/ })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Change" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Add a child", exact: true })).toHaveCount(0);
    await expect(details(page).getByRole("button", { name: "Add an existing child" })).toHaveCount(0);
  });
});

test.describe("only drafts", () => {
  test("shows only what open drafts touch, in the list and on the graph, and Show has everything again", async ({ page, request }) => {
    const made = await makeDrafts(request, [
      retitle("jira:SHOP-14", "Show the delivery date under the cart total"),
      { op: { kind: "update", itemId: "ado:1215", fields: { priority: 2 } }, reason: "Not that urgent." },
      { op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Export the order history as CSV" } } },
    ]);
    const newId = newItemOf(made);
    const rows = page.locator("[data-row]");
    await page.goto("/views/list");
    await expect(rows.first()).toBeVisible();

    await draftsTo(page, "Only");
    await expect(page).toHaveURL(/drafted%22%3Atrue/);
    await expect(rows).toHaveCount(3);
    await expect(page.locator("[data-row='jira:SHOP-14']")).toContainText("Show the delivery date under the cart total");
    await expect(page.locator("[data-row='ado:1215']")).toBeVisible();
    await expect(rows.filter({ hasText: "Export the order history as CSV" })).toContainText("Draft");
    // The address carries it to another view.
    await page.goto(`/views/graph?query=${search({ drafted: true })}`);
    await expect(page.locator(`[data-node='${newId}']`)).toBeVisible();
    await expect(page.locator("[data-node='jira:SHOP-14']")).toBeVisible();
    await expect(page.locator("[data-node='jira:SHOP-25']")).toHaveCount(0);

    // Show: everything, drafts among it.
    await page.goto(`/views/list?query=${search({ drafted: true })}`);
    await expect(rows).toHaveCount(3);
    await draftsTo(page, "Show");
    await expect(page).not.toHaveURL(/drafted/);
    await expect.poll(() => rows.count()).toBeGreaterThan(3);
    await expect(rows.filter({ hasText: "Export the order history as CSV" })).toBeVisible();
  });
});

test.describe("a drafted link, on the graph", () => {
  test.use({ viewport: { width: 1920, height: 1600 } });

  test("draws a line marked as a draft, and none with drafts hidden; a link a draft removes loses its line", async ({ page, request }) => {
    await makeDrafts(request, [
      { op: { kind: "add-link", relation: { from: "jira:SHOP-23", to: "jira:SHOP-15", type: "blocks", source: { system: "jira", rawType: "Blocks" } } } },
      { op: { kind: "remove-link", relation: { from: "jira:SHOP-14", to: "jira:SHOP-23", type: "relates", source: { system: "jira", rawType: "Relates", linkId: "10233" } } } },
    ]);
    await page.goto(`/views/graph?query=${search({ sources: ["jira"] })}`);
    const added = page.locator('[data-relation="link:jira:SHOP-23|blocks|jira:SHOP-15"]');
    const removed = page.locator('[data-relation="link:jira:SHOP-14|relates|jira:SHOP-23"]');
    await expect(added).toBeAttached();
    await expect(added.locator("title")).toHaveText(/SHOP-23 blocks SHOP-15\s+A draft adds this link/);
    await expect(page.locator('[data-relation="link:jira:SHOP-15|blocks|jira:SHOP-14"]')).toBeAttached();
    await expect(removed).toHaveCount(0);

    await draftsTo(page, "Hide");
    await expect(removed).toBeAttached();
    await expect(added).toHaveCount(0);
  });
});

test.describe("an item drafts change, on the graph", () => {
  test("says drafts wait, not that there's no write token, where its parent would change", async ({ page, request }) => {
    await makeDrafts(request, [retitle("jira:SHOP-14", "Delivery date in the cart")]);
    await page.goto(`/views/graph?query=${search({ includeDrafts: true, sources: ["jira"] })}&focus=jira%3ASHOP-14`);
    await details(page).getByRole("tab", { name: "Parent and children" }).click();
    await expect(details(page)).toContainText("A draft waits to change SHOP-14. Apply or discard it in its details first, then change its parent here.");
    await expect(details(page)).not.toContainText("no write token");
    await expect(details(page).getByRole("button", { name: "Change" })).toHaveCount(0);
  });
});

test.describe("a draft item in the details", () => {
  const newStory = (reason = "Asked for in the review.") => ({
    op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Show stored cards at checkout", parentId: "jira:SHOP-1", description: "Cards saved for next time." } },
    reason,
  });
  /** Drafts the story, and opens it in the details beside the list. */
  const openDraftItem = async (page: Page, request: APIRequestContext) => {
    const id = newItemOf(await makeDrafts(request, [newStory()]));
    await page.goto(`/views/list?query=${search({ includeDrafts: true })}&focus=${encodeURIComponent(id)}`);
    return id;
  };

  test("opens from its line on the activity page, where it waits for me", async ({ page, request }) => {
    newItemOf(await makeDrafts(request, [newStory()]));
    await page.goto("/activity");
    await page.getByRole("link", { name: /Show stored cards at checkout/ }).first().click();
    await expect(page).toHaveURL(/focus=new(%3A|:)/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show stored cards at checkout");
    await expect(details(page).getByRole("button", { name: "Discard" })).toBeVisible();
  });

  test("looks like any item, with Apply and Discard in its header", async ({ page, request }) => {
    await openDraftItem(page, request);

    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show stored cards at checkout");
    await expect(details(page).locator("header")).toContainText("New");
    await expect(details(page).locator("header")).toContainText("Draft");
    await expect(details(page)).toContainText("A draft: it isn't in Jira until you apply it. Drafted here");
    await expect(details(page)).toContainText("Why: Asked for in the review.");
    await expect(details(page).getByRole("button", { name: "Apply" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Discard" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Delete…" })).toHaveCount(0);
    // No Edit: its draft changes in place, like any item (the next test).
    await expect(details(page).locator("header").first().getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);

    // The same categories as any item.
    await expect(details(page).getByRole("region", { name: "Fields" })).toContainText("Set by Jira when it's created");
    await details(page).getByRole("tab", { name: "Description" }).click();
    await expect(details(page)).toContainText("Cards saved for next time.");
    await details(page).getByRole("tab", { name: "Parent and children" }).click();
    await expect(details(page).getByRole("link", { name: /SHOP-1 Checkout redesign/ })).toBeVisible();
    await details(page).getByRole("tab", { name: "Links" }).click();
    await expect(details(page).getByRole("button", { name: "Add a link" })).toHaveCount(0);
    await details(page).getByRole("tab", { name: "Discussion" }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("Comments can be added once it's in Jira.");
    await details(page).getByRole("tab", { name: "Activity" }).click();
    await expect(details(page).getByRole("region", { name: "Activity" })).toContainText("Waiting for you");
    // Collapsed, the strip says it's a draft item, with its title.
    await details(page).getByRole("button", { name: "Collapse the details" }).click();
    await expect(details(page).getByRole("button", { name: "Expand the details" })).toHaveText("Draft item Show stored cards at checkout");
  });

  test("edits in place into its own draft, which Apply creates it with", async ({ page, request }) => {
    const id = await openDraftItem(page, request);
    const fields = details(page).getByRole("region", { name: "Fields" });
    await fields.getByRole("combobox", { name: "Type" }).click();
    await page.getByRole("option", { name: "Bug", exact: true }).click();
    await expect(fields.getByRole("combobox", { name: "Type" })).toHaveText("Bug");
    await fields.getByRole("combobox", { name: "Assignee" }).click();
    await page.getByRole("option", { name: "Sanne de Vries" }).click();
    await expect(fields.getByRole("combobox", { name: "Assignee" })).toHaveText("Sanne de Vries");
    await details(page).getByRole("button", { name: "Title: Show stored cards at checkout" }).click();
    await details(page).getByRole("textbox", { name: "Title" }).fill("Show saved cards at checkout");
    await details(page).getByRole("textbox", { name: "Title" }).press("Enter");
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show saved cards at checkout");
    // Still one draft item, by the same id, and nothing outlined: all of it is drafted.
    await expect(page).toHaveURL(new RegExp(`[?&]focus=${encodeURIComponent(id)}`));
    await expect(details(page).locator("[data-drafted]")).toHaveCount(0);

    await details(page).getByRole("button", { name: "Apply" }).click();
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(page).toHaveURL(/[?&]focus=jira(%3A|:)SHOP-\d+/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show saved cards at checkout");
    await expect(details(page).locator("header")).toContainText("Bug");
    await expect(details(page).locator("header")).toContainText("Sanne de Vries");
  });

  test("Apply creates it, and the details show the new item", async ({ page, request }) => {
    await openDraftItem(page, request);
    await details(page).getByRole("button", { name: "Apply" }).click();

    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(page).toHaveURL(/[?&]focus=jira(%3A|:)SHOP-\d+/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show stored cards at checkout");
    await expect(details(page).getByRole("button", { name: "Delete…" })).toBeVisible();
    await expect(details(page).locator("header")).not.toContainText("Draft");
    // Back doesn't lead to the draft item, which is gone.
    await page.goBack();
    await expect(page).not.toHaveURL(/focus=new/);
  });

  test("Discard drops it, and nothing is selected", async ({ page, request }) => {
    await openDraftItem(page, request);
    await details(page).getByRole("button", { name: "Discard" }).click();

    await expect(toast(page, "Discarded the draft")).toBeVisible();
    await expect(details(page)).toBeHidden();
    await expect(page).not.toHaveURL(/focus=/);
    await expect(page.locator("tr[data-draft]").filter({ hasText: "Show stored cards at checkout" })).toHaveCount(0);
  });

  test("Apply in its activity creates it too, and the details follow to the new item", async ({ page, request }) => {
    await openDraftItem(page, request);
    await details(page).getByRole("tab", { name: "Activity" }).click();
    await details(page).getByRole("region", { name: "Activity" }).getByRole("button", { name: "Apply" }).click();

    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(page).toHaveURL(/[?&]focus=jira(%3A|:)SHOP-\d+/);
    await expect(details(page).getByRole("button", { name: "Delete…" })).toBeVisible();
  });

  test("says so when a draft item's draft is gone", async ({ page }) => {
    await page.goto("/views/list?focus=new:9");
    await expect(details(page)).toContainText("This draft item isn't waiting any more.");
    await expect(details(page)).toContainText("No draft waits to create new:9");
  });
});

test.describe("a draft that waits", () => {
  test("Apply and Discard work in its item's activity", async ({ page, request }) => {
    await makeDrafts(request, [retitle("jira:SHOP-14", "Delivery date in the cart"), retitle("jira:SHOP-23", "Gift wrap at checkout")]);
    await openItem(page, "jira:SHOP-23");
    await details(page).getByRole("tab", { name: "Activity" }).click();
    await activity(page).getByRole("button", { name: "Discard" }).click();
    await expect(toast(page, "Discarded the draft")).toBeVisible();
    await expect(activity(page).getByRole("button", { name: "Apply" })).toHaveCount(0);

    await openItem(page, "jira:SHOP-14");
    await details(page).getByRole("tab", { name: "Activity" }).click();
    await activity(page).getByRole("button", { name: "Apply" }).click();
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Delivery date in the cart");
  });
});
