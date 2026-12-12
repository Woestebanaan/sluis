/**
 * The agent's button at a field I choose or set (PLAN.md M30): a field that has a memory shows
 * its agent's button in an item's details. A press gives a value with its reason, a question,
 * or that there's nothing to suggest, under the field. Use puts the value into my draft as
 * choosing it myself does, and nothing is drafted before that click. For next time adds what I
 * type to what the field's agent keeps in mind, and the next press goes by it.
 *
 * With it: New memory and Remove on Settings › Memories, and "Model calls at a field" under AI.
 *
 * The e2e agent's model is scripted (apps/agent/test/fake-llm.ts, fieldPressReply): a list
 * takes its first value that isn't the one the field has, Points asks, the end date has
 * nothing to suggest, Parent searches for epics first, and "Always suggest X." in the memory
 * wins.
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
const rows = (page: Page, field: string) => memories(page).getByRole("rowgroup", { name: field, exact: true });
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
/** A memory for a field, as the + or New memory makes one. */
const give = async (request: APIRequestContext, name: string, change: Record<string, unknown> = { task: "Suggest what fits the item." }) =>
  expect((await request.patch(`${API}/api/memories/${name}`, { data: change })).ok()).toBe(true);

test("New memory gives Priority its agent: its button suggests a value with a reason, and only Use drafts it", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await page.getByRole("button", { name: "New memory" }).click();
  const dialog = page.getByRole("dialog", { name: "A new memory" });
  // It starts at the first field that has none, with the task proposed for it.
  await expect(dialog.getByRole("combobox", { name: "Field" })).toHaveText("Type");
  await dialog.getByRole("combobox", { name: "Field" }).click();
  // The two that came with a memory aren't there to choose.
  await expect(page.getByRole("option")).toHaveText(["Type", "Status", "Assignee", "Priority", "Sprint", "Labels", "Points", "Parent", "Start date", "End date"]);
  await page.getByRole("option", { name: "Priority", exact: true }).click();
  await expect(dialog.getByLabel("Its task")).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(dialog).toContainText("Its agent suggests one for you to use");
  await dialog.getByRole("button", { name: "Add memory" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(rows(page, "Priority")).toContainText("Say how urgent the item is");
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

  // On Memories it's in the field's form, as mine.
  await page.goto("/settings?section=memories");
  await expect(rows(page, "Priority")).toContainText("1 thing");
});

test("a question, nothing to suggest, and a value the field has already are said under the field, with For next time", async ({ page, request }) => {
  await give(request, "points");
  await give(request, "endDate");
  await give(request, "startDate");
  await openItem(page, "jira:SHOP-14");

  await pressAt(page, "points", "Points");
  await expect(answer(page, "points")).toContainText("It asks: How many points is a story like this one here?");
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

test("Model calls at a field, under AI: with two, a field's agent answers without reading", async ({ page, request }) => {
  await give(request, "parentId");
  await page.goto("/settings?section=ai");
  const calls = page.getByRole("main").locator('[data-setting="ai.fieldAgents.calls"]');
  await expect(calls).toContainText("Model calls at a field");
  await expect(calls.getByRole("combobox")).toHaveText("3: it reads once first");
  await calls.getByRole("combobox").click();
  await expect(page.getByRole("option")).toHaveText([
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
  await expect(answer(page, "parentId")).toContainText("Nothing to suggest. No epic was found to put it under.");
});

test("Remove, in a memory's form, takes the field's memory and its agent's button away", async ({ page, request }) => {
  await give(request, "priority", { task: "Say how urgent it is.", entries: [{ text: "A security bug is at least High." }] });
  await openItem(page, "jira:SHOP-14");
  await field(page, "priority").hover();
  await expect(field(page, "priority").getByRole("button", { name: "Ask Priority's agent" })).toBeVisible();

  await page.goto("/settings?section=memories");
  await rows(page, "Priority").getByRole("button", { name: "Priority", exact: true }).click();
  const form = memories(page).getByRole("group", { name: "Priority's memory", exact: true });
  await form.getByRole("button", { name: "Remove", exact: true }).click();
  const sure = form.getByRole("group", { name: "Remove Priority's memory?" });
  await expect(sure).toContainText("Remove Priority's memory? Its agent's button goes with it.");
  await sure.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(rows(page, "Priority")).toHaveCount(0);
  expect(await memoryOf(request, "priority")).toBeNull();

  // The field has the + again, and no agent's button. New memory offers it again.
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
