/**
 * The Settings page's sections, and the connections, the mapping and AI on it (PLAN.md milestone 24, and 25 for the mapping): what's saved shows,
 * a token goes in and is never shown again, saving and removing, what the form refuses, and the
 * rest of the app following: duplicate detection, the agent only while AI is on, the banner without a
 * connection. The e2e api saves for real into its in-memory database, sealed with keys it makes
 * as it starts (apps/api/src/e2e-server.ts); its tools stay pretend, so nothing leaves the machine.
 */
import { readFileSync } from "node:fs";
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

const connections = (page: Page) => page.getByRole("region", { name: "Connections" });
const tool = (page: Page, name: "Jira" | "Azure DevOps") => connections(page).getByRole("region", { name, exact: true });
const ai = (page: Page) => page.getByRole("region", { name: "AI", exact: true });
const mapping = (page: Page, name: "Jira" | "Azure DevOps") => page.getByRole("region", { name: `${name} mapping`, exact: true });
/** The list of sections beside the page. */
const sections = (page: Page) => page.getByRole("navigation", { name: "Settings" });

test.describe("the connections on the Settings page", () => {
  test("show what's saved, and of a token only that there is one", async ({ page }) => {
    await page.goto("/settings");
    const jira = tool(page, "Jira");
    await expect(jira).toContainText("Connected");
    await expect(jira).toContainText("Project SHOP. Read by the sync, and changed when you save, drag, create, delete or apply.");
    await expect(jira.getByLabel("Address")).toHaveValue("https://example.atlassian.net");
    await expect(jira.getByLabel("Account email")).toHaveValue("sanne@example.com");
    await expect(jira.getByLabel("Projects")).toHaveValue("SHOP");
    // The token's field is empty and says one is saved: the page never has it.
    await expect(jira.getByLabel("Read token", { exact: true })).toHaveValue("");
    await expect(jira.getByLabel("Read token", { exact: true })).toHaveAttribute("placeholder", "Saved. Type a new one to replace it.");
    await expect(jira.getByRole("button", { name: /^Read token runs out: (?!no day given).+/ })).toBeVisible();
    await expect(jira.getByRole("button", { name: "Write token runs out: no day given" })).toBeVisible();

    const ado = tool(page, "Azure DevOps");
    await expect(ado).toContainText("Read-only");
    await expect(ado.getByLabel("Organization")).toHaveValue("example");
    await expect(ado.getByLabel("Write token", { exact: true })).toHaveAttribute("placeholder", "Paste it here");

    // What the e2e api saved as tokens is nowhere in the page, nor in what it was sent.
    const sent = await (await page.request.get("/api/settings")).text();
    expect(sent).not.toContain("not-a-token");
    expect(await page.content()).not.toContain("not-a-token");
    await expect(connections(page)).toContainText("This sluis runs on sample data");
  });

  test("save a write token, which then only shows as saved, here and after a reload", async ({ page }) => {
    await page.goto("/settings");
    const ado = tool(page, "Azure DevOps");
    const save = ado.getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();

    await ado.getByLabel("Write token", { exact: true }).fill("pat-for-the-test");
    await ado.getByLabel("Projects").fill("Phoenix, Atlas");
    await save.click();

    await expect(ado.getByRole("status")).toHaveText("Saved.");
    await expect(ado).toContainText("Connected");
    await expect(ado).toContainText("Projects Phoenix, Atlas.");
    await expect(ado.getByLabel("Write token", { exact: true })).toHaveValue("");
    await expect(ado.getByLabel("Write token", { exact: true })).toHaveAttribute("placeholder", "Saved. Type a new one to replace it.");
    expect(await page.content()).not.toContain("pat-for-the-test");

    await page.reload();
    await expect(tool(page, "Azure DevOps")).toContainText("Connected");
    await expect(tool(page, "Azure DevOps").getByLabel("Projects")).toHaveValue("Phoenix, Atlas");
    expect(await (await page.request.get("/api/settings")).text()).not.toContain("pat-for-the-test");
  });

  test("take a saved token away when I say so, and keep it when I change my mind", async ({ page }) => {
    await page.goto("/settings");
    const jira = tool(page, "Jira");
    await jira.getByRole("button", { name: "Remove", exact: true }).last().click();
    await expect(jira).toContainText("Removed when you save.");
    await jira.getByRole("button", { name: "Keep", exact: true }).click();
    await expect(jira.getByRole("button", { name: "Save", exact: true })).toBeDisabled();

    await jira.getByRole("button", { name: "Remove", exact: true }).last().click();
    await jira.getByRole("button", { name: "Save", exact: true }).click();
    await expect(jira).toContainText("Read-only");
    await expect(jira.getByLabel("Write token", { exact: true })).toHaveAttribute("placeholder", "Paste it here");
  });

  test("say what's wrong with a form, at the field, and save nothing", async ({ page }) => {
    await page.goto("/settings");
    const ado = tool(page, "Azure DevOps");
    await ado.getByLabel("Organization").fill("https://dev.azure.com/example");
    await ado.getByLabel("Projects").fill(" , ");
    await ado.getByRole("button", { name: "Save", exact: true }).click();

    await expect(ado.getByRole("alert")).toContainText("Give only the organization's name");
    await expect(ado.getByRole("alert")).toContainText("Name at least one Azure DevOps project.");
    await expect(ado.getByLabel("Organization")).toHaveAttribute("aria-invalid", "true");

    await ado.getByRole("button", { name: "Cancel" }).click();
    await expect(ado.getByLabel("Organization")).toHaveValue("example");
    await expect(ado.getByRole("alert")).toHaveCount(0);
  });

  test("remove a connection only after asking, and say so everywhere once nothing is connected", async ({ page }) => {
    await page.goto("/settings");
    const jira = tool(page, "Jira");
    await jira.getByRole("button", { name: "Remove connection" }).click();
    await expect(jira.getByRole("group", { name: "Remove this connection?" })).toContainText("Remove Jira and its tokens?");
    await jira.getByRole("group", { name: "Remove this connection?" }).getByRole("button", { name: "Keep" }).click();
    await expect(jira).toContainText("Connected");

    await jira.getByRole("button", { name: "Remove connection" }).click();
    await jira.getByRole("group", { name: "Remove this connection?" }).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(jira).toContainText("Not connected");
    await expect(jira.getByLabel("Address")).toHaveValue("");
    await expect(jira.getByRole("button", { name: "Connect Jira" })).toBeDisabled();
    // Its token's day went with it, so the banner about it is gone.
    await expect(page.getByRole("alert").filter({ hasText: "The Jira token expires" })).toHaveCount(0);
  });
});

test.describe("This is me, under a connection", () => {
  const me = (page: Page, name: "Jira" | "Azure DevOps") => tool(page, name).getByLabel("This is me");

  test("is the read token's owner as the sync found them, or whom I picked, and says which", async ({ page }) => {
    await page.goto("/settings");
    await expect(me(page, "Jira")).toHaveText("Sanne de Vries (the read token's owner)");
    await expect(tool(page, "Jira")).toContainText("Found from the read token.");
    await expect(me(page, "Azure DevOps")).toHaveText("Sanne de Vries");
    await expect(tool(page, "Azure DevOps")).toContainText("You picked this yourself.");
  });

  test("lists the people the sync has seen in that tool, saves a pick at once, and the app follows", async ({ page }) => {
    await page.goto("/settings");
    const mine = async () => ((await (await page.request.get("/api/meta")).json()) as { me: string[] }).me;
    expect(await mine()).toEqual(["sanne@example.com"]);

    await me(page, "Azure DevOps").click();
    const options = page.getByRole("option");
    await expect(options.first()).toHaveText("The read token's owner (not found yet)");
    // Only people with work in Azure DevOps, by name.
    const names = (await options.allTextContents()).slice(1);
    expect(names.length).toBeGreaterThan(0);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const other = names.find((name) => name !== "Sanne de Vries")!;
    await page.getByRole("option", { name: other, exact: true }).click();

    await expect(me(page, "Azure DevOps")).toHaveText(other);
    await expect.poll(mine).toHaveLength(2);
    await page.reload();
    await expect(me(page, "Azure DevOps")).toHaveText(other);

    // Back to the token's owner, whom Azure DevOps didn't name here: only Jira's is me then.
    await me(page, "Azure DevOps").click();
    await page.getByRole("option", { name: "The read token's owner (not found yet)" }).click();
    await expect(tool(page, "Azure DevOps")).toContainText("Azure DevOps didn't say whose read token this is. Pick yourself");
    await expect.poll(mine).toEqual(["sanne@example.com"]);
  });

  test("isn't offered for a tool that isn't connected", async ({ page }) => {
    await page.goto("/settings");
    const jira = tool(page, "Jira");
    await jira.getByRole("button", { name: "Remove connection" }).click();
    await jira.getByRole("group", { name: "Remove this connection?" }).getByRole("button", { name: "Remove", exact: true }).click();
    await expect(jira).toContainText("Not connected");
    await expect(jira.getByLabel("This is me")).toHaveCount(0);
  });
});

test.describe("the mapping on the Settings page", () => {
  test("shows each tool's fields as sluis filled them in, with what the tool calls them and no board switched on", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await expect(jira).toContainText("In use");
    await expect(jira.getByLabel("Story points field")).toHaveValue("customfield_10016");
    await expect(jira.getByLabel("Story points field")).toHaveAccessibleDescription(/"Story point estimate" in Jira\./);
    await expect(jira.getByLabel("Sprint field")).toHaveValue("customfield_10020");
    await expect(jira.getByLabel("Rank field")).toHaveValue("customfield_10019");
    await expect(jira.getByLabel("Start date field")).toHaveValue("customfield_10015");
    await expect(jira.getByLabel("Issue types that count as another kind: name 1")).toHaveValue("Bug");
    await expect(jira).toContainText(/What Jira offers here is as sluis found it on /);
    // Which boards are read is mine to say: the ones there are, all off.
    for (const board of ["Read SHOP board (scrum, SHOP, board 42)", "Read SHOP support (kanban, SHOP, board 43)"]) await expect(jira.getByRole("switch", { name: board })).not.toBeChecked();
    await expect(jira.getByRole("button", { name: "Save Jira's mapping" })).toBeDisabled();

    const ado = mapping(page, "Azure DevOps");
    await expect(ado.getByLabel("Story points field")).toHaveValue("Microsoft.VSTS.Scheduling.StoryPoints");
    await expect(ado.getByLabel("Resolved counts as")).toHaveText("Still in progress");
    await expect(ado.getByRole("switch", { name: "Read Phoenix Team: Stories (Phoenix)" })).not.toBeChecked();
    await expect(ado.getByRole("switch", { name: "Read Phoenix Team: Epics (Phoenix)" })).not.toBeChecked();
  });

  test("takes another field the tool has at a click, and a board switched on, and keeps both", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await jira.getByRole("button", { name: "Story Points (customfield_10028)" }).click();
    await expect(jira.getByLabel("Story points field")).toHaveValue("customfield_10028");
    await jira.getByRole("switch", { name: "Read SHOP board (scrum, SHOP, board 42)" }).click();
    await jira.getByLabel("Other boards, by id").fill("57");
    await jira.getByRole("button", { name: "Save Jira's mapping" }).click();
    await expect(jira.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

    await page.reload();
    const again = mapping(page, "Jira");
    await expect(again.getByLabel("Story points field")).toHaveValue("customfield_10028");
    // The other field is the one on offer now.
    await expect(again.getByRole("button", { name: "Story point estimate (customfield_10016)" })).toBeVisible();
    await expect(again.getByRole("switch", { name: "Read SHOP board (scrum, SHOP, board 42)" })).toBeChecked();
    await expect(again.getByRole("switch", { name: "Read SHOP support (kanban, SHOP, board 43)" })).not.toBeChecked();
    await expect(again.getByLabel("Other boards, by id")).toHaveValue("57");
    const saved = (await (await page.request.get("/api/settings")).json()) as { mapping: { jira: { storyPointsField: string }; jiraBoards: number[]; azureDevOps: { boards: unknown[] } } };
    expect(saved.mapping.jira.storyPointsField).toBe("customfield_10028");
    expect(saved.mapping.jiraBoards).toEqual([42, 57]);
    // Azure DevOps's part is as it was.
    expect(saved.mapping.azureDevOps.boards).toEqual([]);
  });

  test("saves Azure DevOps's boards, another type's kind, and what Resolved counts as", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const ado = mapping(page, "Azure DevOps");
    await ado.getByRole("switch", { name: "Read Phoenix Team: Stories (Phoenix)" }).click();
    await ado.getByRole("button", { name: "Add a type" }).click();
    await ado.getByLabel("Work item types that count as another kind: name 2").fill("Issue");
    await ado.getByRole("combobox", { name: 'Work item types that count as another kind: what "Issue" counts as' }).click();
    await page.getByRole("option", { name: "Story", exact: true }).click();
    await ado.getByLabel("Resolved counts as").click();
    await page.getByRole("option", { name: "Done", exact: true }).click();
    await ado.getByRole("button", { name: "Save Azure DevOps's mapping" }).click();
    await expect(ado.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();

    const saved = (await (await page.request.get("/api/settings")).json()) as { mapping: { azureDevOps: { kinds: Record<string, string>; resolvedStatus: string; boards: unknown[] } } };
    expect(saved.mapping.azureDevOps).toMatchObject({ kinds: { Bug: "bug", Issue: "story" }, resolvedStatus: "done", boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] });
  });

  test("shows what was saved, with what I left empty filled in, and nothing left to save", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await jira.getByLabel("Rank field").fill("");
    await jira.getByLabel("Story points field").fill("  customfield_10028 ");
    // A board that's listed, typed by its id: it's the same board.
    await jira.getByLabel("Other boards, by id").fill("43");
    await jira.getByRole("button", { name: "Save Jira's mapping" }).click();
    await expect(jira.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(jira.getByLabel("Rank field")).toHaveValue("customfield_10019");
    await expect(jira.getByLabel("Story points field")).toHaveValue("customfield_10028");
    await expect(jira.getByRole("switch", { name: "Read SHOP support (kanban, SHOP, board 43)" })).toBeChecked();
    await expect(jira.getByLabel("Other boards, by id")).toHaveValue("");
    await expect(jira.getByRole("button", { name: "Save Jira's mapping" })).toBeDisabled();
    await expect(jira.getByRole("button", { name: "Cancel" })).toHaveCount(0);

    const ado = mapping(page, "Azure DevOps");
    await ado.getByLabel("Time zone of the dates").fill("");
    await ado.getByLabel("End date fields").fill("");
    await ado.getByRole("button", { name: "Save Azure DevOps's mapping" }).click();
    await expect(ado.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect(ado.getByLabel("Time zone of the dates")).toHaveValue("Europe/Amsterdam");
    await expect(ado.getByLabel("End date fields")).toHaveValue("Microsoft.VSTS.Scheduling.TargetDate, Microsoft.VSTS.Scheduling.DueDate, Microsoft.VSTS.Scheduling.FinishDate");
    await expect(ado.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  });

  test("says what's wrong at the field, saves nothing, and lets me go back to what was saved", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await jira.getByLabel("Story points field").fill("");
    await jira.getByRole("button", { name: "Save Jira's mapping" }).click();
    await expect(jira.getByLabel("Story points field")).toHaveAttribute("aria-invalid", "true");
    await expect(jira).toContainText("Name the field that holds an issue's story points, such as customfield_10016.");
    const saved = (await (await page.request.get("/api/settings")).json()) as { mapping: { jira: { storyPointsField: string } } };
    expect(saved.mapping.jira.storyPointsField).toBe("customfield_10016");

    await jira.getByRole("button", { name: "Cancel" }).click();
    await expect(jira.getByLabel("Story points field")).toHaveValue("customfield_10016");
    await expect(jira.getByRole("button", { name: "Save Jira's mapping" })).toBeDisabled();
  });

  test("has nothing to fill in for a tool that isn't connected, and says where to connect when none is", async ({ page }) => {
    await page.goto("/settings");
    for (const name of ["Jira", "Azure DevOps"] as const) {
      await tool(page, name).getByRole("button", { name: "Remove connection" }).click();
      await tool(page, name).getByRole("group", { name: "Remove this connection?" }).getByRole("button", { name: "Remove", exact: true }).click();
      await expect(tool(page, name)).toContainText("Not connected");
      if (name === "Jira") {
        // Azure DevOps is still there, and so is its part.
        await sections(page).getByRole("link", { name: "Mapping" }).click();
        await expect(mapping(page, "Azure DevOps")).toBeVisible();
        await expect(mapping(page, "Jira")).toHaveCount(0);
        await sections(page).getByRole("link", { name: "Connections" }).click();
      }
    }
    await sections(page).getByRole("link", { name: "Mapping" }).click();
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toContainText("Nothing is connected yet.");
    await expect(mapping(page, "Azure DevOps")).toHaveCount(0);
    // A tool's part goes with its connection: another site has other field ids.
    const saved = (await (await page.request.get("/api/settings")).json()) as { mapping: Record<string, unknown>; mappingFound: Record<string, unknown> };
    expect(saved.mapping).toEqual({ jiraBoards: [] });
    expect(saved.mappingFound).toEqual({});
  });

  test("says when the app runs on sample data, which doesn't use it", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toContainText("This sluis runs on sample data, which has a mapping of its own.");
  });
});

test.describe("the Settings page's sections", () => {
  test("are listed beside the page, one showing at a time, Connections first, with the section in the address", async ({ page }) => {
    await page.goto("/settings");
    await expect(sections(page).getByRole("link")).toHaveText(["Connections", "Secrets", "Mapping", "AI", "Planning", "Notifications", "Background jobs", "About"]);
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
    await expect(connections(page)).toBeVisible();

    for (const [link, region, address] of [
      ["Secrets", "Secrets", /\/settings\?section=secrets$/],
      ["Mapping", "Mapping", /\/settings\?section=mapping$/],
      ["AI", "AI", /\/settings\?section=ai$/],
      ["Planning", "Planning", /\/settings\?section=planning$/],
      ["Background jobs", "Background jobs", /\/settings\?section=jobs$/],
      ["About", "About sluis", /\/settings\?section=about$/],
      ["Connections", "Connections", /\/settings$/],
    ] as const) {
      await sections(page).getByRole("link", { name: link }).click();
      await expect(page).toHaveURL(address);
      await expect(sections(page).getByRole("link", { name: link })).toHaveAttribute("aria-current", "page");
      await expect(sections(page).locator('[aria-current="page"]')).toHaveCount(1);
      await expect(page.getByRole("main").getByRole("region", { name: region, exact: true })).toBeVisible();
      // One section at a time: the others aren't on the page.
      await expect(page.getByRole("main").locator('[data-slot="card"]')).toHaveCount(1);
    }
  });

  test("open on the section the address names, and on Connections when it names none that exists", async ({ page }) => {
    await page.goto("/settings?section=jobs");
    await expect(sections(page).getByRole("link", { name: "Background jobs" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("region", { name: "Background jobs" })).toBeVisible();
    await page.goto("/settings?section=nonsense");
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
  });

  test("going from section to section isn't a step to go back through", async ({ page }) => {
    await page.goto("/views/list");
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Settings" }).click();
    await sections(page).getByRole("link", { name: "AI" }).click();
    await sections(page).getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/settings\?section=about$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/views\/list/);
  });

  test("lie across the top on a narrow window", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 900 });
    await page.goto("/settings?section=ai");
    const list = await sections(page).boundingBox();
    const card = await ai(page).boundingBox();
    expect(list!.y + list!.height).toBeLessThanOrEqual(card!.y);
    await page.setViewportSize({ width: 1440, height: 900 });
    const beside = await sections(page).boundingBox();
    const wide = await ai(page).boundingBox();
    expect(beside!.x + beside!.width).toBeLessThanOrEqual(wide!.x);
  });

  test("say which version of sluis this is, and going there closes the selected item's details", async ({ page }) => {
    const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };
    await page.goto("/views/list?focus=jira:SHOP-14");
    const details = page.getByRole("complementary", { name: "Work item details" });
    await expect(details.getByRole("heading", { level: 2 })).toHaveText("Show the delivery date on the cart page");
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Settings" }).click();
    // The selected item stays behind: Settings isn't about an item.
    await expect(page).toHaveURL(/\/settings$/);
    await expect(details.getByRole("heading", { level: 2 })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Settings" })).toHaveAttribute("aria-current", "page");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/settings\?section=about$/);
    const about = page.getByRole("region", { name: "About sluis" });
    await expect(about).toContainText(`Versionv${version}`);
    // The commit git gives here; CI passes it in.
    await expect(about.locator("dd").nth(1)).toHaveText(/^[0-9a-f]{7}$/);
    // Back is the view as it was, with the item selected again.
    await page.goBack();
    await expect(page).toHaveURL(/\/views\/list\?focus=jira(%3A|:)SHOP-14$/);
    await expect(details.getByRole("heading", { level: 2 })).toHaveText("Show the delivery date on the cart page");
  
    // The command menu's Settings leaves the item behind too.
    const menu = page.getByRole("dialog", { name: "Search or run a command" });
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(menu).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await menu.getByRole("combobox").fill("settings");
    await page.getByRole("option", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(details.getByRole("heading", { level: 2 })).toHaveCount(0);
  });
});

test.describe("AI on the Settings page", () => {
  test("show the chat model, and save another one with a key that is never shown", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const chat = card.getByRole("region", { name: "Chat model" });
    await expect(chat.getByLabel("Address")).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    // The server there was asked for its models, and the saved one is among them.
    await expect(chat.getByRole("combobox", { name: "Model", exact: true })).toHaveText("fake");
    await expect(chat.getByLabel("Agent effort")).toHaveText("Low");
    // The judge's effort is a setting of duplicate detection, and sits there.
    await expect(card.getByRole("region", { name: "Duplicate detection" }).getByLabel("Judge effort")).toHaveText("Off (quickest)");
    await expect(chat.getByLabel("Judge effort")).toHaveCount(0);

    // A name the server takes but doesn't list is typed.
    await chat.getByRole("button", { name: "Type a name instead" }).click();
    await chat.getByRole("textbox", { name: "Model", exact: true }).fill("qwen3.8-27b");
    await chat.getByLabel("Key", { exact: true }).fill("llama-key-for-the-test");
    // The server doesn't say which levels that one has, so the usual ones are offered.
    await expect(chat).toContainText("The server doesn't say which levels this model has, so these are the usual ones.");
    await chat.getByLabel("Agent effort").click();
    await expect(page.getByRole("option")).toHaveText(["Low", "Medium", "High", "Extra high"]);
    await page.getByRole("option", { name: "Medium" }).click();
    await card.getByRole("button", { name: "Save", exact: true }).click();

    await expect(card.getByRole("status")).toHaveText("Saved.");
    await expect(chat.getByLabel("Key", { exact: true })).toHaveValue("");
    await expect(chat.getByLabel("Key", { exact: true })).toHaveAttribute("placeholder", "Saved. Type a new one to replace it.");
    expect(await page.content()).not.toContain("llama-key-for-the-test");

    await page.reload();
    // Still the saved name, though the server doesn't list it.
    await expect(ai(page).getByRole("region", { name: "Chat model" }).getByRole("combobox", { name: "Model", exact: true })).toHaveText("qwen3.8-27b (not in the server's list)");
    await expect(ai(page).getByRole("region", { name: "Chat model" }).getByLabel("Agent effort")).toHaveText("Medium");
    expect(await (await page.request.get("/api/settings")).text()).not.toContain("llama-key-for-the-test");
  });

  test("say on top that any server with OpenAI's API works, suggest llama.cpp, and have the key right under the address", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const note = card.getByRole("complementary", { name: "Which server to use" });
    await expect(note).toContainText("Any server that speaks OpenAI's API works here");
    await expect(note).toContainText("A suggestion: llama.cpp's llama-server on your own machine.");
    await expect(note.getByRole("link", { name: "llama.cpp" })).toHaveAttribute("href", "https://github.com/ggml-org/llama.cpp");

    const chat = card.getByRole("region", { name: "Chat model" });
    const top = async (name: string) => (await chat.getByLabel(name, { exact: true }).boundingBox())!.y;
    expect((await note.boundingBox())!.y).toBeLessThan((await chat.boundingBox())!.y);
    expect(await top("Address")).toBeLessThan(await top("Key"));
    expect(await top("Key")).toBeLessThan(await top("Model"));
    // Nothing in the fields' own words asks for llama.cpp.
    await expect(chat).not.toContainText("llama");
  });

  test("pick the model from the server's own list, and type it when the server gives none", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const chat = card.getByRole("region", { name: "Chat model" });
    const choice = chat.getByRole("combobox", { name: "Model", exact: true });
    await expect(chat).toContainText("From the server's own list.");
    await choice.click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await expect(choice).toHaveText("fake");

    // Typed instead, and back to the list: the name stays what it was.
    await chat.getByRole("button", { name: "Type a name instead" }).click();
    await expect(chat.getByRole("textbox", { name: "Model", exact: true })).toHaveValue("fake");
    await chat.getByRole("button", { name: "Choose from the server's list" }).click();
    await expect(choice).toHaveText("fake");

    // Nobody listens there: the reason is said, and the name is typed.
    await chat.getByLabel("Address").fill("http://127.0.0.1:9/v1");
    await expect(chat).toContainText("Nothing answers at 127.0.0.1:9. Check the address, and that the server is running. You can still type the model's name.");
    await expect(chat.getByRole("textbox", { name: "Model", exact: true })).toHaveValue("fake");
    await expect(choice).toHaveCount(0);

    // Back at the saved address, the list is there again.
    await card.getByRole("button", { name: "Cancel" }).click();
    await expect(choice).toBeVisible();
    await expect(chat).toContainText("From the server's own list.");
  });

  test("offer the effort levels the server names for the model, and load a model to ask when that's what it takes", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const chat = ai(page).getByRole("region", { name: "Chat model" });
    const model = chat.getByRole("combobox", { name: "Model", exact: true });
    const agent = chat.getByLabel("Agent effort");
    const duplicates = ai(page).getByRole("region", { name: "Duplicate detection" });
    const judge = duplicates.getByLabel("Judge effort");

    // The saved model's own levels: it has no medium, so none is offered.
    await expect(chat).toContainText("The levels are the ones the server names for this model.");
    await agent.click();
    await expect(page.getByRole("option")).toHaveText(["Low", "High", "Extra high"]);
    await page.keyboard.press("Escape");
    await judge.click();
    await expect(page.getByRole("option")).toHaveText(["Off (quickest)", "Low", "High", "Extra high"]);
    await page.getByRole("option", { name: "Extra high" }).click();
    await expect(judge).toHaveText("Extra high");

    // A model the server hasn't loaded: no levels to choose from until I have it loaded.
    await model.click();
    await page.getByRole("option", { name: "fake-unloaded" }).click();
    await expect(chat).toContainText("The server names a model's levels only while the model is loaded, and it isn't now.");
    await expect(agent).toBeDisabled();
    await expect(agent).toHaveText("Low");
    await chat.getByRole("button", { name: "Load the model and ask" }).click();
    await expect(chat).toContainText("The levels are the ones the server names for this model.");
    // The judge's level isn't one this model has: it stays, marked, until I pick another.
    await expect(judge).toHaveText("Extra high (not one of this model's)");
    await expect(duplicates).toContainText("This model has no “Extra high”. Pick a level it has.");
    await judge.click();
    await expect(page.getByRole("option")).toHaveText(["Extra high (not one of this model's)", "Off (quickest)", "Low", "Medium", "High"]);
    await page.getByRole("option", { name: "Medium" }).click();
    await expect(duplicates).not.toContainText("This model has no");

    await ai(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(ai(page).getByRole("status")).toHaveText("Saved.");
    await page.reload();
    // Saved by name. Asked again without loading, the server doesn't tell: what it named before is offered, and it can be asked again.
    await expect(model).toHaveText("fake-unloaded");
    await expect(judge).toHaveText("Medium");
    await expect(chat).toContainText("The levels are the ones the server named for this model when it last had it loaded.");
    await agent.click();
    await expect(page.getByRole("option")).toHaveText(["Low", "Medium", "High"]);
    await page.keyboard.press("Escape");
    await chat.getByRole("button", { name: "Load the model and ask again" }).click();
    await expect(chat).toContainText("The levels are the ones the server names for this model.");
  });

  test("give the embeddings server the same three fields, with a key that is never shown and a model from its list", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const chat = card.getByRole("region", { name: "Chat model" });
    const embeddings = card.getByRole("region", { name: "Embeddings model" });
    await expect(embeddings).toContainText("None yet, so the first step compares words only.");
    // Address, then the key, then the model, as for the chat model.
    const fields = await embeddings.locator("label").allTextContents();
    expect(fields).toEqual(["Address", "Key", "Model"]);

    // The chat model's server will do. Its list is asked for with the key I typed.
    await embeddings.getByLabel("Address").fill(await chat.getByLabel("Address").inputValue());
    await embeddings.getByLabel("Key", { exact: true }).fill("embeddings-key-for-the-test");
    const model = embeddings.getByRole("combobox", { name: "Model", exact: true });
    await model.click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("status")).toHaveText("Saved.");

    await expect(embeddings).toContainText("Compares items by meaning, for the first step.");
    await expect(embeddings.getByLabel("Key", { exact: true })).toHaveValue("");
    await expect(embeddings.getByLabel("Key", { exact: true })).toHaveAttribute("placeholder", "Saved. Type a new one to replace it.");
    expect(await page.content()).not.toContain("embeddings-key-for-the-test");
    await page.reload();
    await expect(ai(page).getByRole("region", { name: "Embeddings model" }).getByRole("combobox", { name: "Model", exact: true })).toHaveText("fake");
    expect(await (await page.request.get("/api/settings")).text()).not.toContain("embeddings-key-for-the-test");
  });

  test("say in three steps how a scan goes, and who does each", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const steps = card.getByRole("list", { name: "How a scan works" }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText("Finds the closest");
    await expect(steps.nth(0)).toContainText("By words only: no embeddings model yet");
    await expect(steps.nth(1)).toContainText("Judges each one");
    await expect(steps.nth(1)).toContainText("The chat model: fake");
    await expect(steps.nth(2)).toContainText("You decide");
    await expect(steps.nth(2)).toContainText("Nothing is linked or changed until you say so.");

    // The steps follow the form: with an embeddings model named, the first compares by meaning too.
    const embeddings = card.getByRole("region", { name: "Embeddings model" });
    await embeddings.getByLabel("Address").fill("http://127.0.0.1:9/v1");
    await embeddings.getByLabel("Model", { exact: true }).fill("qwen3-embedding-0.6b");
    await expect(steps.nth(0)).toContainText("By meaning and by words: qwen3-embedding-0.6b");
    // And without a chat model nobody judges.
    await card.getByRole("region", { name: "Chat model" }).getByLabel("Address").fill("");
    await expect(steps.nth(1)).toContainText("Nobody: no chat model yet, so they show by how alike their titles are");
  });

  test("refuse an address that isn't one", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const embeddings = card.getByRole("region", { name: "Embeddings model" });
    await embeddings.getByLabel("Address").fill("localhost:8081");
    await embeddings.getByLabel("Model", { exact: true }).fill("qwen3-embedding-0.6b");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("Give the model server's address, such as http://localhost:8080/v1.");
    await expect(embeddings.getByLabel("Address")).toHaveAttribute("aria-invalid", "true");
  });

  test("turn duplicate detection off for the whole app, and on again", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const embeddings = page.getByRole("region", { name: "Background jobs" }).locator('[data-job="embeddings"]');

    await card.getByRole("switch", { name: "Duplicate detection" }).click();
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("status")).toHaveText("Saved.");
    await sections(page).getByRole("link", { name: "Background jobs" }).click();
    await expect(embeddings).toContainText("Duplicate detection is off. It's turned on under AI.");

    await sections(page).getByRole("link", { name: "AI" }).click();
    await ai(page).getByRole("switch", { name: "Duplicate detection" }).click();
    await ai(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(ai(page).getByRole("status")).toHaveText("Saved.");
    await sections(page).getByRole("link", { name: "Background jobs" }).click();
    await expect(embeddings).not.toContainText("Duplicate detection is off.");
  });

  test("is off until it's turned on, and turned on only with a chat model", async ({ page, request }) => {
    // A new installation: AI off, so the app has no agent.
    const off = await request.put(`${API}/api/settings/ai`, { data: { enabled: false, chat: null, embeddings: null, duplicates: false } });
    expect(off.ok()).toBe(true);
    await page.goto("/settings?section=ai");
    const card = ai(page);
    const on = card.getByRole("switch", { name: "AI", exact: true });
    await expect(on).not.toBeChecked();
    await expect(card).toContainText("Off: sluis asks no model.");
    await expect(card.getByRole("region", { name: "Chat model" })).toHaveCount(0);
    await expect(card.getByRole("region", { name: "Embeddings model" })).toHaveCount(0);
    await expect(card.getByRole("complementary", { name: "Which server to use" })).toHaveCount(0);
    // Duplicate detection stays, by words.
    const steps = card.getByRole("list", { name: "How a scan works" }).getByRole("listitem");
    await expect(steps.nth(0)).toContainText("By words only: AI is off");
    await expect(steps.nth(1)).toContainText("Nobody: AI is off");

    // Turned on without a chat model, it's refused, on the chat model's address.
    await on.click();
    const chat = card.getByRole("region", { name: "Chat model" });
    await expect(chat).toContainText("AI needs one: give its server's address and the model's name.");
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("alert")).toContainText("AI needs a chat model: give its server's address and the model's name, or turn AI off.");
    await expect(chat.getByLabel("Address")).toHaveAttribute("aria-invalid", "true");

    // With one, it's saved, and the agent is there.
    await chat.getByLabel("Address").fill("http://127.0.0.1:18099/v1");
    await chat.getByRole("combobox", { name: "Model", exact: true }).click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("status")).toHaveText("Saved.");
    await page.goto("/views/list");
    await expect(page.getByRole("complementary", { name: "Agent" })).toBeVisible();
  });

  test("turned off, hides the agent everywhere and keeps the chat model for when it's on again", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const card = ai(page);
    await card.getByRole("switch", { name: "AI", exact: true }).click();
    await card.getByRole("button", { name: "Save", exact: true }).click();
    await expect(card.getByRole("status")).toHaveText("Saved.");
    await expect(card.getByRole("region", { name: "Chat model" })).toHaveCount(0);

    // No sidebar, no Ask the agent, and no button that has it write.
    await page.goto(`/views/list?focus=${encodeURIComponent("jira:SHOP-14")}`);
    const details = page.getByRole("complementary", { name: "Work item details" });
    await details.getByRole("tab", { name: "Description", exact: true }).click();
    await expect(details.getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ })).toHaveCount(1);
    await expect(details.getByRole("button", { name: "Improve the description with the agent" })).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Agent" })).toHaveCount(0);
    await page.getByRole("button", { name: "Search or run a command" }).click();
    const menu = page.getByRole("dialog", { name: "Search or run a command" });
    await menu.getByRole("combobox").fill("checkout");
    await expect(menu.getByRole("option", { name: /^Filter the list by/ })).toBeVisible();
    await expect(menu.getByRole("option", { name: /^Ask the agent/ })).toHaveCount(0);
    await menu.getByRole("combobox").fill("New item");
    await menu.getByRole("option", { name: "New item", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New item" });
    await expect(dialog.getByLabel("Title")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // On again: the chat model it had, and the agent with it.
    await page.goto("/settings?section=ai");
    await ai(page).getByRole("switch", { name: "AI", exact: true }).click();
    await expect(ai(page).getByRole("region", { name: "Chat model" }).getByRole("combobox", { name: "Model", exact: true })).toHaveText("fake");
    await ai(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(ai(page).getByRole("status")).toHaveText("Saved.");
    await page.goto("/views/list");
    await expect(page.getByRole("complementary", { name: "Agent" })).toBeVisible();
  });
});
