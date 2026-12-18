/**
 * Skills (PLAN.md M29), in Settings under AI, Skills, and in the agent's sidebar: a folder I put in
 * the skills folder is listed and off, is read before it's switched on, and is then told to the
 * agent, which reads it when I ask; /name in the message box sends it along; a skill the agent
 * writes shows whole and is saved, or saved and switched on, at my click; with asking switched
 * off it's saved at once, and is off all the same. The e2e agent's model is scripted ("Write a
 * skill …", "Use the skill …"), the skills folder is a real one of the api's own, and what the
 * app asked to open is only noted.
 */
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const REPORT = "---\nname: bug-report\ndescription: How a report on bugs is made.\n---\n\nCount the open bugs.\n\nThen name the oldest.\n";

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});
test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

const put = async (request: APIRequestContext, file: string, text: string) => expect((await request.post(`${API}/__test/skill-file`, { data: { file, text } })).ok()).toBe(true);
const textOf = async (request: APIRequestContext, name: string) => ((await (await request.get(`${API}/__test/skill-file?file=${name}/SKILL.md`)).json()) as { text: string | null }).text;
const linesOf = async (request: APIRequestContext) => ((await (await request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines;
const row = (page: Page, name: string) => page.getByRole("main").getByRole("row", { name, exact: true });
const tick = (page: Page, name: string) => row(page, name).getByRole("checkbox", { name, exact: true });
const menuLink = (page: Page) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Settings/ });
const card = (within: Locator, title: string) => within.getByRole("region", { name: title, exact: true });

async function messageBox(page: Page) {
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  return { panel, box };
}
async function ask(page: Page, question: string) {
  const { panel, box } = await messageBox(page);
  await box.fill(question);
  await box.press("Enter");
  return panel;
}

test("says where the folder is while there's no skill, and opens it", async ({ page, request }) => {
  await page.goto("/settings?section=ai&part=skills");
  const main = page.getByRole("main");
  await expect(main.getByText("No skills yet")).toBeVisible();
  await main.getByRole("button", { name: "Open the folder" }).click();
  await expect.poll(async () => ((await (await request.get(`${API}/__test/opened-files`)).json()) as { files: string[] }).files).toEqual([expect.stringMatching(/skills$/)]);
});

test("a skill I put in the folder is off, is read first, and once switched on the agent has it", async ({ page, request }) => {
  await put(request, "bug-report/SKILL.md", REPORT);
  await put(request, "bug-report/references/teams.md", "Checkout is Kassa.");
  await put(request, "half/SKILL.md", "Nothing at the top.");
  await page.goto("/settings?section=ai&part=skills");
  await expect(tick(page, "bug-report")).not.toBeChecked();
  await expect(row(page, "bug-report")).toContainText("How a report on bugs is made.");
  await expect(row(page, "bug-report")).toContainText("Not yet");
  // One that can't be used says why, and can't be switched on.
  await expect(row(page, "half")).toContainText("doesn't start with a part between two lines of ---");
  await expect(tick(page, "half")).toBeDisabled();
  const panel = await ask(page, "Which skills do you have?");
  await expect(panel.getByText("I have none.")).toBeVisible();

  await row(page, "bug-report").getByRole("button", { name: "Read bug-report" }).click();
  const dialog = page.getByRole("dialog", { name: "bug-report" });
  await expect(dialog.getByLabel("What it says")).toHaveText("Count the open bugs.\n\nThen name the oldest.");
  await dialog.getByRole("button", { name: "references/teams.md" }).click();
  await expect(dialog.getByLabel("What it says")).toHaveText("Checkout is Kassa.");
  await page.keyboard.press("Escape");

  await tick(page, "bug-report").click();
  await expect(page.getByRole("main").getByText(/The one that's on takes about \d+ tokens of every question/)).toBeVisible();
  expect(await linesOf(request)).toMatchObject({ "ai.skills.on": ["bug-report"] });
  await ask(page, "Which skills do you have?");
  await expect(panel.getByText("I have: bug-report.")).toBeVisible();
  await ask(page, "Use the skill bug-report now.");
  await expect(panel.getByText("By bug-report: Count the open bugs.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" }).last()).toContainText("Read the skill bug-report");
  await expect(row(page, "bug-report")).toContainText("Once, ");
  // Asked for again in the same conversation, it isn't given twice.
  await ask(page, "Use the skill bug-report again.");
  await expect(panel.getByRole("list", { name: "What the agent did" }).last()).toContainText("Goes by the skill bug-report, read earlier");
});

test("/name sends a skill along: offered while I type, and refused in words while it's off", async ({ page, request }) => {
  await put(request, "bug-report/SKILL.md", REPORT);
  await page.goto("/settings?section=ai&part=skills");
  await tick(page, "bug-report").click();
  await expect(tick(page, "bug-report")).toBeChecked();
  const { panel, box } = await messageBox(page);

  await box.pressSequentially("/");
  const offers = panel.getByRole("listbox", { name: "Start with" });
  // The app's own two first, then the skills that are on.
  await expect(offers.getByRole("option")).toHaveText([/^\/clear/, /^\/learn/, /^\/bug-report/]);
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  await expect(offers.getByRole("option", { selected: true })).toContainText("How a report on bugs is made.");
  await box.press("Enter");
  await expect(box).toHaveValue("/bug-report ");
  await expect(offers).toHaveCount(0);
  await box.pressSequentially("for SHOP");
  await box.press("Enter");
  await expect(panel.getByText("By bug-report, which you named: Count the open bugs.")).toBeVisible();
  await expect(panel.getByText("With the skill bug-report")).toBeVisible();
  await expect(panel.getByText("/bug-report for SHOP")).toBeVisible();

  // Escape closes the list and leaves the words; typing on opens it again.
  await box.pressSequentially("/b");
  await expect(offers).toBeVisible();
  await box.press("Escape");
  await expect(offers).toHaveCount(0);
  await expect(box).toHaveValue("/b");
  await box.fill("");

  // Off: the message isn't sent, and its words stay in the box.
  await tick(page, "bug-report").click();
  await expect(tick(page, "bug-report")).not.toBeChecked();
  expect(await linesOf(request)).not.toHaveProperty(["ai.skills.on"]);
  await ask(page, "/bug-report again");
  await expect(panel.getByRole("alert")).toContainText("Your message wasn't sent. The skill bug-report isn't switched on.");
  await expect(box).toHaveValue("/bug-report again");
});

test("a skill the agent writes shows whole, waits for my click, and one click switches it on too", async ({ page, request }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Write a skill weekly: How the week is summed up. Steps: 1. Count what's done.");
  await expect(panel.getByText("I wrote it down. It waits for your click on Save.")).toBeVisible();
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Proposed a new skill: weekly");
  const written = card(panel, "A new skill: weekly");
  await expect(written).toContainText("How the week is summed up.");
  await expect(written).toContainText("1. Count what's done.");
  await expect(written).toContainText("The agent's reason: Asked for in the chat.");
  expect(await textOf(request, "weekly")).toBeNull();

  // It waits in Settings too, and the menu says so.
  await expect(menuLink(page)).toHaveAccessibleName("Settings: 1 skill from the agent wants looking at");
  await menuLink(page).click();
  await expect(page).toHaveURL(/section=ai&part=skills/);
  const fromAgent = page.getByRole("main").getByRole("region", { name: "From the agent" });
  await card(fromAgent, "A new skill: weekly").getByRole("button", { name: "Save and switch on" }).click();
  await expect(fromAgent).toHaveCount(0);
  await expect(menuLink(page)).toHaveAccessibleName("Settings");
  await expect(tick(page, "weekly")).toBeChecked();
  await expect(written.getByRole("status")).toHaveText("Saved. The skill is on.");
  expect(await textOf(request, "weekly")).toBe("---\nname: weekly\ndescription: How the week is summed up.\n---\n\n1. Count what's done.\n");
  await ask(page, "Use the skill weekly.");
  await expect(panel.getByText("By weekly: 1. Count what's done.")).toBeVisible();

  // A change to it: what was there and what comes in its place.
  await ask(page, "In the skill weekly, Count what's done. becomes Count what's done and what's late.");
  const changed = card(panel, "Change the skill weekly");
  await expect(changed).toContainText("Was");
  await expect(changed).toContainText("Count what's done and what's late.");
  await changed.getByRole("button", { name: "Don't save" }).click();
  await expect(changed.getByRole("status")).toHaveText("Not saved");
  expect(await textOf(request, "weekly")).toContain("1. Count what's done.\n");
});

test("with asking switched off it's saved at once, wants looking at, and is off until I switch it on", async ({ page, request }) => {
  await page.goto("/settings?section=ai&part=skills");
  const asks = page.getByRole("main").getByRole("switch", { name: "Ask before saving a skill", exact: true });
  await expect(asks).toBeChecked();
  await asks.click();
  await expect(page.getByRole("main").locator('[data-setting="ai.skills.askBeforeSaving"]').getByRole("status")).toHaveText("Saved.");
  const panel = await ask(page, "Write a skill weekly: How the week is summed up. Steps: 1. Count what's done.");
  await expect(panel.getByText("I wrote it down and saved it, as you switched asking off.")).toBeVisible();
  expect(await textOf(request, "weekly")).toContain("1. Count what's done.");
  const written = card(panel, "A new skill: weekly");
  await expect(written.getByRole("status")).toHaveText("Saved without asking: you switched asking off. The skill is off.");
  await expect(tick(page, "weekly")).not.toBeChecked();

  const fromAgent = page.getByRole("main").getByRole("region", { name: "From the agent" });
  await fromAgent.getByRole("button", { name: "Seen" }).click();
  await expect(fromAgent).toHaveCount(0);
  await written.getByRole("button", { name: "Switch it on" }).click();
  await expect(tick(page, "weekly")).toBeChecked();
});

test("a skill is removed with its folder once I say so, also one that's on, and one whose folder is gone is switched off", async ({ page, request }) => {
  await put(request, "bug-report/SKILL.md", REPORT);
  await page.goto("/settings?section=ai&part=skills");
  await tick(page, "bug-report").click();
  await expect(tick(page, "bug-report")).toBeChecked();
  await row(page, "bug-report").getByRole("button", { name: "Remove bug-report" }).click();
  await page.getByRole("dialog", { name: "Remove bug-report?" }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("main").getByText("No skills yet")).toBeVisible();
  expect(await textOf(request, "bug-report")).toBeNull();
  expect(await linesOf(request)).not.toHaveProperty(["ai.skills.on"]);

  expect((await request.patch(`${API}/api/settings`, { data: { set: { "ai.skills.on": ["gone"] } } })).ok()).toBe(true);
  await expect(row(page, "gone")).toContainText("there's no such folder");
  await tick(page, "gone").click();
  await expect(page.getByRole("main").getByText("No skills yet")).toBeVisible();
});

test("Use skills switched off, the agent has none and / offers none", async ({ page, request }) => {
  await put(request, "bug-report/SKILL.md", REPORT);
  await page.goto("/settings?section=ai&part=skills");
  await tick(page, "bug-report").click();
  await page.getByRole("main").getByRole("switch", { name: "Use skills", exact: true }).click();
  await expect(page.getByRole("main").locator('[data-setting="ai.skills.enabled"]').getByRole("status")).toHaveText("Saved.");
  const panel = await ask(page, "Use the skill bug-report now.");
  await expect(panel.getByText("I have no skills.")).toBeVisible();
  const { box } = await messageBox(page);
  await box.pressSequentially("/");
  await expect(panel.getByRole("listbox", { name: "Start with" }).getByRole("option")).toHaveText([/^\/clear/, /^\/learn/]);
});
