/**
 * An item's files in the details, against the pretend tools: links to what the tool has, a file
 * attached at once to an item in its tool, one the tool refuses waiting to try again, and a draft
 * item's files kept here until Apply creates the item. Each test starts from the sample data.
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

const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const toast = (page: Page, text: string | RegExp) => page.locator('[data-slot="toast"]').filter({ hasText: text });
const files = (page: Page) => details(page).getByRole("list", { name: "Attachments" }).getByRole("listitem");
const png = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) });

async function openAttachments(page: Page, id: string) {
  await page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
  await details(page).getByRole("tab", { name: "Attachments", exact: true }).click();
}

test("an item's files link to its tool, and a file I add goes to the tool at once", async ({ page }) => {
  await openAttachments(page, "ado:1207");
  await expect(files(page)).toHaveCount(1);
  const synced = files(page).first().getByRole("link", { name: "declined-payment.png" });
  await expect(synced).toHaveAttribute("href", /^https:\/\/dev\.azure\.com\/example\/_apis\/wit\/attachments\/.+fileName=declined-payment\.png$/);
  await expect(synced).toHaveAttribute("target", "_blank");
  await expect(details(page)).toContainText("They go to Azure DevOps at once.");

  await details(page).getByLabel("Files to attach").setInputFiles(png("flow.png"));
  await expect(toast(page, "Changed in Azure DevOps")).toContainText('attach "flow.png"');
  await expect(files(page)).toHaveCount(2);
  await expect(files(page).last().getByRole("link", { name: "flow.png" })).toHaveAttribute("href", /pretend-attachments/);
  await expect(details(page).getByRole("tab", { name: "Attachments", exact: true })).toContainText("2");
});

test("a file the tool doesn't take waits, outlined with the tool's words, to try again or discard", async ({ page }) => {
  await openAttachments(page, "jira:SHOP-14");
  await details(page).getByLabel("Files to attach").setInputFiles({ name: "setup.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
  const waiting = files(page).filter({ hasText: "setup.exe" });
  await expect(waiting).toContainText("The pretend Jira doesn't take programs like setup.exe.");
  await expect(waiting).toContainText("not in Jira");
  // It opens from this app until it's in the tool.
  await expect(waiting.getByRole("link", { name: "setup.exe" })).toHaveAttribute("href", /^\/api\/attachments\/att_/);
  await expect(waiting.getByRole("button", { name: "Try again" })).toBeVisible();

  await waiting.getByRole("button", { name: "Discard" }).click();
  await expect(waiting).toHaveCount(0);
  await expect(files(page)).toHaveCount(1);
});

test("a draft item keeps its files here until Apply creates it, and then they're in the tool", async ({ page }) => {
  await page.goto("/views/list");
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
  const dialog = page.getByRole("dialog", { name: "New item" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Pay with stored cards");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Customers pick a card they saved before.");
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);

  await details(page).getByRole("tab", { name: "Attachments", exact: true }).click();
  await expect(details(page)).toContainText("No files yet.");
  await details(page).getByLabel("Files to attach").setInputFiles([png("flow.png"), png("spec.png")]);
  await expect(files(page)).toHaveCount(2);
  await expect(files(page).first()).toContainText("attached once it's in");
  const link = files(page).first().getByRole("link", { name: "flow.png" });
  await expect(link).toHaveAttribute("href", /^\/api\/attachments\/att_/);
  // The stored file opens as it was added.
  const opened = await page.request.get(`http://127.0.0.1:14173${await link.getAttribute("href")}`);
  expect(opened.headers()["content-type"]).toBe("image/png");

  await files(page).filter({ hasText: "spec.png" }).getByRole("button", { name: "Take out spec.png" }).click();
  await expect(files(page)).toHaveCount(1);

  await details(page).getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/[?&]focus=(jira|ado)(%3A|:)/);
  await details(page).getByRole("tab", { name: "Attachments", exact: true }).click();
  await expect(files(page)).toHaveCount(1);
  await expect(files(page).first().getByRole("link", { name: "flow.png" })).toHaveAttribute("href", /pretend-attachments/);
});

/** Opens New item from the command menu, drafting in Azure DevOps' Phoenix as the last choice. */
async function openNewItem(page: Page) {
  await page.addInitScript(() => localStorage.setItem("planner.newItem.last", JSON.stringify({ system: "azure-devops", project: "Phoenix", type: "User Story" })));
  await page.goto("/views/list");
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
  const dialog = page.getByRole("dialog", { name: "New item" });
  await expect(dialog).toContainText("Azure DevOps · Phoenix");
  return dialog;
}

/** Pastes files into a text area, as copying a screenshot and pressing Ctrl+V does. */
async function paste(page: Page, selector: string, files: { name: string; type: string }[]) {
  await page.locator(selector).evaluate((area, files) => {
    const data = new DataTransfer();
    for (const file of files) data.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], file.name, { type: file.type }));
    area.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, files);
}

const STORED_IMAGE = /!\[image\.png\]\(\/api\/attachments\/att_[A-Za-z0-9_-]+\)/;

test("New item takes files, and they wait with the draft item until Apply creates it", async ({ page, request }) => {
  const dialog = await openNewItem(page);
  await dialog.getByRole("textbox", { name: "Title" }).fill("Pay with stored cards");
  await dialog.getByRole("textbox", { name: "Description" }).fill("Customers pick a card they saved before.");
  await dialog.getByLabel("Files for the new item").setInputFiles([png("flow.png"), png("spec.png")]);
  const chosen = dialog.getByRole("list", { name: "Files" }).getByRole("listitem");
  await expect(chosen).toHaveCount(2);
  await chosen.filter({ hasText: "spec.png" }).getByRole("button", { name: "Take spec.png out" }).click();
  await expect(chosen).toHaveCount(1);
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);

  const drafts = (await (await request.get(`${API}/api/drafts?state=open`)).json()) as { drafts: { op: { kind: string; attachments?: { name: string }[] } }[] };
  expect(drafts.drafts.find((draft) => draft.op.kind === "create")?.op.attachments?.map((file) => file.name)).toEqual(["flow.png"]);
  await details(page).getByRole("tab", { name: "Attachments", exact: true }).click();
  await expect(files(page)).toHaveCount(1);
  await expect(files(page).first()).toContainText("attached once it's in");
});

test("an image pasted into New item's description goes in at the cursor, shows, and goes to the tool with Apply", async ({ page, request }) => {
  const dialog = await openNewItem(page);
  await dialog.getByRole("textbox", { name: "Title" }).fill("Show the declined card");
  const description = dialog.getByRole("textbox", { name: "Description" });
  await description.fill("Like this:\n");
  await paste(page, "#new-description", [{ name: "image.png", type: "image/png" }]);
  await expect(description).toHaveValue(new RegExp(`^Like this:\\n${STORED_IMAGE.source}$`));
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/[?&]focus=new(%3A|:)dft_/);

  // The draft item's description shows the image from here.
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await expect(details(page).locator('[data-field="description"] img')).toHaveAttribute("src", /^\/api\/attachments\/att_/);

  await details(page).getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/[?&]focus=ado(%3A|:)/);
  const id = decodeURIComponent(/[?&]focus=([^&]+)/.exec(page.url())![1]!);
  const created = (await (await request.get(`${API}/api/items/${encodeURIComponent(id)}`)).json()) as { item: { description: string } };
  expect(created.item.description).toMatch(/!\[image\.png\]\(https:\/\/dev\.azure\.com\/pretend\/Phoenix\/_apis\/wit\/attachments\/pretend-\d+\?fileName=image\.png\)/);
});

test("an image pasted into an item's description is drafted with it, and Apply sends both", async ({ page, request }) => {
  await page.goto("/views/list?focus=ado%3A1207");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
  const editor = details(page).getByRole("textbox", { name: "Description" });
  await editor.press("ControlOrMeta+End");
  await paste(page, '[aria-label="Work item details"] textarea[aria-label="Description"]', [{ name: "image.png", type: "image/png" }]);
  await expect(editor).toHaveValue(new RegExp(`${STORED_IMAGE.source}$`));
  await details(page).getByRole("button", { name: "Save draft" }).click();
  const image = details(page).locator('[data-field="description"] img');
  await expect(image).toHaveAttribute("src", /^\/api\/attachments\/att_/);
  const stored = await image.getAttribute("src");

  await details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / }).click();
  await expect(toast(page, "Changed in Azure DevOps")).toBeVisible();
  const sent = (await (await request.get(`${API}/api/items/ado%3A1207`)).json()) as { item: { description: string } };
  expect(sent.item.description).toMatch(/!\[image\.png\]\(https:\/\/dev\.azure\.com\/pretend\/[^)]+\)$/);
  // The tool has it now, so this app's copy is gone.
  expect((await request.get(`${API}${stored}`)).status()).toBe(404);
});

/** What the page sees when I go to another window: the field loses focus, and stays the page's focused element. */
const leaveWindow = (page: Page) =>
  page.getByRole("textbox", { name: "Description" }).evaluate((field) => void field.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null })));

/** Copies a real image to the clipboard, as a screenshot tool does. */
const copyImage = async (page: Page) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 8;
    const image = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
  });
};

test("the description's editor stays open while I'm in another window, to paste what I copied there", async ({ page }) => {
  await page.goto("/views/list?focus=ado%3A1207");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
  const editor = details(page).getByRole("textbox", { name: "Description" });
  await editor.fill("Like this:\n");
  await leaveWindow(page);
  await copyImage(page);
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+v");
  await expect(editor).toHaveValue(new RegExp(`^Like this:\\n${STORED_IMAGE.source}$`));
  // Leaving it on the page still keeps it in the draft.
  await details(page).getByRole("heading", { level: 2 }).first().click();
  await expect(details(page).locator('[data-field="description"] img')).toHaveAttribute("src", /^\/api\/attachments\/att_/);
});

test("an image pasted while the description only shows, or dropped on it, opens the editor with it at the end", async ({ page }) => {
  await page.goto("/views/list?focus=ado%3A1207");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await copyImage(page);
  await page.keyboard.press("ControlOrMeta+v");
  const editor = details(page).getByRole("textbox", { name: "Description" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(new RegExp(`${STORED_IMAGE.source}$`));
  await editor.press("Escape");
  await expect(editor).toHaveCount(0);

  // With text already there, it goes under it.
  await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
  await editor.fill("Like this:");
  await details(page).getByRole("button", { name: "Save draft" }).click();
  const shown = details(page).locator('[data-field="description"]');
  await expect(shown).toContainText("Like this:");
  const drop = (files: { name: string; type: string }[]) =>
    shown.evaluate((area, files) => {
      const data = new DataTransfer();
      for (const file of files) data.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], file.name, { type: file.type }));
      for (const type of ["dragover", "drop"]) area.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
    }, files);
  await drop([{ name: "image.png", type: "image/png" }]);
  await expect(editor).toHaveValue(new RegExp(`^Like this:\\n\\n${STORED_IMAGE.source}$`));
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect(shown.locator("img")).toHaveCount(1);

  // Anything else says where it goes, and changes nothing.
  await drop([{ name: "notes.txt", type: "text/plain" }]);
  await expect(details(page).getByRole("alert")).toContainText("Only images go into a description");
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect(shown.locator("img")).toHaveCount(1);
});

test("an image pasted into another field isn't the description's", async ({ page }) => {
  await page.goto("/views/list?focus=ado%3A1207");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await copyImage(page);
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const message = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(message)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  await message.focus();
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForTimeout(300);
  await expect(details(page).getByRole("textbox", { name: "Description" })).toHaveCount(0);
});

test("what I typed in a description is kept when the details go to another item without a click", async ({ page, request }) => {
  await page.goto("/views/list?focus=ado%3A1220");
  await expect(details(page)).toContainText("1220");
  // The way a notification's click or a link in the app does it, without a page load.
  await page.evaluate(() => {
    history.pushState(null, "", "/views/list?focus=ado%3A1207");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page).toHaveURL(/focus=ado(%3A|:)1207/);
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
  await details(page).getByRole("textbox", { name: "Description" }).fill("Typed before the notification.");
  await leaveWindow(page);
  await page.evaluate(() => history.back());
  await expect(page).toHaveURL(/focus=ado(%3A|:)1220/);
  const drafted = async () => {
    const { drafts } = (await (await request.get(`${API}/api/drafts?state=open`)).json()) as { drafts: { op: { itemId?: string; fields?: { description?: string } } }[] };
    return drafts.filter((draft) => draft.op.fields?.description === "Typed before the notification.").map((draft) => draft.op.itemId);
  };
  await expect.poll(drafted).toEqual(["ado:1207"]);
});

test("Jira's descriptions take no images from here, and say to add a file instead", async ({ page }) => {
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await details(page).getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ }).click();
  const editor = details(page).getByRole("textbox", { name: "Description" });
  const before = await editor.inputValue();
  await paste(page, '[aria-label="Work item details"] textarea[aria-label="Description"]', [{ name: "image.png", type: "image/png" }]);
  await expect(details(page).getByRole("alert")).toHaveText("Images can't go into a Jira description from here yet. Add the image as a file under Attachments instead.");
  await expect(editor).toHaveValue(before);
});
