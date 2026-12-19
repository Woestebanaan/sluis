/**
 * Settings › Secrets, and the search above Settings' sections (PLAN.md milestone 28): the tokens
 * and keys in a table by name, with which settings use them as ways back to those, adding,
 * replacing and removing one, a new one from the dialog, the day one runs out, the mark on
 * Secrets in the page's menu when one wants looking at, a value that goes in and is never
 * anywhere on the page or in what the page was sent, and finding a setting by a word. The e2e
 * api saves for real into its in-memory database (apps/api/src/e2e-server.ts), where Jira has
 * both tokens and Azure DevOps only a read token.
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
/** A secret in the table: its row, and what's under it while it's replaced or removed. */
const secret = (page: Page, name: string) => secrets(page).getByRole("rowgroup", { name, exact: true });
/** New secret, beside the section's title, and the dialog it opens. */
const newSecret = (page: Page) => secrets(page).getByRole("button", { name: "New secret" });
const form = (page: Page) => page.getByRole("dialog", { name: "A new secret" });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search settings" });
const results = (page: Page) => page.getByRole("region", { name: "Search results" });
/** A setting's row, by its id. */
const row = (page: Page, id: string) => page.getByRole("main").locator(`[data-setting="${id}"]`);
/** The day each secret runs out, as the api says it. */
const days = async (page: Page) => Object.fromEntries(((await (await page.request.get("/api/secrets")).json()) as { secrets: { name: string; expiresAt: string | null }[] }).secrets.map((one) => [one.name, one.expiresAt]));

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The 14th of next month, as a day and as the calendar names it. */
function nextMonths14th() {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth() + 1, 14);
  const month = MONTHS[date.getMonth()]!;
  return { day: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-14`, grid: `${month} ${date.getFullYear()}`, button: new RegExp(`, ${month} 14th, ${date.getFullYear()}`) };
}
/** Picks that day in the calendar a "runs out" button opened: it opens on this month when there's no day yet. */
async function pickNextMonths14th(page: Page, label: string) {
  const { grid, button } = nextMonths14th();
  const calendar = page.getByRole("dialog", { name: label });
  await calendar.getByRole("button", { name: "Go to the Next Month" }).click();
  await calendar.getByRole("grid", { name: grid }).getByRole("button", { name: button }).click();
  await expect(calendar).toBeHidden();
}

test.describe("Settings, Secrets", () => {
  test("lists each token and key by name: whether it's saved, what it's for and which setting uses it, and never its value", async ({ page }) => {
    await page.goto("/settings");
    await sections(page).getByRole("link", { name: "Secrets" }).click();
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    // Secrets shows on its own: the settings' list isn't on the page with it.
    await expect(page.getByRole("region", { name: "Connections", exact: true })).toHaveCount(0);
    await expect(secrets(page)).toContainText("Kept apart from your settings");
    const table = secrets(page).getByRole("table", { name: "Secrets" });
    await expect(table.getByRole("columnheader")).toContainText(["Name", "Opened for", "Saved", "Runs out", "Used by"]);
    await expect(table.locator("tbody")).toHaveCount(6);

    const read = secret(page, "jira.read");
    await expect(read).not.toContainText("Not saved");
    await expect(read).toContainText("Reading");
    await expect(read.getByRole("link", { name: "Jira: read token" })).toBeVisible();
    // How a setting names it.
    await expect(read.getByTitle("A setting names it as ${secret:jira.read}, in settings.jsonc too")).toBeVisible();
    await expect(read.getByRole("button", { name: "Replace jira.read" })).toBeVisible();

    await expect(secret(page, "jira.write")).toContainText("Changing");
    const adoWrite = secret(page, "azure-devops.write");
    await expect(adoWrite).toContainText("Not saved");
    await expect(adoWrite.getByRole("link", { name: "Azure DevOps: write token" })).toBeVisible();
    await expect(adoWrite.getByRole("button", { name: "Remove azure-devops.write" })).toHaveCount(0);

    // What the e2e api saved as tokens is nowhere in the page, nor in what it was sent.
    const sent = await (await page.request.get("/api/secrets")).text();
    expect(sent).not.toContain("not-a-token");
    expect(await page.content()).not.toContain("not-a-token");

    // The setting that uses one is a way back to its row.
    await adoWrite.getByRole("link", { name: "Azure DevOps: write token" }).click();
    await expect(page).toHaveURL(/\/settings\?setting=connections\.azureDevOps\.writeToken$/);
    await expect(row(page, "connections.azureDevOps.writeToken")).toHaveAttribute("data-marked", "true");
    await expect(row(page, "connections.azureDevOps.writeToken")).toBeInViewport();
  });

  test("adds a missing one for what its setting needs, and the connection's row has it", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const adoWrite = secret(page, "azure-devops.write");
    await adoWrite.getByRole("button", { name: "Add azure-devops.write" }).click();
    const value = adoWrite.getByLabel("The value of azure-devops.write");
    await expect(value).toBeFocused();
    await expect(value).toHaveAttribute("type", "password");
    await expect(adoWrite.getByRole("button", { name: "Save" })).toBeDisabled();
    await value.fill("a-write-token-for-the-test");
    await adoWrite.getByRole("button", { name: "Save" }).click();

    await expect(adoWrite.getByRole("button", { name: "Replace azure-devops.write" })).toBeVisible();
    await expect(adoWrite).not.toContainText("Not saved");
    expect(await page.content()).not.toContain("a-write-token-for-the-test");
    expect(await (await page.request.get("/api/secrets")).text()).not.toContain("a-write-token-for-the-test");

    // The secret the connection's write token names: it's there now, and the app can change Azure DevOps's items.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    const ado = page.getByRole("region", { name: "Connections", exact: true }).getByRole("region", { name: "Azure DevOps", exact: true });
    await expect(ado.getByRole("combobox", { name: "Azure DevOps: write token", exact: true })).toHaveText("azure-devops.write");
    await expect(row(page, "connections.azureDevOps.writeToken")).not.toContainText("Nothing is saved under");
    await expect(row(page, "connections.azureDevOps.writeToken")).not.toContainText("Not saved");
    await expect(ado).toContainText("Read by the sync, and changed when you save, drag, create, delete or apply.");

    // And it's still saved after a reload.
    await page.goto("/settings?section=secrets");
    await expect(secret(page, "azure-devops.write").getByRole("button", { name: "Replace azure-devops.write" })).toBeVisible();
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
    // Saved: the field is gone, and Replace can be used again.
    await expect(read.getByLabel("The value of jira.read")).toHaveCount(0);
    await expect(read.getByRole("button", { name: "Replace jira.read" })).toBeEnabled();
    expect(await page.content()).not.toContain("a-new-read-token");
  });

  test("removes one after asking, and it stays listed as not saved while a setting uses it", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const write = secret(page, "jira.write");
    await write.getByRole("button", { name: "Remove jira.write" }).click();
    const asked = write.getByRole("group", { name: "Remove jira.write?" });
    await expect(asked).toContainText("Remove jira.write? Jira: write token has none after that.");
    await asked.getByRole("button", { name: "Keep" }).click();
    await expect(asked).toHaveCount(0);
    await expect(write).not.toContainText("Not saved");

    await write.getByRole("button", { name: "Remove jira.write" }).click();
    await write.getByRole("group", { name: "Remove jira.write?" }).getByRole("button", { name: "Remove" }).click();
    await expect(write).toContainText("Not saved");
    await expect(write.getByRole("button", { name: "Add jira.write" })).toBeVisible();

    // Without its write token Jira is read-only, and its connection says so.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    await expect(page.getByRole("region", { name: "Connections", exact: true }).getByRole("region", { name: "Jira", exact: true })).toContainText("Read-only");
  });

  test("shows the day a secret runs out, and changes it by itself; the banner about it follows", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    // The e2e api saved Jira's read token with a day, ten days from now: the banner warns about it.
    const banner = page.getByRole("alert").filter({ hasText: "The Jira token expires" });
    await expect(banner).toBeVisible();
    const read = secret(page, "jira.read");
    // Its day is near, and its row says how near.
    await expect(read.getByRole("button", { name: /^jira\.read runs out: (?!no day given).+/ })).toContainText("in 10 days");

    // One without a day gets one from the calendar. Only the day changes: the secret stays saved.
    const write = secret(page, "jira.write");
    await write.getByRole("button", { name: "jira.write runs out: no day given" }).click();
    await pickNextMonths14th(page, "jira.write runs out on");
    await expect(write.getByRole("button", { name: /^jira\.write runs out: (?!no day given).+/ })).toBeVisible();
    await expect.poll(async () => (await days(page))["jira.write"]).toBe(nextMonths14th().day);
    await expect(write).not.toContainText("Not saved");
    await expect(write.getByRole("button", { name: "Replace jira.write" })).toBeVisible();

    // Clear takes a day away, and the banner about it goes.
    await read.getByRole("button", { name: /^jira\.read runs out: / }).click();
    await page.getByRole("dialog", { name: "jira.read runs out on" }).getByRole("button", { name: "Clear" }).click();
    await expect(read.getByRole("button", { name: "jira.read runs out: no day given" })).toBeVisible();
    await expect(banner).toHaveCount(0);
    expect((await days(page))["jira.read"]).toBeNull();

    // Still there after a reload, and no value was ever part of it.
    await page.reload();
    await expect(secret(page, "jira.write").getByRole("button", { name: /^jira\.write runs out: (?!no day given).+/ })).toBeVisible();
    await expect(secret(page, "jira.read").getByRole("button", { name: "jira.read runs out: no day given" })).toBeVisible();
    // One that isn't saved has no day to give.
    await expect(secret(page, "azure-devops.write").getByRole("button", { name: /runs out/ })).toHaveCount(0);
  });

  test("a replaced secret keeps its day unless I pick another, and a new one takes a day with it", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    const before = (await days(page))["jira.read"];
    expect(before).toMatch(/^\d{4}-\d\d-\d\d$/);
    const read = secret(page, "jira.read");
    await read.getByRole("button", { name: "Replace jira.read" }).click();
    // The day it has shows beside the new value, to keep or to change.
    await expect(read.getByRole("group", { name: "Replace jira.read" }).getByRole("button", { name: /^jira\.read runs out: (?!no day given).+/ })).toContainText("Runs out");
    await read.getByLabel("The value of jira.read").fill("a-new-read-token");
    await read.getByLabel("The value of jira.read").press("Enter");
    // Saved: the field is gone, and Replace can be used again.
    await expect(read.getByLabel("The value of jira.read")).toHaveCount(0);
    await expect(read.getByRole("button", { name: "Replace jira.read" })).toBeEnabled();
    expect((await days(page))["jira.read"]).toBe(before);

    await newSecret(page).click();
    await form(page).getByLabel("Name").fill("work.jira");
    await form(page).getByLabel("Value").fill("a-value-of-my-own");
    await form(page).getByRole("button", { name: "The new secret runs out: no day given" }).click();
    await pickNextMonths14th(page, "The new secret runs out on");
    await form(page).getByRole("button", { name: "Add secret" }).click();
    // It's in the table, and the dialog is gone.
    await expect(form(page)).toHaveCount(0);
    await expect(secret(page, "work.jira").getByRole("button", { name: /^work\.jira runs out: (?!no day given).+/ })).toBeVisible();
    expect((await days(page))["work.jira"]).toBe(nextMonths14th().day);
    expect(await page.content()).not.toContain("a-value-of-my-own");
    // The next one starts empty, its day too.
    await newSecret(page).click();
    await expect(form(page).getByLabel("Name")).toHaveValue("");
    await expect(form(page).getByLabel("Value")).toHaveValue("");
    await expect(form(page).getByRole("button", { name: "The new secret runs out: no day given" })).toBeVisible();
  });

  test("adds a secret under a name of my own, which no setting uses yet, and removes it again", async ({ page }) => {
    await page.goto("/settings?section=secrets");
    // The form is in a dialog, and isn't on the page until it's asked for.
    await expect(form(page)).toHaveCount(0);
    await newSecret(page).click();
    await expect(form(page)).toContainText("Under a name of your own, for a setting to name. Nothing uses it until a setting does.");
    const add = form(page).getByRole("button", { name: "Add secret" });
    await expect(add).toBeDisabled();

    // A name that isn't one, and one that's taken, say so and can't be added.
    await form(page).getByLabel("Name").fill("two words");
    await form(page).getByLabel("Value").fill("a-value-of-my-own");
    await expect(form(page)).toContainText("A secret's name is letters, digits, dots, dashes and underscores");
    await expect(add).toBeDisabled();
    await form(page).getByLabel("Name").fill("jira.read");
    await expect(form(page)).toContainText("There's a secret with this name already. Replace it in the table.");
    await expect(add).toBeDisabled();

    await form(page).getByLabel("Name").fill("work.jira");
    await expect(form(page)).toContainText("A setting names it as ${secret:work.jira}.");
    await form(page).getByRole("radio", { name: "Changing" }).click();
    await expect(form(page)).toContainText("Only a change you make yourself uses it. The background jobs can't open it.");
    await add.click();

    await expect(form(page)).toHaveCount(0);
    const mine = secret(page, "work.jira");
    await expect(mine).not.toContainText("Not saved");
    await expect(mine).toContainText("Changing");
    await expect(mine).toContainText("No setting uses it");
    expect(await page.content()).not.toContain("a-value-of-my-own");

    await mine.getByRole("button", { name: "Remove work.jira" }).click();
    await mine.getByRole("group", { name: "Remove work.jira?" }).getByRole("button", { name: "Remove" }).click();
    await expect(secret(page, "work.jira")).toHaveCount(0);
  });

  test("is marked in the page's menu when a secret wants looking at, from any section, and the mark goes when none does", async ({ page, request }) => {
    // The e2e api saved Jira's read token with a day ten days from now.
    await page.goto("/settings?section=ai");
    const link = sections(page).getByRole("link", { name: "Secrets" });
    await expect(link).toContainText("1");
    await expect(link).toHaveAccessibleDescription("One secret wants looking at: jira.read runs out in 10 days.");

    // A connected tool's read token that isn't saved is one more, and its row says what that means.
    expect((await request.delete(`${API}/api/secrets/azure-devops.read`)).ok()).toBe(true);
    await page.reload();
    await expect(link).toContainText("2");
    await expect(link).toHaveAccessibleDescription(/^2 secrets want looking at: /);
    await link.click();
    const adoRead = secret(page, "azure-devops.read");
    await expect(adoRead.getByRole("alert")).toHaveText("azure-devops.read isn't saved, so nothing is read from Azure DevOps.");
    // A write token that isn't saved is a choice, not a fault: nothing is said under it.
    await expect(secret(page, "azure-devops.write").getByRole("alert")).toHaveCount(0);

    // Saved again, and Jira's day taken away: nothing wants looking at, and the mark is gone.
    await adoRead.getByRole("button", { name: "Add azure-devops.read" }).click();
    await adoRead.getByLabel("The value of azure-devops.read").fill("a-read-token-for-the-test");
    await adoRead.getByLabel("The value of azure-devops.read").press("Enter");
    await expect(adoRead.getByRole("button", { name: "Replace azure-devops.read" })).toBeVisible();
    await expect(link).toContainText("1");
    await secret(page, "jira.read").getByRole("button", { name: /^jira\.read runs out: / }).click();
    await page.getByRole("dialog", { name: "jira.read runs out on" }).getByRole("button", { name: "Clear" }).click();
    await expect(link).toHaveText("Secrets");
    await expect(link).toHaveAccessibleDescription("");
  });
});

test.describe("the search above Settings' sections", () => {
  test("finds settings by a word, each with the section it's set in, and opens that section at the setting's row", async ({ page }) => {
    await page.goto("/settings");
    await search(page).fill("sprint");
    await expect(results(page)).toBeVisible();
    // The results show in place of the list.
    await expect(page.getByRole("region", { name: "Connections", exact: true })).toHaveCount(0);
    const found = results(page).getByRole("listitem");
    await expect(found.first()).toContainText("Jira: sprint field");
    await expect(found.first()).toContainText("in Mapping");
    await expect(found.first()).toContainText("mapping.jira.sprintField");

    await found.first().getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?section=mapping&setting=mapping\.jira\.sprintField$/);
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toBeVisible();
    await expect(row(page, "mapping.jira.sprintField")).toHaveAttribute("data-marked", "true");
    await expect(row(page, "mapping.jira.sprintField")).toBeInViewport();
    await expect(search(page)).toHaveValue("");
  });

  test("finds a section by what it holds, and a token's setting where it names its secret, with Secrets beside it", async ({ page }) => {
    await page.goto("/settings");
    await search(page).fill("version");
    await expect(results(page).getByRole("listitem").first()).toContainText("About");
    await search(page).fill("token");
    // Secrets itself, where a token is saved, comes first: sections before settings.
    await expect(results(page).getByRole("listitem").first()).toContainText("Secrets");
    await search(page).fill("write token");
    const jira = results(page).getByRole("listitem").filter({ hasText: "connections.jira.writeToken" });
    await expect(jira).toContainText("in Connections");
    await jira.getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?setting=connections\.jira\.writeToken$/);
    await expect(row(page, "connections.jira.writeToken")).toHaveAttribute("data-marked", "true");
    await expect(row(page, "connections.jira.writeToken").getByRole("combobox", { name: "Jira: write token", exact: true })).toHaveText("jira.write");
    // From the row, Secrets is one click away.
    await row(page, "connections.jira.writeToken").getByRole("link", { name: "In Secrets" }).click();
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
