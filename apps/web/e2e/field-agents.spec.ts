/**
 * The agent's button at a field I choose or set (PLAN.md M30): a field that has a memory shows
 * its agent's button in an item's details. A press gives a value with its reason, a question,
 * or that there's nothing to suggest, under the field. Use puts the value into my draft as
 * choosing it myself does, and nothing is drafted before that click. For next time adds what I
 * type to what the field's agent keeps in mind, and the next press goes by it.
 *
 * With it: Add a field agent, Add its agent and Remove on the Memories page, and "Model calls at
 * a field" under AI's Memories.
 *
 * The buttons in their other places: the title's in the details, whose title opens in the
 * title's field; the New item dialog's own two (newTitle and newDescription, apart from the
 * item's Title and Description), whose description agent writes a first description from the
 * title and my notes, with a way back to what I wrote; Parent's in the dialog, at an item that
 * isn't saved yet, where a question is answered under the field, which goes by the item's Parent
 * until I give the dialog's an agent of its own (newParent, PLAN.md M35); and a draft item's
 * fields in its details.
 *
 * The e2e agent's model is scripted (apps/agent/test/fake-llm.ts, fieldPressReply): a list
 * takes its first value that isn't the one the field has, Points asks, the end date has
 * nothing to suggest, Parent searches first for items of the kinds a parent may be and asks
 * which one at an item that says it belongs "somewhere", and "Always suggest X." in the memory
 * wins. Its title is the description's first sentence, and its wording of a description has
 * "teh" spelled right, a capital at the start and a full stop at the end. The New item
 * dialog's first description is "## What to do", then the title and the notes, each as such a
 * sentence.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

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
/** A field in the Memories page's own menu, and the memory picked there beside it. */
const pageMenu = (page: Page) => memories(page).getByRole("navigation", { name: "Memories", exact: true });
const entry = (page: Page, label: string) => pageMenu(page).getByRole("button", { name: label, exact: true });
const side = (page: Page, name: string) => memories(page).getByRole("region", { name, exact: true });
/** On a field's page, the section of a place its button is in. */
const placeSide = (page: Page, field: string, place = "Details side panel") => side(page, field).getByRole("region", { name: place, exact: true });
/** Add a field agent, in the menu: the fields that have none, found by their name. */
const addFieldAgent = async (page: Page, label: string) => {
  await pageMenu(page).getByRole("button", { name: "Add a field agent" }).click();
  await page.getByRole("option", { name: new RegExp(`^${label}`) }).click();
};
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const openItem = (page: Page, id: string) => page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
/** What a press gave, under its field. */
const answer = (page: Page, name: string) => details(page).locator(`[data-field-suggestion="${name}"]`);
/** The agent's button at a field, which shows with the pointer there. */
const pressAt = async (page: Page, name: string, label: string) => {
  await field(page, name).hover();
  await field(page, name).getByRole("button", { name: `Ask ${label}'s agent` }).click();
};

type Waiting = { author: string; reason: string; op: { fields: Record<string, unknown> } }[];
const waiting = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/drafts`)).json()) as { drafts: Waiting }).drafts;
const memoryOf = async (request: APIRequestContext, name: string) =>
  ((await (await request.get(`${API}/api/memories/${name}`)).json()) as { memory: { task: string; on: boolean; entries: { text: string; by: string }[] } | null }).memory;
/** A memory for a field, as the + or Add its agent makes one. */
const give = async (request: APIRequestContext, name: string, change: Record<string, unknown> = { task: "Suggest what fits the item." }) =>
  expect((await request.patch(`${API}/api/memories/${name}`, { data: change })).ok()).toBe(true);
const openNewItem = async (page: Page) => {
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
  return page.getByRole("dialog", { name: "New item" });
};
/** Every draft there is, as the api stores it: a new item's has its target beside its fields. */
const stored = async (request: APIRequestContext) =>
  ((await (await request.get(`${API}/api/drafts`)).json()) as { drafts: { id: string; op: { kind: string; target?: { system: string; project: string; type: string }; fields: Record<string, unknown> } }[] }).drafts;

test("Add its agent, at Priority found in Add a field agent, gives Priority its agent: its button suggests a value with a reason, and only Use drafts it", async ({ page, request }) => {
  await page.goto("/memories");
  // The menu has the two that came with a memory, with sluis's rules counted; Priority is found by its name.
  const asCame = [/^Title\s*2$/, /^Description\s*2$/];
  await expect(pageMenu(page).getByRole("listitem")).toHaveText(["General knowledge", "Field agents", ...asCame, "Add a field agent"]);
  await addFieldAgent(page, "Priority");
  const priority = placeSide(page, "Priority");
  // Its task is the one proposed for it, to change before it's added.
  await expect(priority.getByRole("textbox", { name: "Its task, as proposed" })).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(priority).toContainText("None yet. Suggests one at its button, from the item and others like it.");
  await priority.getByRole("button", { name: "Add its agent" }).click();
  // It's among the fields with an agent now, and stays picked.
  await expect(priority.getByRole("button", { name: "Add its agent" })).toHaveCount(0);
  await expect(priority.getByRole("textbox", { name: "Its task", exact: true })).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(priority).toContainText("Suggests one at its button, from the item and others like it.");
  await expect(priority.getByRole("textbox", { name: "Something for Priority's agent to keep in mind" })).toHaveAttribute("placeholder", "Such as: Security bugs are at least High.");
  await expect(entry(page, "Priority")).toHaveAttribute("aria-current", "true");
  await expect(pageMenu(page).getByRole("listitem")).toHaveText(["General knowledge", "Field agents", ...asCame, "Priority", "Add a field agent"]);
  expect(await memoryOf(request, "priority")).toMatchObject({ task: "Say how urgent the item is, from what the description says is at stake.", on: true, entries: [] });

  // In an item's details Priority has its agent's button now, and Points, without a memory, hasn't.
  await openItem(page, "jira:SHOP-14");
  await field(page, "points").hover();
  await expect(field(page, "points").getByRole("button", { name: "Give Points an agent" })).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Ask Points's agent" })).toHaveCount(0);
  await pressAt(page, "priority", "Priority");
  const suggestion = answer(page, "priority");
  await expect(suggestion).toContainText("Critical");
  await expect(suggestion).toContainText("It reads like one, from its title.");
  // Nothing is drafted by the press: the field has what it had, and no draft waits.
  await expect(details(page).getByRole("combobox", { name: "Priority" })).toHaveText("Medium");
  await expect(field(page, "priority")).not.toHaveAttribute("data-drafted");
  expect(await waiting(request)).toEqual([]);

  await suggestion.getByRole("button", { name: "Use", exact: true }).click();
  await expect(field(page, "priority")).toHaveAttribute("data-drafted", "");
  await expect(details(page).getByRole("combobox", { name: "Priority" })).toHaveText("Critical");
  // My draft, as a choice of mine is: the tool has what it had until I apply it.
  expect(await waiting(request)).toMatchObject([{ author: "me", op: { fields: { priority: 1 } } }]);
  await expect(details(page).getByRole("group", { name: "Actions" }).getByRole("button", { name: /^Apply / })).toHaveText("Apply draft");
});

test("For next time adds to what the field's agent keeps in mind at once, and the next press goes by it", async ({ page, request }) => {
  await give(request, "priority");
  await openItem(page, "jira:SHOP-14");
  await pressAt(page, "priority", "Priority");
  const suggestion = answer(page, "priority");
  await expect(suggestion).toContainText("Critical");

  await suggestion.getByRole("button", { name: "Not this" }).click();
  // Dropped: nothing was drafted, and it asks what should be different.
  expect(await waiting(request)).toEqual([]);
  const next = suggestion.getByRole("textbox", { name: "For next time" });
  await expect(next).toHaveAttribute("placeholder", "What should be different?");
  await expect(suggestion.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await next.fill("Always suggest Low.");
  await suggestion.getByRole("button", { name: "Add", exact: true }).click();
  await expect(suggestion).toContainText("Priority's agent keeps in mind from now on: “Always suggest Low.”");
  expect((await memoryOf(request, "priority"))?.entries).toMatchObject([{ text: "Always suggest Low.", by: "me" }]);

  await suggestion.getByRole("button", { name: "Try again" }).click();
  await expect(suggestion).toContainText("Low");
  await expect(suggestion).toContainText("You told me to, for next time.");
  await suggestion.getByRole("button", { name: "Use", exact: true }).click();
  await expect(details(page).getByRole("combobox", { name: "Priority" })).toHaveText("Low");
  // After Use it offers the same field to type in; Close leaves the memory as it is.
  await expect(suggestion.getByRole("textbox", { name: "For next time" })).toBeVisible();
  await suggestion.getByRole("button", { name: "Close" }).click();
  await expect(suggestion).toHaveCount(0);
  expect((await memoryOf(request, "priority"))?.entries).toHaveLength(1);

  // On Memories it's in the field's memory, as mine.
  await page.goto("/memories?memory=priority");
  await expect(placeSide(page, "Priority").getByRole("listitem")).toHaveText([/Always suggest Low\.\s*me, today/]);
});

test("a question, nothing to suggest, and a value the field has already are said under the field, with For next time", async ({ page, request }) => {
  await give(request, "points");
  await give(request, "endDate");
  await give(request, "startDate");
  await openItem(page, "jira:SHOP-14");

  await pressAt(page, "points", "Points");
  // In the details its question goes to the sidebar (field-questions.spec.ts); what I'd say for next time stays here.
  await expect(answer(page, "points")).toContainText("It asks, in the sidebar: How many points is a story like this one here?");
  await expect(answer(page, "points").getByRole("button", { name: "Use", exact: true })).toHaveCount(0);
  await answer(page, "points").getByRole("button", { name: "For next time" }).click();
  await answer(page, "points").getByRole("textbox", { name: "For next time" }).fill("Always suggest 3.");
  await answer(page, "points").getByRole("button", { name: "Add", exact: true }).click();
  await answer(page, "points").getByRole("button", { name: "Try again" }).click();
  await expect(answer(page, "points")).toContainText("3");
  await expect(answer(page, "points").getByRole("button", { name: "Use", exact: true })).toBeVisible();

  await pressAt(page, "endDate", "End date");
  await expect(answer(page, "endDate")).toContainText("Nothing to suggest. Nothing in its sprint or its links points to a day.");
  // Each field's answer is its own: the one at Points is still there.
  await expect(answer(page, "points")).toBeVisible();
  await answer(page, "endDate").getByRole("button", { name: "Close" }).click();
  await expect(answer(page, "endDate")).toHaveCount(0);

  // The model came to the day the field has: that's nothing to use, said in the page's words.
  await pressAt(page, "startDate", "Start date");
  await expect(answer(page, "startDate")).toContainText("Nothing to suggest. Start date is 2 Feb 2026 already, and that fits: Its sprint starts then.");
  expect(await waiting(request)).toEqual([]);
});

test("Parent's agent reads other items before it answers, and a parent the item can't have goes back to it once", async ({ page, request }) => {
  await give(request, "parentId");
  // A Feature in Azure DevOps, under the epic Online store. The scripted model searches for epics and takes the first: Jira's.
  await openItem(page, "ado:140");
  await details(page).getByRole("tab", { name: "Parent and children" }).click();
  const panel = details(page).getByRole("tabpanel", { name: "Parent and children" });
  const pressed = page.waitForResponse((response) => response.url().endsWith("/agent/field"));
  await panel.getByRole("button", { name: "Ask Parent's agent" }).click();
  // The api's check said a parent has to be in the same tool, and the model's second answer was one that is.
  // Three model calls, which is all a press gets as sluis comes: the search, the answer, and the answer again.
  expect(await (await pressed).json()).toMatchObject({ reads: ["search_work_items"], sentBack: true, calls: 3 });
  const suggestion = answer(page, "parentId");
  await expect(suggestion).toContainText("#101 Payments platform");
  await expect(suggestion).toContainText("The first epic there is.");
  expect(await waiting(request)).toEqual([]);
  await suggestion.getByRole("button", { name: "Use", exact: true }).click();
  await expect.poll(async () => (await waiting(request)).map((draft) => draft.op.fields.parentId)).toEqual(["ado:101"]);
});

test("Model calls at a field, under AI's Memories: with two, a field's agent answers without reading", async ({ page, request }) => {
  await give(request, "parentId");
  await page.goto("/settings?section=ai");
  const calls = page.getByRole("region", { name: "AI", exact: true }).getByRole("region", { name: "Memories", exact: true }).locator('[data-setting="ai.memories.fieldAgentCalls"]');
  await expect(calls).toContainText("Model calls at a field");
  await expect(calls.getByRole("combobox")).toHaveText("Automatic: 3, or 5 with an MCP server's tool on");
  await calls.getByRole("combobox").click();
  await expect(page.getByRole("option")).toHaveText([
    "Automatic: 3, or 5 with an MCP server's tool on",
    "2: it answers from the item alone",
    "3: it reads once first",
    "4: it reads twice first",
    "5: it reads three times first",
    "6: it reads four times first",
    "8: it reads six times first",
  ]);
  await page.getByRole("option", { name: "2: it answers from the item alone" }).click();
  await expect(calls.getByRole("status")).toHaveText("Saved.");

  // Parent's agent can't search for an epic now, so it has none to suggest.
  await openItem(page, "jira:SHOP-25");
  await details(page).getByRole("tab", { name: "Parent and children" }).click();
  await details(page).getByRole("tabpanel", { name: "Parent and children" }).getByRole("button", { name: "Ask Parent's agent" }).click();
  await expect(answer(page, "parentId")).toContainText("Nothing to suggest. No item was found to put it under.");
});

test("Remove, on a field's side of Memories, takes the field's memory and its agent's button away", async ({ page, request }) => {
  await give(request, "priority", { task: "Say how urgent it is.", entries: [{ text: "A security bug is at least High." }] });
  await openItem(page, "jira:SHOP-14");
  await field(page, "priority").hover();
  await expect(field(page, "priority").getByRole("button", { name: "Ask Priority's agent" })).toBeVisible();

  await page.goto("/memories");
  await entry(page, "Priority").click();
  const its = placeSide(page, "Priority");
  await its.getByRole("button", { name: "Remove", exact: true }).click();
  const sure = its.getByRole("group", { name: "Remove Priority's memory?" });
  await expect(sure).toContainText("Remove it, and its button?");
  // Keep leaves it.
  await sure.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(sure).toHaveCount(0);
  expect(await memoryOf(request, "priority")).not.toBeNull();
  await its.getByRole("button", { name: "Remove", exact: true }).click();
  await sure.getByRole("button", { name: "Remove", exact: true }).click();
  // Back to the task proposed for it; its page stays open, and leaves the menu when another is picked.
  await expect(its.getByRole("button", { name: "Add its agent" })).toBeVisible();
  await expect(its.getByRole("textbox", { name: "Its task, as proposed" })).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(its.getByRole("switch", { name: "On" })).toHaveCount(0);
  expect(await memoryOf(request, "priority")).toBeNull();
  await entry(page, "Title").click();
  await expect(entry(page, "Priority")).toHaveCount(0);

  // The field has the + again, and no agent's button.
  await openItem(page, "jira:SHOP-14");
  await field(page, "priority").hover();
  await expect(field(page, "priority").getByRole("button", { name: "Give Priority an agent" })).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Ask Priority's agent" })).toHaveCount(0);
});

test("a field's agent that's switched off, or all of them under AI, has no button at the field", async ({ page, request }) => {
  await give(request, "priority");
  await give(request, "priority", { on: false });
  await openItem(page, "jira:SHOP-14");
  await expect(field(page, "priority").getByText("Priority", { exact: true })).toBeVisible();
  await field(page, "priority").hover();
  // The balloon stays, to talk about the memory that waits.
  await expect(field(page, "priority").getByRole("button", { name: "Talk about Priority's agent" })).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Ask Priority's agent" })).toHaveCount(0);

  await give(request, "priority", { on: true });
  expect((await request.patch(`${API}/api/settings`, { data: { set: { "ai.memories.enabled": false } } })).ok()).toBe(true);
  await page.reload();
  await expect(field(page, "priority").getByText("Priority", { exact: true })).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Ask Priority's agent" })).toHaveCount(0);
});

test("the title has its agent's button in the details: its title opens in the title's field, and only keeping it drafts it", async ({ page, request }) => {
  await openItem(page, "jira:SHOP-14");
  const title = field(page, "title");
  await title.hover();
  await title.getByRole("button", { name: "Write the title from the description" }).click();
  // The scripted model's title is the description's first line.
  const input = title.getByRole("textbox", { name: "Title" });
  await expect(input).toHaveValue("## Notes");
  await expect(title).toContainText("The agent's title: Enter keeps it, Esc keeps yours.");
  expect(await waiting(request)).toEqual([]);
  // Esc keeps mine: nothing was drafted.
  await input.press("Escape");
  await expect(title.getByRole("button", { name: "Title: Show the delivery date on the cart page" })).toBeVisible();
  await expect(title).not.toHaveAttribute("data-drafted");
  expect(await waiting(request)).toEqual([]);

  // Asked again, changed and kept: that's my draft, as a title I typed.
  await title.hover();
  await title.getByRole("button", { name: "Write the title from the description" }).click();
  await expect(input).toHaveValue("## Notes");
  await input.fill("Notes on the delivery date");
  await input.press("Enter");
  await expect(title).toHaveAttribute("data-drafted", "");
  await expect.poll(async () => (await waiting(request)).map((draft) => [draft.author, draft.op.fields])).toEqual([["me", { title: "Notes on the delivery date" }]]);
});

test("the title's agent says so when there's no description to write from", async ({ page, request }) => {
  // SHOP-14 with its description drafted away.
  await openItem(page, "jira:SHOP-14");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await field(page, "description").hover();
  await field(page, "description").getByRole("button", { name: "Edit the description" }).click();
  await details(page).getByRole("textbox", { name: "Description" }).fill("");
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect(field(page, "description").getByRole("button", { name: "No description. Click to add one." })).toBeVisible();
  const before = await waiting(request);

  await field(page, "title").hover();
  await field(page, "title").getByRole("button", { name: "Write the title from the description" }).click();
  await expect(page.getByText("Write the description first")).toBeVisible();
  await expect(field(page, "title").getByRole("textbox", { name: "Title" })).toHaveCount(0);
  expect(await waiting(request)).toEqual(before);
});

test("the New item dialog's description agent writes a first description from the title and my notes, and mine comes back", async ({ page, request }) => {
  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  const title = dialog.getByRole("textbox", { name: "Title" });
  const description = dialog.getByRole("textbox", { name: "Description" });
  const write = dialog.getByRole("button", { name: "Write the description with the agent" });
  await expect(write).toHaveAttribute("title", "Let the agent write the description from the title and what you noted: you can put yours back");
  // With neither a title nor notes there's nothing to write from, and it says so at the title.
  await write.click();
  await expect(dialog.getByRole("alert")).toHaveText("Write the title first, or a few notes in the description: the agent writes the description from them.");
  await expect(title).toBeFocused();

  // The title and what I noted go to the dialog's own agent; the scripted model puts a heading, the title and the notes, spelled right.
  await title.fill("Gift cards at checkout");
  await description.fill("teh customer can pay with a gift card");
  const sent = page.waitForRequest((one) => one.url().endsWith("/agent/chat/new-description"));
  await write.click();
  expect((await sent).postDataJSON()).toEqual({ title: "Gift cards at checkout", notes: "teh customer can pay with a gift card" });
  const written = "## What to do\n\nGift cards at checkout.\n\nThe customer can pay with a gift card.";
  await expect(description).toHaveValue(written);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("The agent's description.");
  await expect(title).toHaveValue("Gift cards at checkout");
  await dialog.getByRole("button", { name: "put mine back" }).click();
  await expect(description).toHaveValue("teh customer can pay with a gift card");
  await expect(dialog.getByRole("button", { name: "put mine back" })).toHaveCount(0);

  // From the title alone: with nothing noted, the way back empties the field.
  await description.fill("");
  await write.click();
  await expect(description).toHaveValue("## What to do\n\nGift cards at checkout.");
  await expect(dialog.getByRole("button", { name: "put mine back" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "empty it" }).click();
  await expect(description).toHaveValue("");
  await expect(dialog.getByRole("status")).toHaveCount(0);
  // Nothing was saved by any of it.
  expect(await stored(request)).toEqual([]);

  // Kept: the draft has the agent's description, and only Save draft made it.
  await description.fill("teh customer can pay with a gift card");
  await write.click();
  await expect(description).toHaveValue(written);
  expect(await stored(request)).toEqual([]);
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stored(request)).map((draft) => draft.op.fields)).toEqual([{ title: "Gift cards at checkout", description: written }]);
});

test("the New item dialog's buttons go by its own two agents: the item's Title and Description switched off leave them, New item's take them away", async ({ page, request }) => {
  await give(request, "title", { on: false });
  await give(request, "description", { on: false });
  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Write the description with the agent" })).toBeVisible();
  await page.keyboard.press("Escape");

  await give(request, "newTitle", { on: false });
  await give(request, "newDescription", { on: false });
  await page.goto("/views/list");
  const again = await openNewItem(page);
  await expect(again.getByRole("textbox", { name: "Description" })).toBeVisible();
  await expect(again.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
  await expect(again.getByRole("button", { name: "Write the description with the agent" })).toHaveCount(0);
});

test("Parent's agent in the New item dialog suggests for an item that isn't saved yet, and Use picks the parent", async ({ page, request }) => {
  await page.goto("/views/list");
  let dialog = await openNewItem(page);
  // Without a memory, Parent has no agent's button there, and nothing else of the agent's.
  await expect(dialog.getByRole("combobox", { name: "Parent" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Ask Parent's agent" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /Give .* an agent|Talk about/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await give(request, "parentId");
  dialog = await openNewItem(page);
  const ask = dialog.getByRole("button", { name: "Ask Parent's agent" });
  const suggestion = dialog.locator('[data-field-suggestion="parentId"]');
  // With nothing typed it has nothing to go by.
  await ask.click();
  await expect(suggestion).toHaveText(/Write the title or the description first: Parent's agent goes by them\./);
  await suggestion.getByRole("button", { name: "Close" }).click();

  await dialog.getByRole("textbox", { name: "Title" }).fill("Gift cards at checkout");
  const pressed = page.waitForRequest((sent) => sent.url().endsWith("/agent/field"));
  await ask.click();
  // The item goes as it stands in the dialog: where it would be made, and what's typed.
  expect((await pressed).postDataJSON()).toEqual({ field: "parentId", newItem: { target: { system: "azure-devops", project: "Phoenix", type: "User Story" }, fields: { title: "Gift cards at checkout" } } });
  await expect(suggestion).toContainText("#140 Checkout revamp");
  await expect(suggestion).toContainText("The first feature there is.");
  await expect(dialog.getByRole("combobox", { name: "Parent" })).toHaveText("No parent");
  expect(await stored(request)).toEqual([]);

  await suggestion.getByRole("button", { name: "Use", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Parent" })).toContainText("Checkout revamp");
  // Still nothing saved: Use picked it in the dialog, as choosing it from the list does.
  expect(await stored(request)).toEqual([]);
  await suggestion.getByRole("button", { name: "Close" }).click();
  // Asked again, it has nothing else: the parent it would suggest is there.
  await ask.click();
  await expect(suggestion).toContainText("Nothing to suggest.");

  await dialog.getByRole("textbox", { name: "Description" }).fill("Customers can pay with a gift card.");
  await dialog.getByRole("button", { name: "Save draft" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await stored(request)).map((draft) => draft.op.fields)).toEqual([{ title: "Gift cards at checkout", description: "Customers can pay with a gift card.", parentId: "ado:140" }]);
});

test("the New item dialog's Parent has an agent of its own once I give it one on Memories: its switch is the dialog's, and For next time keeps there", async ({ page, request }) => {
  await page.goto("/memories?memory=newParent");
  await expect(entry(page, "Parent")).toHaveAttribute("aria-current", "true");
  const dialogPlace = placeSide(page, "Parent", "New item dialog");
  // While the Details side panel's has none, neither place has a button.
  await expect(dialogPlace).toContainText("No agent of its own: its button here uses the Details side panel's, which has none yet, so there's no button here either.");
  await give(request, "parentId", { task: "Find the epic it belongs under." });
  await expect(dialogPlace).toContainText("No agent of its own: its button here uses the Details side panel's, with its task and what it keeps in mind.");
  await expect(entry(page, "Parent")).toHaveAttribute("aria-current", "true");

  await dialogPlace.getByRole("button", { name: "Give it its own agent" }).click();
  // Its own now, from the Details side panel's task, and following that one's rules as sluis comes.
  await expect(dialogPlace.getByRole("textbox", { name: "Its task", exact: true })).toHaveValue("Find the epic it belongs under.");
  await expect(dialogPlace.getByRole("list", { name: "What New item parent's agent follows" }).getByRole("link")).toHaveText(["Parent"]);
  expect(await memoryOf(request, "newParent")).toMatchObject({ task: "Find the epic it belongs under.", on: true, entries: [] });

  // Off, the dialog's Parent has no button, and an item's details keep theirs.
  await dialogPlace.getByRole("switch", { name: "On" }).click();
  await expect.poll(async () => (await memoryOf(request, "newParent"))?.on).toBe(false);
  await openItem(page, "jira:SHOP-14");
  await details(page).getByRole("tab", { name: "Parent and children" }).click();
  await field(page, "parentId").hover();
  await expect(details(page).getByRole("button", { name: "Ask Parent's agent" })).toBeVisible();
  let dialog = await openNewItem(page);
  await expect(dialog.getByRole("combobox", { name: "Parent" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Ask Parent's agent" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // On again: what I keep for next time in the dialog is the dialog's agent's, not the details'.
  await give(request, "newParent", { on: true });
  await page.goto("/views/list");
  dialog = await openNewItem(page);
  await dialog.getByRole("textbox", { name: "Title" }).fill("Gift cards at checkout");
  await dialog.getByRole("button", { name: "Ask Parent's agent" }).click();
  const suggestion = dialog.locator('[data-field-suggestion="parentId"]');
  await expect(suggestion).toContainText("#140 Checkout revamp");
  await suggestion.getByRole("button", { name: "Not this" }).click();
  await suggestion.getByRole("textbox", { name: "For next time" }).fill("A new story goes under a feature.");
  await suggestion.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(async () => (await memoryOf(request, "newParent"))?.entries).toMatchObject([{ text: "A new story goes under a feature.", by: "me" }]);
  expect((await memoryOf(request, "parentId"))?.entries).toEqual([]);
});

test("a question from Parent's agent in the New item dialog is answered under the field, and it goes on from my answer", async ({ page, request }) => {
  await give(request, "parentId");
  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  const suggestion = dialog.locator('[data-field-suggestion="parentId"]');
  await dialog.getByRole("textbox", { name: "Title" }).fill("Gift cards at checkout");
  await dialog.getByRole("textbox", { name: "Description" }).fill("It belongs somewhere under the shop's work.");
  await dialog.getByRole("button", { name: "Ask Parent's agent" }).click();
  await expect(suggestion).toContainText("It asks: Which feature does it belong under?");

  const answerField = suggestion.getByRole("textbox", { name: "Your answer to Parent's agent" });
  await expect(answerField).toBeFocused();
  await answerField.fill("the revamp");
  const pressed = page.waitForRequest((sent) => sent.url().endsWith("/agent/field"));
  // Enter answers. It doesn't save the new item.
  await answerField.press("Enter");
  expect((await pressed).postDataJSON()).toMatchObject({ field: "parentId", asked: [{ question: "Which feature does it belong under?", answer: "the revamp" }] });
  // Nothing is called "the revamp": it says so, and the dialog is still there with what I typed.
  await expect(suggestion).toContainText('Nothing to suggest. Nothing it could go under is called anything like "the revamp".');
  await expect(dialog.getByRole("textbox", { name: "Title" })).toHaveValue("Gift cards at checkout");
  expect(await stored(request)).toEqual([]);

  // Asked anew, and answered with a word of its title.
  await suggestion.getByRole("button", { name: "Close" }).click();
  await dialog.getByRole("button", { name: "Ask Parent's agent" }).click();
  await expect(suggestion).toContainText("It asks");
  await answerField.fill("revamp");
  await suggestion.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(suggestion).toContainText("#140 Checkout revamp");
  await expect(suggestion).toContainText("You said so.");
  await suggestion.getByRole("button", { name: "Use", exact: true }).click();
  await expect(dialog.getByRole("combobox", { name: "Parent" })).toContainText("Checkout revamp");

  // For next time works there too, without leaving the dialog or saving it.
  await suggestion.getByRole("textbox", { name: "For next time" }).fill("A gift card story goes under the checkout's feature.");
  await suggestion.getByRole("textbox", { name: "For next time" }).press("Enter");
  await expect(suggestion).toContainText("Parent's agent keeps in mind from now on");
  expect((await memoryOf(request, "parentId"))?.entries.map((entry) => entry.text)).toEqual(["A gift card story goes under the checkout's feature."]);
  await expect(dialog).toBeVisible();
  expect(await stored(request)).toEqual([]);
});

test("a draft item's fields have their agents: Use changes the draft that makes it, its type too", async ({ page, request }) => {
  for (const name of ["priority", "type"]) await give(request, name);
  const made = await request.post(`${API}/api/drafts`, {
    data: { drafts: [{ op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Gift cards at checkout", description: "Customers can pay with a gift card." } } }] },
  });
  expect(made.ok()).toBe(true);
  const [draft] = await stored(request);
  await openItem(page, `new:${draft!.id}`);
  await expect(details(page)).toContainText("Gift cards at checkout");

  await pressAt(page, "priority", "Priority");
  await expect(answer(page, "priority")).toContainText("Critical");
  expect((await stored(request))[0]?.op.fields).toEqual({ title: "Gift cards at checkout", description: "Customers can pay with a gift card." });
  await answer(page, "priority").getByRole("button", { name: "Use", exact: true }).click();
  await expect(details(page).getByRole("combobox", { name: "Priority" })).toHaveText("Critical");
  await expect.poll(async () => (await stored(request))[0]?.op.fields).toEqual({ title: "Gift cards at checkout", description: "Customers can pay with a gift card.", priority: 1 });

  // Its type is where its draft makes it: Use moves the draft there, as choosing the type does.
  await pressAt(page, "type", "Type");
  // The first type of its project that it isn't. No state comes with it: a new item has none that has to follow.
  await expect(answer(page, "type")).toHaveText(/^BugIt reads like one, from its title\./);
  await answer(page, "type").getByRole("button", { name: "Use", exact: true }).click();
  await expect.poll(async () => (await stored(request))[0]?.op.target).toEqual({ system: "jira", project: "SHOP", type: "Bug" });
  await expect(details(page).getByRole("combobox", { name: "Type" })).toHaveText("Bug");
  // What it had stays with it there.
  expect((await stored(request))[0]?.op.fields).toEqual({ title: "Gift cards at checkout", description: "Customers can pay with a gift card.", priority: 1 });
  // One draft all along: the item's own.
  expect(await stored(request)).toHaveLength(1);
});
