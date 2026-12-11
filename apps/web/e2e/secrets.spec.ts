/**
 * Settings › Secrets, and the search above Settings' sections (PLAN.md milestone 28): the tokens
 * and keys by name with which settings use them, adding, replacing and removing one, a value
 * that goes in and is never anywhere on the page or in what the page was sent, and finding a
 * setting by a word. The e2e api saves for real into its in-memory database
 * (apps/api/src/e2e-server.ts), where Jira has both tokens and Azure DevOps only a read token.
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

const sections = (page: Page) => page.getByRole("navigation", { name: "Settings" });
const secrets = (page: Page) => page.getByRole("region", { name: "Secrets", exact: true });
const secret = (page: Page, name: string) => secrets(page).getByRole("listitem", { name, exact: true });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search settings" });
const results = (page: Page) => page.getByRole("region", { name: "Search results" });

test.describe("Settings, Secrets", () => {
  test("lists each token and key by name: whether it's saved, what it's for and which setting uses it, and never its value", async ({ page }) => {
    await page.goto("/settings");
    await sections(page).getByRole("link", { name: "Secrets" }).click();
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    await expect(secrets(page).getByRole("list", { name: "Secrets" }).getByRole("listitem")).toHaveCount(6);

    const read = secret(page, "jira.read");
    await expect(read).toContainText("Saved");
    await expect(read).toContainText("Reading");
    await expect(read).toContainText("Used by Jira: read token.");
    await expect(read).toContainText("${secret:jira.read}");
    await expect(read.getByRole("button", { name: "Replace jira.read" })).toBeVisible();

    await expect(secret(page, "jira.write")).toContainText("Changing");
    const adoWrite = secret(page, "azure-devops.write");
    await expect(adoWrite).toContainText("Not saved");
    await expect(adoWrite).toContainText("Used by Azure DevOps: write token.");
    await expect(adoWrite.getByRole("button", { name: "Remove azure-devops.write" })).toHaveCount(0);

    // What the e2e api saved as tokens is nowhere in the page, nor in what it was sent.
    const sent = await (await page.request.get("/api/secrets")).text();
    expect(sent).not.toContain("not-a-token");
    expect(await page.content()).not.toContain("not-a-token");
  });

  test("adds a missing one for what its setting needs, and the connection's form shows it saved", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const adoWrite = secret(page, "azure-devops.write");
    await adoWrite.getByRole("button", { name: "Add azure-devops.write" }).click();
    const value = adoWrite.getByLabel("The value of azure-devops.write");
    await expect(value).toBeFocused();
    await expect(value).toHaveAttribute("type", "password");
    await expect(adoWrite.getByRole("button", { name: "Save" })).toBeDisabled();
    await value.fill("a-write-token-for-the-test");
    await adoWrite.getByRole("button", { name: "Save" }).click();

    await expect(adoWrite).toContainText("Saved");
    await expect(adoWrite.getByRole("button", { name: "Replace azure-devops.write" })).toBeVisible();
    expect(await page.content()).not.toContain("a-write-token-for-the-test");
    expect(await (await page.request.get("/api/secrets")).text()).not.toContain("a-write-token-for-the-test");

    // The same secret the connection's own form saves: it says a write token is saved now.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    const ado = page.getByRole("region", { name: "Connections" }).getByRole("region", { name: "Azure DevOps", exact: true });
    await expect(ado.getByLabel("Write token", { exact: true })).toHaveAttribute("placeholder", "Saved. Type a new one to replace it.");

    // And it's still saved after a reload.
    await page.goto("/settings?section=secrets");
    await expect(secret(page, "azure-devops.write")).toContainText("Saved");
  });

  test("replaces one with Enter, and Cancel leaves it as it was", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const read = secret(page, "jira.read");
    await read.getByRole("button", { name: "Replace jira.read" }).click();
    await read.getByLabel("The value of jira.read").fill("typed-and-dropped");
    await read.getByRole("button", { name: "Cancel" }).click();
    await expect(read.getByLabel("The value of jira.read")).toHaveCount(0);

    await read.getByRole("button", { name: "Replace jira.read" }).click();
    await expect(read.getByLabel("The value of jira.read")).toHaveValue("");
    await read.getByLabel("The value of jira.read").fill("a-new-read-token");
    await read.getByLabel("The value of jira.read").press("Enter");
    await expect(read.getByRole("button", { name: "Replace jira.read" })).toBeVisible();
    expect(await page.content()).not.toContain("a-new-read-token");
  });

  test("removes one after asking, and it stays listed as not saved while a setting uses it", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const write = secret(page, "jira.write");
    await write.getByRole("button", { name: "Remove jira.write" }).click();
    const asked = write.getByRole("group", { name: "Remove jira.write?" });
    await expect(asked).toContainText("Remove jira.write? Jira: write token has none after that.");
    await asked.getByRole("button", { name: "Keep" }).click();
    await expect(write).toContainText("Saved");
    await expect(write).not.toContainText("Not saved");

    await write.getByRole("button", { name: "Remove jira.write" }).click();
    await write.getByRole("group", { name: "Remove jira.write?" }).getByRole("button", { name: "Remove" }).click();
    await expect(write).toContainText("Not saved");
    await expect(write.getByRole("button", { name: "Add jira.write" })).toBeVisible();

    // Without its write token Jira is read-only, and its connection says so.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    await expect(page.getByRole("region", { name: "Connections" }).getByRole("region", { name: "Jira", exact: true })).toContainText("Read-only");
  });

  test("adds a secret under a name of my own, which no setting uses yet, and removes it again", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const form = secrets(page).getByRole("region", { name: "A new secret" });
    const add = form.getByRole("button", { name: "Add secret" });
    await expect(add).toBeDisabled();

    // A name that isn't one, and one that's taken, say so and can't be added.
    await form.getByLabel("Name").fill("two words");
    await form.getByLabel("Value").fill("a-value-of-my-own");
    await expect(form).toContainText("A secret's name is letters, digits, dots, dashes and underscores");
    await expect(add).toBeDisabled();
    await form.getByLabel("Name").fill("jira.read");
    await expect(form).toContainText("There's a secret with this name already. Replace it in the list above.");
    await expect(add).toBeDisabled();

    await form.getByLabel("Name").fill("work.jira");
    await expect(form).toContainText("A setting names it as ${secret:work.jira}.");
    await form.getByRole("radio", { name: "Changing" }).click();
    await expect(form).toContainText("Only a change you make yourself uses it. The background jobs can't open it.");
    await add.click();

    const mine = secret(page, "work.jira");
    await expect(mine).toContainText("Saved");
    await expect(mine).toContainText("Changing");
    await expect(mine).toContainText("No setting uses it.");
    await expect(form.getByLabel("Name")).toHaveValue("");
    await expect(form.getByLabel("Value")).toHaveValue("");
    expect(await page.content()).not.toContain("a-value-of-my-own");

    await mine.getByRole("button", { name: "Remove work.jira" }).click();
    await mine.getByRole("group", { name: "Remove work.jira?" }).getByRole("button", { name: "Remove" }).click();
    await expect(secret(page, "work.jira")).toHaveCount(0);
  });
});

test.describe("the search above Settings' sections", () => {
  test("finds settings by a word, each with the section it's set in, and opens that section", async ({ page }) => {
    await page.goto("/settings");
    await search(page).fill("sprint");
    await expect(results(page)).toBeVisible();
    // The results show in place of the section.
    await expect(page.getByRole("region", { name: "Connections" })).toHaveCount(0);
    const found = results(page).getByRole("listitem");
    await expect(found.first()).toContainText("Jira: sprint field");
    await expect(found.first()).toContainText("in Mapping");
    await expect(found.first()).toContainText("mapping.jira.sprintField");

    await found.first().getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?section=mapping$/);
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toBeVisible();
    await expect(search(page)).toHaveValue("");
  });

  test("finds a section by what it holds, and a token under Secrets", async ({ page }) => {
    await page.goto("/settings");
    await search(page).fill("version");
    await expect(results(page).getByRole("listitem").first()).toContainText("About");
    await search(page).fill("write token");
    const jira = results(page).getByRole("listitem").filter({ hasText: "jira.writeToken" });
    await expect(jira).toContainText("in Secrets");
    await jira.getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    await expect(secret(page, "jira.write")).toBeVisible();
  });

  test("says when nothing has the words, and Escape brings the section back", async ({ page }) => {
    await page.goto("/settings?section=ai");
    await search(page).fill("zeppelin");
    await expect(results(page)).toContainText('Nothing in Settings has "zeppelin". Try another word, or pick a section.');
    await expect(results(page).getByRole("listitem")).toHaveCount(0);
    await search(page).press("Escape");
    await expect(results(page)).toHaveCount(0);
    await expect(page.getByRole("region", { name: "AI", exact: true })).toBeVisible();

    // A section picked while searching shows, and the search is over.
    await search(page).fill("sprint");
    await sections(page).getByRole("link", { name: "Planning" }).click();
    await expect(page.getByRole("region", { name: "Planning", exact: true })).toBeVisible();
    await expect(search(page)).toHaveValue("");
  });
});
