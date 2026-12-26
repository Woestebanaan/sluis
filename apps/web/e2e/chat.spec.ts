/**
 * Milestone 6's flows, with the real agent on a scripted model (apps/agent/test/fake-llm.ts)
 * and the in-memory api: ask the agent for a draft, open its item from the step, apply it
 * there; show_view opens the right view; "Thinking…" while the model reasons. And the
 * conversation's own: kept and shared between windows, /clear, the queue behind an answer
 * that's still coming, and a sent message changed to start again from it.
 */
import type { Locator, Page } from "@playwright/test";
import { API, details, expect, test, toast } from "./support";

/** A sidebar eases to its new width when it collapses or expands: wait for that before measuring it. */
const settled = (sidebar: Locator) => sidebar.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished.catch(() => undefined))));

async function ask(page: Page, question: string) {
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  // Collapsed or not, once the page has drawn it.
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  await panel.getByRole("textbox", { name: "Message the agent" }).fill(question);
  await panel.getByRole("textbox", { name: "Message the agent" }).press("Enter");
  return panel;
}

/**
 * Keeps the agent's answers back until the test lets them go, so there's time to queue behind
 * one. With `failFirst`, the first one then comes back as a failure.
 */
async function holdAnswers(page: Page, { failFirst = false } = {}) {
  let letGo!: () => void;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  let fail = failFirst;
  await page.route("**/agent/chat", async (route) => {
    await held;
    if (fail) {
      fail = false;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "The model is away." }) });
      return;
    }
    // Stopped meanwhile: there's nobody left to answer.
    await route.continue().catch(() => undefined);
  });
  return letGo;
}

test("the message box holds the eye and Send inside it", async ({ page }) => {
  await page.goto("/views/list");
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  // Measured in one go, once the panel has opened.
  const inside = () =>
    box.evaluate((field) => {
      // The field's own frame, with its border, around the buttons too.
      const box = field.parentElement!;
      const frame = box.getBoundingClientRect();
      const panel = field.closest("form")!;
      if (box === panel || getComputedStyle(box).borderTopWidth === "0px") return "no frame of its own";
      return ["Share what's on screen with the agent", "Send"].map((name) => {
        const at = panel.querySelector(`[aria-label="${name}"]`)!.getBoundingClientRect();
        return at.left >= frame.left && at.right <= frame.right && at.top >= frame.top && at.bottom <= frame.bottom;
      });
    });
  await expect.poll(inside).toEqual([true, true]);
});

test("an empty conversation's examples follow what's selected once the eye is on, and a click asks one", async ({ page }) => {
  await page.goto("/views/list?focus=jira:jira/SHOP-14");
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  await expect(expand.or(panel.getByRole("textbox", { name: "Message the agent" }))).toBeVisible();
  if (await expand.isVisible()) await expand.click();

  // The eye is off: the agent doesn't see the screen, and the examples are the general ones, whatever is selected.
  const general = panel.getByRole("list", { name: "Examples" });
  await expect(general.getByRole("button")).toHaveText(["What am I working on this sprint?", "Which items are blocked?", "Which open items have no assignee?"]);

  // On: about the selected item, by its own name. Another item, other examples.
  await panel.getByRole("button", { name: "Share what's on screen with the agent" }).click();
  const about = panel.getByRole("list", { name: "About SHOP-14" });
  await expect(about.getByRole("button", { name: "Improve the description of SHOP-14" })).toBeVisible();
  await expect(general).toHaveCount(0);
  await details(page).getByRole("navigation", { name: "Parents" }).getByRole("link", { name: "SHOP-1" }).click();
  await expect(panel.getByRole("list", { name: "About SHOP-1" }).getByRole("button", { name: "What's under SHOP-1, and what's still open?" })).toBeVisible();

  // Nothing selected: one for the page, and the general ones.
  await details(page).getByRole("button", { name: "Clear selection" }).click();
  await expect(general.getByRole("button").first()).toHaveText("List the open bugs, highest priority first");

  // Off again, the general ones.
  await panel.getByRole("button", { name: "Share what's on screen with the agent" }).click();
  await expect(general.getByRole("button")).toHaveCount(3);

  // A click asks it, and the examples make way for the conversation.
  await general.getByRole("button", { name: "Which items are blocked?" }).click();
  await expect(panel.locator('[data-role="user"]')).toContainText("Which items are blocked?");
  await expect(general).toHaveCount(0);
});

test("the agent drafts a change, and its step opens the item, where I apply it", async ({ page }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Draft SHOP-14 to In Progress");

  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Drafted 1 change");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I drafted 1 change. Review and apply it in the item's details.");

  // Its step links to the item the change is about; the draft waits in its activity.
  await panel.getByRole("list", { name: "What the agent did" }).getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/[?&]focus=jira(%3A|:)jira(%2F|\/)SHOP-14/);
  await details(page).getByRole("tab", { name: "Activity" }).click();
  const draft = details(page).getByRole("region", { name: "Activity" }).locator("[id^=draft-]");
  await expect(draft).toContainText("SHOP-14 Show the delivery date on the cart page: set status to In Progress.");
  await expect(draft).toContainText("Drafted by the agent");
  await expect(draft).toContainText("Why: Asked for in the chat.");
  await draft.getByRole("button", { name: "Apply" }).click();
  await expect(toast(page, "Changed in Jira")).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Apply" })).toHaveCount(0);
});

test("the agent changes a draft that waits, such as a new item's parent, in the draft that makes it", async ({ page, request }) => {
  // A new item drafted in the app, without a parent.
  const made = await request.post(`${API}/api/drafts`, { data: { drafts: [{ op: { kind: "create", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "Export the report for the broker" } } }] } });
  expect(made.status()).toBe(201);
  const draftId = ((await made.json()) as { drafts: { id: string }[] }).drafts[0]!.id;
  await page.goto(`/views/list?focus=${encodeURIComponent(`new:${draftId}`)}`);
  await details(page).getByRole("tab", { name: "Parent and children" }).click();
  await expect(details(page).getByRole("tabpanel")).toContainText("No parent");

  const panel = await ask(page, `Make jira:jira/SHOP-1 the parent of new:${draftId}`);
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Changed a draft");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I changed the draft.");
  // The details follow: the same draft item, now under SHOP-1, still a draft for me to apply.
  await expect(details(page).getByRole("link", { name: /SHOP-1 Checkout redesign/ })).toBeVisible();
  await expect(details(page).getByRole("button", { name: "Apply" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`focus=new(%3A|:)${draftId}`));
});

test("the agent runs a field's agent at many items, drafts what it wrote, and its step says what came of it (PLAN.md M30)", async ({ page, request }) => {
  // Two items with a description to write a title from; SHOP-23 has none.
  const described = await request.post(`${API}/api/drafts`, {
    data: {
      drafts: [
        { op: { kind: "update", itemId: "jira:jira/SHOP-14", fields: { description: "Customers see when their order arrives before they pay. Show it under the total." } } },
        { op: { kind: "update", itemId: "jira:jira/SHOP-15", fields: { description: "Keep each customer's addresses for next time. Let them pick one at checkout." } } },
      ],
    },
  });
  expect(described.status()).toBe(201);
  await page.goto("/views/list");
  const panel = await ask(page, "Run the title agent at SHOP-14, SHOP-15 and SHOP-23");

  const steps = panel.getByRole("list", { name: "What the agent did" });
  await expect(steps).toContainText("Ran Title's agent at 3 items: drafted 2, 1 with nothing to suggest");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Title's agent drafted 2.");
  // The drafts are the agent's, with its agent's reason, and wait in the activity for Apply.
  await steps.getByRole("link", { name: "See the drafts" }).click();
  await expect(page).toHaveURL(/\/activity/);
  await page.goto(`/views/list?focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
  await details(page).getByRole("tab", { name: "Activity" }).click();
  const agents = details(page).getByRole("region", { name: "Activity" }).locator("[id^=draft-]").filter({ hasText: "Drafted by the agent" });
  await expect(agents).toHaveCount(1);
  await expect(agents).toContainText("Customers see when their order arrives before they pay");
  await expect(agents).toContainText("Why: Title's agent wrote it from the description.");
});

test("the items the agent names are links: an id opens it beside the page, a link goes where it says", async ({ page }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "List my items");
  const answer = panel.locator("[data-role=assistant]").last();
  await expect(answer).toContainText("SHOP-14 — Show the delivery date on the cart page");
  // Only what can be an item here: UTF-8 and code stay words, and so does GitHub's issue while no Project is read.
  await expect(answer).toContainText("In GitHub: acme/storefront#12.");
  await expect(answer.getByRole("link")).toHaveText(["SHOP-14", "#1220", "the graph at SHOP-1"]);

  await answer.getByRole("link", { name: "#1220" }).click();
  await expect(page).toHaveURL(/\/views\/list\?focus=ado(%3A|:)azureDevOps(%2F|\/)1220$/);
  await expect(details(page)).toContainText("Upgrade the payment SDK");
  await answer.getByRole("link", { name: "SHOP-14" }).click();
  await expect(page).toHaveURL(/\/views\/list\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
  await expect(details(page)).toContainText("Show the delivery date on the cart page");

  // A link it wrote into the app opens in place, with the item in the details.
  await answer.getByRole("link", { name: "the graph at SHOP-1" }).click();
  await expect(page).toHaveURL(/\/views\/graph\?focus=jira(%3A|:)jira(%2F|\/)SHOP-1$/);
  await expect(details(page)).toContainText("Checkout redesign");
  await expect(panel.locator("[data-role=user]")).toHaveCount(1);
});

test("a GitHub issue the agent names is a link once a Project is read: owner/repository#number, whole (PLAN.md M34)", async ({ page }) => {
  // The test data has no GitHub Project, so what the app knows of the synced projects gets one here.
  await page.route("**/api/meta", async (route) => {
    const response = await route.fetch();
    const meta = (await response.json()) as { projects: Record<string, unknown>[] };
    const project = { ...meta.projects[0], source: "github", key: "acme/1" };
    await route.fulfill({ response, json: { ...meta, projects: [...meta.projects, project] } });
  });
  await page.goto("/views/list");
  const panel = await ask(page, "List my items");
  const answer = panel.locator("[data-role=assistant]").last();
  await expect(answer.getByRole("link")).toHaveText(["SHOP-14", "#1220", "the graph at SHOP-1", "acme/storefront#12"]);

  // It opens the details at the issue: its # is part of the id, not where the address ends.
  await answer.getByRole("link", { name: "acme/storefront#12" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("focus")).toBe("gh:acme/storefront#12");
  expect(new URL(page.url()).hash).toBe("");
});

test("two windows show the same conversation, as it goes", async ({ page, browser }, info) => {
  // One window, with nothing asked yet.
  await page.goto("/views/list");
  const panel = page.getByRole("complementary", { name: "Agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await panel.getByRole("button", { name: "Expand the agent" }).click();
  await expect(box).toBeVisible();

  // Another, in a browser of its own, so nothing is shared but the api.
  const otherContext = await browser.newContext({ baseURL: info.project.use.baseURL!, viewport: { width: 1440, height: 900 } });
  const other = await otherContext.newPage();
  await other.goto("/views/board");
  const otherPanel = other.getByRole("complementary", { name: "Agent" });
  const otherBox = otherPanel.getByRole("textbox", { name: "Message the agent" });
  await otherPanel.getByRole("button", { name: "Expand the agent" }).click();
  await expect(otherBox).toBeVisible();
  const askInOther = async (question: string) => {
    await otherBox.fill(question);
    await otherBox.press("Enter");
  };

  // Asked in the other window, it's in the first too, without loading it again.
  await askInOther("Hello from the other window");
  await expect(panel.locator("[data-role=user]")).toHaveText(["Hello from the other window"]);
  await expect(panel.locator("[data-role=assistant]")).toContainText("I can search work items");
  // And back.
  await box.fill("List my items");
  await box.press("Enter");
  await expect(otherPanel.locator("[data-role=user]")).toHaveText(["Hello from the other window", "List my items"]);
  await expect(otherPanel.locator("[data-role=assistant]").last()).toContainText("Two of yours");

  // A new conversation in the other window: the first follows once something's asked in it, but
  // not while I'm typing there; it does once the box is empty again.
  await box.fill("Half a question");
  await otherPanel.getByRole("button", { name: "New conversation" }).click();
  await askInOther("Second thread");
  await expect(otherPanel.locator("[data-role=assistant]")).toHaveCount(1);
  await expect(panel.locator("[data-role=user]")).toHaveText(["Hello from the other window", "List my items"]);
  await box.fill("");
  await expect(panel.locator("[data-role=user]")).toHaveText(["Second thread"]);

  // Opened again, either one shows the conversation used last.
  await other.reload();
  const expand = otherPanel.getByRole("button", { name: "Expand the agent" });
  await expect(expand.or(otherBox)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  await expect(otherPanel.locator("[data-role=user]")).toHaveText(["Second thread"]);

  // All deleted in the other window: a new conversation in the first too.
  await otherPanel.getByRole("button", { name: "Earlier conversations" }).click();
  await other.getByRole("menuitem", { name: "Delete all conversations" }).click();
  await other.getByRole("menuitem", { name: /Click again/ }).click();
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  await expect(panel.getByText("Ask about your work items")).toBeVisible();
  await otherContext.close();
});

test("show_view opens the view the agent picked", async ({ page }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Open the graph for SHOP-1");
  await expect(page).toHaveURL(/\/views\/graph\?focus=jira%3Ajira%2FSHOP-1/);
  await expect(page.getByRole("complementary", { name: "Work item details" })).toContainText("Checkout redesign");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I opened it for you.");

  await ask(page, "Open the board");
  await expect(page).toHaveURL(/\/views\/board\?query=/);
  await expect(panel.getByText("Opened the board")).toBeVisible();
  // The agent is told how many items the view's filters find, so it can tell a view that came out wrong.
  await expect(panel.locator("[data-role=assistant]").last()).toContainText(/I opened it for you: [1-9]\d* items\./);
  // The chat stays open, with the conversation, as the views change.
  await expect(panel.locator("[data-role=user]")).toHaveCount(2);
});

test("read_settings reads this app's own settings, and show_setting opens a setting's row for me to change (PLAN.md M33)", async ({ page }) => {
  await page.goto("/views/list");
  // The sample data's write token for Azure DevOps isn't saved: what's wrong is said in its section, Azure DevOps first as on the page.
  const panel = await ask(page, "Check the settings");
  await expect(panel.getByText("Read the settings").first()).toBeVisible();
  await expect(panel.locator("[data-role=assistant]").last()).toContainText(/Something is wrong in Connections(, AI)?: The secret azure-devops\.write isn't saved/);

  await ask(page, "Check the settings for terminals");
  await expect(panel.getByText("Read the settings: Terminals")).toBeVisible();
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I read Terminals: 4 settings.");

  await ask(page, "Show the setting terminals.removeAfterHours");
  await expect(page).toHaveURL(/\/settings\?section=terminals&setting=terminals\.removeAfterHours/);
  await expect(panel.getByText("Opened Remove an ended terminal after in Settings")).toBeVisible();
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I opened it in Settings, for you to change there.");

  // An id that isn't a setting opens nothing, and the model is told so.
  await ask(page, "Show the setting no.such");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("That didn't work: There's no setting no.such.");
});

test("propose_settings puts a change on a card, and only my Apply changes the setting (PLAN.md M33)", async ({ page, request }) => {
  const setting = async () => ((await (await request.get(`${API}/api/settings`)).json()) as { values: Record<string, unknown> }).values["terminals.removeAfterHours"];
  const before = await setting();
  await page.goto("/views/list");
  const panel = await ask(page, "Propose the setting terminals.removeAfterHours: 48");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText(`I proposed Remove an ended terminal after: ${String(before)} → 48. It waits for your Apply.`);
  await expect(panel.getByText("Proposed a change to a setting: it waits for your Apply")).toBeVisible();
  const card = panel.getByRole("region", { name: "A change to the settings the agent proposed: Remove an ended terminal after" });
  await expect(card).toContainText("The agent's reason: You asked for terminals.removeAfterHours to be 48.");
  await expect(card.getByRole("link", { name: "Remove an ended terminal after" })).toHaveAttribute("href", /\/settings\?section=terminals&setting=terminals\.removeAfterHours/);
  // Nothing changed before my click.
  expect(await setting()).toBe(before);
  await card.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(card.getByRole("status")).toHaveText("Applied");
  expect(await setting()).toBe(48);
  await expect(card.getByRole("button", { name: "Apply", exact: true })).toHaveCount(0);

  // One only I change can't be proposed: the model is told to open it instead, and no card comes.
  await ask(page, "Propose the setting connections.jira.address: \"https://elsewhere.example.com\"");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("That didn't work: Nothing was proposed. Jira's address (connections.jira.address) is one only the person changes");
  await expect(panel.getByRole("region", { name: /A change to the settings the agent proposed/ })).toHaveCount(1);

  // A line whose setting changed since waits: Apply can't be clicked, and the card says why. Don't apply says no.
  await ask(page, "Propose a reset of terminals.removeAfterHours");
  const reset = panel.getByRole("region", { name: /A change to the settings the agent proposed/ }).last();
  await expect(reset).toContainText("Becomes (its default)");
  expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.removeAfterHours": 6 } } })).ok()).toBe(true);
  await page.reload();
  const again = page.getByRole("complementary", { name: "Agent" }).getByRole("region", { name: /A change to the settings the agent proposed/ }).last();
  await expect(again).toContainText("Changed since the agent proposed this: it's 6 now.");
  await expect(again.getByRole("button", { name: "Apply", exact: true })).toBeDisabled();
  await again.getByRole("button", { name: "Don't apply" }).click();
  await expect(again.getByRole("status")).toHaveText("Not applied");
  expect(await setting()).toBe(6);
});

test("shows Thinking… while the model reasons, and never the reasoning itself", async ({ page }) => {
  await page.goto("/views/list");
  const panel = await ask(page, "Think hard about the backlog");
  await expect(panel.getByRole("status").filter({ hasText: "Thinking…" })).toBeVisible();
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Done thinking.");
  await expect(panel.getByText("Thinking…")).toHaveCount(0);
  await expect(panel).not.toContainText("Let me think about this");
});

test("collapses to a strip on the edge, beside the details, and keeps the conversation", async ({ page }) => {
  await page.goto("/views/list?focus=jira%3Ajira%2FSHOP-14");
  const panel = await ask(page, "Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");

  await panel.getByRole("button", { name: "Collapse the agent" }).click();
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  await expect(expand).toBeVisible();
  await expect(panel.getByRole("textbox", { name: "Message the agent" })).toBeHidden();
  await settled(panel);
  const strip = await panel.boundingBox();
  expect(strip!.width).toBeLessThan(60);
  expect(strip!.x + strip!.width).toBeGreaterThanOrEqual((page.viewportSize()?.width ?? 0) - 1);
  // The details sit to its left, whole.
  const sidebar = await details(page).boundingBox();
  expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(strip!.x + 1);

  // Collapsed stays collapsed on the next visit, and the conversation is there when it opens.
  await page.reload();
  await expect(expand).toBeVisible();
  await expand.click();
  await expect(panel.locator("[data-role=user]")).toContainText("Find checkout");
  await expect(panel.getByRole("textbox", { name: "Message the agent" })).toBeVisible();
});

test("is resized from its left edge like the details and remembers it, and Ctrl+B leaves it alone", async ({ page }) => {
  await page.goto("/views/list?focus=jira%3Ajira%2FSHOP-14");
  const panel = page.getByRole("complementary", { name: "Agent" });
  await panel.getByRole("button", { name: "Expand the agent" }).click();
  const edge = panel.getByRole("separator", { name: "Resize the agent" });
  await expect(edge).toHaveAttribute("aria-valuenow", "400");
  await edge.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(edge).toHaveAttribute("aria-valuenow", "432");
  await settled(panel);
  expect((await panel.boundingBox())!.width).toBeCloseTo(432, 0);
  await page.reload();
  await expect(panel.getByRole("separator", { name: "Resize the agent" })).toHaveAttribute("aria-valuenow", "432");

  // Ctrl+B collapses and expands the details, never the agent.
  await expect(details(page)).toHaveAttribute("data-state", "expanded");
  await page.keyboard.press("Control+b");
  await expect(details(page)).toHaveAttribute("data-state", "collapsed");
  await expect(panel).toHaveAttribute("data-state", "expanded");
  await page.keyboard.press("Control+b");
  await expect(details(page)).toHaveAttribute("data-state", "expanded");
  await expect(panel).toHaveAttribute("data-state", "expanded");
});

test("the command menu asks the agent, which expands and answers", async ({ page }) => {
  await page.goto("/views/list");
  const panel = page.getByRole("complementary", { name: "Agent" });
  await expect(panel).toHaveAttribute("data-state", "collapsed");
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  const menu = page.getByRole("dialog", { name: "Search or run a command" });
  await menu.getByRole("combobox").fill("Find checkout");
  await menu.getByRole("option", { name: "Ask the agent “Find checkout”" }).click();
  await expect(panel).toHaveAttribute("data-state", "expanded");
  await expect(panel.locator("[data-role=user]")).toContainText("Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
});

test("keeps the conversation: after a reload, in the history, until it's deleted", async ({ page }) => {
  await page.goto("/views/list");
  const saved = page.waitForResponse((response) => /\/api\/chats\//.test(response.url()) && response.request().method() === "PUT");
  const panel = await ask(page, "Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
  expect((await saved).ok()).toBe(true);

  await page.reload();
  await expect(panel.locator("[data-role=user]")).toHaveCount(1);
  await expect(panel.locator("[data-role=user]")).toContainText("Find checkout");
  await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Searched");

  await panel.getByRole("button", { name: "New conversation" }).click();
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  await ask(page, "Hello");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I can search work items");

  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  // Each conversation, with its own × to delete it, then Delete all.
  await expect(page.getByRole("menuitem")).toHaveCount(5);
  const names = await page.getByRole("menuitem").evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? item.textContent));
  expect(names.map((name) => name?.replace(/\d+ \w+ ago$|just now$/, "").trim())).toEqual(["Hello", "Delete “Hello”", "Find checkout", "Delete “Find checkout”", "Delete all conversations"]);
  await page.getByRole("menuitem", { name: /^Find checkout/ }).click();
  await expect(panel.locator("[data-role=user]")).toHaveCount(1);
  await expect(panel.locator("[data-role=user]")).toContainText("Find checkout");

  // An × deletes that one; the menu stays open for the next.
  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  await page.getByRole("menuitem", { name: "Delete “Hello”" }).click();
  await expect(page.getByRole("menuitem", { name: /^Hello/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: /^Find checkout/ })).toBeVisible();

  // Delete all asks once more, then starts a new conversation.
  await page.getByRole("menuitem", { name: "Delete all conversations" }).click();
  await page.getByRole("menuitem", { name: /Delete the one conversation\? Click again/ }).click();
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  await expect(page.getByRole("menuitem", { name: /^None yet/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Delete all conversations" })).toBeDisabled();
});

test("/clear starts a new conversation, keeps the last one in the history, and asks the agent nothing", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/agent/chat")) asked.push(request.postData() ?? "");
  });
  await page.goto("/views/list");
  const saved = page.waitForResponse((response) => /\/api\/chats\//.test(response.url()) && response.request().method() === "PUT");
  const panel = await ask(page, "Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
  expect((await saved).ok()).toBe(true);
  const questions = asked.length;

  await ask(page, "/clear");
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  await expect(panel.getByRole("list", { name: "Examples" })).toBeVisible();
  // The cursor stays in the message box, for the next question.
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  // In a new conversation already, it only empties the box.
  await box.fill("/clear");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  expect(asked).toHaveLength(questions);

  // The last one is kept.
  await panel.getByRole("button", { name: "Earlier conversations" }).click();
  await page.getByRole("menuitem", { name: /^Find checkout/ }).click();
  await expect(panel.locator("[data-role=user]")).toContainText("Find checkout");

  // From the command menu too.
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  const menu = page.getByRole("dialog", { name: "Search or run a command" });
  await menu.getByRole("combobox").fill("/clear");
  await menu.getByRole("option", { name: "Ask the agent “/clear”" }).click();
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  expect(asked).toHaveLength(questions);
});

test("/clear typed while the agent answers stays in the new conversation once the answer is saved", async ({ page }) => {
  await page.goto("/views/list");
  const saved = page.waitForResponse((response) => /\/api\/chats\//.test(response.url()) && response.request().method() === "PUT");
  const panel = await ask(page, "Think hard about the backlog");
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  // Words in the box hold back following a newer save, this answer's own too.
  await box.fill("/clear");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Done thinking.");
  // While the agent answered, Enter would have done nothing.
  await expect(box).toHaveValue("/clear");
  expect((await saved).ok()).toBe(true);
  await page.waitForTimeout(500); // The history, refreshed by the save.
  await box.press("Enter");
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
});

test("/clear sent while the answer is still being saved stays in the new conversation", async ({ page }) => {
  // A slow save: its answer comes after the new conversation has started.
  await page.route(/\/api\/chats\//, async (route) => {
    if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.goto("/views/list");
  const saved = page.waitForResponse((response) => /\/api\/chats\//.test(response.url()) && response.request().method() === "PUT");
  const panel = await ask(page, "Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
  await expect(panel.getByRole("button", { name: "Send" })).toBeVisible();
  await ask(page, "/clear");
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
  expect((await saved).ok()).toBe(true);
  await page.waitForTimeout(700);
  await expect(panel.locator("[data-role=user]")).toHaveCount(0);
});

test("a message sent while the agent answers waits in the queue, where I change or discard it, and goes when the answer is done", async ({ page }) => {
  const letGo = await holdAnswers(page);
  await page.goto("/views/list");
  const panel = await ask(page, "Find checkout");
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  const queue = panel.getByRole("region", { name: "Queued messages" });
  await expect(panel.getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(queue).toHaveCount(0);

  // Enter queues it now, and so does the button that's beside Stop while there are words.
  await expect(panel.getByRole("button", { name: "Queue" })).toHaveCount(0);
  await box.fill("List my items");
  await box.press("Enter");
  await box.fill("What am I looking at?");
  await panel.getByRole("button", { name: "Queue" }).click();
  await box.fill("Think hard about the backlog");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await expect(queue.getByRole("listitem")).toHaveText(["List my items", "What am I looking at?", "Think hard about the backlog"]);
  await expect(queue.getByRole("status")).toHaveText("Queued, sent when the agent is done.");
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout"]);
  // A question that's being answered isn't open to change.
  await panel.locator("[data-role=user]").hover();
  await expect(panel.getByRole("button", { name: "Edit this message" })).toHaveCount(0);

  // One changed where it stands, with the cursor after its last word, and one discarded.
  await queue.getByRole("listitem").filter({ hasText: "List my items" }).getByRole("button", { name: "Edit" }).click();
  const editor = queue.getByRole("textbox", { name: "Edit your queued message" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("List my items");
  await editor.pressSequentially(", please");
  await expect(editor).toHaveValue("List my items, please");
  await editor.press("Enter");
  await queue.getByRole("listitem").filter({ hasText: "What am I looking at?" }).getByRole("button", { name: "Discard" }).click();
  await expect(queue.getByRole("listitem")).toHaveText(["List my items, please", "Think hard about the backlog"]);

  // The agent gets them one at a time, in the order they waited in.
  letGo();
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout", "List my items, please", "Think hard about the backlog"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Done thinking.");
  await expect(panel.locator("[data-role=assistant]").filter({ hasText: "Two of yours" })).toHaveCount(1);
  await expect(queue).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Send" })).toBeVisible();
});

test("the queue waits at the message I'm changing, and goes on once it's saved", async ({ page }) => {
  const letGo = await holdAnswers(page);
  await page.goto("/views/list");
  const panel = await ask(page, "Find checkout");
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  const queue = panel.getByRole("region", { name: "Queued messages" });
  await box.fill("List my items");
  await box.press("Enter");
  await queue.getByRole("button", { name: "Edit" }).click();
  const editor = queue.getByRole("textbox", { name: "Edit your queued message" });
  await editor.fill("What am I looking at?");

  // The answer it waited behind is done, and it's still mine to change.
  letGo();
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
  await page.waitForTimeout(500);
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout"]);
  // Escape leaves it as it was, and the sidebar open; then it goes.
  await editor.press("Escape");
  await expect(panel).toHaveAttribute("data-state", "expanded");
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout", "List my items"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
});

test("Stop keeps what's queued, and it waits until I send something", async ({ page }) => {
  const letGo = await holdAnswers(page);
  await page.goto("/views/list");
  const panel = await ask(page, "Think hard about the backlog");
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  const queue = panel.getByRole("region", { name: "Queued messages" });
  await box.fill("List my items");
  await box.press("Enter");
  await expect(queue.getByRole("listitem")).toHaveText(["List my items"]);

  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(queue.getByRole("status")).toHaveText("Queued, not sent: the last answer didn't finish.");
  await expect(queue.getByRole("button", { name: "Send now" })).toBeVisible();
  letGo();
  await page.waitForTimeout(500);
  await expect(panel.locator("[data-role=user]")).toHaveText(["Think hard about the backlog"]);
  await expect(queue.getByRole("listitem")).toHaveText(["List my items"]);

  // A new message goes behind what waits, and both go.
  await box.fill("What am I looking at?");
  await box.press("Enter");
  await expect(panel.locator("[data-role=user]")).toHaveText(["Think hard about the backlog", "List my items", "What am I looking at?"]);
  await expect(panel.locator("[data-role=assistant]").filter({ hasText: "Two of yours" })).toHaveCount(1);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I can't see what you have open.");
  await expect(queue).toHaveCount(0);
});

test("an answer that fails keeps what's queued until I say Send now", async ({ page }) => {
  const letGo = await holdAnswers(page, { failFirst: true });
  await page.goto("/views/list");
  const panel = await ask(page, "Find checkout");
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  const queue = panel.getByRole("region", { name: "Queued messages" });
  await box.fill("List my items");
  await box.press("Enter");
  await expect(queue.getByRole("listitem")).toHaveText(["List my items"]);

  letGo();
  await expect(panel.getByRole("alert").filter({ hasText: "The agent didn't answer" })).toBeVisible();
  await expect(queue.getByRole("status")).toHaveText("Queued, not sent: the last answer didn't finish.");
  await page.waitForTimeout(500);
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout"]);

  await queue.getByRole("button", { name: "Send now" }).click();
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout", "List my items"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await expect(queue).toHaveCount(0);
});

test("the command menu's question queues behind an answer that's still coming", async ({ page }) => {
  const letGo = await holdAnswers(page);
  await page.goto("/views/list");
  const panel = await ask(page, "Find checkout");
  await expect(panel.getByRole("button", { name: "Stop" })).toBeVisible();
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  const menu = page.getByRole("dialog", { name: "Search or run a command" });
  await menu.getByRole("combobox").fill("List my items");
  await menu.getByRole("option", { name: "Ask the agent “List my items”" }).click();
  await expect(panel.getByRole("region", { name: "Queued messages" }).getByRole("listitem")).toHaveText(["List my items"]);
  letGo();
  await expect(panel.locator("[data-role=user]")).toHaveText(["Find checkout", "List my items"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
});

test("a message I sent can be changed, and the conversation starts again from it", async ({ page, request }) => {
  await page.goto("/views/board?focus=jira%3Ajira%2FSHOP-14");
  await expect(details(page)).toContainText("Show the delivery date on the cart page");
  // The first question carries what's on screen.
  const panel = await ask(page, "Hello");
  const eye = panel.getByRole("button", { name: "Share what's on screen with the agent" });
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I can search work items");
  await eye.click();
  await ask(page, "Find checkout");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I found");
  await eye.click();
  await ask(page, "List my items");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
  const questions = panel.locator("[data-role=user]");
  await expect(questions).toHaveCount(3);

  // Its pencil opens it where it stands. Escape leaves it as it was, and the sidebar open.
  const second = questions.nth(1);
  await second.hover();
  await second.getByRole("button", { name: "Edit this message" }).click();
  const editor = panel.getByRole("textbox", { name: "Edit your message" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue("Find checkout");
  await expect(panel).toContainText("Sending replaces everything after this message.");
  await editor.fill("Something else");
  await editor.press("Escape");
  await expect(panel).toHaveAttribute("data-state", "expanded");
  await expect(editor).toHaveCount(0);
  await expect(questions.nth(1)).toContainText("Find checkout");
  await expect(questions).toHaveCount(3);

  // Sent, the conversation starts again from it: what came before stays, what came after goes.
  // It still carries what it said was on screen, though the eye is off now.
  await questions.nth(1).hover();
  await questions.nth(1).getByRole("button", { name: "Edit this message" }).click();
  await editor.fill("What am I looking at?");
  await editor.press("Enter");
  await expect(questions).toHaveCount(2);
  await expect(questions.first()).toContainText("Hello");
  await expect(questions.last()).toContainText("What am I looking at?");
  await expect(questions.last()).toContainText("Board · SHOP-14");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText('[On screen: the board; selected in the details: jira:jira/SHOP-14 "Show the delivery date on the cart page"]');
  await expect(panel).not.toContainText("Two of yours");

  // The first one changed: its words name the conversation, and that's what's kept.
  await questions.first().hover();
  await questions.first().getByRole("button", { name: "Edit this message" }).click();
  await editor.fill("List my items");
  await questions.first().getByRole("button", { name: "Send" }).click();
  await expect(questions).toHaveText(["List my items"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
  await expect.poll(async () => ((await (await request.get(`${API}/api/chats`)).json()) as { chats: { title: string }[] }).chats.map((chat) => chat.title)).toEqual(["List my items"]);
  await page.reload();
  await expect(questions).toHaveText(["List my items"]);
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("Two of yours");
});

test("tells the agent what's on screen once the eye is on, and remembers it", async ({ page }) => {
  await page.goto("/views/board?focus=jira%3Ajira%2FSHOP-14");
  await expect(page.getByRole("complementary", { name: "Work item details" })).toContainText("Show the delivery date on the cart page");
  const panel = await ask(page, "What am I looking at?");
  // Off at first: nothing goes with the question.
  await expect(panel.locator("[data-role=assistant]").last()).toContainText("I can't see what you have open.");
  await expect(panel.locator("[data-role=user]").last()).not.toContainText("Board");

  const eye = panel.getByRole("button", { name: "Share what's on screen with the agent" });
  await expect(eye).toHaveAttribute("aria-pressed", "false");
  await eye.hover();
  await expect(page.getByRole("tooltip")).toContainText("Doesn't see what's on screen");
  await expect(page.getByRole("tooltip")).toContainText("Click to send Board · SHOP-14 Show the delivery date on the cart page with each question.");

  await eye.click();
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  // A click closes the tooltip; it opens again once the pointer has left and comes back.
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toBeHidden();
  await eye.hover();
  await expect(page.getByRole("tooltip")).toContainText("Sees Board · SHOP-14 Show the delivery date on the cart page");
  await ask(page, "What am I looking at?");
  await expect(panel.locator("[data-role=assistant]").last()).toContainText('[On screen: the board; selected in the details: jira:jira/SHOP-14 "Show the delivery date on the cart page"]');
  await expect(panel.locator("[data-role=user]").last()).toContainText("Board · SHOP-14 Show the delivery date on the cart page");

  await page.reload();
  await expect(eye).toHaveAttribute("aria-pressed", "true");
});
