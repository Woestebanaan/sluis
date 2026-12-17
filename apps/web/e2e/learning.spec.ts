/**
 * Learning from a conversation (PLAN.md M29, step 2), in the agent's sidebar and where its
 * proposals wait: /learn looks back at the open conversation and proposes what to keep, or says
 * there's nothing; what it came to stays in the conversation, and the conversation goes on after
 * it; a proposal elsewhere says which conversation it's from and opens it. The e2e agent's model
 * is scripted: "Next time, …" is worth keeping and nothing else is. By itself it looks back ten
 * minutes after the last message, which the agent's own tests hold (look-back.test.ts).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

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

const card = (within: Locator, title: string) => within.getByRole("region", { name: title, exact: true });
async function messageBox(page: Page) {
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  return { panel, box };
}
/** Sends a message. `answered` waits for the answer to it, the given one of the conversation. */
async function say(page: Page, text: string, answered?: number) {
  const { panel, box } = await messageBox(page);
  await box.fill(text);
  await box.press("Enter");
  if (answered) await expect(panel.locator('[data-role="assistant"]')).toHaveCount(answered);
  if (answered) await expect(panel.getByRole("button", { name: "Stop" })).toHaveCount(0);
  return panel;
}

test("/learn proposes what's worth keeping, which waits for my click, and stays in the conversation", async ({ page }) => {
  await page.goto("/views/list");
  await say(page, "Next time, sprints run two weeks.", 1);
  await say(page, "Next time, the steps for web-pages: open it, then search it.", 2);
  const panel = await say(page, "/learn");
  const looked = panel.getByRole("region", { name: "Looked back" });
  await expect(looked).toContainText("Worth keeping for later ones, if you agree:");
  await expect(card(looked, "A new skill: web-pages")).toContainText("open it, then search it.");
  const fact = looked.getByRole("region").filter({ hasText: "sprints run two weeks." });
  await fact.getByRole("button", { name: "Save", exact: true }).click();
  await expect(fact.getByRole("status")).toHaveText("Saved");
  // The words themselves aren't a message, and the conversation goes on.
  await expect(panel.getByText("/learn", { exact: true })).toHaveCount(0);
  await say(page, "How many bugs are open?", 3);
  await page.reload();
  await messageBox(page);
  await expect(fact.getByRole("status")).toHaveText("Saved");
  await expect(card(looked, "A new skill: web-pages").getByRole("button", { name: "Don't save" })).toBeVisible();
});

test("/learn with nothing to keep says so, and with nothing said yet asks the model nothing", async ({ page }) => {
  await page.goto("/views/list");
  const panel = await say(page, "/learn");
  await expect(panel.getByText("There's nothing to look back at yet: ask something first.")).toBeVisible();
  await say(page, "How many bugs are open?", 1);
  await expect(panel.getByText("There's nothing to look back at yet")).toHaveCount(0);
  await say(page, "/learn");
  await expect(panel.getByRole("region", { name: "Looked back" })).toHaveText("Looked back at this conversation: nothing to keep.");
});

test("while it looks back a message waits its turn, and Stop stops it", async ({ page }) => {
  await page.goto("/views/list");
  await say(page, "Take your time.", 1);
  const panel = await say(page, "/learn");
  await expect(panel.getByRole("status").filter({ hasText: "Looking back at this conversation…" })).toBeVisible();
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(panel.getByText("Looking back at this conversation…")).toHaveCount(0);
  await expect(panel.getByRole("region", { name: "Looked back" })).toHaveCount(0);

  await say(page, "/learn");
  await expect(panel.getByText("Looking back at this conversation…")).toBeVisible();
  await say(page, "How many bugs are open?");
  await expect(panel.locator('[data-role="assistant"]')).toHaveCount(1);
  await expect(panel.getByRole("region", { name: "Looked back" })).toBeVisible({ timeout: 10_000 });
  await expect(panel.locator('[data-role="assistant"]')).toHaveCount(2);
});

test("a proposal that waits elsewhere says which conversation it's from, and opens it", async ({ page }) => {
  await page.goto("/settings?section=skills");
  await say(page, "Next time, the steps for web-pages: open it, then search it.", 1);
  const panel = await say(page, "/learn");
  await expect(card(panel, "A new skill: web-pages")).toBeVisible();
  await panel.getByRole("button", { name: "New conversation" }).click();
  await expect(panel.getByText("then search it")).toHaveCount(0);
  const waiting = page.getByRole("main").getByRole("region", { name: "From the agent" });
  await expect(waiting).toContainText("From the conversation");
  await waiting.getByRole("button", { name: /^Next time, the steps for web-pages/ }).click();
  await expect(card(panel, "A new skill: web-pages")).toBeVisible();
});

test("looking back by itself is off until I switch it on", async ({ page, request }) => {
  await page.goto("/settings?section=skills");
  const byItself = page.getByRole("main").locator('[data-setting="skills.learnByItself"]');
  await expect(byItself.getByRole("switch")).not.toBeChecked();
  await byItself.getByRole("switch").click();
  await expect(byItself.getByRole("status")).toHaveText("Saved.");
  expect(((await (await request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines).toMatchObject({ "skills.learnByItself": true });
});
