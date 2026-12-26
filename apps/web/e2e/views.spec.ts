import type { Locator, Page } from "@playwright/test";
import { commandMenu, details, expect, openItem, test } from "./support";

const search = (value: unknown) => encodeURIComponent(JSON.stringify(value));

/** How many item cards are on the graph's canvas, on screen or not: the toolbar says. Only the ones on screen are in the page ([data-node]). */
const shown = (page: Page) => page.getByText(/^[\d,]+ shown$/);
/** The sample data opens two levels deep: everything but the four items under #140, with done items shown. */
const OPEN_AT_START = 20;
/** A sidebar eases to its new width when it collapses or expands: wait for that before measuring it. */
const settled = (sidebar: Locator) => sidebar.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
const detailsTab = (page: Page, name: string) => details(page).getByRole("tab", { name, exact: true });
const cards = (page: Page) => page.locator("[data-card]");
/** Opens a stack on the board: the cards under one parent in one column. */
const openStack = (page: Page, column: string, parentId: string) =>
  page.getByRole("list", { name: `${column}, All cards` }).locator(`[data-stack="${parentId}"]`).getByRole("button", { expanded: false }).click();
const rows = (page: Page) => page.locator("[data-row]");
/** The filter bar: "Filter", a chip for each field that's filtering, and what belongs with them. */
const filters = (page: Page) => page.getByRole("group", { name: "Filters" });
/** The view's own tools, at the end of the filter bar's line: the list's Group by and Columns, the board's Lanes and Options, the chart's and the graph's toolbar. */
const viewTools = (page: Page) => page.getByRole("group", { name: "View" });
/** What "Filter" opens: the fields, then a field's choices. */
const filterMenu = (page: Page) => page.getByRole("dialog", { name: "Filter" });
/** Ticks a choice of a field: Filter, the field, the choice. The choices stay open for more. */
async function pickFilter(page: Page, field: string, choice: string) {
  await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
  await filterMenu(page).getByRole("option", { name: new RegExp(`^${field}`) }).click();
  await filterMenu(page).getByRole("option", { name: choice, exact: true }).click();
}
/** The query line: "Query" beside Filter opens it in the chips' place. */
const queryLine = (page: Page) => filters(page).getByRole("textbox", { name: "Query" });
/** Picks what the view does with drafts: the Drafts row, last in the filter bar's Filter menu. */
async function draftsTo(page: Page, mode: "Show" | "Only" | "Hide") {
  await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
  await filterMenu(page).getByRole("radiogroup", { name: "Drafts in this view" }).getByRole("radio", { name: mode }).click();
  await page.keyboard.press("Escape");
}
/** The chip that says drafts are hidden. */
const draftsHidden = (page: Page) => filters(page).getByRole("button", { name: "Drafts are hidden: show them again" });

test.describe("opening views from their URLs", () => {
  test("the start page opens the graph", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("main").getByRole("button", { name: "Graph" }).click();
    await expect(page).toHaveURL(/\/views\/graph$/);
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
  });

  test.describe("with the whole tree on screen", () => {
    // Only the cards on screen are in the page, so these look at all of them on one big screen.
    test.use({ viewport: { width: 1920, height: 1600 } });

    test("the graph shows each tool's tree two levels deep, and opens a level at a time", async ({ page }) => {
      await page.goto("/views/graph");
      await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
      // Items without a parent sit in a group per tool and kind.
      await expect(page.locator('[data-group="group:jira:bug"]')).toContainText("Bugs without a parent");
      await expect(page.locator('[data-group="group:azure-devops:story"]')).toContainText("User Stories without a parent");
      await expect(page.locator('[data-id="ado:azureDevOps/100->ado:azureDevOps/140"]')).toHaveCount(1);

      await page.getByRole("button", { name: "Expand one level" }).click();
      await expect(shown(page)).toHaveText(`${24} shown`);
      await expect(page.getByRole("button", { name: "Expand one level" })).toBeDisabled();
      await page.getByRole("button", { name: "Collapse one level" }).click();
      await page.getByRole("button", { name: "Collapse one level" }).click();
      await expect(shown(page)).toHaveText(`${4} shown`);
      await expect(page.getByRole("button", { name: "Collapse one level" })).toBeDisabled();
    });

    test("dashed lines show the links between the cards on the canvas, and the toolbar hides them, remembered", async ({ page }) => {
      await page.goto("/views/graph");
      await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
      const line = (id: string) => page.locator(`[data-relation="link:${id}"]`);
      await expect(line("jira:jira/SHOP-15|blocks|jira:jira/SHOP-14")).toBeAttached();
      await expect(page.locator('[data-relation-label="link:jira:jira/SHOP-15|blocks|jira:jira/SHOP-14"]')).toHaveText("blocks");
      await expect(page.locator('[data-relation-label="link:jira:jira/SHOP-14|relates|jira:jira/SHOP-23"]')).toHaveText("relates to");
      // Between the tools, kept in this app.
      await expect(line("ado:azureDevOps/1220|blocks|jira:jira/SHOP-21").locator("title")).toHaveText(/#1220 blocks SHOP-21\s+Kept in this app/);
      // #1230 is under #140, which isn't open: its line comes when it is.
      await expect(line("ado:azureDevOps/1220|blocks|ado:azureDevOps/1230")).toHaveCount(0);
      await page.getByRole("button", { name: "Expand 4 children of #140" }).click();
      await expect(line("ado:azureDevOps/1220|blocks|ado:azureDevOps/1230")).toBeAttached();

      const toggle = page.getByRole("button", { name: "Links between cards" });
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await expect(toggle).toHaveAttribute("title", /^\d+ links between the cards on the canvas/);
      await toggle.click();
      await expect(page.locator("[data-relation]")).toHaveCount(0);
      await page.reload();
      await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
      await expect(toggle).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator("[data-relation]")).toHaveCount(0);
      await toggle.click();
      await expect(line("jira:jira/SHOP-15|blocks|jira:jira/SHOP-14")).toBeAttached();
    });

    test("a card opens and closes its children", async ({ page }) => {
      await page.goto("/views/graph");
      await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
      await page.getByRole("button", { name: "Expand 4 children of #140" }).click();
      await expect(page.locator('[data-node="ado:azureDevOps/1230"]')).toBeVisible();
      await page.getByRole("button", { name: "Collapse 4 children of #140" }).click();
      await expect(page.locator('[data-node="ado:azureDevOps/1230"]')).toHaveCount(0);
    });
  });

  test("each tool's cards look like that tool's own", async ({ page }) => {
    await page.goto("/views/graph");
    // Azure Boards: the type in words with its #id, and the state's own name.
    await expect(page.locator('[data-node="ado:azureDevOps/140"]')).toContainText("Feature#140");
    await expect(page.locator('[data-node="ado:azureDevOps/140"]')).toContainText("Active");
    // Jira: summary first, then the key and the status.
    await expect(page.locator('[data-node="jira:jira/SHOP-15"]')).toHaveText(/^Save address book entries per customer.*SHOP-15.*In Progress/i);
  });

  test("shows done items unless the Status filter leaves them out", async ({ page }) => {
    await page.goto("/views/graph");
    await expect(page.getByRole("switch", { name: "Hide done" })).toHaveCount(0);
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
    // A link from when the graph had "Hide done" still opens.
    await page.goto("/views/graph?hideDone=false");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
    // SHOP-9 and #1198 are done.
    await page.goto(`/views/graph?query=${search({ status: ["todo", "in_progress"] })}`);
    await expect(shown(page)).toHaveText(`${OPEN_AT_START - 2} shown`);
    await expect(page.locator('[data-node="jira:jira/SHOP-9"]')).toHaveCount(0);
    await expect(page.locator('[data-node="ado:azureDevOps/1198"]')).toHaveCount(0);
  });

  test("the toolbar collapses on the left and expands on the right, with no search box", async ({ page }) => {
    await page.goto("/views/graph");
    // It's on the filter bar's line with every view's own tools, not on the canvas.
    const collapse = await viewTools(page).getByRole("button", { name: "Collapse one level" }).boundingBox();
    const expand = await viewTools(page).getByRole("button", { name: "Expand one level" }).boundingBox();
    expect(collapse!.x).toBeLessThan(expand!.x);
    await expect(page.locator(".react-flow").getByRole("button", { name: "Collapse one level" })).toHaveCount(0);
    await expect(page.getByRole("search")).toHaveCount(0);
    // The canvas's corner holds its own buttons and no link to the library that draws it.
    await expect(page.locator(".react-flow__controls")).toBeVisible();
    await expect(page.locator(".react-flow__attribution")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /React Flow/ })).toHaveCount(0);
  });

  test("the toolbar's level buttons leave the canvas where it was, panned and zoomed", async ({ page }) => {
    await page.goto("/views/graph");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
    /** Where the canvas is and how far it's zoomed in, as React Flow sets it. */
    const camera = () => page.locator(".react-flow__viewport").evaluate((element) => (element as HTMLElement).style.transform);

    // Away from where the first look put it: panned from an empty corner of the canvas, and zoomed out a step.
    const box = (await page.locator(".react-flow").boundingBox())!;
    await page.mouse.move(box.x + box.width - 12, box.y + box.height - 60);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 180, box.y + box.height - 190, { steps: 8 });
    await page.mouse.up();
    const first = await camera();
    await page.getByRole("button", { name: "Zoom Out" }).click();
    await expect.poll(camera).not.toBe(first);
    // The button eases to its zoom: wait until it's there.
    await page.waitForTimeout(600);
    const before = await camera();

    await page.getByRole("button", { name: "Expand one level" }).click();
    await expect(shown(page)).toHaveText(`${24} shown`);
    // Longer than a move of the canvas would take.
    await page.waitForTimeout(700);
    expect(await camera()).toBe(before);

    await page.getByRole("button", { name: "Collapse one level" }).click();
    await page.getByRole("button", { name: "Collapse one level" }).click();
    await expect(shown(page)).toHaveText(`${4} shown`);
    await page.waitForTimeout(700);
    expect(await camera()).toBe(before);
  });

  test("focus from the URL opens that item's details", async ({ page }) => {
    await page.goto("/views/graph?focus=jira:jira/SHOP-14");
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await expect(details(page).getByRole("link", { name: /Open in Jira/ })).toHaveAttribute("href", "https://example.atlassian.net/browse/SHOP-14");
  });

  test("the graph's toolbar goes back to the selected item", async ({ page }) => {
    await page.goto("/views/graph");
    const go = page.getByRole("button", { name: "Go to the selected item" });
    await expect(go).toBeDisabled();

    await page.goto("/views/graph?focus=jira:jira/SHOP-14");
    const card = page.locator('[data-node="jira:jira/SHOP-14"]');
    await expect(card).toBeInViewport();
    await expect(go).toBeEnabled();

    // Panned away, the card is off screen. Dragging starts on the canvas itself, not on a card.
    const box = (await page.locator(".react-flow").boundingBox())!;
    for (let pans = 0; pans < 6 && (await card.isVisible()); pans++) {
      await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 12, box.y + box.height / 2 + 300, { steps: 8 });
      await page.mouse.up();
    }
    await expect(card).not.toBeInViewport();
    await go.click();
    await expect(card).toBeInViewport();

    // With its level closed, the graph opens down to it again.
    await page.getByRole("button", { name: "Collapse one level" }).click();
    await expect(card).toHaveCount(0);
    await go.click();
    await expect(card).toBeInViewport();
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);

    // The middle mouse button pressed twice does the same, anywhere on the canvas; once does nothing.
    for (let pans = 0; pans < 6 && (await card.isVisible()); pans++) {
      await page.mouse.move(box.x + box.width - 12, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 12, box.y + box.height / 2 + 300, { steps: 8 });
      await page.mouse.up();
    }
    await expect(card).not.toBeInViewport();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 40, { button: "middle" });
    await page.waitForTimeout(700);
    await expect(card).not.toBeInViewport();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 40, { button: "middle", clickCount: 2 });
    await expect(card).toBeInViewport();
  });

  test("a selected item the filters leave out shows anyway, as an exception, until I undo it", async ({ page }) => {
    await page.goto(`/views/graph?focus=jira:jira/SHOP-9&query=${search({ status: ["todo", "in_progress"] })}`);
    const card = page.locator('[data-node="jira:jira/SHOP-9"]');
    await expect(page.getByText("SHOP-9 doesn't match the filters. Showing it anyway.").first()).toBeVisible();
    await expect(card).toBeInViewport();
    await expect(card).toHaveAttribute("data-also", "");
    await expect(card.getByText("Also showing")).toBeVisible();
    await expect(page).toHaveURL(/also/);
    await expect(page.getByRole("group", { name: "Filters" }).getByRole("button", { name: /Also showing\s*1/ })).toBeVisible();
    // Undo takes the exception away again; the item stays selected, and isn't put back by itself.
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(card).toHaveCount(0);
    await expect(page).not.toHaveURL(/also/);
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-9/);
    // Asked for again, it shows again.
    await page.getByRole("button", { name: "Go to the selected item" }).click();
    await expect(card).toBeInViewport();
  });

  test("the details hold everything about an item, a category at a time", async ({ page }) => {
    await page.goto("/views/graph?focus=jira:jira/SHOP-14");
    const d = details(page);
    await expect(d.getByRole("tab")).toHaveCount(7);
    const names = await d.getByRole("tab").evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute("aria-label")));
    expect(names).toEqual(["Fields", "Description", "Discussion", "Attachments", "Parent and children", "Links", "Activity"]);
    // Fields open first, with the actions above every category. The open one is marked without having the focus: a frame the others don't have.
    await expect(d.getByRole("tab", { name: "Fields" })).toHaveAttribute("aria-selected", "true");
    await expect(d.getByRole("tab", { name: "Fields" })).not.toBeFocused();
    const frame = (name: string) => d.getByRole("tab", { name }).evaluate((tab) => getComputedStyle(tab).borderTopColor);
    expect(await frame("Fields")).not.toBe(await frame("Description"));
    await expect(d.locator("dd").filter({ hasText: /^Sanne de Vries$/ })).toBeVisible();
    await expect(d.getByText("Blocked by 1 open item")).toBeVisible();
    await expect(d.getByRole("button", { name: "Delete…" })).toBeVisible();
    await expect(d.getByRole("button", { name: /^Close as/ })).toHaveCount(0);

    const open = async (name: string) => {
      await d.getByRole("tab", { name }).click();
      return d.getByRole("region", { name });
    };
    await expect(await open("Description")).toContainText("Wrap the price in a <tag> first.");
    await expect(await open("Discussion")).toContainText("The carrier's API gives a delivery window, not a date.");
    await expect(await open("Attachments")).toContainText("carrier-api.pdf");
    await expect(await open("Parent and children")).toContainText("SHOP-1 Checkout redesign");
    await expect(await open("Links")).toContainText("Blocked by");
    // Possible duplicates are under the links, in the same category.
    await expect(d.getByRole("region", { name: "Possible duplicates" })).toContainText("#1231");
    // The same activity as the activity page: entries under their day.
    await expect((await open("Activity")).getByRole("listitem").first()).toContainText("First seen by the sync");

    // The open category stays as another item is selected.
    await d.getByRole("navigation", { name: "Parents" }).getByRole("link", { name: "SHOP-1" }).click();
    await expect(d.getByRole("heading", { name: "Checkout redesign" })).toBeVisible();
    await expect(d.getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
  });

  test("the details can be made wider and narrower, and remember it", async ({ page }) => {
    await page.goto("/views/graph?focus=jira:jira/SHOP-14");
    const edge = details(page).getByRole("separator", { name: "Resize the details" });
    const before = Number(await edge.getAttribute("aria-valuenow"));
    await edge.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(edge).toHaveAttribute("aria-valuenow", String(before + 64));
    await expect.poll(async () => (await details(page).boundingBox())?.width).toBeCloseTo(before + 64, 0);
    await page.reload();
    await expect(details(page).getByRole("separator", { name: "Resize the details" })).toHaveAttribute("aria-valuenow", String(before + 64));
    await details(page).getByRole("separator", { name: "Resize the details" }).dblclick();
    await expect(details(page).getByRole("separator", { name: "Resize the details" })).toHaveAttribute("aria-valuenow", "448");
  });

  test("the details are hidden until an item is selected, and collapse from inside, beside the agent", async ({ page }) => {
    const sidebar = details(page);
    const main = page.getByRole("main");
    const agent = page.getByRole("complementary", { name: "Agent" });
    await page.goto("/views/graph");
    await page.getByRole("button", { name: "Expand the agent" }).click();
    await settled(agent);
    // Nothing selected: no sidebar and no strip, so the page reaches the agent, and it doesn't scroll sideways.
    await expect(sidebar).toBeHidden();
    await expect(page.getByRole("button", { name: "Expand the details" })).toHaveCount(0);
    const reaches = async () => (await agent.boundingBox())!.x - ((await main.boundingBox())!.x + (await main.boundingBox())!.width);
    expect(await reaches()).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // With nothing to show, Ctrl+B doesn't bring it out.
    await page.keyboard.press("Control+b");
    await expect(sidebar).toBeHidden();
    // Selecting an item shows it, between the page and the agent.
    await page.locator('[data-node="jira:jira/SHOP-14"]').getByRole("button", { name: "Show the delivery date on the cart page" }).click();
    await expect(sidebar).toHaveAttribute("data-state", "expanded");
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await settled(sidebar);
    const box = await sidebar.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual((await agent.boundingBox())!.x + 1);
    // Collapsed from inside, it's a strip on its own edge with the item's type icon, id and title, and the strip and Ctrl+B expand it again.
    await details(page).getByRole("button", { name: "Collapse the details" }).click();
    await expect(sidebar).toHaveAttribute("data-state", "collapsed");
    const rail = details(page).getByRole("button", { name: "Expand the details" });
    await expect(rail).toHaveText("SHOP-14 Show the delivery date on the cart page");
    // The arrow, and the type's icon under it. The tooltip has the whole title, as a long one is cut off.
    await expect(rail.locator("svg")).toHaveCount(2);
    await expect(rail).toHaveAttribute("title", /Show the delivery date on the cart page$/);
    await expect.poll(async () => (await details(page).boundingBox())?.width).toBeLessThan(60);
    const strip = await details(page).boundingBox();
    expect(strip!.x + strip!.width).toBeLessThanOrEqual((await agent.boundingBox())!.x + 1);
    await details(page).getByRole("button", { name: "Expand the details" }).click();
    await expect(sidebar).toHaveAttribute("data-state", "expanded");
    await page.keyboard.press("Control+b");
    await expect(sidebar).toHaveAttribute("data-state", "collapsed");
    await page.keyboard.press("Control+b");
    await expect(sidebar).toHaveAttribute("data-state", "expanded");
    // Clearing the selection hides it, and the page has its room back.
    await details(page).getByRole("button", { name: "Clear selection" }).click();
    await expect(page).not.toHaveURL(/focus=/);
    await expect(sidebar).toBeHidden();
    await expect.poll(reaches).toBeLessThanOrEqual(1);
    // Selected again after I collapsed it, it shows expanded.
    await page.locator('[data-node="jira:jira/SHOP-14"]').getByRole("button", { name: "Show the delivery date on the cart page" }).click();
    await details(page).getByRole("button", { name: "Collapse the details" }).click();
    await details(page).getByRole("button", { name: "Expand the details" }).click();
    await expect(sidebar).toHaveAttribute("data-state", "expanded");
  });

  test("Escape collapses the details, then the agent, then nothing; a menu or a cell's edit uses it first", async ({ page }) => {
    await page.goto(`/views/list?focus=jira:jira/SHOP-14&query=${search({ text: "SHOP-14" })}`);
    const agent = page.getByRole("complementary", { name: "Agent" });
    await agent.getByRole("button", { name: "Expand the agent" }).click();
    await expect(details(page)).toHaveAttribute("data-state", "expanded");
    await expect(agent).toHaveAttribute("data-state", "expanded");

    // A menu that's open closes first, and the sidebars stay.
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    const tool = filterMenu(page).getByRole("option", { name: "Tool" });
    await expect(tool).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tool).toBeHidden();
    // So does a list cell's edit, put back.
    const row = page.locator('[data-row="jira:jira/SHOP-14"]');
    await row.hover();
    await row.getByRole("button", { name: "Edit the title of SHOP-14" }).click();
    const title = row.getByRole("textbox", { name: "Title of SHOP-14" });
    await title.press("Escape");
    await expect(title).toBeHidden();
    await expect(row.getByRole("link", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await expect(details(page)).toHaveAttribute("data-state", "expanded");
    await expect(agent).toHaveAttribute("data-state", "expanded");

    // Then the details, still on the item, also while typing to the agent.
    await agent.getByRole("textbox", { name: "Message the agent" }).fill("Which items are late?");
    await page.keyboard.press("Escape");
    await expect(details(page)).toHaveAttribute("data-state", "collapsed");
    await expect(details(page)).toContainText("SHOP-14");
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);
    await expect(agent).toHaveAttribute("data-state", "expanded");
    // Then the agent, keeping what was typed.
    await page.keyboard.press("Escape");
    await expect(agent).toHaveAttribute("data-state", "collapsed");
    // Then nothing, and each expands again as before.
    await page.keyboard.press("Escape");
    await expect(details(page)).toHaveAttribute("data-state", "collapsed");
    await expect(agent).toHaveAttribute("data-state", "collapsed");
    await agent.getByRole("button", { name: "Expand the agent" }).click();
    await expect(agent.getByRole("textbox", { name: "Message the agent" })).toHaveValue("Which items are late?");
    await details(page).getByRole("button", { name: "Expand the details" }).click();
    await expect(details(page)).toHaveAttribute("data-state", "expanded");
  });

  test("on a small window, the details and the agent stay beside the page instead of over it, and give way to it", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 800 });
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    const agent = page.getByRole("complementary", { name: "Agent" });
    await agent.getByRole("button", { name: "Expand the agent" }).click();
    await settled(agent);
    // The page, the details and the agent side by side, the page keeping some room, and nothing scrolls sideways.
    const main = await page.getByRole("main").boundingBox();
    const box = await details(page).boundingBox();
    const right = await agent.boundingBox();
    expect(main!.width).toBeGreaterThanOrEqual(180);
    expect(main!.x + main!.width).toBeLessThanOrEqual(box!.x + 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(right!.x + 1);
    expect(right!.x + right!.width).toBeLessThanOrEqual(641);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    // Each collapses to its strip from inside, as on a wide window.
    await details(page).getByRole("button", { name: "Collapse the details" }).click();
    await expect(details(page)).toHaveAttribute("data-state", "collapsed");
    await agent.getByRole("button", { name: "Collapse the agent" }).click();
    await expect(agent).toHaveAttribute("data-state", "collapsed");
  });

  test("the details sit beside every page, and keep the item from page to page", async ({ page }) => {
    // The agent goes to the right of the details.
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await page.getByRole("button", { name: "Expand the agent" }).click();
    await settled(page.getByRole("complementary", { name: "Agent" }));
    const agent = await page.getByRole("complementary", { name: "Agent" }).boundingBox();
    const box = await details(page).boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(agent!.x + 1);
    // Both sit under the top bar.
    const topBar = page.locator("header").first();
    const bar = await topBar.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);

    // The menu on the left sits under the top bar too, and its links keep the item.
    const menu = page.getByRole("navigation", { name: "Menu" });
    const left = await menu.boundingBox();
    expect(left!.x).toBe(0);
    expect(left!.width).toBeLessThan(60);
    expect(left!.y).toBeGreaterThanOrEqual(bar!.y + bar!.height - 1);
    for (const [name, url] of [
      ["Board", /\/views\/board\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/],
      ["Activity", /\/activity\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/],
      ["Memories", /\/memories\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/],
      ["Graph", /\/views\/graph\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/],
    ] as const) {
      await menu.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(url);
      await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    }
  });

  test("the list and the board open an item in the details, and mark it", async ({ page }) => {
    await page.goto("/views/list");
    await page.locator('[data-row="jira:jira/SHOP-14"]').getByRole("link", { name: "Show the delivery date on the cart page" }).click();
    await expect(page).toHaveURL(/\/views\/list\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await expect(page.locator('[data-row="jira:jira/SHOP-14"] a[data-status="active"]')).toHaveCount(1);
    await expect(page.locator('[data-row] a[data-status="active"]')).toHaveCount(1);

    await page.goto("/views/board");
    await openStack(page, "To do", "jira:jira/SHOP-1");
    await page.locator('[data-card="jira:jira/SHOP-14"]').getByRole("link", { name: "Show the delivery date on the cart page" }).click();
    await expect(page).toHaveURL(/\/views\/board\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show the delivery date on the cart page");
    await expect(page.locator('[data-card="jira:jira/SHOP-14"] a[data-status="active"]')).toHaveCount(1);
    await expect(page.locator('[data-card] a[data-status="active"]')).toHaveCount(1);
    // Back goes to the board without a selection.
    await page.goBack();
    await expect(page).toHaveURL(/\/views\/board$/);
    await expect(details(page)).toBeHidden();
  });

  test("focus from the URL opens the tree down to that item", async ({ page }) => {
    await page.goto("/views/graph?focus=ado:azureDevOps/1230");
    await expect(details(page).getByRole("heading", { name: "Support iDEAL payment method" })).toBeVisible();
    await expect(page.locator('[data-node="ado:azureDevOps/1230"]')).toBeVisible();
    await expect(details(page).getByRole("navigation", { name: "Parents" })).toHaveText("#100/#140/");
  });

  test("opening a done child from the details opens the graph down to it", async ({ page }) => {
    await page.goto("/views/graph?focus=ado:azureDevOps/140");
    await details(page).getByRole("tab", { name: "Parent and children" }).click();
    await details(page).getByRole("link", { name: /#1189 Guest checkout without account/ }).click();
    await expect(page).toHaveURL(/focus=ado(%3A|:)azureDevOps(%2F|\/)1189/);
    await expect(page.locator('[data-node="ado:azureDevOps/1189"]')).toBeVisible();
  });

  test("a neighborhood from the URL only loads what's near", async ({ page }) => {
    await page.goto(`/views/graph?focus=jira:jira/SHOP-14&query=${search({ around: { id: "jira:jira/SHOP-14", depth: 1 } })}`);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await expect.poll(async () => Number((await shown(page).textContent())?.split(" ")[0])).toBeLessThan(OPEN_AT_START);
    await expect(page.locator('[data-node="jira:jira/SHOP-14"]')).toBeVisible();
  });

  test("the old graph's link settings don't open", async ({ page }) => {
    await page.goto("/views/graph?merge=true");
    await expect(page.getByText("This link doesn't describe a view I can open.")).toBeVisible();
    await page.getByRole("link", { name: "Open the graph without these settings" }).click();
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
  });

  test("the board shows cards by status across both tools", async ({ page }) => {
    await page.goto("/views/board");
    for (const column of ["To do", "In progress", "Done"]) await expect(page.getByRole("heading", { name: column, exact: true })).toBeVisible();
    // Every card shows, on its own or in its parent's stack, which says how many it holds.
    const total = async () => (await page.locator("h3 + [data-slot=badge]").allTextContents()).reduce((sum, text) => sum + Number(text), 0);
    const shown = async () =>
      (await cards(page).count()) +
      (await page.locator("[data-stack] button[aria-expanded]").evaluateAll((buttons) => buttons.reduce((sum, button) => sum + Number(/, (\d+) items?$/.exec(button.getAttribute("aria-label") ?? "")?.[1] ?? 0), 0)));
    await expect.poll(total).toBeGreaterThan(10);
    await expect.poll(shown).toBe(await total());
    for (const tool of ["jira", "ado"]) await expect(page.locator(`[data-stack^="${tool}:"]`).first()).toBeVisible();
  });

  test("one tool's board keeps its own columns, and names that board with a link to it", async ({ page }) => {
    await page.goto(`/views/board?query=${search({ sources: ["jira"] })}`);
    await expect(page.getByRole("heading", { name: "In Review", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "To Do", exact: true })).toBeVisible();
    const link = page.getByRole("link", { name: "SHOP board" });
    await expect(link).toHaveAttribute("href", "https://example.atlassian.net/secure/RapidBoard.jspa?rapidView=42&projectKey=SHOP");
    await expect(link).toHaveAttribute("target", "_blank");
    // Go to the selected item is last in the toolbar, after Options, as in every view (it came first from 2026-11-26).
    const goTo = await page.getByRole("button", { name: "Go to the selected item" }).boundingBox();
    const options = await viewTools(page).getByRole("button", { name: "Options" }).boundingBox();
    expect(goTo!.x).toBeGreaterThan(options!.x);
  });

  test("one board can show To do, In progress and Done instead, from a switch beside the lanes", async ({ page }) => {
    // Both tools' boards share the three columns, so the switch isn't there, and Options says why the columns are these.
    await page.goto("/views/board");
    await expect(page.getByRole("heading", { name: "In progress", exact: true })).toBeVisible();
    const toggle = page.getByRole("switch", { name: "To do · In progress · Done" });
    await expect(toggle).toHaveCount(0);
    await expect(viewTools(page)).toContainText("2 boards, by status");
    await viewTools(page).getByRole("button", { name: "Options" }).click();
    await expect(page.getByRole("switch", { name: "Stack under parents" })).toBeChecked();
    await expect(page.getByText("2 boards are in view, so the columns are To do, In progress and Done. Filter down to one board's items to see its own columns.")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.goto(`/views/board?query=${search({ sources: ["jira"] })}`);
    await expect(page.getByRole("heading", { name: "In Review", exact: true })).toBeVisible();
    // Beside the lanes, with the board's own tools at the end of the filter bar's line: not among the filters.
    await expect(filters(page).getByRole("switch", { name: "To do · In progress · Done" })).toHaveCount(0);
    await expect(viewTools(page).getByRole("switch", { name: "To do · In progress · Done" })).toBeVisible();
    await expect(toggle).not.toBeChecked();
    const cardsBefore = await cards(page).count();
    await toggle.click();
    await expect(page).toHaveURL(/[?&]statusColumns=true/);
    for (const column of ["To do", "In progress", "Done"]) await expect(page.getByRole("heading", { name: column, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "In Review", exact: true })).toHaveCount(0);
    // In Review holds cards in progress: they're there, under In progress.
    await expect.poll(() => cards(page).count()).toBe(cardsBefore);
    await toggle.click();
    await expect(page.getByRole("heading", { name: "In Review", exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/statusColumns/);
  });

  test("Go to the selected item says why an item isn't on the board", async ({ page }) => {
    await page.goto(`/views/board?query=${search({ sources: ["jira"] })}&focus=${encodeURIComponent("ado:azureDevOps/1207")}`);
    await expect(page.getByRole("heading", { name: "In Review", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Go to the selected item" }).click();
    await expect(page.locator('[data-slot="toast"]').filter({ hasText: "#1207 isn't on this board." })).toContainText("The filters leave it out of this view.");
  });

  test("lanes come from the URL: by assignee or priority, and an old link to lanes that are gone opens without", async ({ page }) => {
    await page.goto("/views/board?groupBy=priority");
    await expect(page.getByRole("list", { name: "To do, High" })).toBeVisible();
    await expect(page.getByRole("list", { name: "To do, Critical" })).toBeVisible();
    // The dropdown carries its name, as a filter chip does: "Lanes Priority".
    const lanes = page.getByRole("combobox", { name: "Lanes" });
    await expect(lanes).toHaveText("LanesPriority");
    await lanes.click();
    await expect(page.getByRole("option")).toHaveText(["No lanes", "Assignee", "Priority"]);
    await page.keyboard.press("Escape");

    for (const gone of ["source", "project", "parent"]) {
      await page.goto(`/views/board?groupBy=${gone}`);
      await expect(lanes).toHaveText("LanesNone");
      await expect(page.getByRole("list", { name: "To do, All cards" })).toBeVisible();
    }
  });

  test("with lanes, the board scrolls down and stays there as more lanes come on screen", async ({ page }) => {
    // Each cell attaches to the board's one scroll area as its lane comes on screen, and once sent the board back to the top.
    // With the stacks off: every card on its own makes the board long enough to scroll 900 pixels.
    await page.goto("/views/board?groupBy=assignee&unstacked=true&query=%7B%7D");
    const viewport = page.locator("[data-slot=scroll-area-viewport]").filter({ has: page.locator("[data-cell]") });
    await expect(viewport.locator("[data-cell]").first()).toBeVisible();
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    // A step at a time, as a hand scrolls: wheel turns sent together land as one scroll.
    for (const reached of [300, 600, 900]) {
      await page.mouse.wheel(0, 300);
      await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(reached - 1);
    }
  });

  test("a card opens its item's details", async ({ page }) => {
    await page.goto("/views/board");
    await openStack(page, "To do", "jira:jira/SHOP-1");
    await page.locator('[data-card="jira:jira/SHOP-14"]').getByRole("link", { name: "Show the delivery date on the cart page" }).click();
    await expect(page).toHaveURL(/\/views\/board\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
  });

  test("the list shows every item, with columns and sort from the URL", async ({ page }) => {
    const sort = [{ field: "title", dir: "desc" }];
    await page.goto(`/views/list?columns=${search(["id", "title", "project"])}&sort=${search(sort)}`);
    await expect(page.getByRole("status").filter({ hasText: "24 items" })).toBeVisible();
    await expect(page.getByRole("columnheader")).toHaveText(["ID", "Title", "Project"]);
    await expect(page.getByRole("columnheader", { name: "Title" })).toHaveAttribute("aria-sort", "descending");
    const titles = await rows(page).locator("td:nth-child(2)").allTextContents();
    expect(titles).toEqual([...titles].sort((a, b) => b.localeCompare(a, undefined, { sensitivity: "base" })));
    // Opened without any, it has the columns I left; an address with filters is whole, so there Kind comes second, with each tool's own icon for the type.
    await page.goto("/views/list");
    await expect(page.getByRole("columnheader")).toHaveText(["ID", "Title", "Project"]);
    await page.goto(`/views/list?query=${search({})}`);
    await expect(page.getByRole("columnheader").nth(1)).toHaveText("Kind");
    const shop14 = page.locator('[data-row="jira:jira/SHOP-14"] td').nth(1);
    await expect(shop14).toHaveText("Story");
    await expect(shop14.locator("span[title]")).toHaveAttribute("title", "Story in Jira");
    await expect(shop14.locator("svg")).toHaveCount(1);
  });

  test("planning dates show in the list, sorted by day, and in the details in the tool's words", async ({ page }) => {
    const sort = [{ field: "end", dir: "desc" }];
    await page.goto(`/views/list?columns=${search(["id", "start", "end"])}&sort=${search(sort)}`);
    await expect(page.getByRole("columnheader")).toHaveText(["ID", "Start", "End"]);
    // The latest end first: SHOP-1 ends on 27 March 2026. Items without dates come last, with a dash.
    const first = rows(page).first();
    await expect(first).toHaveAttribute("data-row", "jira:jira/SHOP-1");
    await expect(first.locator("td").nth(1)).toHaveText(/Jan.*5|5.*Jan/);
    await expect(first.locator("td").nth(2)).toHaveText(/Mar.*27|27.*Mar/);
    // Only a start, and only an end.
    await expect(page.locator('[data-row="jira:jira/SHOP-21"] td').nth(1)).toHaveText("—");
    await expect(page.locator('[data-row="jira:jira/SHOP-21"] td').nth(2)).toHaveText(/Feb.*6|6.*Feb/);

    // Azure DevOps calls the end a target date, Jira a due date; an item without dates has both fields, empty.
    await page.goto("/views/list?focus=ado:azureDevOps/1207");
    await expect(details(page).getByText("Start date")).toBeVisible();
    await expect(details(page).getByText("Target date")).toBeVisible();
    await expect(details(page).getByText(/Feb\D*20\b|\b20\D*Feb/)).toBeVisible();
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await expect(details(page).getByText("Due date")).toBeVisible();
    await page.goto("/views/list?focus=jira:jira/SHOP-23");
    await expect(details(page).getByRole("heading", { name: "Gift wrapping option at checkout" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Start date: None" })).toBeVisible();
    await expect(details(page).getByRole("button", { name: "Due date: None" })).toBeVisible();
  });

  test("the words filter finds a word inside a title, not only whole words", async ({ page }) => {
    // "oupon" is no word, but it's in "coupons" and "coupon": as "northgate" is in "NorthGateDock".
    await page.goto(`/views/list?query=${search({ text: "oupon" })}`);
    await expect(page.locator('[data-row="jira:jira/SHOP-25"]')).toBeVisible();
    await expect(page.locator('[data-row="ado:azureDevOps/1216"]')).toBeVisible();
    await expect(page.locator('[data-row="ado:azureDevOps/1207"]')).toHaveCount(0);
  });

  test("the list groups from the URL", async ({ page }) => {
    await page.goto("/views/list?groupBy=tool");
    await expect(page.getByRole("button", { name: /Jira \d+/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Azure DevOps \d+/ })).toBeVisible();
  });

  /** Scrolls the list to the end farther from the row, so the row is out of view. */
  const scrollAwayFrom = (page: Page, id: string) =>
    page.getByTestId("list-scroller").evaluate((scroller, id) => {
      const row = scroller.querySelector(`[data-row="${id}"]`)!;
      const top = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTo(0, top > scroller.scrollHeight / 2 ? 0 : scroller.scrollHeight);
    }, id);

  test("grouped, the list's groups collapse and expand all at once, and Go to the selected item opens its group and scrolls there", async ({ page }) => {
    // Short, so the list scrolls.
    await page.setViewportSize({ width: 1280, height: 560 });
    await page.goto(`/views/list?groupBy=kind&focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
    const groups = page.locator("[data-group] button[aria-expanded]");
    await expect(groups.first()).toBeVisible();
    const collapse = viewTools(page).getByRole("button", { name: "Collapse all groups" });
    const expand = viewTools(page).getByRole("button", { name: "Expand all groups" });
    const go = viewTools(page).getByRole("button", { name: "Go to the selected item" });
    await expect(go).toHaveAttribute("title", "Go to SHOP-14");
    await expect(expand).toBeDisabled();
    await collapse.click();
    await expect(rows(page)).toHaveCount(0);
    for (const group of await groups.all()) await expect(group).toHaveAttribute("aria-expanded", "false");
    await expect(collapse).toBeDisabled();

    // Its group opens, the others stay closed, and its row is in view.
    await go.click();
    const row = page.locator('[data-row="jira:jira/SHOP-14"]');
    await expect(row).toBeInViewport();
    await expect(page.locator('[data-group="v:story"] button')).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[data-group="v:bug"] button')).toHaveAttribute("aria-expanded", "false");

    await expand.click();
    for (const group of await groups.all()) await expect(group).toHaveAttribute("aria-expanded", "true");
    await expect(expand).toBeDisabled();
    // Scrolled away from it, Go to brings it back.
    await scrollAwayFrom(page, "jira:jira/SHOP-14");
    await expect(row).not.toBeInViewport();
    await go.click();
    await expect(row).toBeInViewport();
    // A group closed by hand opens for it too.
    await page.locator('[data-group="v:story"] button').click();
    await expect(row).toHaveCount(0);
    await go.click();
    await expect(row).toBeInViewport();
  });

  test("ungrouped, the list has Go to the selected item alone, and says why an item isn't in it", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 560 });
    await page.goto(`/views/list?sort=${search([{ field: "title", dir: "asc" }])}&focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
    await expect(rows(page).first()).toBeVisible();
    await expect(viewTools(page).getByRole("button", { name: "Collapse all groups" })).toHaveCount(0);
    await expect(viewTools(page).getByRole("button", { name: "Expand all groups" })).toHaveCount(0);
    const row = page.locator('[data-row="jira:jira/SHOP-14"]');
    await scrollAwayFrom(page, "jira:jira/SHOP-14");
    await expect(row).not.toBeInViewport();
    await viewTools(page).getByRole("button", { name: "Go to the selected item" }).click();
    await expect(row).toBeInViewport();

    await page.goto(`/views/list?query=${search({ sources: ["jira"] })}&focus=${encodeURIComponent("ado:azureDevOps/1207")}`);
    await expect(rows(page).first()).toBeVisible();
    await viewTools(page).getByRole("button", { name: "Go to the selected item" }).click();
    await expect(page.locator('[data-slot="toast"]').filter({ hasText: "#1207 isn't in this list." })).toContainText("The filters leave it out of this view.");
  });

  test("filters from the URL apply, and show as picked", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ kinds: ["bug"] })}`);
    await expect(rows(page).first()).toBeVisible();
    // Kind is the second column, after the id.
    const kinds = await rows(page).locator("td:nth-child(2)").allTextContents();
    expect(new Set(kinds)).toEqual(new Set(["Bug"]));
    await expect(filters(page).getByRole("button", { name: "Kind: Bug" })).toBeVisible();
  });
});

test.describe("exceptions to the filters", () => {
  // Only the cards on screen are in the page, so these look at a level's cards on one big screen.
  test.use({ viewport: { width: 1920, height: 1600 } });
  const alsoShowing = (page: Page) => filters(page).getByRole("button", { name: /Also showing/ });

  test("an item the filters hide, opened from the command menu, shows anyway under its real parent", async ({ page }) => {
    await page.goto(`/views/graph?query=${search({ kinds: ["bug"] })}`);
    // Bugs only: the epic SHOP-1 has none under it, so it isn't there.
    await expect(page.locator('[data-node="ado:azureDevOps/1215"]')).toBeVisible();
    await expect(page.locator('[data-node="jira:jira/SHOP-1"]')).toHaveCount(0);
    await expect(alsoShowing(page)).toHaveCount(0);
    // Four bugs, and the three cards two of them sit under.
    await expect(shown(page)).toHaveText("6 shown");

    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("delivery date");
    await menu.getByRole("option", { name: /SHOP-14.*Show the delivery date on the cart page/ }).click();
    await expect(page.getByText("SHOP-14 doesn't match the filters. Showing it anyway.").first()).toBeVisible();
    const story = page.locator('[data-node="jira:jira/SHOP-14"]');
    await expect(story).toBeInViewport();
    await expect(story).toHaveAttribute("data-also", "");
    // Its parent is there for it, dimmed, and says how many of its children show.
    const epic = page.locator('[data-node="jira:jira/SHOP-1"]');
    await expect(epic).toBeVisible();
    await expect(epic).toHaveAttribute("title", /here for what's under it/);
    await expect(epic.getByRole("button", { name: "Collapse 1 of 5 children of SHOP-1 that match" })).toBeVisible();
    // What was on the canvas stays there: the story and its epic came with it.
    await expect(shown(page)).toHaveText("8 shown");
    await expect(alsoShowing(page)).toHaveText(/Also showing\s*1/);

    // The exception is in the address: the same view opens again from it, and Back doesn't stop at the view without it.
    await expect(page).toHaveURL(/also/);
    await page.reload();
    await expect(page.locator('[data-node="jira:jira/SHOP-14"]')).toBeInViewport();
    await expect(alsoShowing(page)).toHaveText(/Also showing\s*1/);
  });

  test("a card says how many children it has, and opening the ones that don't match makes them exceptions", async ({ page }) => {
    await page.goto(`/views/graph?query=${search({ kinds: ["epic"] })}`);
    // Epics only: none of their children match, and each still says how many it has.
    const epic = page.locator('[data-node="jira:jira/SHOP-26"]');
    const chip = epic.getByRole("button", { name: "Show the 1 child of SHOP-26, which doesn't match the filters" });
    await expect(chip).toHaveText("0/1");
    await expect(page.locator('[data-node="jira:jira/SHOP-27"]')).toHaveCount(0);
    await chip.click();
    const child = page.locator('[data-node="jira:jira/SHOP-27"]');
    await expect(child).toBeVisible();
    await expect(child).toHaveAttribute("data-also", "");
    await expect(alsoShowing(page)).toHaveText(/Also showing\s*1/);
    // Now it's a card with one child, to close and open like any other.
    await epic.getByRole("button", { name: "Collapse 1 child of SHOP-26" }).click();
    await expect(child).toHaveCount(0);
    await epic.getByRole("button", { name: "Expand 1 child of SHOP-26" }).click();
    await expect(child).toBeVisible();

    // The filter bar lists the exceptions by name, and takes one away.
    await alsoShowing(page).click();
    const list = page.getByRole("dialog", { name: "Also showing" });
    await expect(list.getByRole("listitem")).toHaveText(/Children of SHOP-26\s*Payment platform improvements/);
    await list.getByRole("button", { name: "Stop showing Children of SHOP-26" }).click();
    await expect(child).toHaveCount(0);
    await expect(alsoShowing(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/also/);
    await expect(chip).toHaveText("0/1");
  });

  test("where some children match, the rest are one card away", async ({ page }) => {
    // Bugs only: #140 has one bug among its four children.
    await page.goto(`/views/graph?focus=ado:azureDevOps/1216&query=${search({ kinds: ["bug"] })}`);
    const feature = page.locator('[data-node="ado:azureDevOps/140"]');
    await expect(feature.getByRole("button", { name: "Collapse 1 of 4 children of #140 that match" })).toBeVisible();
    await expect(page.locator('[data-node="ado:azureDevOps/1216"]')).toBeVisible();
    const rest = page.locator('[data-more="rest:ado:azureDevOps/140"]');
    await expect(rest).toHaveText("Show 3 that don't match");
    await rest.getByRole("button").click();
    for (const id of ["ado:azureDevOps/1189", "ado:azureDevOps/1230", "ado:azureDevOps/1231"]) await expect(page.locator(`[data-node="${id}"]`)).toHaveAttribute("data-also", "");
    await expect(page.locator('[data-node="ado:azureDevOps/1216"]')).not.toHaveAttribute("data-also", "");
    await expect(rest).toHaveCount(0);
    await expect(feature.getByRole("button", { name: "Collapse 4 children of #140" })).toBeVisible();

    // The exceptions stay when a filter changes, and go when the filters are cleared.
    await pickFilter(page, "Status", "In progress");
    await page.keyboard.press("Escape");
    await expect(alsoShowing(page)).toHaveText(/Also showing\s*1/);
    // Another filter starts the graph from the top again: #140 is closed, and still has all four to show.
    await expect(shown(page)).toHaveText("5 shown");
    await feature.getByRole("button", { name: "Expand 4 children of #140" }).click();
    await expect(shown(page)).toHaveText("9 shown");
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await queryLine(page).press("Escape");
    await expect(page).not.toHaveURL(/also/);
    await expect(alsoShowing(page)).toHaveCount(0);
  });

  test("the list and the board show the exceptions of the address", async ({ page }) => {
    const query = search({ kinds: ["bug"], also: { ids: ["jira:jira/SHOP-14"], childrenOf: ["jira:jira/SHOP-26"] } });
    await page.goto(`/views/list?query=${query}`);
    // Four bugs, the story named and the one child of SHOP-26.
    await expect(rows(page)).toHaveCount(6);
    await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
    await expect(page.locator('[data-row="jira:jira/SHOP-27"]')).toBeVisible();
    await expect(alsoShowing(page)).toHaveText(/Also showing\s*2/);
    await page.goto(`/views/board?query=${query}`);
    // SHOP-1 is an epic, which the filters hide: SHOP-14 stands on its own.
    await expect(page.locator('[data-card="jira:jira/SHOP-14"]')).toBeVisible();
    await alsoShowing(page).click();
    await page.getByRole("dialog", { name: "Also showing" }).getByRole("button", { name: "Remove all" }).click();
    await expect(page.locator('[data-card="jira:jira/SHOP-14"]')).toHaveCount(0);
    await expect(page.locator('[data-card="jira:jira/SHOP-18"]')).toBeVisible();
  });
});

test.describe("the query line", () => {
  const line = queryLine;
  const count = (page: Page) => page.getByRole("status").filter({ hasText: /^\d+ items/ });

  test("opens beside Filter in the chips' place, takes what the fields can't say, and each follows the other", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ kinds: ["story"] })}`);
    await expect(line(page)).toHaveCount(0);
    const query = filters(page).getByRole("button", { name: "Query", exact: true });
    // Right after Filter.
    const filterBox = (await filters(page).getByRole("button", { name: "Filter", exact: true }).boundingBox())!;
    expect((await query.boundingBox())!.x - (filterBox.x + filterBox.width)).toBeLessThan(12);
    await query.click();
    await expect(line(page)).toBeFocused();
    await expect(line(page)).toHaveValue("kind = story");

    // Stories tagged ux, or in a sprint: three and one.
    await line(page).fill("kind = story and (tag = ux or sprint is not empty)");
    await line(page).press("Enter");
    await expect(rows(page)).toHaveCount(4);
    await expect(page.locator('[data-row="ado:azureDevOps/1232"]')).toBeVisible();
    await expect(page).toHaveURL(/where/);
    // The line is in the chips' place.
    await expect(filters(page).getByRole("button", { name: /^Kind/ })).toHaveCount(0);

    // A tick in the Filter menu changes the view, and the line follows. Whether it's open is remembered.
    await pickFilter(page, "Kind", "Bug");
    await page.keyboard.press("Escape");
    await expect(line(page)).toHaveValue("kind in (story, bug) and (tag = ux or sprint is not empty)");
    await page.reload();
    await expect(line(page)).toHaveValue("kind in (story, bug) and (tag = ux or sprint is not empty)");

    // A mistake changes nothing: the "?" at the line's end turns into a warning that says what's wrong, and the line
    // keeps the keyboard. Typing on takes the warning away.
    const before = page.url();
    const saga = `"saga" isn't a kind. It's one of: epic, feature, story, task, bug.`;
    await line(page).fill("kind = saga");
    await line(page).press("Enter");
    await expect(filters(page).getByRole("alert")).toHaveText(saga);
    await expect(page.getByRole("dialog").filter({ hasText: saga })).toBeVisible();
    await expect(filters(page).getByRole("button", { name: "What's wrong with this query" })).toBeVisible();
    await expect(line(page)).toBeFocused();
    expect(page.url()).toBe(before);
    await line(page).pressSequentially("s");
    await expect(filters(page).getByRole("alert")).toHaveCount(0);
    await expect(filters(page).getByRole("button", { name: "How to write a query" })).toBeVisible();
    // The mistake's popover closed because I typed on: the keyboard is still in the line, so the
    // next letter lands there. (It went to the "?" button once the popover was gone.)
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.type("x");
    await expect(line(page)).toBeFocused();
    await expect(line(page)).toHaveValue(/x/);

    // Escape clears every filter: the line stays open and empty, for a new query.
    await line(page).press("Escape");
    await expect(page).not.toHaveURL(/query=/);
    await expect(count(page)).toHaveText(/^24 items/);
    await expect(line(page)).toHaveValue("");
    await expect(line(page)).toBeFocused();

    // Query, pressed again, closes the line and clears what it had: no chips come back.
    await line(page).fill("kind = epic");
    await line(page).press("Enter");
    await expect(count(page)).toHaveText(/^4 items/);
    await query.click();
    await expect(line(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/query=/);
    await expect(filters(page).getByRole("button", { name: /^Kind/ })).toHaveCount(0);
    await expect(count(page)).toHaveText(/^24 items/);

    // With the line closed, what the fields can't show is a chip beside theirs, whose × takes the condition away.
    await page.goto(`/views/list?query=${search({ kinds: ["story", "bug"], where: { not: { field: "kind", in: ["bug"] } } })}`);
    await expect(line(page)).toHaveCount(0);
    await expect(filters(page).getByRole("button", { name: "Kind: Story, Bug" })).toBeVisible();
    await filters(page).getByRole("button", { name: /^Remove the condition/ }).click();
    await expect(page).not.toHaveURL(/where/);
    await expect(filters(page).getByRole("button", { name: "Kind: Story, Bug" })).toBeVisible();
  });

  test("takes the room the view's tools leave, so they stay on its row", async ({ page }) => {
    // The details open beside the chart, which has the widest tools.
    await page.goto(`/views/plan?focus=jira:jira/SHOP-14&query=${search({ kinds: ["story", "bug"], status: ["todo", "in_progress"], sources: ["jira"] })}`);
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    const go = viewTools(page).getByRole("button", { name: "Go to the selected item" });
    await expect(go).toBeVisible();
    const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
    const field = (await line(page).boundingBox())!;
    expect(Math.abs(middle((await go.boundingBox())!) - middle(field))).toBeLessThan(4);
    expect(Math.abs(middle((await viewTools(page).getByRole("button", { name: "Options" }).boundingBox())!) - middle(field))).toBeLessThan(4);
    // Narrow, Query and Show are their icons, and keep their names.
    await expect(filters(page).getByRole("button", { name: "Query", exact: true })).toBeVisible();
    await expect(filters(page).getByRole("button", { name: "Show", exact: true })).toBeVisible();
    // Without the details, it's wider.
    await details(page).getByRole("button", { name: "Clear selection" }).click();
    await expect.poll(async () => (await line(page).boundingBox())!.width).toBeGreaterThan(field.width + 200);
  });

  test("a mistake's warning opens how to write a query, and the ? opens it by itself", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ kinds: ["story"] })}`);
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    const help = page.getByRole("dialog").filter({ hasText: "Conditions joined by" });
    await filters(page).getByRole("button", { name: "How to write a query" }).click();
    await expect(help).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(help).toHaveCount(0);

    await line(page).fill("kind = story and (tag = ux");
    await line(page).press("Enter");
    const warning = page.getByRole("dialog").filter({ hasText: "isn't closed" });
    await expect(warning).toBeVisible();
    await expect(help).toHaveCount(0);
    await warning.getByRole("button", { name: "How to write a query" }).click();
    await expect(help).toBeVisible();
    await expect(help).toContainText("isn't closed");
    // Closed, the warning stays on the button, and the line stays as typed, until it changes.
    await page.keyboard.press("Escape");
    await expect(help).toHaveCount(0);
    await expect(filters(page).getByRole("button", { name: "What's wrong with this query" })).toBeVisible();
    await expect(line(page)).toHaveValue("kind = story and (tag = ux");
    await expect(line(page)).toHaveAttribute("aria-invalid", "true");
    await filters(page).getByRole("button", { name: "What's wrong with this query" }).click();
    await expect(warning).toBeVisible();
  });

  test("names people as the Assignee filter does, and takes exceptions after also", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ assigneeIds: ["sanne@example.com", "unassigned"], status: ["todo", "in_progress"] })}`);
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(line(page)).toHaveValue(/^status in \(todo, "in progress"\) and \(assignee = .+ or assignee is empty\)$/);
    await expect(line(page)).not.toHaveValue(/example\.com/);

    await line(page).fill("kind = epic also SHOP-14, children of #140");
    await line(page).press("Enter");
    // Four epics, the story named and the four under #140.
    await expect(rows(page)).toHaveCount(9);
    await expect(filters(page).getByRole("button", { name: /Also showing\s*2/ })).toBeVisible();
    await expect(line(page)).toHaveValue("kind = epic also SHOP-14, children of #140");
    // On the graph, the same address: the query is the view's, whichever view shows it.
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Graph" }).click();
    await expect(line(page)).toHaveValue("kind = epic also SHOP-14, children of #140");
    await expect(page.locator('[data-node="jira:jira/SHOP-14"]')).toHaveAttribute("data-also", "");

    // Clicking the chip of a condition opens the line when it's closed.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await page.goto(`/views/list?query=${search({ where: { not: { field: "kind", in: ["bug"] } } })}`);
    await expect(line(page)).toHaveCount(0);
    await filters(page).getByRole("button", { name: "kind != bug", exact: true }).click();
    await expect(line(page)).toHaveValue("kind != bug");
    await expect(line(page)).toBeFocused();
  });
});

test.describe("the filters are remembered", () => {
  const open = search({ status: ["todo", "in_progress"] });

  test("from the activity, the menu opens a view with the filters it had", async ({ page }) => {
    await page.goto(`/views/graph?query=${open}`);
    await expect(filters(page).getByRole("button", { name: "Status: To do, In progress" })).toBeVisible();
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Activity/ }).click();
    await expect(page).toHaveURL(/\/activity/);
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "List" }).click();
    await expect(page).toHaveURL(/\/views\/list\?query=/);
    await expect(filters(page).getByRole("button", { name: "Status: To do, In progress" })).toBeVisible();
  });

  test("a view opened without filters gets the last ones, until I clear them", async ({ page }) => {
    await page.goto(`/views/graph?query=${open}`);
    await expect(filters(page).getByRole("button", { name: "Status: To do, In progress" })).toBeVisible();
    // A bookmark without filters, and a link to an item.
    await page.goto("/views/board");
    await expect(filters(page).getByRole("button", { name: "Status: To do, In progress" })).toBeVisible();
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await expect(filters(page).getByRole("button", { name: "Status: To do, In progress" })).toBeVisible();
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);

    // Cleared (Escape in the query line), they stay off: in this view, and the next time.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await queryLine(page).press("Escape");
    await expect(page).not.toHaveURL(/query=/);
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(filters(page).getByRole("button", { name: /^Status/ })).toHaveCount(0);
    await expect(page).not.toHaveURL(/query=/);
    await page.goto("/views/graph");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
    await expect(filters(page).getByRole("button", { name: /^Status/ })).toHaveCount(0);
    await expect(page).not.toHaveURL(/query=/);
  });

  test("words searched for aren't remembered", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ text: "checkout", kinds: ["story"] })}`);
    await expect(filters(page).getByRole("button", { name: "Kind: Story" })).toBeVisible();
    await page.goto("/views/list");
    await expect(filters(page).getByRole("button", { name: "Kind: Story" })).toBeVisible();
    await expect(page).not.toHaveURL(/checkout/);
  });
});

test.describe("each view's own tools are remembered", () => {
  const menu = (page: Page, name: string) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name });

  test("the board's Lanes and the list's Group by stay when I switch pages, until I set them back", async ({ page }) => {
    await page.goto("/views/board");
    const lanes = page.getByRole("combobox", { name: "Lanes" });
    await lanes.click();
    await page.getByRole("option", { name: "Assignee" }).click();
    await expect(page).toHaveURL(/groupBy=assignee/);

    // Each view has its own: the list has none yet.
    await menu(page, "List").click();
    await expect(page).toHaveURL(/\/views\/list$/);
    const groupBy = page.getByRole("combobox", { name: "Group by" });
    await groupBy.click();
    await page.getByRole("option", { name: "Kind" }).click();
    await expect(page).toHaveURL(/groupBy=kind/);

    await menu(page, "Board").click();
    await expect(lanes).toHaveText("LanesAssignee");
    // By way of a page that isn't a view, and after a restart.
    await menu(page, "Activity").click();
    await menu(page, "List").click();
    await expect(page).toHaveURL(/\/views\/list\?groupBy=kind/);
    await page.goto("/views/board");
    await expect(lanes).toHaveText("LanesAssignee");

    // Set back, it stays back.
    await lanes.click();
    await page.getByRole("option", { name: "No lanes" }).click();
    await expect(page).toHaveURL(/\/views\/board$/);
    await menu(page, "Graph").click();
    await menu(page, "Board").click();
    await expect(lanes).toHaveText("LanesNone");
  });

  test("the chart's zoom and the board's Options too, and a link that names none leaves them", async ({ page }) => {
    await page.goto("/views/plan");
    await page.getByRole("radio", { name: "Week" }).click();
    await expect(page).toHaveURL(/zoom=week/);
    await page.goto("/views/board?unstacked=true");
    await menu(page, "Planning").click();
    await expect(page.getByRole("radio", { name: "Week" })).toBeChecked();
    // An address with filters is whole as it is, such as a view the agent opens: no tool is added, and mine are kept.
    await page.goto(`/views/plan?query=${search({ kinds: ["epic"] })}`);
    await expect(page.getByRole("radio", { name: "Week" })).not.toBeChecked();
    await menu(page, "Board").click();
    await expect(page).toHaveURL(/unstacked=true/);
    await menu(page, "Planning").click();
    await expect(page.getByRole("radio", { name: "Week" })).toBeChecked();
  });
});

test.describe("back and forward", () => {
  test("move between views, and restore what each one showed", async ({ page }) => {
    await page.goto("/views/graph");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);

    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(/\/views\/board$/);
    await expect.poll(() => cards(page).count()).toBeGreaterThan(0);

    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "List" }).click();
    await expect(page).toHaveURL(/\/views\/list$/);
    await expect(rows(page).first()).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/views\/board$/);
    await expect.poll(() => cards(page).count()).toBeGreaterThan(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/views\/graph$/);
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);

    await page.goForward();
    await expect(page).toHaveURL(/\/views\/board$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/views\/list$/);
    await expect(rows(page).first()).toBeVisible();
  });

  test("undo and redo each change within a view", async ({ page }) => {
    await page.goto("/views/graph");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);

    await draftsTo(page, "Hide");
    await expect(page).toHaveURL(/includeDrafts/);
    await expect(draftsHidden(page)).toBeVisible();

    await page.goBack();
    await expect(page).not.toHaveURL(/includeDrafts/);
    await expect(draftsHidden(page)).toHaveCount(0);

    await page.goForward();
    await expect(page).toHaveURL(/includeDrafts/);
    await expect(draftsHidden(page)).toBeVisible();
  });

  test("selecting an item is a step too", async ({ page }) => {
    await page.goto("/views/graph");
    await expect(shown(page)).toHaveText(`${OPEN_AT_START} shown`);
    await page.locator('[data-node="jira:jira/SHOP-14"]').getByRole("button", { name: "Show the delivery date on the cart page" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/focus=/);
    await expect(details(page)).toBeHidden();
  });

  test("closing the details clears the selection, and its parents and children open others", async ({ page }) => {
    await page.goto("/views/graph?focus=ado:azureDevOps/140");
    await details(page).getByRole("tab", { name: "Parent and children" }).click();
    await details(page).getByRole("link", { name: /#1230/ }).click();
    await expect(page).toHaveURL(/focus=ado(%3A|:)azureDevOps(%2F|\/)1230/);
    await expect(details(page).getByRole("heading", { name: "Support iDEAL payment method" })).toBeVisible();
    await details(page).getByRole("navigation", { name: "Parents" }).getByRole("link", { name: "#140" }).click();
    await expect(page).toHaveURL(/focus=ado(%3A|:)azureDevOps(%2F|\/)140/);
    await details(page).getByRole("button", { name: "Clear selection" }).click();
    await expect(page).not.toHaveURL(/focus=/);
    await expect(details(page)).toBeHidden();
  });

  test("my name and Unassigned, at the top of the assignees, pick me (MY_EMAILS) and no one", async ({ page }) => {
    await page.goto("/views/list");
    const count = page.getByRole("status").filter({ hasText: /^\d+ items/ });
    await expect(count).toHaveText(/^24 items/);
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await filterMenu(page).getByRole("option", { name: "Assignee" }).click();
    await expect(filterMenu(page).getByRole("option").nth(0)).toHaveText("Sanne de Vries");
    await expect(filterMenu(page).getByRole("option").nth(1)).toHaveText("Unassigned");
    // I'm not in the list under them a second time.
    await expect(filterMenu(page).getByRole("option", { name: "Sanne de Vries" })).toHaveCount(1);
    await filterMenu(page).getByRole("option").nth(0).click();
    // The list stays open for more, and the bar says who's picked.
    await expect(filterMenu(page).getByRole("option").nth(0)).toHaveAttribute("aria-checked", "true");
    const assignee = filters(page).getByRole("button", { name: /^Assignee: / });
    await expect(assignee).toHaveAccessibleName("Assignee: Sanne de Vries");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/assigneeIds.*sanne/);
    await expect(count).not.toHaveText(/^24 items/);
    await expect(page.getByRole("row").filter({ hasText: "Show the delivery date on the cart page" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Gift wrapping option at checkout" })).toHaveCount(0);

    // Unassigned instead: the items without anyone. The chip opens the same list, and stays while nobody's picked.
    await assignee.click();
    const myself = page.getByRole("dialog", { name: "Assignee" }).getByRole("option").nth(0);
    const unassigned = page.getByRole("dialog", { name: "Assignee" }).getByRole("option").nth(1);
    await myself.click();
    await expect(assignee).toHaveAccessibleName("Assignee: any");
    await unassigned.click();
    await expect(assignee).toHaveAccessibleName("Assignee: Unassigned");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/assigneeIds.*unassigned/);
    await expect(page.getByRole("row").filter({ hasText: "Gift wrapping option at checkout" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Show the delivery date on the cart page" })).toHaveCount(0);

    // Off again: everyone.
    await assignee.click();
    await unassigned.click();
    await expect(unassigned).toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(assignee).toHaveCount(0);
    await expect(page).not.toHaveURL(/assigneeIds/);
    await expect(count).toHaveText(/^24 items/);
  });

  test("F opens Filter, typing finds a choice of any field, and a chip says what's picked and takes it away", async ({ page }) => {
    await page.goto("/views/list");
    const count = page.getByRole("status").filter({ hasText: /^\d+ items/ });
    await expect(count).toHaveText(/^24 items/);
    const kind = filters(page).getByRole("button", { name: /^Kind: / });
    await expect(kind).toHaveCount(0);

    await page.keyboard.press("f");
    await filterMenu(page).getByPlaceholder("Filter by…").fill("bug");
    await filterMenu(page).getByRole("option", { name: "Bug", exact: true }).click();
    await expect(kind).toHaveAccessibleName("Kind: Bug");
    await expect(count).toHaveText(/^4 items/);
    await page.keyboard.press("Escape");

    // The chip opens its field's choices.
    await kind.click();
    await page.getByRole("dialog", { name: "Kind" }).getByRole("option", { name: "Story", exact: true }).click();
    await expect(kind).toHaveAccessibleName("Kind: Story, Bug");
    await page.keyboard.press("Escape");

    // From a field's choices, Backspace in the empty box goes back to the fields, which say what's picked.
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    await filterMenu(page).getByRole("option", { name: /^Kind/ }).click();
    await expect(filterMenu(page).getByPlaceholder("Find a kind")).toBeFocused();
    await page.keyboard.press("Backspace");
    await expect(filterMenu(page).getByRole("option", { name: /^Kind/ })).toContainText("Story, Bug");
    await page.keyboard.press("Escape");

    // The chip's × takes the filter away.
    await filters(page).getByRole("button", { name: "Remove the kind filter" }).click();
    await expect(kind).toHaveCount(0);
    await expect(page).not.toHaveURL(/kinds/);
    await expect(count).toHaveText(/^24 items/);
  });

  test("Drafts is the last row of the Filter menu: Show, Only or Hide, each with what it does to the address and the bar", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ kinds: ["bug"] })}`);
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    const modes = filterMenu(page).getByRole("radiogroup", { name: "Drafts in this view" });
    await expect(modes.getByRole("radio", { name: "Show" })).toHaveAttribute("aria-checked", "true");
    // Typing finds it, as it finds a field.
    await filterMenu(page).getByPlaceholder("Filter by…").fill("drafts");
    await expect(filterMenu(page).getByRole("option", { name: /^Drafts/ })).toBeVisible();

    // Hide: drafts off, kept in the address, and a chip says so, also beside the query line, whose Escape leaves it.
    await modes.getByRole("radio", { name: "Hide" }).click();
    await expect(modes.getByRole("radio", { name: "Hide" })).toHaveAttribute("aria-checked", "true");
    await expect(page).toHaveURL(/includeDrafts%22%3Afalse/);
    await page.keyboard.press("Escape");
    await expect(draftsHidden(page)).toBeVisible();
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(draftsHidden(page)).toBeVisible();
    await queryLine(page).press("Escape");
    await expect(page).not.toHaveURL(/kinds/);
    await expect(page).toHaveURL(/includeDrafts/);
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(queryLine(page)).toHaveCount(0);
    // The chip shows them again.
    await draftsHidden(page).click();
    await expect(page).not.toHaveURL(/includeDrafts/);
    await expect(draftsHidden(page)).toHaveCount(0);

    // Only, from the keyboard: the mode typed, then Enter. It's drafted = yes, a filter like the others.
    const draftsOnly = filters(page).getByRole("button", { name: "Only drafts are shown: show everything again" });
    await page.keyboard.press("f");
    await filterMenu(page).getByPlaceholder("Filter by…").fill("only drafts");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/drafted%22%3Atrue/);
    await expect(modes.getByRole("radio", { name: "Only" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(draftsOnly).toBeVisible();
    await expect(draftsHidden(page)).toHaveCount(0);
    // In the query line it's the text, not a chip; Escape there clears it with the rest.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(queryLine(page)).toHaveValue("drafted = yes");
    await expect(draftsOnly).toHaveCount(0);
    await queryLine(page).press("Escape");
    await expect(page).not.toHaveURL(/drafted/);
    await queryLine(page).fill("drafted = yes");
    await queryLine(page).press("Enter");
    await expect(page).toHaveURL(/drafted%22%3Atrue/);
    // Closing the line clears it too.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(queryLine(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/drafted/);
    // Hide after Only is Hide alone, and the chip's × shows everything.
    await draftsTo(page, "Hide");
    await expect(page).not.toHaveURL(/drafted/);
    await expect(draftsHidden(page)).toBeVisible();
    await draftsTo(page, "Only");
    await expect(page).not.toHaveURL(/includeDrafts/);
    await draftsOnly.click();
    await expect(page).not.toHaveURL(/drafted/);
    await expect(draftsOnly).toHaveCount(0);
  });

  test("Possible duplicates is the row under Drafts: only the items a scan found them for, or the items without", async ({ page }) => {
    await page.goto("/views/list");
    const count = page.getByRole("status").filter({ hasText: /^\d+ items/ });
    const number = async () => Number(/^(\d+)/.exec((await count.textContent()) ?? "")?.[1]);
    await expect(count).toBeVisible();
    const all = await number();
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    const modes = filterMenu(page).getByRole("radiogroup", { name: "Possible duplicates in this view" });
    await expect(modes.getByRole("radio", { name: "Show" })).toHaveAttribute("aria-checked", "true");

    // Only: the items whose details suggest a duplicate, and a chip that says so while the query line is closed.
    await modes.getByRole("radio", { name: "Only" }).click();
    await expect(page).toHaveURL(/duplicates%22%3Atrue/);
    await page.keyboard.press("Escape");
    const only = filters(page).getByRole("button", { name: "Only items with possible duplicates are shown: show everything again" });
    await expect(only).toBeVisible();
    await expect.poll(number).toBeLessThan(all);
    const some = await number();
    expect(some).toBeGreaterThan(0);

    // In the query line it's the text: duplicates = yes, and = no is Hide.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(queryLine(page)).toHaveValue("duplicates = yes");
    await expect(only).toHaveCount(0);
    await queryLine(page).fill("duplicates = no");
    await queryLine(page).press("Enter");
    await expect(page).toHaveURL(/duplicates%22%3Afalse/);
    await expect.poll(number).toBe(all - some);
    // Closing the line clears it, as it clears the rest.
    await filters(page).getByRole("button", { name: "Query", exact: true }).click();
    await expect(page).not.toHaveURL(/duplicates/);

    // Hide from the keyboard: typed, then Enter. Its chip's × shows everything again.
    await page.keyboard.press("f");
    await filterMenu(page).getByPlaceholder("Filter by…").fill("hide possible");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/duplicates%22%3Afalse/);
    await page.keyboard.press("Escape");
    const hidden = filters(page).getByRole("button", { name: "Items with possible duplicates are hidden: show them again" });
    await hidden.click();
    await expect(page).not.toHaveURL(/duplicates/);
    await expect.poll(number).toBe(all);
  });

  test("a view's own tools are at the end of the filter bar's line, and on a line of their own when they don't fit", async ({ page }) => {
    const filter = filters(page).getByRole("button", { name: "Filter", exact: true });
    const middle = async (locator: Locator) => {
      const box = (await locator.boundingBox())!;
      return box.y + box.height / 2;
    };
    for (const [view, tool] of [
      ["list", "Columns"],
      ["board", "Options"],
      ["plan", "Options"],
      ["graph", "Collapse one level"],
    ] as const) {
      await page.goto(`/views/${view}?query=${search({})}`);
      const button = viewTools(page).getByRole("button", { name: tool });
      await expect(button).toBeVisible();
      expect(Math.abs((await middle(button)) - (await middle(filter))), `${view}: on the filters' line`).toBeLessThan(4);
    }

    // The list's count is the first of its tools, and they stay where they are while a filter loads.
    await page.goto(`/views/list?query=${search({})}`);
    await expect(viewTools(page).getByRole("status")).toHaveText("24 items");
    const columns = viewTools(page).getByRole("button", { name: "Columns" });
    const before = (await columns.boundingBox())!;
    await pickFilter(page, "Kind", "Bug");
    await page.keyboard.press("Escape");
    await expect(viewTools(page).getByRole("status")).toHaveText("4 items");
    expect((await columns.boundingBox())!.x).toBe(before.x);

    // Too narrow for the filters and the chart's toolbar on one line: the toolbar goes under them, at the bar's end,
    // which is Go to the selected item's, with collapse and expand before it, in every view.
    await page.setViewportSize({ width: 820, height: 900 });
    await page.goto(`/views/plan?query=${search({ kinds: ["story", "bug"], status: ["todo", "in_progress"] })}`);
    const go = viewTools(page).getByRole("button", { name: "Go to the selected item" });
    await expect(go).toBeVisible();
    expect((await middle(go)) - (await middle(filter))).toBeGreaterThan(30);
    const bar = (await filters(page).boundingBox())!;
    const goBox = (await go.boundingBox())!;
    expect(Math.abs(goBox.x + goBox.width - (bar.x + bar.width))).toBeLessThan(2);
    const names = async () => (await viewTools(page).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent?.trim())));
    expect((await names()).slice(-3)).toEqual(["Collapse one level", "Expand one level", "Go to the selected item"]);
    for (const view of ["graph", "board", "list"]) {
      await page.goto(`/views/${view}?query=${search({})}`);
      await expect(viewTools(page).getByRole("button", { name: "Go to the selected item" })).toBeVisible();
      expect((await names()).at(-1), `${view}: Go to the selected item is last`).toBe("Go to the selected item");
    }
    await page.goto(`/views/list?groupBy=kind&query=${search({})}`);
    await expect(viewTools(page).getByRole("button", { name: "Collapse all groups" })).toBeVisible();
    expect((await names()).slice(-3)).toEqual(["Collapse all groups", "Expand all groups", "Go to the selected item"]);
  });

  test("a filter is a step, and carries to the other views", async ({ page }) => {
    await page.goto("/views/list");
    await expect(page.getByRole("status").filter({ hasText: "24 items" })).toBeVisible();

    await pickFilter(page, "Tool", "Jira");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/sources/);
    const filtered = page.getByRole("status").filter({ hasText: /^\d+ items/ });
    await expect(filtered).not.toHaveText(/^24 items/);

    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(/\/views\/board.*sources/);

    await page.goBack();
    await page.goBack();
    await expect(page).not.toHaveURL(/sources/);
    await expect(page.getByRole("status").filter({ hasText: "24 items" })).toBeVisible();
  });
});

/** The command menu, from the search field in the top bar. */
async function openCommandMenu(page: Page) {
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  await expect(commandMenu(page)).toBeVisible();
  return commandMenu(page);
}

test.describe("the command menu", () => {
  test("filters the view that's open by the words, and the filter bar takes them off again", async ({ page }) => {
    await page.goto("/views/list");
    await expect(page).toHaveTitle("sluis");
    await expect(rows(page).first()).toBeVisible();
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("checkout");
    await expect(menu.getByRole("option", { name: "Filter the list by “checkout”" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/views\/list.*text/);
    await expect.poll(() => rows(page).count()).toBeLessThan(24);

    await page.getByRole("button", { name: "Remove the words filter" }).click();
    await expect(page).not.toHaveURL(/text/);
    await expect.poll(() => rows(page).count()).toBe(24);
  });

  test("finds items by their words, in both tools, and opens one in the details", async ({ page }) => {
    await page.goto("/views/board");
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("delivery date");
    await menu.getByRole("option", { name: /SHOP-14.*Show the delivery date on the cart page/ }).click();
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/views\/board.*focus=jira%3Ajira%2FSHOP-14/);
    await expect(details(page).getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
  });

  test("opens an item by its id", async ({ page }) => {
    await page.goto("/views/list");
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("#1207");
    await expect(menu.getByRole("option", { name: "Open #1207" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Retry failed card payments automatically");
  });

  test("Ctrl+K and / open it, and Go to keeps the filters and the selected item", async ({ page }) => {
    await page.goto(`/views/list?focus=jira:jira/SHOP-14&query=${search({ sources: ["jira"] })}`);
    await expect(rows(page).first()).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(commandMenu(page)).toBeVisible();
    await commandMenu(page).getByRole("combobox").fill("board");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/views\/board/);
    await expect(page).toHaveURL(/focus=jira%3Ajira%2FSHOP-14/);
    await expect(page).toHaveURL(/jira/);
    // Closed first: "/" in its search field, still focused while it closes, is only a character.
    await expect(commandMenu(page)).toBeHidden();

    await page.locator("body").press("/");
    await expect(commandMenu(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(commandMenu(page)).toBeHidden();
  });

  test("Ctrl+F opens it on the board and the list, and a second Ctrl+F leaves it to the browser", async ({ page }) => {
    for (const view of ["board", "list"]) {
      await page.goto(`/views/${view}`);
      await expect(page.locator(view === "board" ? "[data-card]" : "[data-row]").first()).toBeVisible();
      await page.keyboard.press("Control+f");
      await expect(commandMenu(page)).toBeVisible();
      await page.keyboard.press("Control+f");
      await expect(commandMenu(page)).toBeHidden();
    }
    // Elsewhere the browser's find stays the browser's.
    await page.goto("/activity");
    await page.keyboard.press("Control+f");
    await expect(commandMenu(page)).toBeHidden();
  });

  test("opens with only where to go and what to make, and starts every other command once it's typed for", async ({ page }) => {
    await page.goto("/views/list");
    await expect(rows(page).first()).toBeVisible();
    const menu = await openCommandMenu(page);
    await expect(menu.getByRole("option")).toHaveText([/^Graph/, /^Board/, /^List/, /^Planning/, /^Activity/, /^Memories/, /^Settings/, /^Start page/, /^New item/]);
    await expect(menu.locator("[cmdk-group-heading]")).toHaveText(["Go to", "Create"]);
    await expect(menu).toContainText("Type for every other command");

    // The rest is a few letters away, each under its own heading.
    // (Go back and Go forward say beside their names why they can't be picked on a page just opened.)
    for (const [typed, option] of [
      ["sync", /^Sync now$/],
      ["back", /^Go back/],
      ["forward", /^Go forward/],
      ["bug", /^Report a bug$/],
      ["what's", /^What's new$/],
      ["secrets", /^Settings: Secrets$/],
      ["settings jobs", /^Settings: Background jobs$/],
      ["settings ai", /^Settings: AI$/],
    ] as const) {
      await menu.getByRole("combobox").fill(typed);
      // The first: a shortcut's setting has its command's name, and comes after it.
      await expect(menu.getByRole("option", { name: option }).first(), typed).toBeVisible();
    }
    await expect(menu).not.toContainText("Type for every other command");

    // A part of a section has a command too, named as the page's heading and settings.jsonc's call it (M36),
    // and a setting found by its words says where it is the same way.
    for (const [typed, command, title, place] of [
      ["skills", "Settings: AI › Skills", "Use skills", "AI › Skills"],
      ["mcp", "Settings: AI › MCP servers", "MCP servers", "AI › MCP servers"],
      ["full sync", "Settings: Background jobs › Nightly full sync", "Nightly full sync", "Background jobs › Nightly full sync"],
    ] as const) {
      await menu.getByRole("combobox").fill(typed);
      await expect(menu.getByRole("option", { name: command, exact: true }), typed).toBeVisible();
      await expect(menu.getByRole("option").filter({ has: page.getByText(title, { exact: true }) }), typed).toContainText(place);
    }
    // An id a setting had before finds it too.
    await menu.getByRole("combobox").fill("mcp.servers");
    await menu.getByRole("option").filter({ has: page.getByText("MCP servers", { exact: true }) }).click();
    await expect(page).toHaveURL(/\/settings\?section=ai&setting=ai\.mcp\.servers$/);
    await expect(page.locator('[data-setting="ai.mcp.servers"]')).toBeInViewport();
    await openCommandMenu(page);
    await menu.getByRole("combobox").fill("settings mcp servers");
    await menu.getByRole("option", { name: "Settings: AI › MCP servers", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=mcp$/);
    await expect(page.getByRole("region", { name: "MCP servers", exact: true })).toBeInViewport();
    await openCommandMenu(page);

    // Emptied again, it's the short list again.
    await menu.getByRole("combobox").fill("");
    await expect(menu.getByRole("option")).toHaveCount(9);

    await menu.getByRole("combobox").fill("settings secrets");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    await expect(page.getByRole("region", { name: "Secrets", exact: true })).toBeVisible();
  });

  test("Sync now and Go back do what the top bar's own buttons do", async ({ page }) => {
    await page.goto("/views/list");
    await expect(page.getByText("Synced 3 min ago")).toBeVisible();
    // Nowhere to go back to yet: it says so, and can't be picked.
    let menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("go back");
    await expect(menu.getByRole("option", { name: /^Go back/ }).first()).toHaveAttribute("aria-disabled", "true");
    await expect(menu.getByRole("option", { name: /^Go back/ }).first()).toContainText("Nothing to go back to");

    await menu.getByRole("combobox").fill("sync");
    await menu.getByRole("option", { name: "Sync now", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(page.getByText("Synced just now")).toBeVisible();

    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(/\/views\/board/);
    menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("go back");
    await menu.getByRole("option", { name: "Go back", exact: true }).click();
    await expect(page).toHaveURL(/\/views\/list/);
    // And forward again, now that a page lies ahead.
    menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("go forward");
    await menu.getByRole("option", { name: "Go forward", exact: true }).click();
    await expect(page).toHaveURL(/\/views\/board/);
  });

  test("finds a setting by a word, below the items, and opens its section at its row", async ({ page }) => {
    await page.goto("/views/list");
    await expect(rows(page).first()).toBeVisible();
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("sprint");
    // Filtering by the words stays first: a setting never stands before the items.
    await expect(menu.getByRole("option", { name: "Filter the list by “sprint”" })).toHaveAttribute("aria-selected", "true");
    const setting = menu.getByRole("option", { name: /^Jira: sprint field/ });
    await expect(setting).toContainText("Mapping › Jira");
    // The settings are the last group, after Search and the items.
    await expect(menu.locator("[cmdk-group-heading]").first()).toHaveText("Search");
    await expect(menu.locator("[cmdk-group-heading]").last()).toHaveText("In Settings");
    await setting.click();
    await expect(page).toHaveURL(/\/settings\?section=mapping&setting=mapping\.jira\.sprintField$/);
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toBeVisible();
    // The setting's own row, marked for a moment.
    await expect(page.locator('[data-setting="mapping.jira.sprintField"]')).toHaveAttribute("data-marked", "true");
  });

  test("filtering from a page that isn't a view opens the list", async ({ page }) => {
    await page.goto("/activity");
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("checkout");
    await menu.getByRole("option", { name: "Filter the list by “checkout”" }).click();
    await expect(page).toHaveURL(/\/views\/list.*text/);
  });
});

test.describe("the top bar", () => {
  test("Sync now queues a sync, and the last sync time moves when it's done", async ({ page }) => {
    // The sample data's last sync is 3 minutes before it was loaded, which is at each test's start (support.ts).
    await page.goto("/views/list");
    await expect(page.getByText("Synced 3 min ago")).toBeVisible();
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByText("Synced just now")).toBeVisible();
    await expect(page.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });

  test("stays one row in a narrow window, with the last sync in the button's name", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 720 });
    await page.goto("/views/list");
    const bar = await page.getByRole("banner").boundingBox();
    expect(bar!.height).toBeLessThan(60);
    await expect(page.getByRole("button", { name: /^Sync now\. Synced/ })).toBeVisible();
    // The time itself only shows beside the icon on a wide window.
    await expect(page.getByText(/^Synced .* ago$/)).toBeHidden();
  });

  test("Sync now says what to do when the worker has never run", async ({ page }) => {
    await page.route("**/api/sync", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The worker hasn't set up the job queue yet." }) }),
    );
    await page.goto("/views/list");
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "The worker hasn't set up the job queue yet." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sync now" })).toBeEnabled();
  });

  test("warns about a token that's about to expire, until it's closed for now", async ({ page }) => {
    await page.goto("/views/list");
    const banner = page.getByRole("alert").filter({ hasText: /The Jira token expires in \d+ days/ });
    await expect(banner).toBeVisible();
    await banner.getByRole("button", { name: "Close this message" }).click();
    await expect(banner).toHaveCount(0);
    // Closed on every page, but only until the page reloads.
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Board", exact: true }).click();
    await expect(page).toHaveURL(/\/views\/board/);
    await expect(banner).toHaveCount(0);
    await page.reload();
    await expect(banner).toBeVisible();
  });

  test("shows a project that stopped syncing", async ({ page }) => {
    await page.route("**/api/meta", async (route) => {
      const response = await route.fetch();
      const meta = (await response.json()) as { projects: { lastError: string | null }[] };
      meta.projects[0]!.lastError = "Jira rejected JIRA_READ_TOKEN.";
      await route.fulfill({ response, json: meta });
    });
    await page.goto("/views/list");
    await expect(page.getByText(/didn't sync: Jira rejected JIRA_READ_TOKEN\./)).toBeVisible();
  });

  test("groups sprints from both tools into one set of states", async ({ page }) => {
    await page.goto("/views/list");
    await filters(page).getByRole("button", { name: "Filter", exact: true }).click();
    const menu = filterMenu(page);
    await menu.getByRole("option", { name: "Sprint" }).click();
    await expect(menu.getByText("Active", { exact: true })).toBeVisible();
    await expect(menu.getByText("Future", { exact: true })).toBeVisible();
    await expect(menu.getByText("Closed", { exact: true })).toBeVisible();
    await expect(menu.getByRole("option")).toHaveText(["Sprint 12", "Sprint 37", "Sprint 38", "Sprint 11"]);
  });
});

test.describe("an item's details", () => {
  test("shows fields, links and history", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show the delivery date on the cart page");
    await expect(details(page).getByRole("link", { name: "Open in Jira" })).toHaveAttribute("target", "_blank");
    await detailsTab(page, "Activity").click();
    await expect(details(page).getByText("First seen by the sync")).toBeVisible();
    await expect(details(page).getByRole("region", { name: /Waiting for you/ })).toHaveCount(0);
    await expect(details(page).getByText(/^Made from here/)).toHaveCount(0);
  });

  test("shows a description's literal tags as text, and runs nothing", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Description").click();
    const description = details(page).locator(".markdown");
    await expect(description.getByRole("heading", { name: "Notes" })).toBeVisible();
    await expect(description).toContainText("Wrap the price in a <tag> first.");
    await expect(description).toContainText("<script>window.hacked = true</script>");
    await expect(description.locator("script, tag")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { hacked?: boolean }).hacked)).toBeUndefined();
  });

  test("keeps good links and takes away bad ones", async ({ page }) => {
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Description").click();
    const description = details(page).locator(".markdown");
    await expect(description.getByRole("link", { name: "A link" })).toHaveAttribute("href", "https://example.com/docs");
    await expect(description.locator('a[href^="javascript"]')).toHaveCount(0);
    await expect(description.getByText("a bad one")).toBeVisible();
    await expect(description.getByRole("link", { name: "a bad one" })).toHaveCount(0);
  });

  test("links on to the items around it, and back works", async ({ page }) => {
    await page.goto("/views/list");
    await openItem(page, "jira:jira/SHOP-14");
    await details(page).getByRole("navigation", { name: "Parents" }).getByRole("link", { name: "SHOP-1" }).click();
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-1$/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Checkout redesign");
    await page.goBack();
    await expect(page).toHaveURL(/focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Show the delivery date on the cart page");
  });

  test("lists possible duplicates under the links, or says the item hasn't been scanned", async ({ page }) => {
    const section = () => details(page).getByRole("region", { name: "Possible duplicates" });
    await openItem(page, "jira:jira/SHOP-14");
    await detailsTab(page, "Links").click();
    await expect(section()).toContainText("#1231");
    await expect(section()).toContainText(/\d+% match/);
    // The open category stays as another item is selected.
    await details(page).getByRole("navigation", { name: "Parents" }).getByRole("link", { name: "SHOP-1" }).click();
    await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Checkout redesign");
    await expect(detailsTab(page, "Links")).toHaveAttribute("aria-selected", "true");
    await openItem(page, "jira:jira/SHOP-23");
    await detailsTab(page, "Links").click();
    await expect(section()).toContainText("Not scanned yet. Scan for duplicates compares it with every open item.");
  });

  test("shows where the item sits: its parent and children, with how many are done", async ({ page }) => {
    await openItem(page, "ado:azureDevOps/140");
    await detailsTab(page, "Parent and children").click();
    const hierarchy = details(page).getByRole("region", { name: "Parent and children" });
    await expect(details(page).getByRole("navigation", { name: "Parents" })).toHaveText("#100/");
    await expect(hierarchy).toContainText("#100 Online store");
    await expect(hierarchy).toContainText("1 of 4 done");
    await expect(hierarchy.getByRole("link", { name: /#1230 Support iDEAL payment method/ })).toHaveAttribute("href", /\/views\/list\?focus=ado(%3A|:)azureDevOps(%2F|\/)1230$/);
  });

  test("says plainly when an item doesn't exist", async ({ page }) => {
    await openItem(page, "jira:jira/NOPE-1");
    await expect(details(page).getByRole("alert").filter({ hasText: "no synced item with the id jira:jira/NOPE-1" })).toBeVisible();
    await details(page).getByRole("button", { name: "Clear the selection" }).click();
    await expect(page).toHaveURL(/\/views\/list$/);
    await expect(details(page)).toBeHidden();
    // The header's Clear selection is there too, as it is for an item that loaded.
    await openItem(page, "jira:jira/NOPE-1");
    await details(page).getByRole("button", { name: "Clear selection" }).click();
    await expect(page).toHaveURL(/\/views\/list$/);
    await expect(details(page)).toBeHidden();
  });

  test("the old item page address is gone", async ({ page }) => {
    await page.goto("/items/jira:SHOP-14");
    await expect(page.getByRole("alert").filter({ hasText: "There's nothing at this address." })).toBeVisible();
  });
});

test.describe("when things go wrong", () => {
  test("a link with bad settings says what's wrong and offers a way out", async ({ page }) => {
    await page.goto("/views/board?groupBy=mood");
    await expect(page.getByRole("alert").filter({ hasText: "groupBy" })).toBeVisible();
    await page.getByRole("link", { name: "Open the board without these settings" }).click();
    await expect(page).toHaveURL(/\/views\/board$/);
    await expect.poll(() => cards(page).count()).toBeGreaterThan(0);
  });

  test("a view that doesn't exist says so", async ({ page }) => {
    await page.goto("/views/gantt");
    await expect(page.getByRole("alert").filter({ hasText: "nothing at this address" })).toBeVisible();
  });

  test("a request the app refuses says why, in the app's own words", async ({ page }) => {
    const refused = "sluis only answers its own window, and this request doesn't carry this run's key.";
    await page.route("**/api/list", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: refused }) }));
    await page.goto("/views/list");
    await expect(page.getByRole("alert").filter({ hasText: refused })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  test("a failed request can be retried", async ({ page }) => {
    let failed = false;
    await page.route("**/api/list", async (route) => {
      if (!failed) {
        failed = true;
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Something went wrong on the server. Check the api's logs." }) });
      } else {
        await route.continue();
      }
    });
    await page.goto("/views/list");
    await expect(page.getByRole("alert").filter({ hasText: "Check the api's logs" })).toBeVisible();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(rows(page).first()).toBeVisible();
  });

  test("a view opened from the start page has the filters I left", async ({ page }) => {
    await page.goto(`/views/list?query=${search({ kinds: ["bug"] })}`);
    await expect(rows(page).first()).toBeVisible();
    await page.goto("/");
    await page.getByRole("main").getByRole("button", { name: "List" }).click();
    await expect(page).toHaveURL(/\/views\/list\?.*kinds/);
  });
});

test.describe("the list with a million rows", () => {
  const TOTAL = 1_000_000;
  const PAGE = 100;

  const item = (index: number) => ({
    id: `jira:jira/BULK-${index}`,
    kind: "story",
    title: `Work item number ${index} with a title about as long as a real one`,
    status: index % 3 === 0 ? "done" : "in_progress",
    assignee: { id: `p${index % 20}@example.com`, name: `Person ${index % 20}` },
    priority: ((index % 4) + 1) as 1 | 2 | 3 | 4,
    sprint: { id: `jira:jira/${index % 8}`, name: `Sprint ${index % 8}` },
    estimate: { points: index % 13 },
    labels: ["bulk", `group-${index % 50}`],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    source: {
      system: "jira",
      project: "BULK",
      externalId: `BULK-${index}`,
      url: `https://example.atlassian.net/browse/BULK-${index}`,
      type: "Story",
      state: index % 3 === 0 ? "Done" : "In Progress",
      revision: "1",
    },
  });
  const page = (offset: number, after: string | null, size = PAGE) => ({
    group: null,
    rows: Array.from({ length: size }, (_, i) => item(offset + i)),
    offset,
    total: TOTAL,
    next: String(offset + size),
    start: after,
    capped: false,
  });

  /** What the api answers for a million items, a page at a time; each page asked for as "offset +rows". Its own side is tested in packages/db, and measured in docs/notes/board-list-scale.md. */
  async function aMillionRows(on: Page) {
    const asked: string[] = [];
    await on.route("**/api/list", (route) => route.fulfill({ json: { total: TOTAL, order: "sort", groups: null, pages: [page(0, null)] } }));
    await on.route("**/api/list/pages", async (route) => {
      const body = route.request().postDataJSON() as { pages: { after?: string; size?: number }[] };
      const pages = body.pages.map((p) => {
        const offset = Number(p.after ?? 0);
        asked.push(`${offset} +${p.size ?? PAGE}`);
        return page(offset, p.after ?? null, p.size);
      });
      await route.fulfill({ json: { pages, groups: [] } });
    });
    return asked;
  }

  test("only keeps the rows on screen in the page, and says how many there are", async ({ page: on }) => {
    await aMillionRows(on);
    await on.goto("/views/list");
    await expect(on.getByRole("status").filter({ hasText: "1,000,000 items" })).toBeVisible();
    expect(await rows(on).count()).toBeLessThan(60);
    await expect(on.locator("table")).toHaveAttribute("aria-rowcount", String(TOTAL + 1));
  });

  test("loads more as it scrolls, and scrolls smoothly", async ({ page: on }) => {
    const asked = await aMillionRows(on);
    await on.goto("/views/list");
    await expect(rows(on).first()).toBeVisible();

    const result = await on.evaluate(async () => {
      const scroller = document.querySelector<HTMLElement>('[data-testid="list-scroller"]')!;
      const frames: number[] = [];
      let mostRows = 0;
      await new Promise<void>((resolve) => {
        const start = performance.now();
        let last = start;
        const step = (now: number) => {
          frames.push(now - last);
          last = now;
          mostRows = Math.max(mostRows, document.querySelectorAll("[data-row]").length);
          // Keep going down as more rows load.
          scroller.scrollTop += 120;
          if (now - start < 4_000) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      frames.shift();
      frames.sort((a, b) => a - b);
      return { frames: frames.length, median: frames[Math.floor(frames.length / 2)]!, p95: frames[Math.floor(frames.length * 0.95)]!, worst: frames.at(-1)!, mostRows };
    });
    console.log(`A million rows, scrolled for 4 s: ${asked.length} pages loaded, ${result.frames} frames, median ${result.median.toFixed(1)}ms, p95 ${result.p95.toFixed(1)}ms, worst ${result.worst.toFixed(1)}ms, at most ${result.mostRows} rows in the page`);

    // Pages came as it scrolled. How many depends on the frame rate: CI runs at 30 frames a second and scrolls half as far.
    expect(asked.length).toBeGreaterThanOrEqual(2);
    expect(result.mostRows).toBeLessThan(60);
    // See the board's: 33ms is 30 frames a second here; CI only catches a real regression.
    expect(result.p95).toBeLessThan(process.env.CI ? 100 : 34);
    await expect(on.locator('[data-row="jira:jira/BULK-0"]')).toBeHidden();
  });

  test("asks the api for a new order when a column is sorted", async ({ page: on }) => {
    await aMillionRows(on);
    await on.goto("/views/list");
    await expect(rows(on).first()).toBeVisible();
    const sorted = on.waitForRequest((request) => request.url().endsWith("/api/list") && JSON.stringify(request.postDataJSON()).includes('"field":"updated"'));
    await on.getByRole("columnheader", { name: "Updated" }).getByRole("button").click();
    await sorted;
    await expect(on.getByRole("columnheader", { name: "Updated" })).toHaveAttribute("aria-sort", /(a|de)scending/);
    await expect(on).toHaveURL(/sort=/);
  });

  test("goes to the selected item far down: one page as far as its row, then the row in the middle", async ({ page: on }) => {
    const asked = await aMillionRows(on);
    await on.route("**/api/list/reveal", (route) => route.fulfill({ json: { found: true, group: null, index: 5_000 } }));
    await on.goto(`/views/list?focus=${encodeURIComponent("jira:jira/BULK-5000")}`);
    await expect(rows(on).first()).toBeVisible();
    await on.getByRole("button", { name: "Go to the selected item" }).click();
    const row = on.locator('[data-row="jira:jira/BULK-5000"]');
    await expect(row).toBeInViewport();
    // From where the list was loaded to, as far as the row and a page past it.
    expect(asked).toContain("100 +5001");
    expect(await rows(on).count()).toBeLessThan(60);
    const scroller = (await on.getByTestId("list-scroller").boundingBox())!;
    const box = (await row.boundingBox())!;
    expect(Math.abs(box.y + box.height / 2 - (scroller.y + scroller.height / 2))).toBeLessThan(60);
  });
});

test.describe("the board with a million cards", () => {
  const PER_COLUMN = 300_000;
  const PAGE = 25;
  const columns = [
    { name: "To Do", category: "todo" },
    { name: "In Progress", category: "in_progress" },
    { name: "Done", category: "done" },
  ];
  const card = (column: string, index: number) => {
    const id = `jira:jira/BULK-${column.replace(/\W/g, "")}${index}`;
    return {
      item: {
        id,
        kind: "story",
        title: `Card ${index} in ${column}, with a title about as long as a real one`,
        status: column === "Done" ? "done" : column === "To Do" ? "todo" : "in_progress",
        assignee: { id: `p${index % 20}@example.com`, name: `Person ${index % 20}` },
        priority: ((index % 4) + 1) as 1 | 2 | 3 | 4,
        estimate: { points: index % 13 },
        labels: [],
        rank: `0|${String(index).padStart(8, "0")}:`,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-02T00:00:00.000Z",
        source: { system: "jira", project: "BULK", externalId: id.slice(5), url: `https://example.atlassian.net/browse/${id.slice(5)}`, type: "Story", state: column, revision: "1" },
      },
      placement: { itemId: id, boardId: "jira:jira/bulk", column },
    };
  };
  const cell = (column: string, offset: number, after: string | null, size = PAGE) => ({
    lane: "all",
    column,
    ghosts: [],
    cards: Array.from({ length: size }, (_, i) => card(column, offset + i)),
    offset,
    total: PER_COLUMN,
    next: `${column}|${offset + size}`,
    start: after,
    capped: false,
  });

  /** What the api answers for a board of a million cards, a cell's page at a time. Its own side is tested in packages/db. */
  async function aMillionCards(on: Page) {
    const asked: string[] = [];
    await on.route("**/api/board", (route) =>
      route.fulfill({
        json: {
          boards: [{ id: "jira:jira/bulk", system: "jira", name: "BULK board", columns }],
          totals: Object.fromEntries(columns.map((c) => [c.name, PER_COLUMN])),
          unplaced: 0,
          unmapped: { count: 0, examples: [] },
          lanes: { lanes: [{ key: "all", label: "All cards", count: PER_COLUMN * 3, counts: Object.fromEntries(columns.map((c) => [c.name, PER_COLUMN])) }], offset: 0, total: 1, next: null },
          cells: columns.map((c) => cell(c.name, 0, null)),
        },
      }),
    );
    await on.route("**/api/board/pages", async (route) => {
      const body = route.request().postDataJSON() as { pages: { column: string; after?: string; size?: number }[] };
      const cells = body.pages.map((p) => {
        asked.push(p.size ? `${p.after ?? ""} +${p.size}` : (p.after ?? ""));
        const [, offset] = (p.after ?? `${p.column}|0`).split("|");
        return cell(p.column, Number(offset), p.after ?? null, p.size);
      });
      await route.fulfill({ json: { cells, lanes: [] } });
    });
    return asked;
  }

  test("only keeps the cards on screen in the page, and loads more as a column scrolls", async ({ page }) => {
    const asked = await aMillionCards(page);
    await page.goto("/views/board");
    await expect(page.locator("h3", { hasText: /^To Do$/ }).locator("xpath=following-sibling::*[1]")).toHaveText("300,000");
    expect(await cards(page).count()).toBeLessThan(60);
    const scroller = page.locator("[data-slot=scroll-area-viewport]");
    for (let i = 0; i < 12; i++) {
      await scroller.evaluate((element) => element.scrollBy(0, 1_500));
      await page.waitForTimeout(100);
    }
    await expect.poll(() => asked.length).toBeGreaterThan(3);
    expect(await cards(page).count()).toBeLessThan(80);
    await expect(page.locator('[data-card="jira:jira/BULK-ToDo0"]')).toHaveCount(0);
  });

  test("goes to the selected item far down a column: one page as far as its card, then the card in the middle", async ({ page }) => {
    const asked = await aMillionCards(page);
    await page.route("**/api/board/reveal", (route) => route.fulfill({ json: { found: true, lane: "all", column: "In Progress", laneIndex: 0, index: 1_000 } }));
    await page.goto(`/views/board?focus=${encodeURIComponent("jira:jira/BULK-InProgress1000")}`);
    await expect(page.locator('[data-card="jira:jira/BULK-InProgress1"]')).toBeVisible();
    await page.getByRole("button", { name: "Go to the selected item" }).click();
    await expect(page.locator('[data-card="jira:jira/BULK-InProgress1000"]')).toBeInViewport();
    // From where the column was loaded to, as far as the card and a page past it.
    expect(asked).toContain("In Progress|25 +1001");
    expect(await cards(page).count()).toBeLessThan(100);
  });

  test("drags a card across the board without dropping frames", async ({ page }) => {
    await aMillionCards(page);
    await page.goto("/views/board");
    const first = page.locator('[data-card="jira:jira/BULK-ToDo1"]');
    const box = (await first.boundingBox())!;
    const target = (await page.getByRole("list", { name: "Done, All cards" }).boundingBox())!;
    await page.evaluate(() => {
      const w = window as unknown as { frames: number[]; recording: boolean };
      w.frames = [];
      w.recording = true;
      let last = performance.now();
      const step = (now: number) => {
        w.frames.push(now - last);
        last = now;
        if (w.recording) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    await page.mouse.move(box.x + box.width / 2, box.y + 12);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + 20, { steps: 4 });
    for (let i = 1; i <= 20; i++) await page.mouse.move(box.x + box.width / 2, box.y + 20 + i * 20);
    await page.mouse.move(target.x + target.width / 2, box.y + 100, { steps: 30 });
    await expect(page.getByRole("list", { name: "Done, All cards" })).toHaveClass(/ring-2/);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    const frames = await page.evaluate(() => {
      const w = window as unknown as { frames: number[]; recording: boolean };
      w.recording = false;
      return w.frames.slice(1).sort((a, b) => a - b);
    });
    const p95 = frames[Math.floor(frames.length * 0.95)]!;
    const worst = frames.at(-1)!;
    console.log(`Dragging on a board of a million cards: ${frames.length} frames, p95 ${p95.toFixed(1)}ms, worst ${worst.toFixed(1)}ms`);
    // Picking a card up used to take 200 ms with 2,000 cards in the page; now only the cards on screen are drop targets.
    expect(p95).toBeLessThan(process.env.CI ? 100 : 34);
    expect(worst).toBeLessThan(process.env.CI ? 300 : 100);
  });
});

test.describe("light and dark", () => {
  // The browser draws scrollbars, date pickers and autofill itself, in the scheme the page says it's in.
  const scheme = (page: Page) => page.evaluate(() => [document.documentElement.classList.contains("dark"), getComputedStyle(document.documentElement).colorScheme] as const);

  test("the app follows the system's setting, and tells the browser, so its scrollbars follow too", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/views/list");
    await expect(rows(page).first()).toBeVisible();
    expect(await scheme(page)).toEqual([true, "dark"]);

    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => scheme(page)).toEqual([false, "light"]);
  });
});
