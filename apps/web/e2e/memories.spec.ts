/**
 * Settings › Memories (PLAN.md M30): what each field's agent does and keeps in mind, as a table
 * with a row for every field that has a memory. A row opens its form: the task, what it keeps
 * in mind, and Reset. Off, the field loses its agent's button and its memory waits; the setting
 * "Field agents" under AI takes every field's button away. What a memory holds reaches the
 * model at the next press of the field's button: the e2e agent's model is scripted, and the
 * api's routes show what was saved.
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

const memories = (page: Page) => page.getByRole("region", { name: "Memories", exact: true });
/** A field's rows in the table, and its form once the row is opened. */
const rows = (page: Page, field: string) => memories(page).getByRole("rowgroup", { name: field, exact: true });
const form = (page: Page, field: string) => memories(page).getByRole("group", { name: `${field}'s memory`, exact: true });
const open = (page: Page, field: string) => rows(page, field).getByRole("button", { name: field, exact: true }).click();
/** New item is in the command menu, from the search field in the top bar. */
const openNewItem = async (page: Page) => {
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
  return page.getByRole("dialog", { name: "New item" });
};
const memoryOf = async (request: import("@playwright/test").APIRequestContext, field: string) =>
  ((await (await request.get(`${API}/api/memories/${field}`)).json()) as { memory: { task: string; ownTask: boolean; on: boolean; entries: { text: string; by: string }[]; changedBy: string | null } }).memory;

test("lists the fields that have a memory: the title and the description, as sluis comes with them", async ({ page }) => {
  await page.goto("/settings?section=memories");
  await expect(memories(page).getByRole("columnheader")).toHaveText(["Field", "Its task", "Keeps in mind", "Changed", "On"]);
  await expect(memories(page).getByRole("rowgroup").filter({ has: page.getByRole("switch") })).toHaveCount(2);
  for (const [field, task] of [
    ["Title", "You write titles for work items in Jira and Azure DevOps."],
    ["Description", "You edit the descriptions of work items in Jira and Azure DevOps."],
  ] as const) {
    await expect(rows(page, field)).toContainText(task);
    await expect(rows(page, field)).toContainText("Nothing yet");
    await expect(rows(page, field)).toContainText("As sluis came with it");
    await expect(rows(page, field).getByRole("switch", { name: `${field}'s agent` })).toBeChecked();
  }
  // No other field has one yet, so none is listed.
  await expect(memories(page).getByRole("rowgroup", { name: "Priority" })).toHaveCount(0);
});

test("a row opens its form: something to keep in mind is added and removed, and says who wrote it", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await open(page, "Title");
  await expect(form(page, "Title").getByLabel("Its task")).toHaveValue(/^You write titles for work items/);
  await expect(form(page, "Title")).toContainText("398 of 2,000 characters · as sluis came with it");
  await expect(form(page, "Title")).toContainText("0 of 1,000 characters");

  const add = form(page, "Title").getByLabel("Something for Title's agent to keep in mind");
  await expect(form(page, "Title").getByRole("button", { name: "Add" })).toBeDisabled();
  await add.fill("Titles are in Dutch.");
  await add.press("Enter");
  await expect(form(page, "Title").getByRole("listitem")).toHaveText([/Titles are in Dutch\.\s*me, today/]);
  await expect(add).toHaveValue("");
  await add.fill("A bug's title starts with its component.");
  await form(page, "Title").getByRole("button", { name: "Add" }).click();
  await expect(form(page, "Title").getByRole("listitem")).toHaveCount(2);
  await expect(form(page, "Title")).toContainText("60 of 1,000 characters");
  await expect(rows(page, "Title")).toContainText("2 things");
  await expect(rows(page, "Title")).toContainText("me, today");
  expect((await memoryOf(request, "title")).entries).toMatchObject([
    { text: "Titles are in Dutch.", by: "me" },
    { text: "A bug's title starts with its component.", by: "me" },
  ]);

  // The same thing twice isn't kept, and the api's words say why.
  await add.fill("titles are in dutch.");
  await add.press("Enter");
  await expect(form(page, "Title").getByRole("alert")).toContainText("is there twice");
  await add.fill("");
  await expect(form(page, "Title").getByRole("alert")).toHaveCount(0);

  await form(page, "Title").getByRole("button", { name: "Remove: Titles are in Dutch." }).click();
  await expect(form(page, "Title").getByRole("listitem")).toHaveText([/A bug's title starts with its component\./]);
  await expect(rows(page, "Title")).toContainText("1 thing");
  // The description's memory is its own.
  expect((await memoryOf(request, "description")).entries).toEqual([]);
});

test("the task is changed and saved, put back to the one sluis came with, and the whole memory reset", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await open(page, "Description");
  const task = form(page, "Description").getByLabel("Its task");
  // Nothing to save until it's changed.
  await expect(form(page, "Description").getByRole("button", { name: "Save task" })).toHaveCount(0);
  await expect(form(page, "Description").getByRole("button", { name: "Reset" })).toBeDisabled();

  await task.fill("Translate the description to Dutch. Answer with the description only.");
  await form(page, "Description").getByRole("button", { name: "Cancel" }).click();
  await expect(task).toHaveValue(/^You edit the descriptions of work items/);

  await task.fill("Translate the description to Dutch. Answer with the description only.");
  await form(page, "Description").getByRole("button", { name: "Save task" }).click();
  await expect(form(page, "Description")).toContainText("69 of 2,000 characters · changed from the one sluis came with");
  await expect(rows(page, "Description")).toContainText("Translate the description to Dutch.");
  expect(await memoryOf(request, "description")).toMatchObject({ task: "Translate the description to Dutch. Answer with the description only.", ownTask: true, changedBy: "me" });

  // An empty task can't be saved.
  await task.fill("  ");
  await expect(form(page, "Description").getByRole("button", { name: "Save task" })).toBeDisabled();
  await form(page, "Description").getByRole("button", { name: "Cancel" }).click();

  await form(page, "Description").getByRole("button", { name: "Put sluis's task back" }).click();
  await expect(task).toHaveValue(/^You edit the descriptions of work items/);
  await expect(form(page, "Description")).toContainText("as sluis came with it");
  expect((await memoryOf(request, "description")).ownTask).toBe(false);

  // Reset asks first, and takes what it keeps in mind too.
  await form(page, "Description").getByLabel("Something for Description's agent to keep in mind").fill("Acceptance criteria are a checklist.");
  await form(page, "Description").getByRole("button", { name: "Add" }).click();
  await expect(form(page, "Description").getByRole("listitem")).toHaveCount(1);
  await form(page, "Description").getByRole("button", { name: "Reset" }).click();
  const asked = form(page, "Description").getByRole("group", { name: "Reset Description's memory?" });
  await asked.getByRole("button", { name: "Keep" }).click();
  await expect(form(page, "Description").getByRole("listitem")).toHaveCount(1);
  await form(page, "Description").getByRole("button", { name: "Reset" }).click();
  await asked.getByRole("button", { name: "Reset" }).click();
  await expect(form(page, "Description").getByRole("listitem")).toHaveCount(0);
  await expect(rows(page, "Description")).toContainText("As sluis came with it");
  expect(await memoryOf(request, "description")).toMatchObject({ ownTask: false, entries: [], changedBy: null, on: true });
});

test("a memory doesn't keep a token: the api's words say where one belongs", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await open(page, "Title");
  // Made up for this test: it opens nothing.
  await form(page, "Title").getByLabel("Something for Title's agent to keep in mind").fill(`Use ghp_${"a1B2".repeat(9)} for Jira.`);
  await form(page, "Title").getByRole("button", { name: "Add" }).click();
  await expect(form(page, "Title").getByRole("alert")).toContainText("belong in Settings, under Secrets");
  expect((await memoryOf(request, "title")).entries).toEqual([]);
});

test("switching a field's agent off takes its button away, and the memory waits", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  const title = rows(page, "Title").getByRole("switch", { name: "Title's agent" });
  await title.click();
  await expect(title).not.toBeChecked();
  expect(await memoryOf(request, "title")).toMatchObject({ on: false, changedBy: "me" });

  // In the New item dialog the title has no agent's button now.
  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/settings?section=memories");
  await rows(page, "Title").getByRole("switch", { name: "Title's agent" }).click();
  await expect(rows(page, "Title").getByRole("switch", { name: "Title's agent" })).toBeChecked();
  await page.goto("/views/list");
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the title from the description" })).toBeVisible();
});

test("Field agents, under AI, takes every field's button away and says so on Memories", async ({ page }) => {
  await page.goto("/settings?section=ai");
  const agents = page.getByRole("region", { name: "Field agents", exact: true });
  const all = agents.getByRole("switch", { name: "Field agents", exact: true });
  await expect(all).toBeChecked();
  await all.click();
  await expect(page.getByRole("main").locator('[data-setting="ai.memories.enabled"]').getByRole("status")).toHaveText("Saved.");

  await page.goto("/settings?section=memories");
  await expect(memories(page).getByRole("status")).toContainText("Field agents are off, so no field shows its agent's button. The memories wait as they are.");
  // The memories are there to look at and to change all the same.
  await expect(rows(page, "Title").getByRole("switch", { name: "Title's agent" })).toBeChecked();

  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  await expect(dialog.getByRole("textbox", { name: "Title" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The note's link goes to the setting, and on again the button is back.
  await page.goto("/settings?section=memories");
  await memories(page).getByRole("link", { name: "Turn it on under AI" }).click();
  await expect(page).toHaveURL(/section=ai/);
  await page.getByRole("region", { name: "Field agents", exact: true }).getByRole("switch", { name: "Field agents", exact: true }).click();
  await page.goto("/views/list");
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the title from the description" })).toBeVisible();
});
