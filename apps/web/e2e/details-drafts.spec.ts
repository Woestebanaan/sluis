/**
 * Milestone 14's flows against the pretend tools: the full site's details edit in place and
 * draft first. Each field is a click or an input away, every edit to one item goes into one
 * draft, a field a draft changes shows what the tool has on hover and with the toggle, and
 * Apply in the header applies them. Nothing reaches the tool until Apply.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const AGENT_PORT = "http://127.0.0.1:18081";
/** The e2e api's agent token. Not a secret: it only opens that in-memory api's agent port. */
const AGENT_TOKEN = "e2e-agent-token-not-a-secret";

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
const details = (page: Page) => page.getByRole("complementary", { name: "Work item details" });
const openItem = (page: Page, id: string) => page.goto(`/views/list?focus=${encodeURIComponent(id)}`);
/** Apply and its menu, at the left of the header's buttons while drafts wait. */
/** The header's Apply, Discard and Delete, in one group. */
const actions = (page: Page) => details(page).getByRole("group", { name: "Actions" });
const apply = (page: Page) => actions(page).getByRole("button", { name: /^Apply / });
const field = (page: Page, name: string) => details(page).locator(`[data-field="${name}"]`);
/** Drafted or the tool's values, beside the state in the header. */
const values = (page: Page, name: string) => details(page).getByRole("radiogroup", { name: "Values shown" }).getByRole("radio", { name, exact: true });
const titleOf = (page: Page) => details(page).getByRole("heading", { level: 2 });

type Waiting = { author: string; op: { fields: Record<string, unknown> } }[];
const waiting = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/drafts`)).json()) as { drafts: Waiting }).drafts;
const inTool = async (request: APIRequestContext, id: string) =>
  ((await (await request.get(`${API}/api/items/${encodeURIComponent(id)}`)).json()) as { item: { title: string; kind: string; priority?: number; source: { type: string; state: string }; estimate?: { points?: number } } }).item;

/** Opens a choice in place, and picks one. */
async function choose(page: Page, name: string, option: string) {
  await details(page).getByRole("combobox", { name }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("changes fields in place, a click or an input each, into one draft that Apply sends to the tool", async ({ page, request }) => {
  await openItem(page, "jira:SHOP-14");
  await choose(page, "Status", "In Progress");
  await expect(field(page, "state")).toHaveAttribute("data-drafted", "");
  await expect(field(page, "state").locator("dd")).toHaveAttribute("title", /^Jira has: To Do\. Drafted by you/);
  await choose(page, "Assignee", "Daan Bakker");
  await details(page).getByRole("button", { name: /^Points: / }).click();
  await details(page).getByRole("textbox", { name: "Points" }).fill("5");
  await details(page).getByRole("textbox", { name: "Points" }).press("Enter");

  // One draft of mine with all three, shown drafted; the tool still has its own.
  await expect(apply(page)).toHaveText("Apply draft");
  await expect(field(page, "points")).toHaveAttribute("data-drafted", "");
  await expect(field(page, "assigneeId").locator("dd")).toHaveAttribute("title", /^Jira has: Sanne de Vries\./);
  const [draft, ...others] = await waiting(request);
  expect(others).toEqual([]);
  expect(draft).toMatchObject({ author: "me", op: { fields: { state: "In Progress", assigneeId: expect.any(String), points: 5 } } });
  expect(await inTool(request, "jira:SHOP-14")).toMatchObject({ source: { state: "To Do" } });

  await apply(page).click();
  await expect(toast(page, "Changed in Jira")).toBeVisible();
  await expect(apply(page)).toHaveCount(0);
  await expect(details(page).getByRole("radiogroup", { name: "Values shown" })).toHaveCount(0);
  await expect(field(page, "state")).not.toHaveAttribute("data-drafted");
  await expect(details(page).getByRole("combobox", { name: "Status" })).toHaveText("In Progress");
  expect(await inTool(request, "jira:SHOP-14")).toMatchObject({ source: { state: "In Progress" }, estimate: { points: 5 } });
});

test("changes a field the agent drafted in its draft, keeps what the tool has, and applies the agent's and mine together", async ({ page, request }) => {
  const agent = await request.post(`${AGENT_PORT}/internal/drafts`, {
    headers: { "x-agent-token": AGENT_TOKEN },
    data: { batchId: "bat_e2e_agent", reason: "Asked for in the review.", ops: [{ kind: "update", itemId: "jira:SHOP-14", fields: { title: "Delivery date in the cart", priority: 1 } }] },
  });
  expect(agent.ok(), await agent.text()).toBe(true);
  await openItem(page, "jira:SHOP-14");
  await expect(apply(page)).toHaveText("Apply draft");
  await expect(titleOf(page)).toHaveText("Delivery date in the cart");
  await expect(titleOf(page)).toHaveAttribute("title", /^Jira has: Show the delivery date on the cart page\. Drafted by the agent, .*Why: Asked for in the review\.$/);

  // The agent's draft sets the priority, so it changes there; points go into a draft of mine.
  await choose(page, "Priority", "High");
  await expect.poll(async () => (await waiting(request)).map((d) => [d.author, d.op.fields])).toEqual([["agent", { title: "Delivery date in the cart", priority: 2 }]]);
  await details(page).getByRole("button", { name: /^Points: / }).click();
  await details(page).getByRole("textbox", { name: "Points" }).fill("3");
  await details(page).getByRole("textbox", { name: "Points" }).press("Enter");
  await expect(apply(page)).toHaveText("Apply 2 drafts");

  // Keep takes the title out of the agent's draft; what's left stays.
  await details(page).getByRole("button", { name: "Keep what Jira has for title" }).click();
  await expect(titleOf(page)).toHaveText("Show the delivery date on the cart page");
  await expect(field(page, "title")).not.toHaveAttribute("data-drafted");

  // The activity shows each draft, with who drafted it and why.
  await details(page).getByRole("tab", { name: "Activity" }).click();
  const each = details(page).getByRole("region", { name: /Waiting for you/ });
  await expect(each.getByRole("listitem")).toHaveCount(2);
  await expect(each).toContainText("Why: Asked for in the review.");

  // Both were made on the revision the details showed; the second isn't a conflict with the first.
  await apply(page).click();
  await expect(apply(page)).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /changed in Jira/ })).toHaveCount(0);
  expect(await inTool(request, "jira:SHOP-14")).toMatchObject({ title: "Show the delivery date on the cart page", priority: 2, estimate: { points: 3 } });
});

test("a field set back to what the tool has leaves the draft, and Escape in a field keeps the sidebar open", async ({ page, request }) => {
  await openItem(page, "jira:SHOP-14");
  await choose(page, "Status", "In Progress");
  await expect(apply(page)).toHaveText("Apply draft");
  await choose(page, "Status", "To Do");
  await expect(apply(page)).toHaveCount(0);
  expect(await waiting(request)).toEqual([]);

  await details(page).getByRole("button", { name: /^Points: / }).click();
  await details(page).getByRole("textbox", { name: "Points" }).fill("8");
  await details(page).getByRole("textbox", { name: "Points" }).press("Escape");
  await expect(details(page).getByRole("textbox", { name: "Points" })).toHaveCount(0);
  await expect(details(page).getByRole("button", { name: "Points: None" })).toBeVisible();
  await expect(details(page)).toHaveAttribute("data-state", "expanded");
  expect(await waiting(request)).toEqual([]);
});

test("the type changes in place into the draft, Keep puts it back, and Apply changes it in the tool", async ({ page, request }) => {
  await openItem(page, "ado:1207");
  await choose(page, "Type", "Bug");
  await expect(field(page, "type")).toHaveAttribute("data-drafted", "");
  await expect(field(page, "type").locator("dd")).toHaveAttribute("title", /^Azure DevOps has: User Story\. Drafted by you/);
  // The header says what it'll be. A Bug has the state it's in too, so the state stays and only the type is drafted.
  await expect(details(page).locator("header")).toContainText("Bug");
  await expect(details(page).getByRole("combobox", { name: "State" })).toHaveText("Active");
  expect((await waiting(request)).map((d) => d.op.fields)).toEqual([{ type: "Bug" }]);

  await details(page).getByRole("button", { name: "Keep what Azure DevOps has for type" }).click();
  await expect(apply(page)).toHaveCount(0);
  await expect(details(page).getByRole("combobox", { name: "Type" })).toHaveText("User Story");

  await choose(page, "Type", "Bug");
  await apply(page).click();
  await expect(toast(page, "Changed in Azure DevOps")).toContainText("change the type to Bug");
  await expect(apply(page)).toHaveCount(0);
  await expect(details(page).getByRole("combobox", { name: "Type" })).toHaveText("Bug");
  expect(await inTool(request, "ado:1207")).toMatchObject({ kind: "bug", source: { type: "Bug", state: "Active" } });
});

test("the title changes in place in the header", async ({ page }) => {
  await openItem(page, "ado:1207");
  await details(page).getByRole("button", { name: /^Title: / }).click();
  await details(page).getByRole("textbox", { name: "Title" }).fill("");
  await details(page).getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(details(page).getByRole("alert")).toHaveText("An item needs a title.");
  await details(page).getByRole("textbox", { name: "Title" }).fill("Retry declined card payments");
  await details(page).getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(details(page).getByRole("heading", { level: 2 })).toHaveText("Retry declined card payments");
  await expect(field(page, "title").getByRole("heading", { level: 2 })).toHaveCSS("outline-style", "dashed");
  await expect(apply(page)).toHaveText("Apply draft");
});

test("the toggle shows what the tool has, read only, and a change goes back to the drafted values", async ({ page }) => {
  await openItem(page, "jira:SHOP-14");
  await expect(details(page).getByRole("radiogroup", { name: "Values shown" })).toHaveCount(0);
  await choose(page, "Status", "In Progress");
  await details(page).getByRole("button", { name: /^Title: / }).click();
  await details(page).getByRole("textbox", { name: "Title" }).fill("Delivery date in the cart");
  await details(page).getByRole("textbox", { name: "Title" }).press("Enter");
  await expect(values(page, "Drafted")).toHaveAttribute("aria-checked", "true");
  await expect(field(page, "title")).toHaveAttribute("data-drafted", "");

  // Jira's values, without inputs or outlines; the draft still waits.
  await values(page, "Jira").click();
  await expect(titleOf(page)).toHaveText("Show the delivery date on the cart page");
  await expect(details(page).getByRole("button", { name: /^Title: / })).toHaveCount(0);
  await expect(details(page).getByRole("combobox", { name: "Status" })).toHaveCount(0);
  await expect(details(page).locator("header")).toContainText("To Do");
  await expect(details(page).getByRole("tabpanel")).toContainText("To Do");
  await expect(details(page).locator("[data-drafted]")).toHaveCount(0);
  await expect(apply(page)).toHaveText("Apply draft");

  // Discarded with the button beside Apply, there's nothing to toggle; the next change shows drafted, not as Jira has it.
  await actions(page).getByRole("button", { name: "Discard" }).click();
  await expect(details(page).getByRole("radiogroup", { name: "Values shown" })).toHaveCount(0);
  await choose(page, "Status", "Done");
  await expect(values(page, "Drafted")).toHaveAttribute("aria-checked", "true");
  await expect(details(page).getByRole("combobox", { name: "Status" })).toHaveText("Done");
  await expect(titleOf(page)).toHaveText("Show the delivery date on the cart page");
});

test("the assignee list has me, by my name, and Unassigned at the top", async ({ page }) => {
  // In the sample data "me" is Sanne (MY_EMAILS in apps/api/src/e2e-server.ts).
  await openItem(page, "jira:SHOP-15");
  await details(page).getByRole("combobox", { name: "Assignee" }).click();
  const options = page.getByRole("option");
  await expect(options.nth(0)).toHaveText("Sanne de Vries");
  await expect(options.nth(1)).toHaveText("Unassigned");
  await expect(page.getByRole("option", { name: "Sanne de Vries" })).toHaveCount(1);
  await options.nth(1).click();
  await expect(details(page).getByRole("combobox", { name: "Assignee" })).toHaveText("Unassigned");
  await expect(field(page, "assigneeId")).toHaveAttribute("data-drafted", "");
});
