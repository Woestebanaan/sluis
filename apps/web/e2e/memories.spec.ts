/**
 * Settings › Memories (PLAN.md M30): what each field's agent does and keeps in mind, as a table
 * with a row for every field that has a memory. A row opens its form: the task, what it keeps
 * in mind, and Reset. Off, the field loses its agent's button and its memory waits; the setting
 * "Field agents" under AI takes every field's button away. What a memory holds reaches the
 * model at the next press of the field's button: the e2e agent's model is scripted, and the
 * api's routes show what was saved.
 *
 * And `remember`: the agent in the sidebar proposes a change to a memory ("Remember for title:
 * …" in the scripted model), which shows whole in the conversation and on Memories, and is
 * saved at my click or not at all. With "Ask before saving a memory" off it's saved at once,
 * and wants looking at until I say I saw it.
 *
 * And a conversation about a memory: the + at a field without one, the balloon at a field with
 * one and Talk about it in a memory's form each start a conversation of its own in the agent's
 * sidebar, which opens with the page's words on what the memory holds. What I say there goes
 * to the agent with a note on that memory (the scripted model goes by it), and the opening
 * words never do.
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
/** The details beside the list, and one of their fields by the name a draft sets it with. */
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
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
  // Nor has a field in the details the button that starts a conversation about its memory.
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  await expect(field(page, "priority").getByText("Priority", { exact: true })).toBeVisible();
  await expect(details(page).getByRole("button", { name: /^(Give .+ an agent|Talk about .+'s agent)$/ })).toHaveCount(0);

  // The note's link goes to the setting, and on again the button is back.
  await page.goto("/settings?section=memories");
  await memories(page).getByRole("link", { name: "Turn it on under AI" }).click();
  await expect(page).toHaveURL(/section=ai/);
  await page.getByRole("region", { name: "Field agents", exact: true }).getByRole("switch", { name: "Field agents", exact: true }).click();
  await page.goto("/views/list");
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the title from the description" })).toBeVisible();
});

// ---------------------------------------------------------------------------
// remember: the agent in the sidebar proposes, and my click saves
// ---------------------------------------------------------------------------

const agentPanel = (page: Page) => page.getByRole("complementary", { name: "Agent" });
async function ask(page: Page, question: string) {
  const panel = agentPanel(page);
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  await box.fill(question);
  await box.press("Enter");
  return panel;
}
/** A change to a memory, shown whole: in the conversation or on Memories. */
const change = (within: ReturnType<typeof agentPanel>, title: string) => within.getByRole("region", { name: title, exact: true });
const settingsMenu = (page: Page) => page.getByRole("navigation", { name: "Settings" });

test("the agent proposes something to keep in mind: it shows whole in the conversation, and is saved at my click", async ({ page, request }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Remember for title: Titles are in Dutch.");
  await expect(panel.getByText("I proposed it. It waits for your click on Save.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Proposed a change to Title's memory");

  const card = change(panel, "Keep in mind for Title");
  await expect(card).toContainText("New");
  await expect(card).toContainText("Titles are in Dutch.");
  await expect(card).toContainText("The agent's reason: Asked for in the chat.");
  await expect(card).toContainText("Nothing changes until you save it.");
  // Nothing is kept in mind until I say so.
  expect((await memoryOf(request, "title")).entries).toEqual([]);

  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  await expect(card.getByRole("button")).toHaveCount(0);
  expect(await memoryOf(request, "title")).toMatchObject({ entries: [{ text: "Titles are in Dutch.", by: "agent" }], changedBy: "agent" });

  // On Memories it's the title's, written by the agent.
  await panel.getByRole("link", { name: "Memories" }).click();
  await expect(page).toHaveURL(/section=memories/);
  await expect(rows(page, "Title")).toContainText("1 thing");
  await expect(rows(page, "Title")).toContainText("the agent, today");
  await expect(memories(page).getByRole("region", { name: "From the agent" })).toHaveCount(0);
  await open(page, "Title");
  await expect(form(page, "Title").getByRole("listitem").filter({ hasText: "Titles are in Dutch." })).toContainText("the agent, today");
});

test("what the agent proposed waits on Memories too, with a mark in the menu, and Don't save leaves the memory as it is", async ({ page, request }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Remember for title: Titles are in Dutch.");
  await expect(change(panel, "Keep in mind for Title")).toBeVisible();
  await ask(page, "Remember for description: End with open questions.");
  await expect(change(panel, "Keep in mind for Description")).toBeVisible();

  // Not the title's.
  await change(panel, "Keep in mind for Title").getByRole("button", { name: "Don't save" }).click();
  await expect(change(panel, "Keep in mind for Title").getByRole("status")).toHaveText("Not saved");
  expect((await memoryOf(request, "title")).entries).toEqual([]);

  // The other one waits: the menu says so from any section.
  await page.goto("/settings");
  const link = settingsMenu(page).getByRole("link", { name: /^Memories/ });
  await expect(link).toHaveAccessibleDescription('One change from the agent wants looking at: Keep in mind for Description: "End with open questions."');
  await expect(link).toContainText("1");
  await link.click();

  const waiting = memories(page).getByRole("region", { name: "From the agent" });
  await expect(waiting.getByRole("heading", { name: "The agent proposed a change" })).toBeVisible();
  await expect(waiting.getByRole("region")).toHaveCount(1);
  await change(waiting, "Keep in mind for Description").getByRole("button", { name: "Save", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  await expect(rows(page, "Description")).toContainText("1 thing");
  await expect(settingsMenu(page).getByRole("link", { name: /^Memories/ })).toHaveAccessibleDescription("");
  expect((await memoryOf(request, "description")).entries).toMatchObject([{ text: "End with open questions.", by: "agent" }]);

  // The conversation shows what became of it.
  await expect(change(agentPanel(page), "Keep in mind for Description").getByRole("status")).toHaveText("Saved");
});

test("a change that no longer fits says so at my click, and nothing else is taken out in its place", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await open(page, "Title");
  const add = form(page, "Title").getByRole("textbox", { name: "Something for Title's agent to keep in mind" });
  for (const text of ["Titles are in Dutch.", "No abbreviations."]) {
    await add.fill(text);
    await add.press("Enter");
    await expect(form(page, "Title").getByRole("listitem").filter({ hasText: text })).toBeVisible();
  }

  const panel = await ask(page, "Forget number 1 of title");
  const card = change(panel, "No longer keep in mind for Title");
  await expect(card).toContainText("It has now");
  await expect(card).toContainText("Titles are in Dutch.");

  // I take it out myself first: number 1 is another sentence now.
  await form(page, "Title").getByRole("button", { name: "Remove: Titles are in Dutch." }).click();
  await expect(form(page, "Title").getByRole("listitem")).toHaveCount(1);
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("alert")).toHaveText("What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again.");
  expect((await memoryOf(request, "title")).entries.map((entry) => entry.text)).toEqual(["No abbreviations."]);
  await card.getByRole("button", { name: "Don't save" }).click();
  await expect(card.getByRole("status")).toHaveText("Not saved");
});

test("with asking switched off under AI, the agent's change is saved at once and wants looking at until I've seen it", async ({ page, request }) => {
  await page.goto("/settings?section=ai");
  const asks = page.getByRole("region", { name: "Field agents", exact: true }).getByRole("switch", { name: "Ask before saving a memory", exact: true });
  await expect(asks).toBeChecked();
  await asks.click();
  await expect(page.getByRole("main").locator('[data-setting="ai.memories.askBeforeSaving"]').getByRole("status")).toHaveText("Saved.");

  const panel = await ask(page, "Remember for title: Titles are in Dutch.");
  await expect(panel.getByText("Saved, as you switched asking off.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Changed Title's memory");
  await expect(change(panel, "Keep in mind for Title").getByRole("status")).toHaveText("Saved without asking: you switched asking off");
  await expect(change(panel, "Keep in mind for Title").getByRole("button")).toHaveCount(0);
  expect((await memoryOf(request, "title")).entries).toMatchObject([{ text: "Titles are in Dutch.", by: "agent" }]);

  // It wants looking at: the mark, and the list on Memories with the way back to asking.
  const link = settingsMenu(page).getByRole("link", { name: /^Memories/ });
  await expect(link).toHaveAccessibleDescription(/^One change from the agent wants looking at/);
  await link.click();
  const fromAgent = memories(page).getByRole("region", { name: "From the agent" });
  await expect(fromAgent.getByRole("heading", { name: "The agent changed a memory without asking" })).toBeVisible();
  await expect(fromAgent.getByRole("link", { name: "Have the agent ask first, under AI" })).toBeVisible();
  await fromAgent.getByRole("button", { name: "Seen" }).click();
  await expect(fromAgent).toHaveCount(0);
  await expect(settingsMenu(page).getByRole("link", { name: /^Memories/ })).toHaveAccessibleDescription("");
  // The memory keeps what it changed.
  await expect(rows(page, "Title")).toContainText("1 thing");
});

// ---------------------------------------------------------------------------
// A conversation about a memory: the +, the balloon, and Talk about it
// ---------------------------------------------------------------------------

/** The line under the sidebar's header that says whose agent the conversation is about, and the words it opens with. */
const talkLine = (page: Page, name: string) => agentPanel(page).locator(`[data-memory-talk="${name}"]`);
const opening = (page: Page, name: string) => agentPanel(page).locator(`[data-memory-opening="${name}"]`);

test("a field without a memory has a +: its conversation opens with the task proposed for it, and one click defines the memory", async ({ page, request }) => {
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  const priority = field(page, "priority");
  await priority.hover();
  await priority.getByRole("button", { name: "Give Priority an agent" }).click();

  // The agent's sidebar opens with a conversation of its own, and the cursor where I answer.
  const panel = agentPanel(page);
  await expect(talkLine(page, "priority")).toContainText("Priority's agent");
  await expect(opening(page, "priority")).toContainText("Priority has no agent yet. This is the task proposed for it:");
  const card = change(panel, "Give Priority an agent");
  await expect(card).toContainText("Say how urgent the item is, from what the description says is at stake.");
  await expect(card).toContainText("Nothing is there until you save it.");
  await expect(panel.getByRole("textbox", { name: "Message the agent" })).toBeFocused();
  expect(await memoryOf(request, "priority")).toBeNull();

  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Priority has an agent now");
  await expect(card.getByRole("button")).toHaveCount(0);
  expect(await memoryOf(request, "priority")).toMatchObject({ task: "Say how urgent the item is, from what the description says is at stake.", on: true, entries: [], changedBy: "me" });

  // The field has the balloon now, in the +'s place.
  await priority.hover();
  await expect(priority.getByRole("button", { name: "Talk about Priority's agent" })).toBeVisible();
  await expect(priority.getByRole("button", { name: "Give Priority an agent" })).toHaveCount(0);

  // What I say next goes to the agent with what the memory holds now. The page's opening words don't go.
  await ask(page, "What is this about?");
  await expect(panel).toContainText(
    `About this: [About Priority's agent (field priority): it is switched on. Its task starts: "Say how urgent the item is, from what the description says is at stake." It keeps nothing in mind yet.] I was sent: system, user.`,
  );
  await ask(page, "Outages come first.");
  const rule = change(panel, "Keep in mind for Priority");
  await expect(rule).toContainText("Outages come first.");
  await rule.getByRole("button", { name: "Save", exact: true }).click();
  await expect(rule.getByRole("status")).toHaveText("Saved");

  // On Memories it has its row.
  await talkLine(page, "priority").getByRole("link", { name: "Memories" }).click();
  await expect(page).toHaveURL(/section=memories/);
  await expect(rows(page, "Priority")).toContainText("Say how urgent the item is");
  await expect(rows(page, "Priority")).toContainText("1 thing");
});

test("in the +'s conversation, what I say its agent should do is proposed as its task", async ({ page, request }) => {
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  const points = field(page, "points");
  await points.hover();
  await points.getByRole("button", { name: "Give Points an agent" }).click();
  await expect(opening(page, "points")).toContainText("Points has no agent yet.");

  const panel = await ask(page, "Estimate from the three items most like it.");
  await expect(panel.getByText("I proposed it. It waits for your click on Save.")).toBeVisible();
  const card = change(panel, "A new task for Points's agent");
  await expect(card).toContainText("Estimate from the three items most like it.");
  // The page's own card for the proposed task waits beside it until either is saved.
  await expect(change(panel, "Give Points an agent").getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(await memoryOf(request, "points")).toBeNull();

  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect(await memoryOf(request, "points")).toMatchObject({ task: "Estimate from the three items most like it.", changedBy: "agent" });
  // Nothing is left to save at the opening: saving its task now would replace mine.
  await expect(change(panel, "Give Points an agent").getByRole("status")).toHaveText("Points has an agent now");
  await expect(change(panel, "Give Points an agent").getByRole("button")).toHaveCount(0);
});

test("a field with a memory has the balloon: its conversation opens with the task and what it keeps in mind, and my words become a change to save", async ({ page, request }) => {
  expect((await request.patch(`${API}/api/memories/title`, { data: { entries: [{ text: "Titles are in Dutch." }, { text: "No ids in a title." }] } })).ok()).toBe(true);
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  const title = field(page, "title");
  await title.hover();
  await title.getByRole("button", { name: "Talk about Title's agent" }).click();

  const panel = agentPanel(page);
  await expect(talkLine(page, "title")).toContainText("Title's agent");
  const words = opening(page, "title");
  await expect(words).toContainText("Title's agent is on. Its task:");
  await expect(words).toContainText("You write titles for work items in Jira and Azure DevOps.");
  await expect(words.getByRole("list", { name: "What Title's agent keeps in mind" }).getByRole("listitem")).toHaveText(["Titles are in Dutch.", "No ids in a title."]);
  await expect(words).toContainText("What should change?");
  // A long task shows by its first lines.
  await words.getByRole("button", { name: "Show all" }).click();
  await expect(words.getByRole("button", { name: "Show less" })).toHaveAttribute("aria-expanded", "true");

  // In my own words: the agent takes the number from what it was told the memory holds.
  await ask(page, "drop the second one");
  await expect(panel.getByText("I proposed it. It waits for your click on Save.")).toBeVisible();
  const card = change(panel, "No longer keep in mind for Title");
  await expect(card).toContainText("No ids in a title.");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect((await memoryOf(request, "title")).entries.map((entry) => entry.text)).toEqual(["Titles are in Dutch."]);

  // The next question says what it holds now; the one before keeps what it was asked with.
  await ask(page, "What is this about?");
  await expect(panel).toContainText(`It keeps in mind: 1. "Titles are in Dutch."] I was sent: system, user, assistant, tool, assistant, user.`);

  // It's kept as a conversation of its own: named after whose agent it's about, and opened again it has its line and its first words, as they were.
  await panel.getByRole("button", { name: "New conversation" }).click();
  await expect(talkLine(page, "title")).toHaveCount(0);
  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  await page.getByRole("menuitem", { name: /^Title's agent: drop the second one/ }).click();
  await expect(talkLine(page, "title")).toContainText("Title's agent");
  await expect(opening(page, "title").getByRole("listitem")).toHaveText(["Titles are in Dutch.", "No ids in a title."]);
  await expect(change(panel, "No longer keep in mind for Title").getByRole("status")).toHaveText("Saved");
});

test("Talk about it, in a memory's form, starts that conversation from the Memories page", async ({ page, request }) => {
  await page.goto("/settings?section=memories");
  await open(page, "Description");
  await form(page, "Description").getByRole("button", { name: "Talk about it" }).click();

  const panel = agentPanel(page);
  await expect(talkLine(page, "description")).toContainText("Description's agent");
  await expect(opening(page, "description")).toContainText("Description's agent is on. Its task:");
  await expect(opening(page, "description")).toContainText("It keeps nothing in mind yet.");

  await ask(page, "switch it off for now");
  const card = change(panel, "Switch Description's agent off");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect(await memoryOf(request, "description")).toMatchObject({ on: false, changedBy: "agent" });
  // The page beside it follows: its switch is off, and a conversation started now says so.
  await expect(rows(page, "Description").getByRole("switch", { name: "Description's agent" })).not.toBeChecked();
  await form(page, "Description").getByRole("button", { name: "Talk about it" }).click();
  await expect(opening(page, "description")).toContainText("Description's agent is switched off, so the field has no button for it.");
});

test("the description has the balloon right of its agent's button, and keeps it while that agent is switched off", async ({ page, request }) => {
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  const description = field(page, "description");
  await description.hover();
  await expect(description.getByRole("button", { name: "Improve the description with the agent" })).toBeVisible();
  await expect(description.getByRole("button", { name: "Talk about Description's agent" })).toBeVisible();

  // With nothing written there's nothing to improve, and the balloon stands alone.
  await description.getByRole("button", { name: "Edit the description" }).click();
  await details(page).getByRole("textbox", { name: "Description" }).fill("");
  await details(page).getByRole("button", { name: "Save draft" }).click();
  await expect(description.getByRole("button", { name: "No description. Click to add one." })).toBeVisible();
  await description.hover();
  await expect(description.getByRole("button", { name: "Talk about Description's agent" })).toBeVisible();
  await expect(description.getByRole("button", { name: "Improve the description with the agent" })).toHaveCount(0);
  await details(page).getByRole("button", { name: "Keep what Jira has for description" }).click();
  await expect(description.getByRole("button", { name: "Edit the description" })).toBeAttached();

  // Switched off, the agent's button goes and the balloon stays: its conversation is where it's switched on again.
  expect((await request.patch(`${API}/api/memories/description`, { data: { on: false } })).ok()).toBe(true);
  await expect(description.getByRole("button", { name: "Improve the description with the agent" })).toHaveCount(0);
  await description.hover();
  await description.getByRole("button", { name: "Talk about Description's agent" }).click();
  await expect(opening(page, "description")).toContainText("Description's agent is switched off");
});
