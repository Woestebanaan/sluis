/**
 * A field's agent that asks (PLAN.md M30, "When it can't do its task, it asks, in the sidebar").
 * In an item's details the question opens a conversation of its own in the agent's sidebar: a
 * line that says which field of which item it's about, and the question as its first words. I
 * answer there, and what the chat agent hands the field (suggest_field) shows at the field with
 * Use, or opens where a field I write is edited. Nothing is drafted before my click.
 *
 * And May ask first, the switch on the side of the two fields I write on the Memories page:
 * with it on, the title's and the description's agents ask one question in place of writing
 * when they have too little to go on: in the sidebar from the details, and under the field in
 * the New item dialog, which lies over the sidebar. The dialog's buttons are its own two agents
 * (newTitle and newDescription), so their switches are on those memories.
 *
 * The e2e agent's model is scripted (apps/agent/test/fake-llm.ts): Points always asks; a field
 * I write asks "Where does it happen?" when it may and the description says "somewhere", and
 * writes with my answer in that word's place; and in a question's conversation the chat agent
 * hands the field what I answered, as I said it.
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

const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const agentPanel = (page: Page) => page.getByRole("complementary", { name: "Agent" });
const openItem = (page: Page, id: string) => page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
const answer = (page: Page, name: string) => details(page).locator(`[data-field-suggestion="${name}"]`);
const pressAt = async (page: Page, name: string, label: string) => {
  await field(page, name).hover();
  await field(page, name).getByRole("button", { name: `Ask ${label}'s agent` }).click();
};
/** What I say in the sidebar's conversation. */
const say = async (page: Page, text: string) => {
  const box = agentPanel(page).getByRole("textbox", { name: "Message the agent" });
  await box.fill(text);
  await box.press("Enter");
};
/** What the agent did in its last answer. */
const steps = (page: Page) => agentPanel(page).getByRole("list", { name: "What the agent did" }).last();

type Waiting = { author: string; op: { fields: Record<string, unknown> } }[];
const waiting = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/drafts`)).json()) as { drafts: Waiting }).drafts;
const give = async (request: APIRequestContext, name: string, change: Record<string, unknown> = { task: "Suggest what fits the item." }) =>
  expect((await request.patch(`${API}/api/memories/${name}`, { data: change })).ok()).toBe(true);
const mayAsk = async (request: APIRequestContext, name: string) => ((await (await request.get(`${API}/api/memories/${name}`)).json()) as { memory: { mayAsk: boolean } }).memory.mayAsk;
const openNewItem = async (page: Page) => {
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await page.getByRole("dialog", { name: "Search or run a command" }).getByRole("option", { name: "New item" }).click();
  return page.getByRole("dialog", { name: "New item" });
};
/** SHOP-14 with a description of mine drafted in place of its own. */
const draftDescription = async (page: Page, text: string) => {
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await field(page, "description").hover();
  await field(page, "description").getByRole("button", { name: "Edit the description" }).click();
  await details(page).getByRole("textbox", { name: "Description" }).fill(text);
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect(field(page, "description")).toContainText(text);
};

test("a field's agent asks in the sidebar: I answer there, and what the chat agent hands the field shows there for me to use", async ({ page, request }) => {
  await give(request, "points");
  await openItem(page, "jira:SHOP-14");
  await pressAt(page, "points", "Points");

  // Under the field: where it went. In the sidebar: a conversation of its own, which opens with the question.
  await expect(answer(page, "points")).toContainText("It asks, in the sidebar: How many points is a story like this one here?");
  const panel = agentPanel(page);
  await expect(panel.locator('[data-field-question="points"]')).toContainText("Points of SHOP-14");
  const opening = panel.locator('[data-field-question-opening="points"]');
  await expect(opening).toContainText("Points's agent, at SHOP-14 Show the delivery date on the cart page, asks:");
  await expect(opening).toContainText("How many points is a story like this one here?");
  await expect(panel.getByRole("textbox", { name: "Message the agent" })).toBeFocused();

  await say(page, "5");
  await expect(steps(page)).toContainText("Suggested 5 for Points of SHOP-14: use it at the field");
  await expect(panel.getByText("I suggested 5. Use it at the field, or don't.")).toBeVisible();

  // At the field, as a press's own value: nothing is drafted until Use.
  await expect(answer(page, "points")).toContainText("5");
  await expect(answer(page, "points")).toContainText("You said so.");
  expect(await waiting(request)).toEqual([]);
  await answer(page, "points").getByRole("button", { name: "Use", exact: true }).click();
  await expect(field(page, "points")).toHaveAttribute("data-drafted", "");
  await expect.poll(async () => (await waiting(request)).map((draft) => [draft.author, draft.op.fields])).toEqual([["me", { points: 5 }]]);

  // The conversation is kept under the field's and the item's name, and opening it again hands nothing over.
  await page.reload();
  await expect(agentPanel(page).locator('[data-field-question="points"]')).toContainText("Points of SHOP-14");
  await expect(agentPanel(page).locator('[data-field-question-opening="points"]')).toContainText("How many points is a story like this one here?");
  await expect(steps(page)).toContainText("Suggested 5 for Points of SHOP-14");
  await expect(answer(page, "points")).toHaveCount(0);
});

test("a value the field doesn't take goes back to the chat agent, and nothing shows at the field", async ({ page, request }) => {
  await give(request, "points");
  await openItem(page, "jira:SHOP-14");
  await pressAt(page, "points", "Points");
  await expect(agentPanel(page).locator('[data-field-question="points"]')).toBeVisible();
  await say(page, "a few");
  await expect(steps(page)).toContainText("Points takes a number, 0 or more.");
  await expect(answer(page, "points")).toContainText("It asks, in the sidebar:");
  await expect(answer(page, "points").getByRole("button", { name: "Use", exact: true })).toHaveCount(0);
  expect(await waiting(request)).toEqual([]);

  // A value it takes, said next, shows at the field.
  await say(page, "8");
  await expect(steps(page)).toContainText("Suggested 8 for Points of SHOP-14: use it at the field");
  await expect(answer(page, "points")).toContainText("8");
});

test("May ask first is a switch on the side of a field I write, and off as sluis comes", async ({ page, request }) => {
  await page.goto("/memories?memory=title");
  const memories = page.getByRole("region", { name: "Memories", exact: true });
  const form = memories.getByRole("region", { name: "Title", exact: true }).getByRole("region", { name: "Details side panel", exact: true });
  const may = form.getByRole("switch", { name: "May ask first" });
  await expect(may).not.toBeChecked();
  await expect(may).toHaveAccessibleDescription("With too little to go on, it asks one question in place of writing.");
  await may.click();
  await expect(may).toBeChecked();
  await expect.poll(() => mayAsk(request, "title")).toBe(true);
  await may.click();
  await expect.poll(() => mayAsk(request, "title")).toBe(false);

  // A field I choose or set has no such switch: it can always ask.
  await give(request, "priority");
  await page.reload();
  await memories.getByRole("navigation", { name: "Memories", exact: true }).getByRole("button", { name: "Priority", exact: true }).click();
  const priority = memories.getByRole("region", { name: "Priority", exact: true }).getByRole("region", { name: "Details side panel", exact: true });
  await expect(priority.getByRole("switch", { name: "On" })).toBeVisible();
  await expect(priority.getByRole("switch", { name: "May ask first" })).toHaveCount(0);
});

test("the title's agent, when it may ask first, asks in the sidebar, and the title the chat agent writes opens in the title's field", async ({ page, request }) => {
  await give(request, "title", { mayAsk: true });
  await openItem(page, "jira:SHOP-14");
  await draftDescription(page, "The delivery date is wrong somewhere.");
  const before = await waiting(request);

  const title = field(page, "title");
  await title.hover();
  await title.getByRole("button", { name: "Write the title from the description" }).click();
  const panel = agentPanel(page);
  await expect(panel.locator('[data-field-question="title"]')).toContainText("Title of SHOP-14");
  await expect(panel.locator('[data-field-question-opening="title"]')).toContainText("Where does it happen?");
  await expect(page.getByText("Title's agent has a question")).toBeVisible();
  await expect(title.getByRole("textbox", { name: "Title" })).toHaveCount(0);

  await say(page, "Wrong delivery date on the cart page");
  await expect(steps(page)).toContainText("Wrote a title for SHOP-14: it's open at the field");
  const input = title.getByRole("textbox", { name: "Title" });
  await expect(input).toHaveValue("Wrong delivery date on the cart page");
  await expect(title).toContainText("The agent's title: Enter keeps it, Esc keeps yours.");
  // Nothing more is drafted until I keep it there.
  expect(await waiting(request)).toEqual(before);
  await input.press("Enter");
  await expect.poll(async () => (await waiting(request)).map((draft) => draft.op.fields.title).filter(Boolean)).toEqual(["Wrong delivery date on the cart page"]);
});

test("the description's agent asks in the sidebar too, and its wording opens in the description's editor", async ({ page, request }) => {
  await give(request, "description", { mayAsk: true });
  await openItem(page, "jira:SHOP-14");
  await draftDescription(page, "teh delivery date is wrong somewhere");
  const before = await waiting(request);

  await field(page, "description").hover();
  await field(page, "description").getByRole("button", { name: "Improve the description with the agent" }).click();
  const panel = agentPanel(page);
  await expect(panel.locator('[data-field-question="description"]')).toContainText("Description of SHOP-14");
  await expect(panel.locator('[data-field-question-opening="description"]')).toContainText("Where does it happen?");
  await expect(details(page).getByRole("textbox", { name: "Description" })).toHaveCount(0);

  await say(page, "The delivery date is wrong on the cart page.");
  await expect(steps(page)).toContainText("Wrote a description for SHOP-14: it's open at the field");
  // The scripted model hands over what I said, without its full stop.
  await expect(details(page).getByRole("textbox", { name: "Description" })).toHaveValue("The delivery date is wrong on the cart page");
  // In the editor, as its own wording is: saving it there is what drafts it.
  expect(await waiting(request)).toEqual(before);
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect.poll(async () => (await waiting(request)).map((draft) => draft.op.fields.description).filter(Boolean)).toEqual(["The delivery date is wrong on the cart page"]);
});

test("with enough to go on, a field that may ask first writes as it did", async ({ page, request }) => {
  await give(request, "title", { mayAsk: true });
  await openItem(page, "jira:SHOP-14");
  const title = field(page, "title");
  await title.hover();
  await title.getByRole("button", { name: "Write the title from the description" }).click();
  await expect(title.getByRole("textbox", { name: "Title" })).toHaveValue("## Notes");
  await expect(agentPanel(page).locator('[data-field-question="title"]')).toHaveCount(0);
});

test("in the New item dialog a field I write asks under the field, by the dialog's own agents' memories, and writes from my answer", async ({ page, request }) => {
  // The item's Title and Description may ask: that's for their buttons at an item, not for the dialog's own two.
  await give(request, "title", { mayAsk: true });
  await give(request, "description", { mayAsk: true });
  await page.goto("/views/list");
  const dialog = await openNewItem(page);
  // By their whole names: the answer under a field is named after the field too.
  const description = dialog.getByRole("textbox", { name: "Description", exact: true });
  const title = dialog.getByRole("textbox", { name: "Title", exact: true });
  const asked = dialog.locator('[data-written-question="description"]');
  await description.fill("teh checkout breaks somewhere");
  await dialog.getByRole("button", { name: "Write the description with the agent" }).click();
  await expect(description).toHaveValue("## What to do\n\nThe checkout breaks somewhere.");
  await expect(asked).toHaveCount(0);
  await dialog.getByRole("button", { name: "put mine back" }).click();
  await expect(description).toHaveValue("teh checkout breaks somewhere");

  // With May ask first on New item's Description and Title.
  await give(request, "newTitle", { mayAsk: true });
  await give(request, "newDescription", { mayAsk: true });

  // The description's agent: its question under the field, my answer, and then its description.
  await dialog.getByRole("button", { name: "Write the description with the agent" }).click();
  await expect(asked).toContainText("It asks: Where does it happen?");
  await expect(description).toHaveValue("teh checkout breaks somewhere");
  await asked.getByRole("textbox", { name: "Your answer to Description's agent" }).fill("on the cart page");
  const answered = page.waitForRequest((one) => one.url().endsWith("/agent/chat/new-description"));
  await asked.getByRole("button", { name: "Answer", exact: true }).click();
  expect((await answered).postDataJSON()).toEqual({ title: "", notes: "teh checkout breaks somewhere", asked: [{ question: "Where does it happen?", answer: "on the cart page" }] });
  await expect(description).toHaveValue("## What to do\n\nThe checkout breaks on the cart page.");
  await expect(asked).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "put mine back" })).toBeVisible();

  // The title's agent, the same way; Enter in the answer answers, and doesn't save the dialog.
  await description.fill("teh checkout breaks somewhere");
  await dialog.getByRole("button", { name: "Write the title from the description" }).click();
  const titleAsked = dialog.locator('[data-written-question="title"]');
  await expect(titleAsked).toContainText("It asks: Where does it happen?");
  await titleAsked.getByRole("textbox", { name: "Your answer to Title's agent" }).fill("in Safari");
  await titleAsked.getByRole("textbox", { name: "Your answer to Title's agent" }).press("Enter");
  await expect(title).toHaveValue("teh checkout breaks in Safari");
  await expect(dialog).toBeVisible();
  expect(await waiting(request)).toEqual([]);

  // Close drops a question without an answer.
  await title.fill("");
  await dialog.getByRole("button", { name: "Write the title from the description" }).click();
  await expect(titleAsked).toBeVisible();
  await titleAsked.getByRole("button", { name: "Close" }).click();
  await expect(titleAsked).toHaveCount(0);
  await expect(title).toHaveValue("");
});
