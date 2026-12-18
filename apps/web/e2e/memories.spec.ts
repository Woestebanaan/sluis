/**
 * The Memories page (PLAN.md M30, M35), from the menu on the left: a menu of the memories and the
 * one picked beside it. First the general knowledge, what the agent in the sidebar knows, then
 * under "Field agents" each field that has an agent, one entry for the field, and Add a field
 * agent, which finds the others by their name. A field's page has a section for each place its
 * button is: the Details side panel, and the New item dialog for the title, the description and
 * the parent, each that place's own agent (newTitle, newDescription, newParent). A section has its
 * sentences, each changed in place, the memories it follows with their rules, and its task, On,
 * Reset or Remove. Off, a field loses its agent's button and
 * its memory waits. The four that sluis comes with start with sluis's rules in what they keep
 * in mind, said as sluis's: removed as mine are, and back with Reset. The general knowledge has no switch of its own: the settings under AI,
 * Memories, do that. "General knowledge" there has the agent read none of it, which its side
 * says with a link back; "Field agents" there takes every field's button away. The memory picked
 * is in the address (`?memory=title`), so the Memories link in a conversation about a memory,
 * and under the agent's step that proposed a change, opens that memory. What a memory holds
 * reaches the model at the next press or question: the e2e agent's model is scripted, and the
 * api's routes show what was saved.
 *
 * And `remember`: the agent in the sidebar proposes a change to a memory ("Remember for title:
 * …" and "Know from now on: …" in the scripted model), which shows whole in the conversation
 * and on its memory's side, and is saved at my click or not at all. With "Ask before saving a
 * memory" off it's saved at once, and wants looking at until I say I saw it.
 *
 * And a conversation about a memory: the + at a field without one, the balloon at a field with
 * one and Talk about it on a memory's side each start a conversation of its own in the agent's
 * sidebar, which opens with the page's words on what the memory holds. What I say there goes
 * to the agent with a note on that memory (the scripted model goes by it), and the opening
 * words never do.
 *
 * And the file: the memories are memories.jsonc in the data folder, which the e2e api keeps in
 * a folder of its own. What the page saves is in its text, what an editor writes there shows on
 * the page, a mistake in it is said with its line, and Open memories.jsonc, in Settings under
 * AI, Memories, and in the command menu, hands it to the editor (which the e2e api only notes).
 */
import { FIELD_AGENTS } from "@planner/core";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const KNOWN = "General knowledge";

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
/** The page's own menu: a button for each memory. Its name also says how many of the agent's changes wait there. */
const pageMenu = (page: Page) => memories(page).getByRole("navigation", { name: "Memories", exact: true });
/** The field an agent writes, by the agent's label: New item title writes the Title. */
const writes = (label: string) => label.replace(/^New item (\w)/, (_, first: string) => first.toUpperCase());
/** A menu entry: the general knowledge, or a field, whichever of its places' agents is meant. */
const entry = (page: Page, label: string) => pageMenu(page).getByRole("button", { name: new RegExp(`^${writes(label)}(: \\d+ from the agent)?$`) });
/** The memory picked in the menu, beside it: the general knowledge, or a field's page. */
const side = (page: Page, name: string) => memories(page).getByRole("region", { name, exact: true });
const known = (page: Page) => side(page, KNOWN);
/** A field's page, and on it the section of the place its button is in: its agent there, or what it has in place of one. */
const fieldPage = (page: Page, field: string) => side(page, field);
const placeSide = (page: Page, field: string, place: "Details side panel" | "New item dialog") => fieldPage(page, field).getByRole("region", { name: place, exact: true });
/** A field's agent by its label: "Title" is the Details side panel's, "New item title" the New item dialog's, both on Title's page. */
const agentSide = (page: Page, label: string) => (label.startsWith("New item ") ? placeSide(page, writes(label), "New item dialog") : placeSide(page, label, "Details side panel"));
const noAgent = agentSide;
/** Picks a field in the menu, by an agent's label, and gives that agent's section on its page. */
async function pick(page: Page, label: string) {
  await entry(page, label).click();
  await expect(entry(page, label)).toHaveAttribute("aria-current", "true");
  return agentSide(page, label);
}
/** New item is in the command menu, from the search field in the top bar. */
const commandMenu = (page: Page) => page.getByRole("dialog", { name: "Search or run a command" });
const openCommandMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await expect(commandMenu(page)).toBeVisible();
  return commandMenu(page);
};
const openNewItem = async (page: Page) => {
  await (await openCommandMenu(page)).getByRole("option", { name: "New item" }).click();
  return page.getByRole("dialog", { name: "New item" });
};
/** The details beside the list, and one of their fields by the name a draft sets it with. */
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
type Kept = { text: string; by: string; at: string | null }[];
const memoryOf = async (request: APIRequestContext, field: string) =>
  ((await (await request.get(`${API}/api/memories/${field}`)).json()) as { memory: { task: string; ownTask: boolean; on: boolean; entries: Kept; asCame: boolean } }).memory;
const knowledgeOf = async (request: APIRequestContext) => (await (await request.get(`${API}/api/memories/knowledge`)).json()) as { entries: Kept };
/** What sluis comes with in a memory's Keeps in mind: a start, for me to change. Read from core, so a rule's new wording needs no change here. */
const RULES = {
  title: FIELD_AGENTS.title.rules,
  description: FIELD_AGENTS.description.rules,
  newTitle: FIELD_AGENTS.newTitle.rules,
  newDescription: FIELD_AGENTS.newDescription.rules,
};
type WithRules = keyof typeof RULES;
const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** sluis's rules as a memory's list shows them: each said as sluis's, with no day. */
const sluisRows = (field: WithRules) => RULES[field].map((text) => new RegExp(`^${literally(text)}\\s*sluis$`));
/** And as the api has them. */
const sluisEntries = (field: WithRules) => RULES[field].map((text) => ({ text, by: "sluis", at: null }));
/** What a field's side keeps in mind: its own list, without the rules of the memories it follows. */
const keeps = (side: Locator) => side.getByRole("list", { name: "Keeps in mind", exact: true }).getByRole("listitem");
/** The memories a field's agent follows, as GET /api/memories says it. */
const followsOf = async (request: APIRequestContext, field: string) =>
  ((await (await request.get(`${API}/api/memories`)).json()) as { fields: { field: string; memory: { follows: string[] } | null }[] }).fields.find((one) => one.field === field)?.memory?.follows;
/** Whether the agent reads the general knowledge: the setting's value, as GET /api/memories says it. */
const knowledgeOn = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/memories`)).json()) as { knowledgeOn: boolean }).knowledgeOn;
/** The general knowledge, set as I would on the page. */
const know = async (request: APIRequestContext, ...texts: string[]) =>
  expect((await request.patch(`${API}/api/memories/knowledge`, { data: { entries: texts.map((text) => ({ text })) } })).ok()).toBe(true);
/** A setting changed as the Settings page changes it. */
const setSetting = async (request: APIRequestContext, id: string, value: unknown) => expect((await request.patch(`${API}/api/settings`, { data: { set: { [id]: value } } })).ok()).toBe(true);
/** A part of Settings' AI section: "Memories" holds the memories' settings and memories.jsonc. */
const settingsPart = (page: Page, name: string) => page.getByRole("region", { name: "AI", exact: true }).getByRole("region", { name, exact: true });
const settingRow = (page: Page, id: string) => page.getByRole("main").locator(`[data-setting="${id}"]`);

/** memories.jsonc as it is on disk (null: there's none), and written the way an editor outside the app would. */
const fileText = async (request: APIRequestContext) => ((await (await request.get(`${API}/__test/memories-file`)).json()) as { text: string | null }).text;
const writeFile = async (request: APIRequestContext, text: string) => expect((await request.post(`${API}/__test/memories-file`, { data: { text } })).ok()).toBe(true);
/** The files the app asked to have opened in an editor. */
const openedFiles = async (request: APIRequestContext) => ((await (await request.get(`${API}/__test/opened-files`)).json()) as { files: string[] }).files;
/** Opens a page and waits until it hears the api's events, so a change of the file made right after reaches it. */
async function openListening(page: Page, path: string) {
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  await page.goto(path);
  await listening;
}

// ---------------------------------------------------------------------------
// The page: its menu, and a field's memory
// ---------------------------------------------------------------------------

test("lists the general knowledge first, then the fields with an agent, and finds those that have none by their name", async ({ page }) => {
  await page.goto("/memories");
  // The general knowledge is picked to start with, and empty.
  await expect(entry(page, KNOWN)).toHaveAttribute("aria-current", "true");
  await expect(known(page)).toContainText("The agent in the sidebar reads this with every question, and proposes what to add as you talk.");
  await expect(known(page)).toContainText("Nothing yet. Tell the agent how you and your team work, or add a sentence here.");
  await expect(known(page)).toContainText("0 of 3,000 characters");
  // It has no switch of its own: whether the agent reads it is a setting, which is on, so nothing says it's off.
  await expect(known(page).getByRole("switch")).toHaveCount(0);
  await expect(known(page).getByRole("status")).toHaveCount(0);
  // Nor has the page a button for the file: that's in Settings, and in the command menu.
  await expect(memories(page).getByRole("button", { name: "Open memories.jsonc" })).toHaveCount(0);

  // The title and the description have their agents as sluis comes, one entry for each field, with what the Details side panel's keeps in mind
  // counted at its end; the other ten have none, and are found by their name in Add a field agent.
  await expect(pageMenu(page).getByRole("listitem")).toHaveText([KNOWN, "Field agents", /^Title\s*2$/, /^Description\s*2$/, "Add a field agent"]);
  await pageMenu(page).getByRole("button", { name: "Add a field agent" }).click();
  const add = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Find a field by its name") });
  await expect(add.getByRole("option")).toHaveText([/^Type/, /^Status/, /^Assignee/, /^Priority/, /^Sprint/, /^Labels/, /^Points/, /^Parent/, /^Start date/, /^End date/]);
  await add.getByPlaceholder("Find a field by its name").fill("prio");
  await expect(add.getByRole("option")).toHaveText([/^Priority\s*chooses one$/]);
  await page.keyboard.press("Escape");
  await expect(add).toHaveCount(0);

  for (const [name, field, task, example] of [
    ["Title", "title", "You write titles for work items in Jira and Azure DevOps.", "Such as: Name the component first."],
    ["Description", "description", "You edit the descriptions of work items in Jira and Azure DevOps.", "Such as: Name the screen it happens on."],
  ] as const) {
    const its = await pick(page, name);
    await expect(keeps(its)).toHaveText(sluisRows(field));
    // The field that adds a rule has an example by the field the agent writes.
    await expect(its.getByRole("textbox", { name: `Something for ${name}'s agent to keep in mind` })).toHaveAttribute("placeholder", example);
    await expect(its).toContainText("Writes the field's text at its button, for you to keep or drop.");
    await expect(its.getByRole("textbox", { name: "Its task" })).toHaveValue(new RegExp(`^${task}`));
    await expect(its).toContainText("as sluis came with it");
    await expect(its.getByRole("switch", { name: "On" })).toBeChecked();
    await expect(its.getByRole("button", { name: "Reset" })).toBeDisabled();
  }

  // A field without an agent shows the task proposed for it, to add, and stands in the menu while it's open.
  await pageMenu(page).getByRole("button", { name: "Add a field agent" }).click();
  await add.getByRole("option", { name: /^Priority/ }).click();
  await expect(entry(page, "Priority")).toHaveAttribute("aria-current", "true");
  await expect(fieldPage(page, "Priority")).toContainText("Its button is in the Details side panel.");
  await expect(fieldPage(page, "Priority").getByRole("region")).toHaveCount(1);
  await expect(noAgent(page, "Priority")).toContainText("None yet. Suggests one at its button, from the item and others like it. Once it has a task, Priority gets its button in an item's details.");
  await expect(noAgent(page, "Priority").getByRole("textbox", { name: "Its task, as proposed" })).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(noAgent(page, "Priority").getByRole("button", { name: "Add its agent" })).toBeEnabled();

  // The memory picked is in the address: opened there, and Back goes to the one before.
  await expect(page).toHaveURL(/\/memories\?memory=priority$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/memories\?memory=description$/);
  await expect(agentSide(page, "Description")).toBeVisible();
  await page.goto("/memories?memory=points");
  await expect(entry(page, "Points")).toHaveAttribute("aria-current", "true");
  await expect(noAgent(page, "Points")).toBeVisible();
  await expect(pageMenu(page).getByRole("button", { name: /^Points/ })).toHaveCount(1);
  await page.goto("/memories?memory=knowledge");
  await expect(known(page)).toBeVisible();
  await expect(pageMenu(page).getByRole("button", { name: /^Points/ })).toHaveCount(0);

  // The title's and the description's pages have a section for the New item dialog too, below the Details side panel's: each its own agent,
  // with a task and words of its own. Their names in the address open their field's page.
  for (const [name, about, task, url, example] of [
    ["New item title", "Writes the title from the description.", "You write titles for work items in Jira and Azure DevOps.", "newTitle", "Such as: Name the component first."],
    ["New item description", "Writes a first description from the title and your notes.", "You write the description of a new work item in Jira and Azure DevOps.", "newDescription", "Such as: Name the screen it happens on."],
  ] as const) {
    await page.goto(`/memories?memory=${url}`);
    await expect(entry(page, name)).toHaveAttribute("aria-current", "true");
    await expect(fieldPage(page, writes(name)).getByRole("region")).toHaveText([/^Details side panel/, /^New item dialog/]);
    await expect(fieldPage(page, writes(name))).toContainText("Its button is in the Details side panel and the New item dialog, each with an agent of its own.");
    const its = agentSide(page, name);
    await expect(its).toBeInViewport();
    await expect(its).toContainText(about);
    await expect(keeps(its)).toHaveText(sluisRows(url));
    await expect(its.getByRole("textbox", { name: `Something for ${name}'s agent to keep in mind` })).toHaveAttribute("placeholder", example);
    await expect(its.getByRole("textbox", { name: "Its task" })).toHaveValue(new RegExp(`^${task}`));
    await expect(its).toContainText("as sluis came with it");
    await expect(its.getByRole("switch", { name: "On" })).toBeChecked();
    await expect(its.getByRole("switch", { name: "May ask first" })).not.toBeChecked();
    await expect(its.getByRole("button", { name: "Reset" })).toBeDisabled();
  }
});

test("something to keep in mind is added, changed in place and removed, and says who wrote it", async ({ page, request }) => {
  await page.goto("/memories");
  const title = await pick(page, "Title");
  await expect(title.getByRole("textbox", { name: "Its task" })).toHaveValue(/^You write titles for work items/);
  await expect(title).toContainText(/\d+ of 2,000 characters · as sluis came with it/);
  // sluis's two rules are there to start with.
  const sluisChars = RULES.title.join("").length;
  await expect(title).toContainText(`${sluisChars} of 1,000 characters`);
  await expect(keeps(title)).toHaveText(sluisRows("title"));

  const add = title.getByRole("textbox", { name: "Something for Title's agent to keep in mind" });
  await expect(title.getByRole("button", { name: "Add" })).toBeDisabled();
  await add.fill("Titles are in Dutch.");
  await add.press("Enter");
  await expect(keeps(title)).toHaveText([...sluisRows("title"), /Titles are in Dutch\.\s*me, today/]);
  await expect(add).toHaveValue("");
  // The list is written whole into memories.jsonc, sluis's rules as sluis's.
  expect(await fileText(request)).toMatch(new RegExp(`"text":\\s*"${literally(RULES.title[0]!)}",\\s*"by":\\s*"sluis"`));
  await add.fill("A bug's title starts with its component.");
  await title.getByRole("button", { name: "Add" }).click();
  await expect(keeps(title)).toHaveCount(4);
  await expect(title).toContainText(`${sluisChars + 60} of 1,000 characters`);
  // The menu says how much it keeps in mind.
  await expect(entry(page, "Title")).toHaveText(/^Title\s*4$/);
  expect((await memoryOf(request, "title")).entries).toMatchObject([
    ...sluisEntries("title"),
    { text: "Titles are in Dutch.", by: "me" },
    { text: "A bug's title starts with its component.", by: "me" },
  ]);

  // The same thing twice isn't kept, and the api's words say why.
  await add.fill("titles are in dutch.");
  await add.press("Enter");
  await expect(title.getByRole("alert")).toContainText("is there twice");
  await add.fill("");
  await expect(title.getByRole("alert")).toHaveCount(0);

  // Changed where it stands: Esc leaves it, the check keeps it.
  await title.getByRole("button", { name: "Change: Titles are in Dutch." }).click();
  const changing = title.getByRole("textbox", { name: "Change: Titles are in Dutch." });
  await expect(changing).toBeFocused();
  await changing.fill("Titles are in German.");
  await changing.press("Escape");
  await expect(keeps(title).nth(2)).toContainText("Titles are in Dutch.");
  await title.getByRole("button", { name: "Change: Titles are in Dutch." }).click();
  await changing.fill("Titles are in English.");
  await title.getByRole("button", { name: "Keep the change" }).click();
  await expect(keeps(title)).toHaveText([...sluisRows("title"), /Titles are in English\.\s*me, today/, /A bug's title starts with its component\./]);
  expect((await memoryOf(request, "title")).entries.map((one) => one.text)).toEqual([...RULES.title, "Titles are in English.", "A bug's title starts with its component."]);

  await title.getByRole("button", { name: "Remove: Titles are in English." }).click();
  await expect(keeps(title)).toHaveText([...sluisRows("title"), /A bug's title starts with its component\./]);
  await expect(entry(page, "Title")).toHaveText(/^Title\s*3$/);
  // The description's memory is its own.
  expect((await memoryOf(request, "description")).entries).toMatchObject(sluisEntries("description"));
});

test("the task is changed and saved, put back to the one sluis came with, and the whole memory reset", async ({ page, request }) => {
  await page.goto("/memories");
  const description = await pick(page, "Description");
  const task = description.getByRole("textbox", { name: "Its task" });
  // Nothing to save until it's changed.
  await expect(description.getByRole("button", { name: "Save task" })).toHaveCount(0);
  await expect(description.getByRole("button", { name: "Reset" })).toBeDisabled();

  await task.fill("Translate the description to Dutch. Answer with the description only.");
  await description.getByRole("button", { name: "Cancel" }).click();
  await expect(task).toHaveValue(/^You edit the descriptions of work items/);

  await task.fill("Translate the description to Dutch. Answer with the description only.");
  await description.getByRole("button", { name: "Save task" }).click();
  await expect(description).toContainText("69 of 2,000 characters · changed from sluis's");
  expect(await memoryOf(request, "description")).toMatchObject({ task: "Translate the description to Dutch. Answer with the description only.", ownTask: true, asCame: false });

  // An empty task can't be saved.
  await task.fill("  ");
  await expect(description.getByRole("button", { name: "Save task" })).toBeDisabled();
  await description.getByRole("button", { name: "Cancel" }).click();

  await description.getByRole("button", { name: "Put sluis's task back" }).click();
  await expect(task).toHaveValue(/^You edit the descriptions of work items/);
  await expect(description).toContainText("as sluis came with it");
  expect((await memoryOf(request, "description")).ownTask).toBe(false);

  // Reset asks first, and takes what it keeps in mind too.
  await description.getByRole("textbox", { name: "Something for Description's agent to keep in mind" }).fill("Acceptance criteria are a checklist.");
  await description.getByRole("button", { name: "Add" }).click();
  await expect(keeps(description)).toHaveCount(3);
  await description.getByRole("button", { name: "Reset" }).click();
  const asked = description.getByRole("group", { name: "Reset Description's memory?" });
  await expect(asked).toContainText("Back to how sluis came with it?");
  await asked.getByRole("button", { name: "Keep" }).click();
  await expect(keeps(description)).toHaveCount(3);
  await description.getByRole("button", { name: "Reset" }).click();
  await asked.getByRole("button", { name: "Reset" }).click();
  // What it keeps in mind is sluis's rules again.
  await expect(keeps(description)).toHaveText(sluisRows("description"));
  await expect(description.getByRole("button", { name: "Reset" })).toBeDisabled();
  expect(await memoryOf(request, "description")).toMatchObject({ ownTask: false, entries: sluisEntries("description"), asCame: true, on: true });
});

test("a memory doesn't keep a token: the api's words say where one belongs", async ({ page, request }) => {
  await page.goto("/memories");
  // Made up for this test: it opens nothing.
  const token = `Use ghp_${"a1B2".repeat(9)} for Jira.`;
  const title = await pick(page, "Title");
  await title.getByRole("textbox", { name: "Something for Title's agent to keep in mind" }).fill(token);
  await title.getByRole("button", { name: "Add" }).click();
  await expect(title.getByRole("alert")).toContainText("belong in Settings, under Secrets");
  expect((await memoryOf(request, "title")).entries).toMatchObject(sluisEntries("title"));

  // Nor does the general knowledge.
  await entry(page, KNOWN).click();
  await known(page).getByRole("textbox", { name: "Something for the agent to know" }).fill(token);
  await known(page).getByRole("button", { name: "Add" }).click();
  await expect(known(page).getByRole("alert")).toContainText("belong in Settings, under Secrets");
  expect((await knowledgeOf(request)).entries).toEqual([]);
  expect((await fileText(request)) ?? "").not.toContain("ghp_");
});

test("switching a field's agent off takes its button away, and the memory waits", async ({ page, request }) => {
  await page.goto("/memories");
  const on = (await pick(page, "Title")).getByRole("switch", { name: "On" });
  await on.click();
  await expect(on).not.toBeChecked();
  await expect(entry(page, "Title")).toHaveText(/^Title\s*off$/);
  expect(await memoryOf(request, "title")).toMatchObject({ on: false, asCame: false });

  // An item's title has no agent's button now; the balloon stays, to talk about the memory that waits.
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  await field(page, "title").hover();
  await expect(field(page, "title").getByRole("button", { name: "Talk about Title's agent" })).toBeVisible();
  await expect(field(page, "title").getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
  // The New item dialog's title is its own agent's, which is still on.
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the title from the description" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto("/memories");
  const again = (await pick(page, "Title")).getByRole("switch", { name: "On" });
  await again.click();
  await expect(again).toBeChecked();
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  await field(page, "title").hover();
  await expect(field(page, "title").getByRole("button", { name: "Write the title from the description" })).toBeVisible();
});

test("switching New item's Description off takes the dialog's description button away, and an item's description keeps its own", async ({ page, request }) => {
  await page.goto("/memories");
  const on = (await pick(page, "New item description")).getByRole("switch", { name: "On" });
  await on.click();
  await expect(on).not.toBeChecked();
  // The item's Description stays as it is, and the menu counts what that one keeps in mind.
  await expect(agentSide(page, "Description").getByRole("switch", { name: "On" })).toBeChecked();
  await expect(entry(page, "Description")).toHaveText(/^Description\s*2$/);
  expect(await memoryOf(request, "newDescription")).toMatchObject({ on: false, asCame: false });
  expect(await memoryOf(request, "description")).toMatchObject({ on: true, asCame: true });

  // In the New item dialog the description has no agent's button now, and the title has its own.
  await page.goto("/views/list?focus=jira%3ASHOP-14");
  const dialog = await openNewItem(page);
  await expect(dialog.getByRole("textbox", { name: "Description" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Write the description with the agent" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // An item's description in the details keeps its agent's button.
  await details(page).getByRole("tab", { name: "Description", exact: true }).click();
  await field(page, "description").hover();
  await expect(field(page, "description").getByRole("button", { name: "Improve the description with the agent" })).toBeVisible();

  // On again, the dialog has it again.
  await page.goto("/memories?memory=newDescription");
  await agentSide(page, "New item description").getByRole("switch", { name: "On" }).click();
  await expect(agentSide(page, "New item description").getByRole("switch", { name: "On" })).toBeChecked();
  await page.goto("/views/list");
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the description with the agent" })).toBeVisible();
});

test("New item's Description follows the item's Description as sluis comes: its rules show there, Stop following and Follow… change that, and Reset puts it back", async ({ page, request }) => {
  await page.goto("/memories?memory=newDescription");
  const its = agentSide(page, "New item description");
  const follows = its.getByRole("list", { name: "What New item description's agent follows" });
  /** The rules of the memories it follows, listed under each. */
  const followed = follows.getByRole("list").getByRole("listitem");
  // The field it follows, with the place its button is beside it, and its rules; its own are sluis's two.
  await expect(follows.getByRole("link")).toHaveText(["Description"]);
  await expect(follows.getByRole("link")).toHaveAccessibleName("Description");
  await expect(follows).toContainText("Details side panel");
  await expect(followed).toHaveText([...RULES.description]);
  await expect(keeps(its)).toHaveText(sluisRows("newDescription"));
  expect(await followsOf(request, "newDescription")).toEqual(["description"]);

  // Its link opens the Description's memory, and a rule added there shows under New item description's Follows.
  await follows.getByRole("link", { name: "Description" }).click();
  await expect(page).toHaveURL(/\/memories\?memory=description$/);
  const description = agentSide(page, "Description");
  await description.getByRole("textbox", { name: "Something for Description's agent to keep in mind" }).fill("Acceptance criteria are a checklist.");
  await description.getByRole("button", { name: "Add" }).click();
  await expect(keeps(description)).toHaveCount(3);
  await pick(page, "New item description");
  await expect(followed).toHaveText([...RULES.description, "Acceptance criteria are a checklist."]);
  // It's the Description's rule, not New item description's own.
  await expect(keeps(its)).toHaveText(sluisRows("newDescription"));
  expect((await memoryOf(request, "newDescription")).entries).toMatchObject(sluisEntries("newDescription"));

  // Stop following: the list is gone, and so is the name in what it follows.
  await its.getByRole("button", { name: "Stop following Description" }).click();
  await expect(follows).toHaveCount(0);
  await expect(its).toContainText("No other memory. Follow one to keep to its rules too.");
  await expect.poll(() => followsOf(request, "newDescription")).toEqual([]);
  expect(await memoryOf(request, "newDescription")).toMatchObject({ asCame: false });

  // Follow… offers the other memories that have an agent, by the place their buttons are, and Title is followed from then on.
  await its.getByRole("button", { name: "Follow another memory with New item description's agent" }).click();
  const groups = page.getByRole("menu").getByRole("group");
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toContainText("Details side panel");
  await expect(groups.first().getByRole("menuitem")).toHaveText(["Title", "Description"]);
  await expect(groups.last()).toContainText("New item dialog");
  await expect(groups.last().getByRole("menuitem")).toHaveText(["Title"]);
  await expect(groups.last().getByRole("menuitem")).toHaveAccessibleName("New item title");
  await page.getByRole("menuitem", { name: "Title", exact: true }).click();
  await expect(follows.getByRole("link")).toHaveText(["Title"]);
  await expect(followed).toHaveText([...RULES.title]);
  await expect.poll(() => followsOf(request, "newDescription")).toEqual(["title"]);
  expect(await fileText(request)).toMatch(/"newDescription":[\s\S]*"follows": \[\s*"title"\s*\]/);

  // Reset: back to following Description, as sluis came with it.
  await its.getByRole("button", { name: "Reset" }).click();
  await its.getByRole("group", { name: "Reset New item description's memory?" }).getByRole("button", { name: "Reset" }).click();
  await expect(follows.getByRole("link")).toHaveText(["Description"]);
  await expect(followed).toHaveText([...RULES.description, "Acceptance criteria are a checklist."]);
  await expect(its.getByRole("button", { name: "Reset" })).toBeDisabled();
  expect(await followsOf(request, "newDescription")).toEqual(["description"]);
  expect(await memoryOf(request, "newDescription")).toMatchObject({ asCame: true, entries: sluisEntries("newDescription") });
});

test("the rules sluis comes with are said as sluis's: they're removed as mine are, memories.jsonc then says none, and Reset brings them back", async ({ page, request }) => {
  await page.goto("/memories?memory=title");
  const title = agentSide(page, "Title");
  await expect(keeps(title)).toHaveText(sluisRows("title"));
  expect((await memoryOf(request, "title")).entries).toMatchObject(sluisEntries("title"));
  // As sluis comes with them, the file has nothing for them.
  expect(await fileText(request)).toBeNull();

  await title.getByRole("button", { name: `Remove: ${RULES.title[0]}` }).click();
  await expect(keeps(title)).toHaveText([sluisRows("title")[1]!]);
  await expect(entry(page, "Title")).toHaveText(/^Title\s*1$/);
  await title.getByRole("button", { name: `Remove: ${RULES.title[1]}` }).click();
  await expect(keeps(title)).toHaveCount(0);
  await expect(title).toContainText("Nothing yet. What you add is said after the task, every time Title's button is pressed.");
  await expect(entry(page, "Title")).toHaveText("Title");
  expect((await memoryOf(request, "title")).entries).toEqual([]);
  // None is written as an empty list: left out, the file would mean sluis's rules.
  expect(await fileText(request)).toMatch(/"title":\s*\{\s*"keepsInMind":\s*\[\s*\]\s*\}/);

  // Reset brings sluis's rules back: the title is as sluis came with it again.
  await title.getByRole("button", { name: "Reset" }).click();
  await title.getByRole("group", { name: "Reset Title's memory?" }).getByRole("button", { name: "Reset" }).click();
  await expect(keeps(title)).toHaveText(sluisRows("title"));
  await expect(entry(page, "Title")).toHaveText(/^Title\s*2$/);
  expect(await memoryOf(request, "title")).toMatchObject({ asCame: true, entries: sluisEntries("title") });
});

test("Field agents, under AI's Memories, takes every field's button away and says so on Memories", async ({ page }) => {
  await page.goto("/settings?section=ai");
  const all = settingsPart(page, "Memories").getByRole("switch", { name: "Field agents", exact: true });
  await expect(all).toBeChecked();
  await all.click();
  await expect(page.getByRole("main").locator('[data-setting="ai.memories.enabled"]').getByRole("status")).toHaveText("Saved.");

  await page.goto("/memories");
  await expect(memories(page).getByRole("status")).toContainText("Field agents are off, so no field shows its agent's button. The memories wait as they are.");
  // The memories are there to look at and to change all the same.
  await expect((await pick(page, "Title")).getByRole("switch", { name: "On" })).toBeChecked();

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
  await page.goto("/memories");
  await memories(page).getByRole("link", { name: "Turn it on under AI" }).click();
  await expect(page).toHaveURL(/section=ai/);
  await settingsPart(page, "Memories").getByRole("switch", { name: "Field agents", exact: true }).click();
  await expect(settingRow(page, "ai.memories.enabled").getByRole("status")).toHaveText("Saved.");
  await page.goto("/views/list");
  await expect((await openNewItem(page)).getByRole("button", { name: "Write the title from the description" })).toBeVisible();
});

// ---------------------------------------------------------------------------
// The general knowledge
// ---------------------------------------------------------------------------

test("the general knowledge: a sentence is added, changed in place and removed", async ({ page, request }) => {
  await page.goto("/memories");
  const add = known(page).getByRole("textbox", { name: "Something for the agent to know" });
  await expect(known(page).getByRole("button", { name: "Add" })).toBeDisabled();
  await add.fill("Sprints run two weeks.");
  await add.press("Enter");
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\.\s*me, today/]);
  await expect(add).toHaveValue("");
  await add.fill("The checkout team is called Kassa.");
  await known(page).getByRole("button", { name: "Add" }).click();
  await expect(known(page).getByRole("listitem")).toHaveCount(2);
  await expect(known(page)).toContainText("56 of 3,000 characters");
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*2$/);
  expect((await knowledgeOf(request)).entries).toMatchObject([
    { text: "Sprints run two weeks.", by: "me" },
    { text: "The checkout team is called Kassa.", by: "me" },
  ]);

  // Nothing twice.
  await add.fill("sprints run two weeks.");
  await add.press("Enter");
  await expect(known(page).getByRole("alert")).toContainText("is there twice");
  await add.fill("");
  await expect(known(page).getByRole("alert")).toHaveCount(0);

  // Changed where it stands, with Enter: it stays mine.
  await known(page).getByRole("button", { name: "Change: Sprints run two weeks." }).click();
  const changing = known(page).getByRole("textbox", { name: "Change: Sprints run two weeks." });
  await changing.fill("Sprints run three weeks.");
  await changing.press("Enter");
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run three weeks\.\s*me, today/, /The checkout team is called Kassa\.\s*me, today/]);
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "Sprints run three weeks.", by: "me" }, { text: "The checkout team is called Kassa." }]);

  await known(page).getByRole("button", { name: "Remove: The checkout team is called Kassa." }).click();
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run three weeks\./]);
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*1$/);
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "Sprints run three weeks." }]);
});

test("General knowledge, under AI's Memories, switched off: the Memories page says so with a link back to it, and on again it says nothing", async ({ page, request }) => {
  await know(request, "Sprints run two weeks.");
  await page.goto("/settings?section=ai");
  const part = settingsPart(page, "Memories");
  // The memories' settings, in this order, with the file after them.
  await expect(part.locator("[data-setting]")).toHaveCount(4);
  expect(await part.locator("[data-setting]").evaluateAll((rows) => rows.map((one) => one.getAttribute("data-setting")))).toEqual([
    "ai.memories.knowledge",
    "ai.memories.enabled",
    "ai.memories.askBeforeSaving",
    "ai.memories.fieldAgentCalls",
  ]);
  const general = part.getByRole("switch", { name: "General knowledge", exact: true });
  await expect(general).toBeChecked();
  await general.click();
  await expect(general).not.toBeChecked();
  await expect(settingRow(page, "ai.memories.knowledge").getByRole("status")).toHaveText("Saved.");
  expect(await knowledgeOn(request)).toBe(false);

  // On Memories its side says so, the menu says off, and the sentences wait as they are.
  await page.goto("/memories");
  const off = known(page).getByRole("status");
  await expect(off).toHaveText("General knowledge is off, so the agent reads none of it. The sentences wait as they are. Turn it on in Settings");
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*off$/);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\.\s*me, today/]);
  // Field agents are on: the page's own note, about them, isn't there.
  await expect(memories(page).getByRole("status")).toHaveCount(1);
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "Sprints run two weeks." }]);

  // The link leads to the setting's row, marked, and on again the page says nothing of it.
  await off.getByRole("link", { name: "Turn it on in Settings" }).click();
  await expect(page).toHaveURL(/\/settings\?section=ai&setting=ai\.memories\.knowledge$/);
  await expect(settingRow(page, "ai.memories.knowledge")).toHaveAttribute("data-marked", "true");
  await expect(settingRow(page, "ai.memories.knowledge")).toBeInViewport();
  await general.click();
  await expect(general).toBeChecked();
  await expect(settingRow(page, "ai.memories.knowledge").getByRole("status")).toHaveText("Saved.");
  expect(await knowledgeOn(request)).toBe(true);
  await page.goto("/memories?memory=knowledge");
  await expect(known(page).getByRole("listitem")).toHaveCount(1);
  await expect(known(page).getByRole("status")).toHaveCount(0);
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*1$/);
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
/** Memories in the menu on the left, named with how many of the agent's changes want looking at. */
const menuLink = (page: Page) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Memories/ });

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
  // Nothing more is kept in mind until I say so.
  expect((await memoryOf(request, "title")).entries).toMatchObject(sluisEntries("title"));

  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  await expect(card.getByRole("button")).toHaveCount(0);
  // After sluis's two rules.
  expect(await memoryOf(request, "title")).toMatchObject({ entries: [...sluisEntries("title"), { text: "Titles are in Dutch.", by: "agent" }], asCame: false });

  // The step's link opens the title's memory on Memories: the agent wrote it, and nothing waits there.
  await panel.getByRole("list", { name: "What the agent did" }).getByRole("link", { name: "Memories" }).click();
  await expect(page).toHaveURL(/\/memories\?memory=title$/);
  await expect(entry(page, "Title")).toHaveAttribute("aria-current", "true");
  await expect(entry(page, "Title")).toHaveText(/^Title\s*3$/);
  const title = agentSide(page, "Title");
  await expect(title.getByRole("region", { name: "From the agent" })).toHaveCount(0);
  await expect(title.getByRole("listitem").filter({ hasText: "Titles are in Dutch." })).toContainText("the agent, today");
});

test("what the agent proposed waits at its memory too, with a mark in both menus, and Don't save leaves the memory as it is", async ({ page, request }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Remember for title: Titles are in Dutch.");
  await expect(change(panel, "Keep in mind for Title")).toBeVisible();
  await ask(page, "Remember for description: End with open questions.");
  await expect(change(panel, "Keep in mind for Description")).toBeVisible();

  // Not the title's.
  await change(panel, "Keep in mind for Title").getByRole("button", { name: "Don't save" }).click();
  await expect(change(panel, "Keep in mind for Title").getByRole("status")).toHaveText("Not saved");
  expect((await memoryOf(request, "title")).entries).toMatchObject(sluisEntries("title"));

  // The other one waits: the menu on the left says so from any page.
  await page.goto("/settings");
  await expect(menuLink(page)).toHaveAccessibleName("Memories: 1 change from the agent wants looking at");
  await expect(page.getByTestId("memories-count")).toHaveText("1");
  await menuLink(page).click();
  await expect(page).toHaveURL(/\/memories$/);

  // The page opens at the memory it waits at, which the page's own menu marks.
  await expect(entry(page, "Description")).toHaveAttribute("aria-current", "true");
  await expect(entry(page, "Description")).toHaveAccessibleName("Description: 1 from the agent");
  await expect(entry(page, "Title")).toHaveAccessibleName("Title");
  const description = agentSide(page, "Description");
  const waiting = description.getByRole("region", { name: "From the agent" });
  await expect(waiting.getByRole("region")).toHaveCount(1);
  await change(waiting, "Keep in mind for Description").getByRole("button", { name: "Save", exact: true }).click();
  // Saved, it's in the memory, which stays on screen.
  await expect(waiting).toHaveCount(0);
  await expect(keeps(description)).toHaveText([...sluisRows("description"), /End with open questions\.\s*the agent, today/]);
  await expect(entry(page, "Description")).toHaveAccessibleName("Description");
  await expect(entry(page, "Description")).toHaveAttribute("aria-current", "true");
  await expect(menuLink(page)).toHaveAccessibleName("Memories");
  await expect(page.getByTestId("memories-count")).toHaveCount(0);
  expect((await memoryOf(request, "description")).entries).toMatchObject([...sluisEntries("description"), { text: "End with open questions.", by: "agent" }]);

  // The conversation shows what became of it.
  await expect(change(agentPanel(page), "Keep in mind for Description").getByRole("status")).toHaveText("Saved");
});

test("a change that no longer fits says so at my click, and nothing else is taken out in its place", async ({ page, request }) => {
  await page.goto("/memories");
  const title = await pick(page, "Title");
  const add = title.getByRole("textbox", { name: "Something for Title's agent to keep in mind" });
  for (const text of ["Titles are in Dutch.", "No abbreviations."]) {
    await add.fill(text);
    await add.press("Enter");
    await expect(title.getByRole("listitem").filter({ hasText: text })).toBeVisible();
  }

  // Mine are 3 and 4, after sluis's two.
  const panel = await ask(page, "Forget number 3 of title");
  const card = change(panel, "No longer keep in mind for Title");
  await expect(card).toContainText("It has now");
  await expect(card).toContainText("Titles are in Dutch.");
  // It waits on the title's side as well.
  await expect(change(title.getByRole("region", { name: "From the agent" }), "No longer keep in mind for Title")).toBeVisible();

  // I take it out myself first: number 3 is another sentence now.
  await title.getByRole("button", { name: "Remove: Titles are in Dutch." }).click();
  await expect(keeps(title)).toHaveCount(3);
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("alert")).toHaveText("What Title's agent keeps in mind changed since this was proposed, so it no longer fits. Ask the agent again.");
  expect((await memoryOf(request, "title")).entries.map((one) => one.text)).toEqual([...RULES.title, "No abbreviations."]);
  await card.getByRole("button", { name: "Don't save" }).click();
  await expect(card.getByRole("status")).toHaveText("Not saved");
  await expect(title.getByRole("region", { name: "From the agent" })).toHaveCount(0);
});

test("with asking switched off under AI, the agent's change is saved at once and wants looking at until I've seen it", async ({ page, request }) => {
  await page.goto("/settings?section=ai");
  const asks = settingsPart(page, "Memories").getByRole("switch", { name: "Ask before saving a memory", exact: true });
  await expect(asks).toBeChecked();
  await asks.click();
  await expect(page.getByRole("main").locator('[data-setting="ai.memories.askBeforeSaving"]').getByRole("status")).toHaveText("Saved.");

  const panel = await ask(page, "Remember for title: Titles are in Dutch.");
  await expect(panel.getByText("Saved, as you switched asking off.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Changed Title's memory");
  await expect(change(panel, "Keep in mind for Title").getByRole("status")).toHaveText("Saved without asking: you switched asking off");
  await expect(change(panel, "Keep in mind for Title").getByRole("button")).toHaveCount(0);
  expect((await memoryOf(request, "title")).entries).toMatchObject([...sluisEntries("title"), { text: "Titles are in Dutch.", by: "agent" }]);

  // It wants looking at: the count, and on the title's side what it changed with the way back to asking.
  await expect(menuLink(page)).toHaveAccessibleName("Memories: 1 change from the agent wants looking at");
  await menuLink(page).click();
  await expect(entry(page, "Title")).toHaveAttribute("aria-current", "true");
  await expect(entry(page, "Title")).toHaveAccessibleName("Title: 1 from the agent");
  const title = agentSide(page, "Title");
  const fromAgent = title.getByRole("region", { name: "From the agent" });
  await expect(fromAgent).toContainText("Saved without asking: it's in the memory below already.");
  await expect(fromAgent.getByRole("link", { name: "Have the agent ask first, under AI" })).toBeVisible();
  await fromAgent.getByRole("button", { name: "Seen" }).click();
  await expect(fromAgent).toHaveCount(0);
  await expect(menuLink(page)).toHaveAccessibleName("Memories");
  await expect(entry(page, "Title")).toHaveAccessibleName("Title");
  // The memory keeps what it changed, and stays on screen.
  await expect(keeps(title)).toHaveText([...sluisRows("title"), /Titles are in Dutch\.\s*the agent, today/]);
});

test("the agent proposes something to know by itself: it shows whole in the conversation, and is saved at my click", async ({ page, request }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Know from now on: The checkout team is called Kassa.");
  await expect(panel.getByText("I proposed it. It waits for your click on Save.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Proposed a change to the general knowledge");

  const card = change(panel, "Know from now on");
  await expect(card).toContainText("New");
  await expect(card).toContainText("The checkout team is called Kassa.");
  await expect(card).toContainText("The agent's reason: You told me in the chat.");
  await expect(card).toContainText("Nothing changes until you save it.");
  // It knows nothing until I say so, and no file is made for a proposal.
  expect((await knowledgeOf(request)).entries).toEqual([]);
  expect(await fileText(request)).toBeNull();

  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  await expect(card.getByRole("button")).toHaveCount(0);
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "The checkout team is called Kassa.", by: "agent" }]);

  // The step's link opens the general knowledge on Memories, which the agent wrote.
  await panel.getByRole("list", { name: "What the agent did" }).getByRole("link", { name: "Memories" }).click();
  await expect(page).toHaveURL(/\/memories\?memory=knowledge$/);
  await expect(entry(page, KNOWN)).toHaveAttribute("aria-current", "true");
  await expect(known(page).getByRole("region", { name: "From the agent" })).toHaveCount(0);
  await expect(known(page).getByRole("listitem")).toHaveText([/The checkout team is called Kassa\.\s*the agent, today/]);
});

test("what the agent wants to know, change or forget waits at General knowledge, with a mark in both menus", async ({ page, request }) => {
  await know(request, "Sprints run two weeks.");
  await page.goto("/views/list");
  const panel = await ask(page, "Change what you know, number 1: Sprints run three weeks.");
  await expect(panel.getByText("I proposed it. It waits for your click on Save.")).toBeVisible();
  const card = change(panel, "Change the general knowledge");
  await expect(card).toContainText("Was");
  await expect(card).toContainText("Sprints run two weeks.");
  await expect(card).toContainText("Becomes");
  await expect(card).toContainText("Sprints run three weeks.");

  // It waits on the page too, at the memory it's about.
  await expect(menuLink(page)).toHaveAccessibleName("Memories: 1 change from the agent wants looking at");
  await menuLink(page).click();
  await expect(entry(page, KNOWN)).toHaveAttribute("aria-current", "true");
  await expect(entry(page, KNOWN)).toHaveAccessibleName(`${KNOWN}: 1 from the agent`);
  const waiting = known(page).getByRole("region", { name: "From the agent" });
  await change(waiting, "Change the general knowledge").getByRole("button", { name: "Save", exact: true }).click();
  await expect(waiting).toHaveCount(0);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run three weeks\.\s*the agent, today/]);
  await expect(entry(page, KNOWN)).toHaveAccessibleName(KNOWN);
  await expect(menuLink(page)).toHaveAccessibleName("Memories");
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "Sprints run three weeks.", by: "agent" }]);

  // And one it should no longer know, by its number.
  await ask(page, "Forget what you know, number 1");
  const gone = change(panel, "No longer know");
  await expect(gone).toContainText("It has now");
  await expect(gone).toContainText("Sprints run three weeks.");
  await gone.getByRole("button", { name: "Save", exact: true }).click();
  await expect(gone.getByRole("status")).toHaveText("Saved");
  await expect(known(page)).toContainText("Nothing yet.");
  expect((await knowledgeOf(request)).entries).toEqual([]);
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
  expect(await memoryOf(request, "priority")).toMatchObject({ task: "Say how urgent the item is, from what the description says is at stake.", on: true, entries: [] });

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

  // The conversation's link opens Priority's memory on Memories, among the fields with an agent.
  await talkLine(page, "priority").getByRole("link", { name: "Memories" }).click();
  await expect(page).toHaveURL(/\/memories\?memory=priority$/);
  await expect(entry(page, "Priority")).toHaveAttribute("aria-current", "true");
  await expect(entry(page, "Priority")).toHaveText(/^Priority\s*1$/);
  const its = agentSide(page, "Priority");
  await expect(its.getByRole("textbox", { name: "Its task" })).toHaveValue("Say how urgent the item is, from what the description says is at stake.");
  await expect(its.getByRole("listitem")).toHaveText([/Outages come first\.\s*the agent, today/]);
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
  expect(await memoryOf(request, "points")).toMatchObject({ task: "Estimate from the three items most like it.", on: true });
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
  await expect(words).toContainText("Say it in your own words: “at most eight words”, “drop the second one”, “switch it off for now”.");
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
  expect((await memoryOf(request, "title")).entries.map((one) => one.text)).toEqual(["Titles are in Dutch."]);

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

test("Talk about it, on a field's side, starts that conversation from the Memories page", async ({ page, request }) => {
  await page.goto("/memories");
  const description = await pick(page, "Description");
  await description.getByRole("button", { name: "Talk about it" }).click();

  const panel = agentPanel(page);
  await expect(talkLine(page, "description")).toContainText("Description's agent");
  await expect(opening(page, "description")).toContainText("Description's agent is on. Its task:");
  // It keeps sluis's rules in mind, as it comes.
  await expect(opening(page, "description").getByRole("list", { name: "What Description's agent keeps in mind" }).getByRole("listitem")).toHaveText([...RULES.description]);

  await ask(page, "switch it off for now");
  const card = change(panel, "Switch Description's agent off");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Saved");
  expect(await memoryOf(request, "description")).toMatchObject({ on: false });
  // The page beside it follows: its switch is off, and a conversation started now says so.
  await expect(description.getByRole("switch", { name: "On" })).not.toBeChecked();
  await expect(entry(page, "Description")).toHaveText(/^Description\s*off$/);
  await description.getByRole("button", { name: "Talk about it" }).click();
  await expect(opening(page, "description")).toContainText("Description's agent is switched off, so the field has no button for it.");
});

test("Talk about it, at General knowledge, opens a conversation with what it knows, and my words become a change to save", async ({ page, request }) => {
  await know(request, "Sprints run two weeks.", "The checkout team is called Kassa.");
  await page.goto("/memories");
  await known(page).getByRole("button", { name: "Talk about it" }).click();

  const panel = agentPanel(page);
  await expect(talkLine(page, "knowledge")).toContainText(KNOWN);
  const words = opening(page, "knowledge");
  await expect(words).toContainText("This is what the agent knows about you and your work:");
  await expect(words.getByRole("list").getByRole("listitem")).toHaveText(["Sprints run two weeks.", "The checkout team is called Kassa."]);
  await expect(words).toContainText("What should it know, or what should change?");
  await expect(panel.getByRole("textbox", { name: "Message the agent" })).toBeFocused();

  // What I say goes to the agent with a note on what it knows, numbered. The page's opening words don't go.
  await ask(page, "What is this about?");
  await expect(panel).toContainText(
    `About this: [About what you know (field knowledge): it is switched on. You know: 1. "Sprints run two weeks." 2. "The checkout team is called Kassa."] I was sent: system, user.`,
  );

  // In my own words: a sentence to know, and one to take out by where it stands.
  await ask(page, "Demos are on the last Wednesday of a sprint.");
  const more = change(panel, "Know from now on");
  await expect(more).toContainText("Demos are on the last Wednesday of a sprint.");
  await more.getByRole("button", { name: "Save", exact: true }).click();
  await expect(more.getByRole("status")).toHaveText("Saved");
  await ask(page, "drop the second one");
  const gone = change(panel, "No longer know");
  await expect(gone).toContainText("The checkout team is called Kassa.");
  await gone.getByRole("button", { name: "Save", exact: true }).click();
  await expect(gone.getByRole("status")).toHaveText("Saved");
  expect((await knowledgeOf(request)).entries).toMatchObject([
    { text: "Sprints run two weeks.", by: "me" },
    { text: "Demos are on the last Wednesday of a sprint.", by: "agent" },
  ]);
  // The page beside it follows.
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\.\s*me, today/, /Demos are on the last Wednesday of a sprint\.\s*the agent, today/]);

  // Kept as a conversation of its own, named after what it's about.
  await panel.getByRole("button", { name: "New conversation" }).click();
  await expect(talkLine(page, "knowledge")).toHaveCount(0);
  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  await page.getByRole("menuitem", { name: /^General knowledge: What is this about\?/ }).click();
  await expect(talkLine(page, "knowledge")).toContainText(KNOWN);
  await expect(opening(page, "knowledge").getByRole("listitem")).toHaveText(["Sprints run two weeks.", "The checkout team is called Kassa."]);

  // Switching it off isn't the agent's to propose: it's a setting, which only I change.
  await ask(page, "switch it off");
  await expect(panel.getByText(/^That didn't work: .*General knowledge, in Settings/)).toBeVisible();
  expect(await knowledgeOn(request)).toBe(true);

  // Switched off in Settings, the page beside it says so, and a conversation started now says that the agent isn't told any of it.
  await setSetting(request, "ai.memories.knowledge", false);
  await expect(known(page).getByRole("status")).toContainText("General knowledge is off");
  await known(page).getByRole("button", { name: "Talk about it" }).click();
  await expect(opening(page, "knowledge")).toContainText("General knowledge is switched off in Settings, so the agent isn't told any of this.");
  await ask(page, "What is this about?");
  await expect(panel).toContainText(`About this: [About what you know (field knowledge): it is switched off. You know: 1. "Sprints run two weeks." 2. "Demos are on the last Wednesday of a sprint."]`);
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

// ---------------------------------------------------------------------------
// memories.jsonc: the file the memories are kept in
// ---------------------------------------------------------------------------

test("what the page saves is in memories.jsonc, and what an editor writes there shows on the page", async ({ page, request }) => {
  // No file until something is kept.
  expect(await fileText(request)).toBeNull();
  await openListening(page, "/memories");
  const add = known(page).getByRole("textbox", { name: "Something for the agent to know" });
  await add.fill("Sprints run two weeks.");
  await add.press("Enter");
  await expect(known(page).getByRole("listitem")).toHaveCount(1);
  const written = (await fileText(request)) ?? "";
  // A new file starts with what it is, as comments, and holds the sentence.
  expect(written).toContain("// sluis's memories, as JSON with comments.");
  expect(written).toContain("Sprints run two weeks.");
  expect(written).toContain('"fields": {}');

  // Written by hand, as an editor would: the page follows without a reload.
  await writeFile(
    request,
    `// Mine.
{
  "knowledge": {
    // About the sprints.
    "knows": ["Sprints run two weeks, from Thursday to Wednesday.", { "text": "The checkout team is called Kassa.", "by": "agent", "at": "2026-12-01T09:00:00.000Z" }]
  },
  "fields": {
    "title": { "keepsInMind": ["Titles are in Dutch."] },
    "priority": { "task": "Say how urgent it is." }
  }
}
`,
  );
  // A sentence written as a plain text is mine, and says no day.
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks, from Thursday to Wednesday\.\s*me$/, /The checkout team is called Kassa\.\s*the agent, /]);
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*2$/);
  await expect(entry(page, "Title")).toHaveText(/^Title\s*1$/);
  // Priority has an agent now: it stands among the fields that have one. The file says nothing of the others, which keep sluis's rules.
  await expect(pageMenu(page).getByRole("listitem")).toHaveText([/^General knowledge/, "Field agents", /^Title\s*1$/, /^Description\s*2$/, "Priority", "Add a field agent"]);
  expect(await memoryOf(request, "priority")).toMatchObject({ task: "Say how urgent it is.", on: true });
  await expect((await pick(page, "Title")).getByRole("listitem")).toHaveText([/Titles are in Dutch\.\s*me$/]);

  // What the page changes next is written into that file, around my comments.
  const title = agentSide(page, "Title");
  await title.getByRole("textbox", { name: "Something for Title's agent to keep in mind" }).fill("No ids in a title.");
  await title.getByRole("button", { name: "Add" }).click();
  await expect(title.getByRole("listitem")).toHaveCount(2);
  const after = (await fileText(request)) ?? "";
  expect(after).toContain("// Mine.");
  expect(after).toContain("// About the sprints.");
  expect(after).toContain('"Titles are in Dutch."');
  expect(after).toContain("No ids in a title.");
  expect(after).toContain('"Sprints run two weeks, from Thursday to Wednesday."');
});

test("a mistake in memories.jsonc is said with its line, and what was read before stays in use", async ({ page, request }) => {
  await know(request, "Sprints run two weeks.");
  await openListening(page, "/memories");
  await expect(known(page).getByRole("listitem")).toHaveCount(1);
  await expect(memories(page).getByRole("alert")).toHaveCount(0);

  // A text that isn't JSON: nothing of it is read.
  await writeFile(request, `{\n  "knowledge": {\n    "knows": ["Sprints run four weeks." "And a comma is missing."]\n  }\n}\n`);
  const problems = memories(page).getByRole("alert").filter({ hasText: "memories.jsonc has a mistake" });
  await expect(problems).toContainText("memories.jsonc has a mistake. What sluis read before stays in use until it's fixed.");
  await expect(problems.getByRole("listitem")).toHaveText([/^Line 3: memories\.jsonc can't be read/]);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\./]);
  expect((await knowledgeOf(request)).entries).toMatchObject([{ text: "Sprints run two weeks." }]);
  // sluis writes nothing in a file it can't read, and says so.
  const add = known(page).getByRole("textbox", { name: "Something for the agent to know" });
  await add.fill("Demos are on Wednesday.");
  await add.press("Enter");
  await expect(known(page).getByRole("alert")).toContainText("sluis doesn't write in a file it can't read, so nothing was saved");
  expect(await fileText(request)).toContain("And a comma is missing.");
  await add.fill("");

  // A mistake in one memory: that one stays as it was read, and the others are read.
  await writeFile(request, `{\n  "knowledge": {\n    "knows": "Sprints run four weeks."\n  },\n  "fields": {\n    "title": { "keepsInMind": ["Titles are in Dutch."] }\n  }\n}\n`);
  await expect(problems.getByRole("listitem")).toHaveText([/^Line 3: knowledge\.knows has to be a list of sentences/]);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\./]);
  await expect(entry(page, "Title")).toHaveText(/^Title\s*1$/);
  expect((await memoryOf(request, "title")).entries).toMatchObject([{ text: "Titles are in Dutch.", by: "me", at: null }]);

  // Fixed in the file, the page says nothing more and has what the file says.
  await writeFile(request, `{\n  "knowledge": {\n    "knows": ["Sprints run four weeks."]\n  }\n}\n`);
  await expect(problems).toHaveCount(0);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run four weeks\.\s*me$/]);
  // Without a line for it, the title keeps sluis's rules.
  await expect(entry(page, "Title")).toHaveText(/^Title\s*2$/);
});

test("a memories.jsonc that still says \"on\" under knowledge is a mistake, said with its line: the setting switches it, and the file's line changes nothing", async ({ page, request }) => {
  await know(request, "Sprints run two weeks.");
  await openListening(page, "/memories");
  await expect(known(page).getByRole("listitem")).toHaveCount(1);

  // As a file from before General knowledge was a setting has it, switched off.
  await writeFile(request, `{\n  "knowledge": {\n    "on": false,\n    "knows": ["Sprints run four weeks."]\n  }\n}\n`);
  const problems = memories(page).getByRole("alert").filter({ hasText: "memories.jsonc has a mistake" });
  await expect(problems.getByRole("listitem")).toHaveText([/^Line 3: knowledge has "on", which it no longer takes: whether the agent reads it is General knowledge, in Settings/]);
  // What was read before stays in use, and the line switched nothing off.
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run two weeks\./]);
  await expect(entry(page, KNOWN)).toHaveText(/knowledge\s*1$/);
  await expect(known(page).getByRole("status")).toHaveCount(0);
  expect(await knowledgeOn(request)).toBe(true);

  // With the line taken out, the file is read.
  await writeFile(request, `{\n  "knowledge": {\n    "knows": ["Sprints run four weeks."]\n  }\n}\n`);
  await expect(problems).toHaveCount(0);
  await expect(known(page).getByRole("listitem")).toHaveText([/Sprints run four weeks\.\s*me$/]);
});

test("a memory in memories.jsonc that follows itself, or a name that has no memory, is a mistake said with its line, and what it followed stays", async ({ page, request }) => {
  await openListening(page, "/memories?memory=newDescription");
  const follows = agentSide(page, "New item description").getByRole("list", { name: "What New item description's agent follows" });
  await expect(follows.getByRole("link")).toHaveText(["Description"]);

  await writeFile(request, `{\n  "fields": {\n    "newDescription": { "follows": ["newDescription"] }\n  }\n}\n`);
  const problems = memories(page).getByRole("alert").filter({ hasText: "memories.jsonc has a mistake" });
  await expect(problems.getByRole("listitem")).toHaveText([/^Line 3: fields\.newDescription\.follows: New item description's agent can't follow itself/]);
  // What was read before stays in use: it follows the Description.
  await expect(follows.getByRole("link")).toHaveText(["Description"]);
  expect(await followsOf(request, "newDescription")).toEqual(["description"]);

  await writeFile(request, `{\n  "fields": {\n    "newDescription": {\n      "follows": ["summary"]\n    }\n  }\n}\n`);
  await expect(problems.getByRole("listitem")).toHaveText([/^Line 4: fields\.newDescription\.follows names "summary", which has no memory/]);

  // Fixed in the file: it follows what the file says.
  await writeFile(request, `{\n  "fields": {\n    "newDescription": { "follows": ["title"] }\n  }\n}\n`);
  await expect(problems).toHaveCount(0);
  await expect(follows.getByRole("link")).toHaveText(["Title"]);
  expect(await followsOf(request, "newDescription")).toEqual(["title"]);
});

test("Open memories.jsonc, in Settings under AI's Memories and in the command menu, hands the file to the editor", async ({ page, request }) => {
  await page.goto("/settings?section=ai");
  expect(await openedFiles(request)).toEqual([]);
  expect(await fileText(request)).toBeNull();

  // The file is a row after the memories' settings: where it is, and the button that opens it.
  const part = settingsPart(page, "Memories");
  const row = part.getByRole("group", { name: "memories.jsonc", exact: true });
  await expect(row).toContainText("The file the memories are kept in.");
  await expect(row).toContainText(/[\\/]memories\.jsonc/);
  await row.getByRole("button", { name: "Open memories.jsonc" }).click();
  await expect.poll(() => openedFiles(request)).toHaveLength(1);
  const [file] = await openedFiles(request);
  expect(file).toMatch(/[\\/]memories\.jsonc$/);
  await expect(row).toContainText(file!);
  // There was none yet, so it was made first: its comments say what each part takes.
  const text = (await fileText(request)) ?? "";
  expect(text).toContain("// sluis's memories, as JSON with comments.");
  expect(text).toContain('"knows": []');
  // Every memory is as it was.
  expect((await knowledgeOf(request)).entries).toEqual([]);
  expect((await memoryOf(request, "title")).asCame).toBe(true);

  // The command menu has it too: not among what it opens with, a few letters find it.
  const menu = await openCommandMenu(page);
  await expect(menu.getByRole("option", { name: "Open memories.jsonc" })).toHaveCount(0);
  for (const typed of ["memories.jsonc", "open memories", "knowledge file"]) {
    await menu.getByRole("combobox").fill(typed);
    await expect(menu.getByRole("option", { name: "Open memories.jsonc" }), typed).toBeVisible();
  }
  await menu.getByRole("option", { name: "Open memories.jsonc" }).click();
  await expect(menu).toBeHidden();
  await expect.poll(() => openedFiles(request)).toEqual([file, file]);
  await expect(page.locator('[data-slot="toast"]').filter({ hasText: "memories.jsonc didn't open" })).toHaveCount(0);

  // What each memory says is on the Memories page, which the part's line links to.
  await part.getByRole("link", { name: "Memories page" }).click();
  await expect(page).toHaveURL(/\/memories$/);
  await expect(known(page)).toBeVisible();
});
