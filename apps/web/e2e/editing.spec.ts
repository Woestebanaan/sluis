/**
 * Milestone 4's flows against the pretend tools: edit, change state, move and
 * reorder cards, create, link, delete, revert, and the conflict dialog. Each test
 * starts from the sample data again, because they all change it.
 */
import type { Locator, Page } from "@playwright/test";
import { API, details, expect, openItem, test, toast } from "./support";

const search = (value: unknown) => encodeURIComponent(JSON.stringify(value));

/** Someone changes an item in the tool, behind the app's back. */
async function changeInTool(page: Page, itemId: string, change: { title?: string; state?: string }) {
  const response = await page.request.post(`${API}/__test/change-outside`, { data: { itemId, ...change } });
  expect(response.ok()).toBe(true);
}

/** dnd-kit's mouse sensor starts after a few pixels, so the pointer moves in steps. */
async function drag(page: Page, from: Locator, to: Locator, { below = false } = {}) {
  const start = await from.boundingBox();
  const end = await to.boundingBox();
  if (!start || !end) throw new Error("Can't see where to drag from or to.");
  await page.mouse.move(start.x + start.width / 2, start.y + 12);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2 + 10, start.y + 20, { steps: 4 });
  const y = below ? end.y + end.height - 6 : end.y + 6;
  await page.mouse.move(end.x + end.width / 2, y, { steps: 12 });
  await page.mouse.move(end.x + end.width / 2, y + 1, { steps: 2 });
  await page.mouse.up();
}

const card = (page: Page, id: string) => page.locator(`[data-card="${id}"]`);
const column = (page: Page, name: string) => page.getByRole("list", { name: `${name}, All cards` });
/** Opens a stack on the board: the cards under one parent in one column. */
const openStack = (page: Page, columnName: string, parentId: string) => column(page, columnName).locator(`[data-stack="${parentId}"]`).getByRole("button", { expanded: false }).click();
/** The count beside a column's name. */
const columnTotal = (page: Page, name: string) => page.locator("h3", { hasText: new RegExp(`^${name}$`) }).locator("xpath=following-sibling::*[1]");
const titleOf = (page: Page) => details(page).getByRole("heading", { level: 2 });
const detailsTab = (page: Page, name: string) => details(page).getByRole("tab", { name, exact: true });
/** Apply and its menu for the drafts that wait for the selected item, at the left of its header's buttons. */
/** The header's Apply, Discard and Delete, in one group. */
const actions = (page: Page) => details(page).getByRole("group", { name: "Actions" });
const applyButton = (page: Page) => actions(page).getByRole("button", { name: /^Apply / });
/** Edits in the details are drafts first: Apply in the header is what changes the tool. */
const applyDrafts = (page: Page) => applyButton(page).click();
/** Changes the title in place, in the header: a draft. */
async function retitle(page: Page, title: string) {
  await details(page).getByRole("button", { name: /^Title: / }).click();
  await details(page).getByRole("textbox", { name: "Title" }).fill(title);
  await details(page).getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(titleOf(page)).toHaveText(title);
}

test.describe("an item's details", () => {
  test("edits the title and a field in place into one draft, and Apply saves them to the tool", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    // Nothing to switch into: each value changes where it shows.
    await expect(details(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await retitle(page, "Show the delivery date in the cart");
    await details(page).getByRole("button", { name: /^Points: / }).click();
    await details(page).getByRole("textbox", { name: "Points" }).fill("5");
    await details(page).getByRole("textbox", { name: "Points" }).press("Enter");

    // Drafted: the details show it, the tool doesn't have it yet.
    await expect(titleOf(page)).toHaveText("Show the delivery date in the cart");
    await expect(actions(page).getByRole("button", { name: "Apply draft" })).toBeVisible();
    expect(((await (await page.request.get(`${API}/api/items/${encodeURIComponent("jira:jira/SHOP-14")}`)).json()) as { item: { title: string } }).item.title).toBe("Show the delivery date on the cart page");
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(applyButton(page)).toHaveCount(0);
    await expect(titleOf(page)).toHaveText("Show the delivery date in the cart");
    await expect(details(page).locator("dd").filter({ hasText: /^5$/ })).toBeVisible();
    // Listed once in the activity: the change, its draft and the version it made are one entry.
    // The toast says it too; this is about the details.
    await detailsTab(page, "Activity").click();
    await expect(details(page).getByText(/change the title to Show the delivery date in the cart and set story points to 5/)).toHaveCount(1);
    await expect(details(page).getByRole("button", { name: "Revert" })).toBeVisible();
  });

  test("shows the workflow's reason when a status change isn't allowed", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await details(page).getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Done" }).click();
    await applyDrafts(page);
    await expect(toast(page, "Jira didn't take this change")).toContainText("Jira's workflow has no transition from To Do to Done. From To Do it can go to: In Progress, In Review.");
    // The draft waits, failed, to change or discard; the item keeps its state.
    await expect(details(page).getByRole("alert")).toContainText("Jira didn't take the draft. See why in Activity");
    await actions(page).getByRole("button", { name: "Discard" }).click();
    await expect(applyButton(page)).toHaveCount(0);
    await expect(details(page).getByRole("alert")).toHaveCount(0);
    await expect(details(page).getByRole("combobox", { name: "Status" })).toHaveText("To Do");
  });

  test("a stale draft shows the conflict dialog, and applying anyway saves it", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await retitle(page, "My title");
    await changeInTool(page, "jira:jira/SHOP-14", { title: "Renamed in Jira" });
    await applyDrafts(page);

    const dialog = page.getByRole("dialog", { name: "SHOP-14 changed in Jira" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("row", { name: /Title/ })).toContainText("Renamed in Jira");
    await expect(dialog.getByRole("row", { name: /Title/ })).toContainText("My title");
    await dialog.getByRole("button", { name: "Apply mine anyway" }).click();

    await expect(dialog).toBeHidden();
    await expect(titleOf(page)).toHaveText("My title");
  });

  test("a stale draft can be discarded, and the tool's version stays", async ({ page }) => {
    await openItem(page, "ado:azureDevOps/1207");
    await retitle(page, "Mine");
    await changeInTool(page, "ado:azureDevOps/1207", { title: "Renamed in Azure DevOps" });
    await applyDrafts(page);

    const dialog = page.getByRole("dialog", { name: "#1207 changed in Azure DevOps" });
    await dialog.getByRole("button", { name: "Discard mine" }).click();
    await expect(dialog).toBeHidden();
    await expect(titleOf(page)).toHaveText("Renamed in Azure DevOps");
  });

  test("edits the description in place: Escape puts it back, Save draft drafts it", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Description").click();
    const edit = details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ });
    await edit.click();
    await details(page).getByRole("textbox", { name: "Description" }).fill("Not this.");
    await details(page).getByRole("textbox", { name: "Description" }).press("Escape");
    await expect(details(page).getByRole("textbox", { name: "Description" })).toHaveCount(0);
    await expect(details(page)).toHaveAttribute("data-state", "expanded");
    await expect(details(page).getByRole("tabpanel")).not.toContainText("Not this.");
    await expect(applyButton(page)).toHaveCount(0);

    await edit.click();
    await details(page).getByRole("textbox", { name: "Description" }).fill("Show it **before** payment.");
    await details(page).getByRole("button", { name: "Save draft" }).click();
    // Drafted: outlined, with Keep to take it out again.
    await expect(details(page).getByRole("tabpanel")).toContainText("Show it before payment.");
    await expect(details(page).locator('[data-field="description"]')).toHaveCSS("outline-style", "dashed");
    await expect(details(page).getByRole("button", { name: "Keep what Jira has for description" })).toBeVisible();
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(details(page).locator('[data-field="description"]')).not.toHaveAttribute("data-drafted");
    await expect(details(page).getByRole("tabpanel")).toContainText("Show it before payment.");
  });

  test("the discussion shows the comments, newest first, and Comment posts one to the tool at once", async ({ page }) => {
    await openItem(page, "ado:azureDevOps/1207");
    await detailsTab(page, "Discussion").click();
    const comments = details(page).getByRole("list", { name: "Comments" }).locator("[data-comment]");
    await expect(comments).toHaveCount(2);
    await expect(comments.first()).toContainText("Lucas Jansen");
    await expect(comments.last()).toContainText("Declines with code 51");

    const box = details(page).getByRole("textbox", { name: "Comment" });
    await box.fill("Shipped in **2.4**.");
    await details(page).getByRole("button", { name: "Comment", exact: true }).click();
    await expect(toast(page, "Changed in Azure DevOps")).toContainText('comment "Shipped in **2.4**."');
    // As the tool stored it, on top, its Markdown shown; the box is empty for the next one.
    await expect(comments).toHaveCount(3);
    await expect(comments.first()).toContainText("Shipped in 2.4.");
    await expect(comments.first().locator("strong")).toHaveText("2.4");
    await expect(box).toHaveValue("");

    // Ctrl+Enter posts too.
    await box.fill("And released.");
    await box.press("Control+Enter");
    await expect(comments).toHaveCount(4);
    await expect(comments.first()).toContainText("And released.");
    await expect(details(page).getByRole("tab", { name: "Discussion" })).toBeVisible();
  });

  test("the agent improves the description's wording, shown in the editor before anything is drafted", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Description").click();
    await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
    await details(page).getByRole("textbox", { name: "Description" }).fill("customers pick teh card they saved");
    await details(page).getByRole("button", { name: "Save draft" }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("customers pick teh card they saved");

    // Beside the pencil: the agent's version opens in the editor, and Cancel keeps mine.
    const improve = details(page).getByRole("button", { name: "Improve the description with the agent" });
    await improve.click();
    const editor = details(page).getByRole("textbox", { name: "Description" });
    await expect(editor).toHaveValue("Customers pick the card they saved.");
    await expect(details(page)).toContainText("The agent's version: Save draft keeps it, Cancel keeps yours.");
    await details(page).getByRole("button", { name: "Cancel" }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("customers pick teh card they saved");

    // Save draft keeps it, in the same draft.
    await improve.click();
    await expect(editor).toHaveValue("Customers pick the card they saved.");
    await details(page).getByRole("button", { name: "Save draft" }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("Customers pick the card they saved.");
    await expect(details(page).locator('[data-field="description"]')).toHaveCSS("outline-style", "dashed");
    await expect(details(page).getByRole("textbox", { name: "Description" })).toHaveCount(0);
  });

  test("changes the parent from Parent and children by searching, and Keep puts it back", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Parent and children").click();
    await details(page).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("No parent");
    await expect(details(page).locator('[data-field="parentId"]')).toHaveAttribute("title", /^Jira has: SHOP-1\./);
    await expect(details(page).getByRole("navigation", { name: "Parents" })).toHaveCount(0);

    // The toggle shows the parent Jira has, in the category and above the title.
    await details(page).getByRole("radio", { name: "Jira", exact: true }).click();
    await expect(details(page).getByRole("tabpanel")).toContainText("SHOP-1");
    await expect(details(page).getByRole("navigation", { name: "Parents" })).toContainText("SHOP-1");
    await expect(details(page).locator('[data-field="parentId"]')).not.toHaveAttribute("data-drafted");
    await details(page).getByRole("radio", { name: "Drafted", exact: true }).click();

    // Another parent, found by its key; the draft changes again.
    await details(page).getByRole("button", { name: "Add parent" }).click();
    await page.getByRole("combobox", { name: "Search for a parent" }).fill("SHOP-26");
    await page.getByRole("option", { name: /SHOP-26 Payment platform improvements/ }).click();
    await expect(details(page).locator('[data-field="parentId"]')).toContainText("SHOP-26");
    await expect(actions(page).getByRole("button", { name: "Apply draft" })).toBeVisible();

    await details(page).getByRole("button", { name: "Keep what Jira has for parent" }).click();
    await expect(details(page).locator('[data-field="parentId"]')).toContainText("SHOP-1");
    await expect(applyButton(page)).toHaveCount(0);
  });

  test("Add a child in an item's details drafts a new item under it, in the dialog a graph card's + opens", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-26");
    await detailsTab(page, "Parent and children").click();
    await details(page).getByRole("button", { name: "Add a child", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "New item" });
    await expect(dialog).toContainText("Saved as a draft: a Story in Jira · SHOP");
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
    await expect(dialog.getByRole("combobox", { name: "Parent" })).toContainText(/SHOP-26\s*Payment platform improvements/);
    await dialog.getByRole("textbox", { name: "Title" }).fill("Refund to the stored card");
    await dialog.getByRole("textbox", { name: "Description" }).fill("A refund goes back to the card the customer paid with.");
    await dialog.getByRole("button", { name: "Save draft" }).click();

    // The new item is a draft under SHOP-26, open in the details; nothing reached Jira.
    await expect(dialog).toBeHidden();
    await expect(toast(page, "Saved as a draft")).toContainText("parent SHOP-26");
    await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);
    await expect(titleOf(page)).toHaveText("Refund to the stored card");
  });

  test("moves an item under this one and a child out, as the children's drafts, which Apply applies", async ({ page, request }) => {
    const parentOf = async (id: string) => ((await (await request.get(`${API}/api/items/${encodeURIComponent(id)}`)).json()) as { item: { parentId?: string } }).item.parentId;
    await openItem(page, "jira:jira/SHOP-26");
    await detailsTab(page, "Parent and children").click();
    const child = (id: string) => details(page).locator(`[data-child="${id}"]`);
    await expect(child("jira:jira/SHOP-27")).toBeVisible();

    // SHOP-25, a bug without a parent, goes under it.
    await details(page).getByRole("button", { name: "Add an existing child" }).click();
    await page.getByRole("combobox", { name: "Search for a child" }).fill("SHOP-25");
    await page.getByRole("option", { name: /SHOP-25 Expired coupons/ }).click();
    await expect(child("jira:jira/SHOP-25")).toHaveAttribute("data-drafted", "added");
    await expect(child("jira:jira/SHOP-25")).toHaveCSS("outline-style", "dashed");

    // SHOP-27 comes out, struck through until it's applied.
    await details(page).getByRole("button", { name: "Take SHOP-27 out from under SHOP-26" }).click();
    await expect(child("jira:jira/SHOP-27")).toHaveAttribute("data-drafted", "removed");
    await expect(actions(page).getByRole("button", { name: "Apply 2 drafts" })).toBeVisible();
    // Keep puts it back, and its draft goes.
    await child("jira:jira/SHOP-27").getByRole("button", { name: "Keep what Jira has for the parent of SHOP-27" }).click();
    await expect(child("jira:jira/SHOP-27")).not.toHaveAttribute("data-drafted");
    await expect(actions(page).getByRole("button", { name: "Apply draft" })).toBeVisible();
    expect(await parentOf("jira:jira/SHOP-25")).toBeUndefined();

    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(applyButton(page)).toHaveCount(0);
    await expect(child("jira:jira/SHOP-25")).not.toHaveAttribute("data-drafted");
    expect(await parentOf("jira:jira/SHOP-25")).toBe("jira:jira/SHOP-26");
    expect(await parentOf("jira:jira/SHOP-27")).toBe("jira:jira/SHOP-26");
  });

  test("reverts a field change straight away", async ({ page }) => {
    await openItem(page, "ado:azureDevOps/1211");
    const original = await titleOf(page).textContent();
    await retitle(page, "Partial refunds, renamed");
    await applyDrafts(page);
    await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
    await expect(titleOf(page)).toHaveText("Partial refunds, renamed");

    // The edit shows once in the activity: the change, with the fields its version changed.
    await detailsTab(page, "Activity").click();
    const edit = details(page).getByRole("listitem").filter({ has: page.getByRole("button", { name: "Revert" }) });
    await expect(edit).toHaveCount(1);
    await expect(edit).toContainText(`Title: ${original} → Partial refunds, renamed`);

    // Clicking Revert is the decision: no draft waits to be applied.
    await edit.getByRole("button", { name: "Revert" }).click();
    await expect(titleOf(page)).toHaveText(original!);
    await expect(toast(page, `change the title to ${original}`)).toContainText("Changed in Azure DevOps");
    await expect(details(page).getByRole("region", { name: /Waiting for you/ })).toHaveCount(0);
    // The revert is a change of its own, without a "Why" that only says it's a revert.
    await expect(details(page).getByRole("listitem").filter({ hasText: `change the title to ${original}` })).toHaveCount(1);
    await expect(details(page).getByText(/^Why: Revert/)).toHaveCount(0);
  });

  test("closes an item from its Status, with Apply where Close as was, and deletes only after confirming", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-15");
    const header = details(page).locator("header");
    await expect(header.getByRole("button", { name: /^Close as/ })).toHaveCount(0);
    await details(page).getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Done", exact: true }).click();
    await expect(details(page).getByRole("combobox", { name: "Status" })).toHaveText("Done");
    // Apply, Discard and Delete, in one group where Close as was.
    await expect(actions(page).getByRole("button")).toHaveText(["Apply draft", "Discard", "Delete…"]);
    await expect(details(page).locator('[data-field="state"] dd')).toHaveAttribute("title", /^Jira has: In Progress\./);
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(details(page).locator('[data-field="state"]')).not.toHaveAttribute("data-drafted");

    await openItem(page, "ado:azureDevOps/1232");
    await details(page).getByRole("button", { name: "Delete…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete #1232 from Azure DevOps?" });
    await expect(confirm).toContainText("Recycle Bin");
    await confirm.getByRole("button", { name: "Keep it" }).click();
    await expect(confirm).toBeHidden();

    await details(page).getByRole("button", { name: "Delete…" }).click();
    await page.getByRole("button", { name: "Delete from Azure DevOps" }).click();
    await expect(details(page).getByText("This item is gone from Azure DevOps.")).toBeVisible();
    // There's no item to open any more, so the toast opens the change on the activity page, picked out.
    await toast(page, "Changed in Azure DevOps").getByRole("link", { name: /#1232/ }).click();
    await expect(page).toHaveURL(/\/activity(\?[^#]*)?#change-/);
    await expect(page.locator(".ring-2").getByText(/#1232/)).toBeVisible();
  });

  test("says a Jira delete can't be undone", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-23");
    await details(page).getByRole("button", { name: "Delete…" }).click();
    await expect(page.getByRole("alertdialog", { name: "Delete SHOP-23 from Jira?" })).toContainText("Jira deletes are permanent.");
    await expect(page.getByRole("button", { name: "Delete from Jira for good" })).toBeVisible();
  });

  test("drafts a link and its removal, each applied with Apply", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Links").click();
    await details(page).getByRole("button", { name: "Add a link" }).click();
    await details(page).getByLabel("This item").click();
    await page.getByRole("option", { name: "blocks", exact: true }).click();
    await details(page).getByRole("combobox", { name: "Item", exact: true }).click();
    await page.getByRole("combobox", { name: "Search for an item to link" }).fill("SHOP-25");
    await page.getByRole("option", { name: /SHOP-25 Expired coupons/ }).click();
    await details(page).getByRole("button", { name: "Save draft" }).click();

    // Drafted: outlined, with Keep instead of Remove; Jira doesn't have it yet.
    const link = details(page).locator("[data-drafted]").filter({ hasText: "SHOP-25" });
    await expect(link).toHaveAttribute("data-drafted", "added");
    await expect(link.getByRole("button", { name: /^Keep what Jira has/ })).toBeVisible();
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(details(page).locator("[data-drafted]")).toHaveCount(0);

    // Another "blocks" link to it isn't offered: it has one already.
    await details(page).getByRole("button", { name: "Add a link" }).click();
    await details(page).getByLabel("This item").click();
    await page.getByRole("option", { name: "blocks", exact: true }).click();
    await details(page).getByRole("combobox", { name: "Item", exact: true }).click();
    await page.getByRole("combobox", { name: "Search for an item to link" }).fill("SHOP-25");
    await expect(page.getByText("No other item matches, or it blocks this one already.")).toBeVisible();
    await page.keyboard.press("Escape");
    await details(page).getByRole("button", { name: "Cancel" }).click();

    const remove = details(page).getByRole("button", { name: /Remove the link: Blocks SHOP-25/ });
    await remove.click();
    await expect(details(page).locator('[data-drafted="removed"]')).toContainText("SHOP-25");
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await expect(details(page).getByRole("tabpanel")).not.toContainText("SHOP-25");
  });

  test("keeps a link to the other tool in this app", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-27");
    await detailsTab(page, "Links").click();
    await details(page).getByRole("button", { name: "Add a link" }).click();
    await details(page).getByRole("combobox", { name: "Item", exact: true }).click();
    // The search finds items in both tools; one in the other tool says so.
    await page.getByRole("combobox", { name: "Search for an item to link" }).fill("#1231");
    const other = page.getByRole("option", { name: /#1231/ });
    await expect(other).toContainText("Azure DevOps");
    await other.click();
    await expect(details(page).getByRole("form", { name: "Add a link" })).toContainText("#1231 is in Azure DevOps, so the link is kept in this app");
    await details(page).getByRole("button", { name: "Save draft" }).click();
    await expect(details(page).locator('[data-drafted="added"]')).toContainText("#1231");
    await applyDrafts(page);
    await expect(details(page).locator("[data-drafted]")).toHaveCount(0);
    await expect(details(page).getByRole("link", { name: /#1231/ }).first()).toBeVisible();
    await expect(details(page).getByText("Cross-tool, kept in this app").first()).toBeVisible();
  });
});

test.describe("creating", () => {
  const openNewItem = async (page: Page) => {
    // New item is in the command menu, from the search field in the top bar.
    await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
    await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
    return page.getByRole("dialog", { name: "New item" });
  };

  test("drafts an item from a title and a description, and opens it to fill in the rest", async ({ page }) => {
    await page.goto("/views/list");
    const dialog = await openNewItem(page);
    // Only a title and a description; the cursor starts in the title.
    await expect(dialog.getByRole("textbox")).toHaveCount(2);
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
    await expect(dialog).toContainText(/Saved as a draft: a .+ in (Jira|Azure DevOps) · /);

    // Both are needed.
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveAttribute("aria-invalid", "true");
    await expect(dialog).toContainText("Give it a title");
    await dialog.getByRole("textbox", { name: "Title" }).fill("Pay with stored cards");
    // Enter in the title goes on to the empty description.
    await dialog.getByRole("textbox", { name: "Title" }).press("Enter");
    await expect(dialog.getByRole("textbox", { name: "Description" })).toBeFocused();
    await expect(dialog.getByRole("textbox", { name: "Title" })).not.toHaveAttribute("aria-invalid");
    await page.keyboard.type("Customers pick a card they saved before.");
    await page.keyboard.press("Control+Enter");

    // A draft, not an item in the tool: its details open beside the list.
    await expect(dialog).toBeHidden();
    await expect(toast(page, "Saved as a draft")).toContainText('"Pay with stored cards"');
    await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);
    await expect(titleOf(page)).toHaveText("Pay with stored cards");
    await expect(details(page).locator("header")).toContainText("Draft");
    await expect(details(page).getByRole("button", { name: "Apply" })).toBeVisible();
    await detailsTab(page, "Description").click();
    await expect(details(page)).toContainText("Customers pick a card they saved before.");
  });

  test("the agent button in the title writes it from the description", async ({ page }) => {
    await page.goto("/views/list");
    const dialog = await openNewItem(page);
    const write = dialog.getByRole("button", { name: "Write the title from the description" });
    // Without a description there's nothing to write it from.
    await write.click();
    await expect(dialog.getByRole("alert")).toHaveText("Write the description first: the agent makes the title from it.");
    await expect(dialog.getByRole("textbox", { name: "Description" })).toBeFocused();

    await dialog.getByRole("textbox", { name: "Description" }).fill("Let customers pay with a card they saved before. Show the saved cards at checkout.");
    await write.click();
    // The fake model answers with the description's first sentence, which the agent cleans up.
    await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("Let customers pay with a card they saved before");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(titleOf(page)).toHaveText("Let customers pay with a card they saved before");
  });

  test("the two agent buttons go with their field's memory: switched off the button is gone, and back on it's there again (M30)", async ({ page, request }) => {
    const memory = async (field: string, change: unknown) => expect((await request.patch(`${API}/api/memories/${field}`, { data: change })).ok()).toBe(true);
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Description").click();
    // It shows under the pointer; it's in the page either way.
    const improve = details(page).getByRole("button", { name: "Improve the description with the agent" });
    await expect(improve).toHaveCount(1);

    // Without a reload: the page hears that a memory changed.
    await memory("description", { on: false });
    await expect(improve).toHaveCount(0);
    await expect(details(page).getByRole("button", { name: "Edit the description" })).toHaveCount(1);
    await memory("description", { on: true });
    await expect(improve).toHaveCount(1);

    // The title's in the New item dialog is that dialog's own (New item's Title): without its agent the dialog asks for a title in its usual words.
    await memory("newTitle", { on: false });
    const dialog = await openNewItem(page);
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
  });

  test("a long description scrolls in its field, and the dialog stays on screen", async ({ page }) => {
    await page.goto("/views/list");
    const dialog = await openNewItem(page);
    const description = dialog.getByRole("textbox", { name: "Description" });
    await description.fill(Array.from({ length: 120 }, (_, line) => `Line ${line + 1} of a long description.`).join("\n"));
    // At most half the window, scrolling inside, with the title and Save draft still in sight.
    const box = (await description.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(900 / 2 + 1);
    expect(await description.evaluate((area) => area.scrollHeight > area.clientHeight)).toBe(true);
    await expect(dialog.getByRole("textbox", { name: "Title" })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("button", { name: "Save draft" })).toBeInViewport({ ratio: 1 });
  });

  test("a draft item's tool, project and type change in its details, and the next one starts there", async ({ page }) => {
    await page.goto("/views/list");
    let dialog = await openNewItem(page);
    await dialog.getByRole("textbox", { name: "Title" }).fill("Remember the last card used");
    await dialog.getByRole("textbox", { name: "Description" }).fill("Pick it for the customer next time.");
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(titleOf(page)).toHaveText("Remember the last card used");

    // In place, like any field: Azure DevOps takes its first project and the type it has like this one.
    const fields = details(page).getByRole("region", { name: "Fields" });
    await fields.getByRole("combobox", { name: "Tool" }).click();
    await page.getByRole("option", { name: "Azure DevOps" }).click();
    await expect(fields.getByRole("combobox", { name: "Project" })).toHaveText("Phoenix");
    await fields.getByRole("combobox", { name: "Type" }).click();
    await page.getByRole("option", { name: "Bug", exact: true }).click();
    await expect(fields.getByRole("combobox", { name: "Type" })).toHaveText("Bug");
    await expect(details(page).locator("header")).toContainText("Azure DevOps · Phoenix");
    await expect(fields.getByRole("combobox", { name: "State" })).toHaveText("Set by Azure DevOps when it's created");

    // Opened again: where the last one went.
    dialog = await openNewItem(page);
    await expect(dialog).toContainText("Saved as a draft: a Bug in Azure DevOps · Phoenix.");
    await page.keyboard.press("Escape");
  });
});

test.describe("the list", () => {
  test("edits a title in place", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ text: "SHOP-14" })}`);
    const row = page.locator('[data-row="jira:jira/SHOP-14"]');
    await row.hover();
    await row.getByRole("button", { name: "Edit the title of SHOP-14" }).click();
    const input = row.getByLabel("Title of SHOP-14");
    await input.fill("Delivery date in the cart");
    await input.press("Enter");
    await expect(row.getByRole("link", { name: "Delivery date in the cart" })).toBeVisible();
  });

  test("changes state and assignee in place", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ text: "#1231" })}`);
    const row = page.locator('[data-row="ado:azureDevOps/1231"]');
    await row.getByRole("button", { name: /^State of 1231: New/ }).click();
    await page.getByRole("option", { name: "Active" }).click();
    await expect(row.getByRole("button", { name: /^State of 1231: Active/ })).toBeVisible();

    await row.getByRole("button", { name: /^Assignee of 1231 in Azure DevOps: —/ }).click();
    await page.getByRole("option", { name: "Priya Nair" }).click();
    await expect(row.getByRole("button", { name: /^Assignee of 1231 in Azure DevOps: Priya Nair/ })).toBeVisible();
  });
});

test.describe("the board", () => {
  const jiraBoard = `/views/board?query=${search({ sources: ["jira"] })}`;

  test("moves a card to another column by dragging it", async ({ page }) => {
    await page.goto(jiraBoard);
    await openStack(page, "To Do", "jira:jira/SHOP-1");
    await drag(page, card(page, "jira:jira/SHOP-14"), column(page, "In Progress"));
    await expect(toast(page, "SHOP-14 Show the delivery date on the cart page: move to column In Progress.")).toContainText("Changed in Jira");
    // A click anywhere on the toast, its title too, opens the item in the details beside the board.
    await toast(page, "move to column In Progress").click({ position: { x: 64, y: 24 } });
    await expect(page).toHaveURL(/\/views\/board\?.*focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await expect(toast(page, "move to column In Progress")).toHaveCount(0);
    await expect(column(page, "In Progress").locator('[data-card="jira:jira/SHOP-14"]')).toBeVisible();

    await openItem(page, "jira:jira/SHOP-14");
    await expect(details(page).locator("dd").filter({ hasText: /^In Progress$/ })).toBeVisible();
  });

  test("puts a card back, with the tool's reason, when the move isn't allowed", async ({ page }) => {
    await page.goto(jiraBoard);
    await openStack(page, "To Do", "jira:jira/SHOP-1");
    await drag(page, card(page, "jira:jira/SHOP-14"), column(page, "Done"));
    await expect(toast(page, "Jira didn't take this change")).toContainText("Jira's workflow has no transition from To Do to Done.");
    await expect(column(page, "To Do").locator('[data-card="jira:jira/SHOP-14"]')).toBeVisible();
  });

  test.describe("into an empty column beside a long one", () => {
    // Only bugs: both tools' boards in To do, In progress and Done, with Done empty. Fifteen more
    // bugs make To do far longer than one card, and every cell in the row, empty or not, as long.
    test.beforeEach(async ({ page }) => {
      for (let i = 1; i <= 15; i++) {
        const op = { kind: "create", tempId: `filler-${i}`, target: { system: "azure-devops", project: "Phoenix", type: "Bug" }, fields: { title: `Filler bug ${i}` } };
        expect((await page.request.post(`${API}/api/edits`, { data: { op } })).ok()).toBe(true);
      }
      await page.goto(`/views/board?query=${search({ kinds: ["bug"] })}`);
      // Only the cards on screen are in the page: the column's header says how many it holds.
      await expect(columnTotal(page, "To do")).toHaveText("17");
      await expect(column(page, "Done").locator("[data-card]")).toHaveCount(0);
    });

    test("moves a card dropped at the top of it", async ({ page }) => {
      await drag(page, card(page, "jira:jira/SHOP-18"), column(page, "Done"));
      await expect(toast(page, "SHOP-18 Coupon field accepts expired codes: move to column Done.")).toContainText("Changed in Jira");
      await expect(column(page, "Done").locator('[data-card="jira:jira/SHOP-18"]')).toBeVisible();
    });

    test("moves a card there with the keyboard", async ({ page }) => {
      await page.getByRole("button", { name: /^Move SHOP-18\./ }).focus();
      await page.keyboard.press("Space");
      await expect(page.getByText("Picked up SHOP-18.")).toBeAttached();
      await page.keyboard.press("ArrowRight");
      await expect(column(page, "Done")).toHaveClass(/ring-2/);
      await page.keyboard.press("Space");
      await expect(toast(page, "SHOP-18 Coupon field accepts expired codes: move to column Done.")).toContainText("Changed in Jira");
    });
  });

  test("reorders a card within its column, with the stacks off", async ({ page }) => {
    await page.goto(`${jiraBoard}&unstacked=true`);
    const todo = column(page, "To Do");
    const order = () => todo.locator("[data-card]").evaluateAll((cards) => cards.map((c) => c.getAttribute("data-card")));
    await expect(todo.locator("[data-card]").first()).toBeVisible();
    const before = await order();
    const last = before.at(-1)!;
    const first = before[0]!;
    expect(before.length).toBeGreaterThan(2);

    await drag(page, card(page, last), card(page, first));
    await expect(toast(page, `${last.replace("jira:jira/", "")} `).filter({ hasText: ": rank it" })).toContainText("Changed in Jira");
    await expect.poll(order).toEqual([last, ...before.slice(0, -1)]);

    // It stays there after a reload: the new rank came back from the tool.
    await page.reload();
    await expect.poll(order).toEqual([last, ...before.slice(0, -1)]);
  });
});

test.describe("the board's stacks", () => {
  const stackIn = (page: Page, columnName: string, parentId: string) => column(page, columnName).locator(`[data-stack="${parentId}"]`);
  const toggle = (stack: Locator) => stack.getByRole("button", { name: /^Checkout redesign, / });

  test("stacks a column's cards under their parent, and moves one card of an open stack to another column", async ({ page }) => {
    await page.goto("/views/board");
    const todo = stackIn(page, "To do", "jira:jira/SHOP-1");
    await expect(toggle(todo)).toHaveAccessibleName("Checkout redesign, 2 items");
    await expect(toggle(todo)).toHaveAttribute("aria-expanded", "false");
    // Closed, its cards aren't on the board.
    await expect(card(page, "jira:jira/SHOP-14")).toHaveCount(0);

    await toggle(todo).click();
    await expect(column(page, "To do").locator('[data-card="jira:jira/SHOP-14"]')).toBeVisible();
    await drag(page, card(page, "jira:jira/SHOP-14"), column(page, "In progress"));
    await expect(toast(page, "SHOP-14 Show the delivery date on the cart page: move to column In Progress.")).toContainText("Changed in Jira");
    // It's under the same parent in In progress, whose stack opened to show it.
    const inProgress = stackIn(page, "In progress", "jira:jira/SHOP-1");
    await expect(toggle(inProgress)).toHaveAccessibleName("Checkout redesign, 3 items");
    await expect(toggle(inProgress)).toHaveAttribute("aria-expanded", "true");
    await expect(column(page, "In progress").locator('[data-card="jira:jira/SHOP-14"]')).toBeVisible();
    await expect(toggle(todo)).toHaveAccessibleName("Checkout redesign, 1 item");

    // Closing it puts its cards away again; turning the stacks off shows every card. SHOP-1 is a card in In progress, which
    // takes no click for a moment after a drop, so the click goes again until it's taken.
    await expect(async () => {
      await toggle(inProgress).click();
      await expect(toggle(inProgress)).toHaveAttribute("aria-expanded", "false", { timeout: 500 });
    }).toPass();
    await expect(card(page, "jira:jira/SHOP-14")).toHaveCount(0);
    // The switch is under Options, with the board's other tools on the filter bar's line.
    await page.getByRole("button", { name: "Options" }).click();
    await page.getByRole("switch", { name: "Stack under parents" }).click();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/unstacked=true/);
    await expect(card(page, "jira:jira/SHOP-14")).toBeVisible();
    await expect(page.locator("[data-stack]")).toHaveCount(0);
  });

  test("reorders a card only among the cards of its own stack", async ({ page }) => {
    await page.goto("/views/board");
    const inProgress = stackIn(page, "In progress", "jira:jira/SHOP-1");
    await toggle(inProgress).click();
    const cell = column(page, "In progress");
    const order = () => cell.locator("[data-card]").evaluateAll((cards) => cards.map((c) => c.getAttribute("data-card")));
    // SHOP-1 is a card there itself, on no board, heading its stack.
    await expect.poll(async () => (await order()).slice(0, 4)).toEqual(["jira:jira/SHOP-18", "jira:jira/SHOP-1", "jira:jira/SHOP-15", "jira:jira/SHOP-21"]);
    const rest = (await order()).slice(4);

    await drag(page, card(page, "jira:jira/SHOP-21"), card(page, "jira:jira/SHOP-15"));
    await expect(toast(page, "SHOP-21 ").filter({ hasText: ": rank it" })).toContainText("Changed in Jira");
    await expect.poll(order).toEqual(["jira:jira/SHOP-18", "jira:jira/SHOP-1", "jira:jira/SHOP-21", "jira:jira/SHOP-15", ...rest]);

    // Over a card outside its stack it stays in its stack, and nothing is sent.
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/edits")) sent.push(request.postData() ?? "");
    });
    await drag(page, card(page, "jira:jira/SHOP-21"), card(page, "jira:jira/SHOP-18"));
    await expect.poll(order).toEqual(["jira:jira/SHOP-18", "jira:jira/SHOP-1", "jira:jira/SHOP-21", "jira:jira/SHOP-15", ...rest]);
    await page.waitForTimeout(500);
    expect(sent).toEqual([]);
  });

  test("stacks only under a parent the filters show, and shows the stack's cards they hide when asked", async ({ page }) => {
    // Stories and tasks: no epic or feature passes, so every card stands on its own.
    await page.goto(`/views/board?query=${search({ kinds: ["story", "task"] })}`);
    await expect(card(page, "jira:jira/SHOP-14")).toBeVisible();
    await expect(page.locator("[data-stack]")).toHaveCount(0);

    // Epics and stories: the epics stack, SHOP-1 as a card of its own in In progress, its status.
    await page.goto(`/views/board?query=${search({ kinds: ["epic", "story"] })}`);
    const inProgress = stackIn(page, "In progress", "jira:jira/SHOP-1");
    await expect(inProgress.locator('[data-card="jira:jira/SHOP-1"]')).toBeVisible();
    await expect(inProgress).toContainText("1 item");
    await expect(inProgress).toContainText("1 doesn't match");
    // A feature isn't in the filters: under its epic it shows dimmed, with its story under it.
    await column(page, "In progress").locator('[data-stack="ado:azureDevOps/100"]').getByRole("button", { expanded: false }).click();
    const feature = column(page, "In progress").locator('[data-stack="ado:azureDevOps/140"]');
    await expect(feature.getByTitle("Not in your filters: shown for the items under it.")).toBeVisible();
    await feature.getByRole("button", { expanded: false }).click();
    await expect(card(page, "ado:azureDevOps/1230")).toBeVisible();

    // The task under SHOP-1 there, as an exception, as on the graph.
    await toggle(inProgress).click();
    await column(page, "In progress").getByRole("button", { name: "Show 1 that doesn't match" }).click();
    await expect(page).toHaveURL(/childrenOf/);
    await expect(column(page, "In progress").locator('[data-card="jira:jira/SHOP-21"]')).toBeVisible();
    await expect(toggle(inProgress)).toHaveAccessibleName("Checkout redesign, 2 items");
    await expect(column(page, "In progress").getByRole("button", { name: /that doesn't match/ })).toHaveCount(0);
  });

  test("brings a story's tasks onto the board under it, and moves a task to another column by changing its state", async ({ page }) => {
    // Tasks are on no board: they come in the column of their status, under their story.
    for (const [i, [title, state]] of [["Write the retry policy", "New"], ["Add retry metrics", "Active"]].entries()) {
      const op = { kind: "create", tempId: `task-${i}`, target: { system: "azure-devops", project: "Phoenix", type: "Task" }, fields: { title, parentId: "ado:azureDevOps/1207", state } };
      expect((await page.request.post(`${API}/api/edits`, { data: { op } })).ok()).toBe(true);
    }
    await page.goto(`/views/board?query=${search({ kinds: ["story", "task"] })}`);
    const story = (stack: Locator) => stack.getByRole("button", { name: /^Retry failed card payments automatically, / });
    // In In progress the story's own card heads its task there; in To do it heads the other one.
    const own = stackIn(page, "In progress", "ado:azureDevOps/1207");
    await expect(own.locator('[data-card="ado:azureDevOps/1207"]')).toBeVisible();
    await expect(story(own)).toHaveAccessibleName("Retry failed card payments automatically, 1 item");
    await story(stackIn(page, "To do", "ado:azureDevOps/1207")).click();
    const task = column(page, "To do").getByRole("listitem").filter({ hasText: "Write the retry policy" });
    await expect(task).toBeVisible();

    await drag(page, task, column(page, "In progress"));
    await expect(toast(page, "Write the retry policy: set state to Active.")).toContainText("Changed in Azure DevOps");
    await expect(column(page, "In progress").getByRole("listitem").filter({ hasText: "Write the retry policy" })).toBeVisible();
    await expect(story(own)).toHaveAccessibleName("Retry failed card payments automatically, 2 items");
    // Nothing of the story is left in To do.
    await expect(stackIn(page, "To do", "ado:azureDevOps/1207")).toHaveCount(0);
  });

  test("shows a stack's top in the details on a click, and opens the stack only from the line along its bottom", async ({ page }) => {
    await page.goto("/views/board");
    const todo = stackIn(page, "To do", "jira:jira/SHOP-1");
    // In To do it's only a pointer: its card is in In progress, its status.
    await expect(todo.locator("[data-card]")).toHaveCount(0);
    await expect(todo).toContainText("card in In progress");
    await todo.getByRole("link", { name: "Checkout redesign" }).click();
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Checkout redesign");
    await expect(toggle(todo)).toHaveAttribute("aria-expanded", "false");
    await expect(card(page, "jira:jira/SHOP-14")).toHaveCount(0);
    await todo.getByRole("button", { name: "Checkout redesign, 2 items" }).click();
    await expect(toggle(todo)).toHaveAttribute("aria-expanded", "true");
    await expect(card(page, "jira:jira/SHOP-14")).toBeVisible();
  });

  test("Go to the selected item opens a stack closed by hand that holds it, and brings its card into view", async ({ page }) => {
    await page.goto(`/views/board?focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
    const stack = toggle(stackIn(page, "To do", "jira:jira/SHOP-1"));
    await expect(stack).toHaveAttribute("aria-expanded", "true");
    await stack.click();
    await expect(stack).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator('[data-card="jira:jira/SHOP-14"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Go to the selected item" }).click();
    await expect(stack).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[data-card="jira:jira/SHOP-14"]')).toBeInViewport();
  });

  test("opens the stack that holds the selected item", async ({ page }) => {
    await page.goto(`/views/board?focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
    await expect(toggle(stackIn(page, "To do", "jira:jira/SHOP-1"))).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[data-card="jira:jira/SHOP-14"] a[data-status="active"]')).toHaveCount(1);
    await expect(toggle(stackIn(page, "In progress", "jira:jira/SHOP-1"))).toHaveAttribute("aria-expanded", "false");
  });
});

test.describe("the graph", () => {
  const graphCard = (page: Page, id: string) => page.locator(`[data-node="${id}"]`);
  const edge = (page: Page, from: string, to: string) => page.locator(`[data-id="${from}->${to}"]`);
  const parentOf = async (page: Page, id: string) => ((await (await page.request.get(`/api/items/${encodeURIComponent(id)}`)).json()) as { item: { parentId?: string } }).item.parentId;

  /**
   * The dragged card's center decides where it lands. React Flow starts a drag on the
   * first move and keeps the card that far behind the pointer, so the first step is small,
   * the way a hand moves a mouse.
   */
  async function dragCard(page: Page, from: Locator, to: Locator) {
    const start = await from.boundingBox();
    const end = await to.boundingBox();
    if (!start || !end) throw new Error("Can't see where to drag from or to.");
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(start.x + start.width / 2 + 2, start.y + start.height / 2 - 2);
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
    await page.mouse.up();
  }

  test("drafts a move from the details, and applies it from the toast", async ({ page }) => {
    // Opening the graph at the item loads the levels down to it.
    await page.goto("/views/graph?focus=jira:jira/SHOP-27");
    const shop27 = graphCard(page, "jira:jira/SHOP-27");
    await expect(shop27).toBeInViewport();
    const panel = details(page);
    await panel.getByRole("tab", { name: "Parent and children" }).click();
    await panel.getByRole("button", { name: "Change" }).click();
    await panel.getByRole("option", { name: /SHOP-1 Checkout redesign/ }).click();

    // A draft: the card shows under its new parent, outlined, and Jira still has the old one.
    const saved = toast(page, "SHOP-27 Partial refunds through the refund API: change the parent to SHOP-1.");
    await expect(saved).toContainText("Saved as a draft");
    await expect(edge(page, "jira:jira/SHOP-1", "jira:jira/SHOP-27")).toHaveCount(1);
    await expect(edge(page, "jira:jira/SHOP-26", "jira:jira/SHOP-27")).toHaveCount(0);
    await expect(shop27).toHaveAttribute("data-draft", "");
    expect(await parentOf(page, "jira:jira/SHOP-27")).toBe("jira:jira/SHOP-26");
    // It waits to be applied, so it doesn't move again until then.
    await expect(panel).toContainText("A draft waits to change SHOP-27.");

    await saved.locator('[data-slot="toast-action"]', { hasText: "Apply" }).click();
    await expect(toast(page, "change the parent to SHOP-1.").filter({ hasText: "Changed in Jira" })).toBeVisible();
    expect(await parentOf(page, "jira:jira/SHOP-27")).toBe("jira:jira/SHOP-1");
    await expect(shop27).not.toHaveAttribute("data-draft");
    await expect(edge(page, "jira:jira/SHOP-1", "jira:jira/SHOP-27")).toHaveCount(1);
  });

  test("drafts a move from the details under a parent that isn't on the canvas", async ({ page }) => {
    // A task without a parent; the story it goes under sits three levels down, which the graph doesn't load at first.
    const op = { kind: "create", tempId: "lonely", target: { system: "azure-devops", project: "Phoenix", type: "Task" }, fields: { title: "Lonely task" } };
    const created = (await (await page.request.post(`${API}/api/edits`, { data: { op } })).json()) as { result: { status: string; itemId?: string } };
    expect(created.result.status).toBe("applied");
    const id = created.result.itemId!;
    await page.goto(`/views/graph?focus=${encodeURIComponent(id)}`);
    await expect(graphCard(page, id)).toBeInViewport();
    await expect(graphCard(page, "ado:azureDevOps/1230")).toHaveCount(0);
    const panel = details(page);
    await panel.getByRole("tab", { name: "Parent and children" }).click();
    await panel.getByRole("button", { name: "Add parent" }).click();
    await panel.getByPlaceholder("Find a parent by id or title").fill("iDEAL");
    await panel.getByRole("option", { name: /Support iDEAL payment method/ }).click();

    // A draft, as for a parent on the canvas: the move is checked with the parent the list found.
    await expect(toast(page, "Lonely task: change the parent to #1230.")).toContainText("Saved as a draft");
    await expect(toast(page, "isn't in this view")).toHaveCount(0);
    await expect(panel.locator('[data-field="parentId"]')).toContainText("Support iDEAL payment method");
    // The canvas opens down to it, under its new parent, outlined as a draft; Azure DevOps has no parent for it yet.
    await expect(graphCard(page, id)).toHaveAttribute("data-draft", "");
    await expect(edge(page, "ado:azureDevOps/1230", id)).toHaveCount(1);
    expect(await parentOf(page, id)).toBeUndefined();
  });

  test.describe("with the whole tree on screen", () => {
    // Wide enough for both tools' trees beside the details sidebar, so the graph opens fitted.
    test.use({ viewport: { width: 1920, height: 1600 } });

    test("drafts a move by dragging its card onto the new parent, and discards it in the details", async ({ page }) => {
      await page.goto("/views/graph");
      await dragCard(page, graphCard(page, "ado:azureDevOps/1224"), graphCard(page, "ado:azureDevOps/140"));
      await expect(toast(page, "#1224 Remove the legacy PayLater integration: change the parent to #140.")).toContainText("Saved as a draft");
      await expect(edge(page, "ado:azureDevOps/140", "ado:azureDevOps/1224")).toHaveCount(1);
      await expect(graphCard(page, "ado:azureDevOps/1224")).toHaveAttribute("data-draft", "");
      // Its group has nothing left, so the group goes too.
      await expect(page.locator('[data-group="group:azure-devops:story"]')).toHaveCount(0);
      // Nothing reached Azure DevOps.
      expect(await parentOf(page, "ado:azureDevOps/1224")).toBeUndefined();

      // The details have it, waiting; discarded, the card goes back where it was.
      await graphCard(page, "ado:azureDevOps/1224").getByRole("button", { name: "Remove the legacy PayLater integration" }).click();
      await details(page).getByRole("tab", { name: "Activity" }).click();
      const waiting = details(page).getByRole("region", { name: /Waiting for you/ });
      await expect(waiting).toContainText("change the parent to #140");
      await waiting.getByRole("button", { name: "Discard" }).click();
      await expect(toast(page, "Discarded the draft")).toBeVisible();
      await expect(edge(page, "ado:azureDevOps/140", "ado:azureDevOps/1224")).toHaveCount(0);
      // Back in its group, which may be out of view now.
      await expect(details(page).getByRole("navigation", { name: "Parents" })).toContainText("User Stories without a parent");
      expect(await parentOf(page, "ado:azureDevOps/1224")).toBeUndefined();
    });

    test("refuses a drop on a parent the backlog doesn't allow, and says why", async ({ page }) => {
      await page.goto("/views/graph");
      await dragCard(page, graphCard(page, "ado:azureDevOps/1224"), graphCard(page, "ado:azureDevOps/101"));
      await expect(toast(page, "A User Story can only go under a Feature, not an Epic.")).toBeVisible();
      await expect(page.locator('[data-group="group:azure-devops:story"]')).toBeVisible();
      expect(await parentOf(page, "ado:azureDevOps/1224")).toBeUndefined();
    });

    test("drafts a new item under a card from its +, with the parent changed in the dialog", async ({ page }) => {
      await page.goto("/views/graph");
      const shop26 = graphCard(page, "jira:jira/SHOP-26");
      await shop26.hover();
      await shop26.getByRole("button", { name: "New item under SHOP-26" }).click();

      // The dialog drafts it in the card's project, as a type that goes under an epic, with the card as its parent.
      const dialog = page.getByRole("dialog", { name: "New item" });
      await expect(dialog).toContainText("Saved as a draft: a Story in Jira · SHOP");
      await expect(dialog.getByRole("textbox", { name: "Title" })).toBeFocused();
      const parent = dialog.getByRole("combobox", { name: "Parent" });
      await expect(parent).toContainText(/SHOP-26\s*Payment platform improvements/);

      // The same list as moving an item: the epics of the project.
      await parent.click();
      await expect(page.getByText("Put the new Story under…")).toBeVisible();
      await expect(page.getByText("Now under SHOP-26 Payment platform improvements")).toBeVisible();
      await page.getByRole("option", { name: /SHOP-1 Checkout redesign/ }).click();
      await expect(parent).toContainText(/SHOP-1\s*Checkout redesign/);

      await dialog.getByRole("textbox", { name: "Title" }).fill("Remember the last payment method");
      await dialog.getByRole("textbox", { name: "Description" }).fill("Returning customers see the method they paid with last time first.");
      await dialog.getByRole("button", { name: "Save draft" }).click();

      // A draft under its parent on the graph, its details open; nothing reached Jira.
      await expect(dialog).toBeHidden();
      await expect(toast(page, "Saved as a draft")).toContainText("parent SHOP-1");
      await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);
      const id = decodeURIComponent(new URL(page.url()).searchParams.get("focus")!);
      await expect(edge(page, "jira:jira/SHOP-1", id)).toHaveCount(1);
      await expect(graphCard(page, id)).toHaveAttribute("data-draft", "");
      await expect(titleOf(page)).toHaveText("Remember the last payment method");
      // A draft item can't have anything under it until it's applied.
      await graphCard(page, id).hover();
      await expect(graphCard(page, id).getByRole("button", { name: /^New item under/ })).toHaveCount(0);
    });
  });

  test("drafts changing and removing a parent from the details, applied from the toast", async ({ page }) => {
    await page.goto("/views/graph?focus=ado:azureDevOps/1216");
    const panel = details(page);
    const before = await parentOf(page, "ado:azureDevOps/1216");
    await panel.getByRole("tab", { name: "Parent and children" }).click();
    await panel.getByRole("button", { name: "Change" }).click();
    await panel.getByRole("option", { name: /#1230 Support iDEAL payment method/ }).click();
    const changed = toast(page, "change the parent to #1230.");
    await expect(changed).toContainText("Saved as a draft");
    await expect(panel.getByRole("link", { name: /#1230 Support iDEAL payment method/ })).toBeVisible();
    expect(await parentOf(page, "ado:azureDevOps/1216")).toBe(before);
    // While it waits, the details say so instead of offering another change.
    await expect(panel).toContainText("A draft waits to change #1216.");
    await changed.locator('[data-slot="toast-action"]', { hasText: "Apply" }).click();
    await expect(toast(page, "change the parent to #1230.").filter({ hasText: "Changed in Azure DevOps" })).toBeVisible();
    expect(await parentOf(page, "ado:azureDevOps/1216")).toBe("ado:azureDevOps/1230");

    await panel.getByRole("button", { name: "Remove", exact: true }).click();
    const removed = toast(page, "#1216 Expired coupon codes are still accepted: remove the parent.");
    await expect(removed).toContainText("Saved as a draft");
    await expect(panel.getByText("No parent", { exact: true })).toBeVisible();
    expect(await parentOf(page, "ado:azureDevOps/1216")).toBe("ado:azureDevOps/1230");
    await removed.locator('[data-slot="toast-action"]', { hasText: "Apply" }).click();
    await expect(toast(page, "remove the parent.").filter({ hasText: "Changed in Azure DevOps" })).toBeVisible();
    expect(await parentOf(page, "ado:azureDevOps/1216")).toBeUndefined();
  });
});

test.describe("the activity page", () => {
  test("lists every change newest first, opens its item, and reverts from there", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    const original = (await titleOf(page).textContent())!;
    await retitle(page, "Show the delivery date in the cart");
    await applyDrafts(page);
    await expect(toast(page, "Changed in Jira")).toBeVisible();
    await details(page).getByRole("button", { name: "Clear selection" }).click();

    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Activity/ }).click();
    await expect(page).toHaveURL(/\/activity$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Activity");
    const today = page.getByRole("main").getByRole("region", { name: "Today" });
    const edit = today.getByRole("listitem").first();
    await expect(edit).toContainText("change the title to Show the delivery date in the cart");
    await expect(edit).toContainText("Made from here");
    await expect(edit).toContainText(`Title: ${original} → Show the delivery date in the cart`);
    // What the sync stored before, from both tools.
    await expect(page.getByText(/^First seen by the sync/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /^#\d+ / }).first()).toBeVisible();
    await expect(page.getByText("Nothing older.")).toBeVisible();

    await edit.getByRole("button", { name: "Revert" }).click();
    await expect(today.getByRole("listitem").first()).toContainText(`change the title to ${original}`);
    await expect(today.getByText(/^Made from here/)).toHaveCount(2);
    await expect(page.getByRole("region", { name: /Waiting for you/ })).toHaveCount(0);
    await expect(page.getByText(/^Why: Revert/)).toHaveCount(0);

    // The item opens in the details, beside the activity.
    await today.getByRole("listitem").first().getByRole("link").click();
    await expect(page).toHaveURL(/\/activity\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
    await expect(titleOf(page)).toHaveText(original);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Activity");
  });
});
