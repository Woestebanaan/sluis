/**
 * The Settings page on settings.jsonc (PLAN.md milestone 28; milestone 24 for the connections and
 * AI, 25 for the mapping): every setting a row that saves by itself into the file, which holds
 * only what differs from the defaults; a row's gear, with Reset setting, which takes a line out,
 * and what it copies; the file changed outside the app showing without a reload, a restricted
 * line of it waiting for my yes, and a mistake in it said with its line; the Changed filter, a
 * search result opening its row, and the sections: the settings as one list to scroll with the
 * menu following it, and what isn't a setting on its own. Every row is in the section and the
 * part its id names, and Rename them gives a line under an earlier id its id of today (M36)
 * and writes a connection's lines inside the file's list of connections (M40). The connections
 * are a list of the ones that are set up, each unfolding to its rows. A connection
 * under a name of my own, written in the file: its entry, its yes, its title and its removal, and
 * ones added with New connection, the list's last row, which asks only the tool (M40).
 * About's Reset (M37), with the desktop app's reset route stood in for: this api has none.
 * A token is never here: its setting names a secret, and its row is a window on that secret,
 * where the token is added or replaced. The e2e api keeps a real settings.jsonc in
 * a temporary folder and has routes to read it and to write it as an editor would
 * (apps/api/src/e2e-server.ts); its tools stay pretend, so nothing leaves the machine.
 */
import { readFileSync } from "node:fs";
import { SETTING_PARTS, settingPart, settingSection, type SettingSection } from "@planner/core";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { API, commandMenu, expect, settingRow as row, test, toast } from "./support";

const connections = (page: Page) => page.getByRole("region", { name: "Connections", exact: true });
const tool = (page: Page, name: "Jira" | "Azure DevOps" | "GitHub") => connections(page).getByRole("region", { name, exact: true });
/** Unfolds connections in the list, by what they're called: their rows show only then. */
async function unfold(page: Page, ...names: string[]) {
  for (const name of names) {
    const head = connections(page).getByRole("region", { name, exact: true }).getByRole("button", { name: new RegExp(`^${name}`) }).first();
    await expect(head).toBeVisible();
    if ((await head.getAttribute("aria-expanded")) !== "true") await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
  }
}
const ai = (page: Page) => page.getByRole("region", { name: "AI", exact: true });
const mapping = (page: Page, name: "Jira" | "Azure DevOps" | "GitHub") => page.getByRole("region", { name: `${name} mapping`, exact: true });
/** The list of sections beside the page. */
const sections = (page: Page) => page.getByRole("navigation", { name: "Settings" });
/** New connection, the list's last row, with a button for each tool. */
const newRow = (page: Page) => connections(page).getByRole("listitem", { name: "New connection", exact: true });
/** The control a setting's title labels. */
const control = (page: Page, title: string) => page.getByRole("main").getByLabel(title, { exact: true }).and(page.locator("input, button"));
const saved = (page: Page, id: string) => row(page, id).getByRole("status");
/** A row's gear, which opens its menu: Reset setting is in it, with what resetting does as its title. */
const gear = (page: Page, title: string) => page.getByRole("button", { name: `More for ${title}`, exact: true });
const resetItem = (page: Page) => page.getByRole("menuitem", { name: "Reset setting" });
async function openMenu(page: Page, title: string) {
  await gear(page, title).click();
  await expect(page.getByRole("menu")).toBeVisible();
}
async function reset(page: Page, title: string) {
  await openMenu(page, title);
  await resetItem(page).click();
}
/** A secret in Secrets' table. */
/** The command menu, from the top bar's search field: where Open settings.jsonc is started. */
async function openCommandMenu(page: Page) {
  await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
  await expect(commandMenu(page)).toBeVisible();
  return commandMenu(page);
}
const secretRow = (page: Page, name: string) => page.getByRole("region", { name: "Secrets", exact: true }).getByRole("rowgroup", { name, exact: true });

/** settings.jsonc as it is on disk, and written the way an editor outside the app would. */
const fileNow = async (request: APIRequestContext) => (await (await request.get(`${API}/__test/settings-file`)).json()) as { text: string; lines: Record<string, unknown> };
const fileText = async (request: APIRequestContext) => (await fileNow(request)).text;
/** The file's lines by id, as sluis reads them: the file has comments, so it isn't JSON to parse here. */
const fileLines = async (request: APIRequestContext) => (await fileNow(request)).lines;
/** A text as it's given; lines by id each where the file has it, a connection's inside the list of connections. */
async function writeFile(request: APIRequestContext, file: Record<string, unknown> | string) {
  expect((await request.post(`${API}/__test/settings-file`, { data: typeof file === "string" ? { text: file } : { lines: file } })).ok()).toBe(true);
}
/** Opens a page and waits until it hears the api's events, so a change of the file made right after reaches it. */
async function openListening(page: Page, path: string) {
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  await page.goto(path);
  await listening;
}
/** What's in use, as the api says it. */
const inUse = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/settings`)).json()) as { values: Record<string, unknown> }).values;

test.describe("the connections on the Settings page", () => {
  test("are a list of the ones that are set up, each with where it is and how it's doing, which unfolds to its rows", async ({ page }) => {
    await page.goto("/settings");
    const list = connections(page).getByRole("list", { name: "Your connections" });
    // One row each and nothing under it. GitHub has none, so it isn't here: New connection, the last row, is the way to one.
    await expect(list.getByRole("listitem")).toHaveText([/^Azure DevOps.*dev\.azure\.com\/example · Phoenix.*Read-only$/, /^Jira.*example\.atlassian\.net · SHOP.*Connected$/, /^New connection/]);
    await expect(connections(page).locator("[data-setting]")).toHaveCount(0);

    await unfold(page, "Jira");
    await expect(row(page, "connections.jira.projects")).toBeVisible();
    await expect(connections(page).locator('[data-setting^="connections.azureDevOps."]')).toHaveCount(0);
    await tool(page, "Jira").getByRole("button", { name: /^Jira/, expanded: true }).first().click();
    await expect(connections(page).locator("[data-setting]")).toHaveCount(0);

    // With none, New connection is all there is.
    await page.request.post(`${API}/__test/settings-file`, { data: { lines: {} } });
    await page.reload();
    await expect(list.getByRole("listitem")).toHaveText([/^New connection/]);
    await expect(newRow(page).getByRole("button", { name: "Jira", exact: true })).toBeEnabled();
  });

  test("show what's set, each as a row, and of a token only which secret holds it", async ({ page, request }) => {
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "connections.github.tool": "github" } } })).ok()).toBe(true);
    await page.goto("/settings");
    await unfold(page, "Jira", "Azure DevOps", "GitHub");
    const jira = tool(page, "Jira");
    await expect(jira).toContainText("Connected");
    await expect(jira).toContainText("Project SHOP. Read by the sync, and changed when you save, drag, create, delete or apply.");
    await expect(control(page, "Jira's address")).toHaveValue("https://example.atlassian.net");
    await expect(control(page, "Jira account's email")).toHaveValue("sanne@example.com");
    await expect(control(page, "Jira projects")).toHaveValue("SHOP");
    // A row is short: what the setting does, and not its id, which its gear copies. It says when its value is from the file.
    await expect(row(page, "connections.jira.projects")).toContainText("The Jira projects sluis reads, each by its key.");
    await expect(row(page, "connections.jira.projects")).not.toContainText("connections.jira.projects");
    // Of a longer one the first sentence shows, with the rest behind More.
    const more = row(page, "connections.jira.address").getByRole("button", { name: "More about Jira's address", exact: true });
    await expect(more).toHaveAttribute("aria-expanded", "false");
    await more.click();
    await expect(row(page, "connections.jira.address").getByRole("button", { name: "Less about Jira's address", exact: true })).toHaveAttribute("aria-expanded", "true");
    // All of it is the field's description either way.
    await expect(control(page, "Jira projects")).toHaveAccessibleDescription("The Jira projects sluis reads, each by its key.");
    await expect(row(page, "connections.jira.projects")).toContainText("Changed");
    await expect(row(page, "connections.jira.projects")).toHaveAttribute("data-changed", "true");
    await expect(row(page, "connections.jira.readToken")).not.toContainText("Changed");
    await expect(row(page, "connections.jira.readToken")).toHaveAttribute("data-changed", "false");
    // A token's row names the secret that holds it, and shows it as Secrets has it: the page never has the token.
    await expect(control(page, "Jira: read token")).toHaveText("jira.read");
    await expect(row(page, "connections.jira.readToken")).toContainText("Kept in Secrets");
    await expect(row(page, "connections.jira.readToken")).toContainText("Reading");
    await expect(row(page, "connections.jira.readToken")).toContainText(/Runs out .+, in 10 days/);
    await expect(control(page, "Jira: write token")).toHaveText("jira.write");
    await expect(row(page, "connections.jira.writeToken")).toContainText("Changing");

    const ado = tool(page, "Azure DevOps");
    await expect(ado).toContainText("Read-only");
    await expect(control(page, "Azure DevOps organization")).toHaveValue("example");
    await expect(control(page, "Azure DevOps: write token")).toHaveText("azure-devops.write");
    await expect(row(page, "connections.azureDevOps.writeToken")).toContainText("Not saved");
    await expect(row(page, "connections.azureDevOps.writeToken")).toContainText("Nothing is saved under azure-devops.write yet, so there's none to use.");

    // How to get each token is at its row, in place of what its line in the file means.
    await expect(connections(page)).not.toContainText("The secret that holds");
    await expect(connections(page).getByRole("button", { name: /^How to get it: / })).toHaveCount(6);
    const steps = (id: string) => row(page, id).getByRole("list");
    const show = async (id: string, title: string) => {
      await expect(steps(id)).toHaveCount(0);
      await row(page, id).getByRole("button", { name: `How to get it: ${title}`, exact: true }).click();
    };
    await show("connections.github.readToken", "GitHub: read token");
    await expect(steps("connections.github.readToken")).toContainText("Tick read:project.");
    await expect(steps("connections.github.readToken").getByRole("link")).toHaveAttribute("href", /^https:\/\/github\.com\/settings\/tokens\/new\?/);
    await show("connections.github.writeToken", "GitHub: write token");
    await expect(steps("connections.github.writeToken")).toContainText("Tick project, which changes a Project's fields such as Status, and repo, which changes issues.");
    await show("connections.jira.readToken", "Jira: read token");
    await expect(steps("connections.jira.readToken").locator("code").filter({ hasText: /^read:/ })).toHaveCount(7);
    // Its address is the site's own, and a token with scopes needs the gateway's: where the cloud id is, on that site.
    await expect(steps("connections.jira.readToken").getByRole("link", { name: "example.atlassian.net/_edge/tenant_info" })).toHaveAttribute("href", "https://example.atlassian.net/_edge/tenant_info");
    await show("connections.jira.writeToken", "Jira: write token");
    await expect(steps("connections.jira.writeToken")).toContainText("write:jira-work");
    await show("connections.azureDevOps.readToken", "Azure DevOps: read token");
    await expect(steps("connections.azureDevOps.readToken")).toContainText("Project and Team: Read");
    await expect(steps("connections.azureDevOps.readToken").getByRole("link")).toHaveAttribute("href", "https://dev.azure.com/example/_usersSettings/tokens");
    await show("connections.azureDevOps.writeToken", "Azure DevOps: write token");
    await expect(steps("connections.azureDevOps.writeToken")).toContainText("Work Items: Read & write");
    await row(page, "connections.azureDevOps.writeToken").getByRole("button", { name: "Hide the steps: Azure DevOps: write token", exact: true }).click();
    await expect(steps("connections.azureDevOps.writeToken")).toHaveCount(0);

    // What the e2e api saved as tokens is nowhere in the page, nor in what it was sent.
    const sent = await (await page.request.get("/api/settings")).text();
    expect(sent).not.toContain("not-a-token");
    expect(await page.content()).not.toContain("not-a-token");
    await expect(connections(page)).toContainText("This sluis runs on sample data");
  });

  test("save a row by itself, on Enter or when I leave it, and Escape puts back what was there", async ({ page, request }) => {
    await page.goto("/settings");
    await unfold(page, "Jira", "Azure DevOps");
    const ado = tool(page, "Azure DevOps");
    const projects = control(page, "Azure DevOps projects");
    await projects.fill("Phoenix, Atlas");
    await projects.press("Enter");
    await expect(saved(page, "connections.azureDevOps.projects")).toHaveText("Saved.");
    await expect(ado).toContainText("Projects Phoenix, Atlas.");
    expect((await fileLines(request))["connections.azureDevOps.projects"]).toEqual(["Phoenix", "Atlas"]);
    // No Save button anywhere: a row is saved as it's changed.
    await expect(connections(page).getByRole("button", { name: /^Save/ })).toHaveCount(0);

    const email = control(page, "Jira account's email");
    await email.fill("jan@example.com");
    await email.blur();
    await expect(saved(page, "connections.jira.email")).toHaveText("Saved.");
    expect((await fileLines(request))["connections.jira.email"]).toBe("jan@example.com");

    await projects.fill("Something else");
    await projects.press("Escape");
    await expect(projects).toHaveValue("Phoenix, Atlas");
    await projects.blur();
    expect((await fileLines(request))["connections.azureDevOps.projects"]).toEqual(["Phoenix", "Atlas"]);

    await page.reload();
    await unfold(page, "Jira", "Azure DevOps");
    await expect(control(page, "Azure DevOps projects")).toHaveValue("Phoenix, Atlas");
    await expect(control(page, "Jira account's email")).toHaveValue("jan@example.com");
  });

  test("emptied, a row's line goes out of the file, and the connection says what it still needs", async ({ page, request }) => {
    await page.goto("/settings");
    await unfold(page, "Jira");
    const email = control(page, "Jira account's email");
    await email.fill("");
    await email.press("Enter");
    await expect(tool(page, "Jira")).toContainText("Not connected");
    await expect(tool(page, "Jira")).toContainText("Jira isn't connected yet: it still needs the account's email. Add it in Settings, under Connections.");
    expect(await fileLines(request)).not.toHaveProperty(["connections.jira.email"]);
    await expect(row(page, "connections.jira.email")).not.toContainText("Changed");
  });

  test("connect GitHub by a Project, which its address names too, and say that it's read and not changed until it has a write token (PLAN.md M34)", async ({ page, request }) => {
    await page.goto("/settings");
    await newRow(page).getByRole("button", { name: "GitHub", exact: true }).click();
    const github = tool(page, "GitHub");
    await expect(github).toContainText("Not connected");
    await expect(github).toContainText("Still needs a Project");
    await expect(github).toContainText("Nothing is read from it.");
    // What it's shown as, its Projects, its two tokens and who I am. No address: GitHub is github.com.
    await expect(github.locator("[data-setting]")).toHaveCount(5);
    await expect(control(page, "GitHub: shown as")).toHaveValue("");
    await expect(row(page, "connections.github.readToken")).toContainText("github.read");
    await expect(row(page, "connections.github.writeToken")).toContainText("github.write");

    // A repository isn't a Project: refused at the row, in words that say what one looks like.
    const projects = control(page, "GitHub Projects");
    await projects.fill("acme/shop");
    await projects.press("Enter");
    await expect(row(page, "connections.github.projects").getByRole("alert")).toContainText("Give a Project by its owner and number, such as acme/1, or paste its address from github.com.");
    expect(await fileLines(request)).not.toHaveProperty(["connections.github.projects"]);

    // Its address, pasted from the browser, is kept as the owner and number.
    await projects.fill("https://github.com/orgs/acme/projects/1/views/2");
    await projects.press("Enter");
    await expect(saved(page, "connections.github.projects")).toHaveText("Saved.");
    await expect(projects).toHaveValue("acme/1");
    expect((await fileLines(request))["connections.github.projects"]).toEqual(["acme/1"]);
    await expect(github).toContainText("No read token");
    await expect(github).toContainText("Project acme/1. Nothing can be read until the secret its read token names is saved.");

    // With its read token saved it's read, and says plainly that nothing is changed without a write token.
    expect((await request.put(`${API}/api/secrets/github.read`, { data: { value: "not-a-token", use: "read" } })).ok()).toBe(true);
    await page.reload();
    await expect(tool(page, "GitHub")).toContainText("Read-only");
    await unfold(page, "GitHub");
    await expect(tool(page, "GitHub")).toContainText("Project acme/1. Read by the sync. Without a write token the app can't change its items.");
    expect(await page.content()).not.toContain("not-a-token");

    // A write token, saved for changing, and its entry says what changes GitHub: my own save, drag, create or apply.
    expect((await request.put(`${API}/api/secrets/github.write`, { data: { value: "not-a-write-token", use: "write" } })).ok()).toBe(true);
    await page.reload();
    await expect(tool(page, "GitHub")).toContainText("Connected");
    await unfold(page, "GitHub");
    await expect(tool(page, "GitHub")).toContainText("Project acme/1. Read by the sync, and changed when you save, drag, create or apply.");
    expect(await page.content()).not.toContain("not-a-write-token");

    // Its part of the mapping is there once it's connected, in use from the start: a type is the kind its name says.
    await sections(page).getByRole("link", { name: "Mapping" }).click();
    await expect(mapping(page, "GitHub")).toContainText("In use");
    // An issue's labels say nothing about its kind, as in the other tools.
    await expect(mapping(page, "GitHub").locator("[data-setting]")).toHaveCount(2);

    // Removing the connection takes its lines out of the file, the mapping's with it.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    await unfold(page, "GitHub");
    // Its Projects emptied, to type others: it stays, until it's removed.
    await control(page, "GitHub Projects").fill("");
    await control(page, "GitHub Projects").press("Enter");
    await expect(tool(page, "GitHub")).toContainText("Still needs a Project");
    await tool(page, "GitHub").getByRole("button", { name: "Remove connection" }).click();
    await tool(page, "GitHub").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(tool(page, "GitHub")).toHaveCount(0);
    expect(Object.keys(await fileLines(request)).filter((id) => id.includes(".github."))).toEqual([]);
  });

  test("say why a change is refused, at its row, and save nothing", async ({ page, request }) => {
    await page.goto("/settings");
    await unfold(page, "Azure DevOps");
    const organization = control(page, "Azure DevOps organization");
    await organization.fill("https://dev.azure.com/example");
    await organization.press("Enter");
    await expect(row(page, "connections.azureDevOps.organization").getByRole("alert")).toContainText("Give only the organization's name");
    await expect(organization).toHaveAttribute("aria-invalid", "true");
    expect((await fileLines(request))["connections.azureDevOps.organization"]).toBe("example");
    // The other rows are as they were.
    await expect(tool(page, "Azure DevOps").getByRole("alert")).toHaveCount(1);

    await organization.press("Escape");
    await expect(organization).toHaveValue("example");
    await expect(row(page, "connections.azureDevOps.organization").getByRole("alert")).toHaveCount(0);
  });

  test("a token's setting offers the saved secrets for its use, by name, and names another one", async ({ page, request }) => {
    // A secret of my own, saved for reading.
    expect((await request.put(`${API}/api/secrets/work.jira`, { data: { value: "not-a-token", use: "read" } })).ok()).toBe(true);
    await page.goto("/settings");
    await unfold(page, "Jira", "Azure DevOps");
    const read = control(page, "Jira: read token");
    await expect(read).toHaveText("jira.read");
    await read.click();
    // The ones saved for reading, and none that's for changing.
    const offered = await page.getByRole("option").allTextContents();
    expect([...offered].sort()).toEqual(["azure-devops.read", "jira.read", "work.jira"]);
    await page.getByRole("option", { name: "work.jira", exact: true }).click();
    await expect(read).toHaveText("work.jira");
    await expect(saved(page, "connections.jira.readToken")).toHaveText("Saved.");
    // The file has the name, as a reference, and never a value.
    expect((await fileLines(request))["connections.jira.readToken"]).toBe("${secret:work.jira}");
    expect(await fileText(request)).not.toContain("not-a-token");

    // Reset goes back to the name it has by default.
    await openMenu(page, "Jira: read token");
    await expect(resetItem(page)).toHaveAttribute("title", "Takes it out of settings.jsonc, so it goes back to the default: the secret jira.read.");
    await resetItem(page).click();
    await expect(read).toHaveText("jira.read");
    await expect.poll(async () => fileLines(request)).not.toHaveProperty(["connections.jira.readToken"]);

    // One that isn't saved yet says so where it's picked, with Secrets one click away.
    const write = control(page, "Azure DevOps: write token");
    await expect(write).toHaveText("azure-devops.write");
    await write.click();
    expect(await page.getByRole("option").allTextContents()).toEqual(["azure-devops.write (not saved yet)", "jira.write"]);
    await page.keyboard.press("Escape");
    await row(page, "connections.azureDevOps.writeToken").getByRole("link", { name: "In Secrets" }).click();
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    await expect(secretRow(page, "azure-devops.write")).toContainText("Not saved");
  });

  test("a tool given only its tokens says what it still needs, in its entry and under the token, until it has the rest", async ({ page, request }) => {
    // Azure DevOps as someone has it who pasted the tokens first: both saved, and neither its organization nor a project set. It's there until it's removed.
    expect((await request.patch(`${API}/api/settings`, { data: { reset: ["connections.azureDevOps.organization", "connections.azureDevOps.projects", "connections.azureDevOps.me"] } })).ok()).toBe(true);
    expect((await request.put(`${API}/api/secrets/azure-devops.write`, { data: { value: "not-a-token", use: "write" } })).ok()).toBe(true);
    await page.goto("/settings");
    const ado = tool(page, "Azure DevOps");
    await expect(ado).toContainText("Still needs its organization and a project");
    await unfold(page, "Jira", "Azure DevOps");
    await expect(ado).toContainText("Not connected");
    await expect(ado).toContainText("Nothing is read from it. A token is saved, but it still needs its organization and a project: fill them in here.");
    for (const id of ["connections.azureDevOps.readToken", "connections.azureDevOps.writeToken"]) {
      await expect(row(page, id)).toContainText("Saved, but not in use yet: Azure DevOps isn't connected. It still needs its organization and a project, above.");
    }
    // Jira is connected: its tokens say nothing of the kind.
    await expect(row(page, "connections.jira.readToken")).not.toContainText("not in use yet");

    // One of the two given: what's left is said, and the token's row follows.
    await control(page, "Azure DevOps organization").fill("example");
    await control(page, "Azure DevOps organization").press("Enter");
    await expect(ado).toContainText("Azure DevOps isn't connected yet: it still needs a project.");
    await expect(row(page, "connections.azureDevOps.readToken")).toContainText("It still needs a project, above.");
    // Both given: it's connected, and nothing more is said under the tokens.
    await control(page, "Azure DevOps projects").fill("Phoenix");
    await control(page, "Azure DevOps projects").press("Enter");
    await expect(ado).toContainText("Connected");
    await expect(ado).toContainText("Project Phoenix. Read by the sync, and changed when you save, drag, create, delete or apply.");
    await expect(row(page, "connections.azureDevOps.readToken")).not.toContainText("not in use yet");
  });

  test("a token is added right in its setting's row, which saves it in Secrets and nowhere else", async ({ page, request }) => {
    await page.goto("/settings");
    await unfold(page, "Azure DevOps");
    const slot = row(page, "connections.azureDevOps.writeToken");
    await expect(slot).toContainText("Not saved");
    await expect(tool(page, "Azure DevOps")).toContainText("Read-only");
    await slot.getByRole("button", { name: "Add azure-devops.write" }).click();
    const typing = slot.getByRole("group", { name: "Add azure-devops.write" });
    const value = typing.getByLabel("The value of azure-devops.write");
    await expect(value).toBeFocused();
    await expect(value).toHaveAttribute("type", "password");
    await expect(typing).toContainText("Goes to Secrets: kept encrypted, never shown again, and never written in settings.jsonc.");
    await expect(typing).toContainText("Only a change you make yourself uses it. The background jobs can't open it.");
    await expect(typing.getByRole("button", { name: "Save in Secrets" })).toBeDisabled();

    // Cancel drops what was typed.
    await value.fill("typed-and-dropped");
    await typing.getByRole("button", { name: "Cancel" }).click();
    await expect(typing).toHaveCount(0);
    await slot.getByRole("button", { name: "Add azure-devops.write" }).click();
    await expect(value).toHaveValue("");

    await value.fill("a-write-token-for-the-test");
    await typing.getByRole("button", { name: "Save in Secrets" }).click();
    await expect(typing).toHaveCount(0);
    await expect(slot.getByRole("button", { name: "Replace azure-devops.write" })).toBeVisible();
    await expect(slot).not.toContainText("Not saved");
    // With its write token the app can change Azure DevOps's items, and the connection says so.
    await expect(tool(page, "Azure DevOps")).toContainText("Read by the sync, and changed when you save, drag, create, delete or apply.");

    // The value is in Secrets and nowhere else: not on the page, not in what the page is sent, and not in the file, which has no line for a setting that names the secret it names by default.
    expect(await page.content()).not.toContain("a-write-token-for-the-test");
    expect(await (await page.request.get("/api/settings")).text()).not.toContain("a-write-token-for-the-test");
    expect(await (await page.request.get("/api/secrets")).text()).not.toContain("a-write-token-for-the-test");
    expect(await fileText(request)).not.toContain("a-write-token-for-the-test");
    expect(await fileLines(request)).not.toHaveProperty(["connections.azureDevOps.writeToken"]);

    // Secrets has it, one click from the row.
    await slot.getByRole("link", { name: "In Secrets" }).click();
    await expect(page).toHaveURL(/\/settings\?section=secrets$/);
    await expect(secretRow(page, "azure-devops.write").getByRole("button", { name: "Replace azure-devops.write" })).toBeVisible();
  });

  test("remove a connection only after asking: its lines and its mapping's go out of the file, and its tokens stay saved", async ({ page, request }) => {
    // A field of Jira's mapping that I set myself, and one of Azure DevOps's: field ids chosen for one site are wrong for another.
    await page.goto("/settings?section=mapping");
    await mapping(page, "Jira").getByRole("button", { name: "Story Points (customfield_10028)" }).click();
    await expect(saved(page, "mapping.jira.storyPointsField")).toHaveText("Saved.");
    await row(page, "mapping.azureDevOps.resolvedStatus").getByRole("radio", { name: "Done" }).click();
    await expect(saved(page, "mapping.azureDevOps.resolvedStatus")).toHaveText("Saved.");
    expect(await fileLines(request)).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "mapping.azureDevOps.resolvedStatus": "done" });

    await sections(page).getByRole("link", { name: "Connections" }).click();
    await unfold(page, "Jira");
    const jira = tool(page, "Jira");
    await jira.getByRole("button", { name: "Remove connection" }).click();
    const asked = jira.getByRole("group", { name: "Remove this connection?" });
    await expect(asked).toContainText("Remove Jira? Its settings and its mapping go with it");
    await expect(asked).toContainText("Its tokens stay saved: take those away under Secrets.");
    await asked.getByRole("button", { name: "Keep" }).click();
    await expect(jira).toContainText("Connected");

    await jira.getByRole("button", { name: "Remove connection" }).click();
    await asked.getByRole("button", { name: "Remove", exact: true }).click();
    // Nothing of it is left, on the page or in the file: neither the connection nor its part of the mapping. Azure DevOps is as it was.
    await expect(jira).toHaveCount(0);
    await expect(mapping(page, "Jira")).toHaveCount(0);
    const lines = await fileLines(request);
    expect(Object.keys(lines).filter((id) => id.startsWith("connections.jira.") || id.startsWith("mapping.jira."))).toEqual([]);
    expect(lines).toMatchObject({ "connections.azureDevOps.organization": "example", "mapping.azureDevOps.resolvedStatus": "done" });
    await expect(tool(page, "Azure DevOps")).toContainText("Read-only");
    // Its tokens are still saved, and a token alone connects nothing. Added again it says what does, and so does the token's row.
    await newRow(page).getByRole("button", { name: "Jira", exact: true }).click();
    await expect(jira).toContainText("Nothing is read from it. A token is saved, but it still needs its address, the account's email and a project: fill them in here.");
    await expect(row(page, "connections.jira.readToken")).toContainText("Saved, but not in use yet: Jira isn't connected. It still needs its address, the account's email and a project, above.");
    await expect(control(page, "Jira's address")).toHaveValue("");

    // Its secrets are still there, for me to take away.
    await sections(page).getByRole("link", { name: "Secrets" }).click();
    await expect(secretRow(page, "jira.read").getByRole("button", { name: "Replace jira.read" })).toBeVisible();
    await expect(secretRow(page, "jira.read")).not.toContainText("Not saved");
  });
});

test.describe("This is me, under a connection", () => {
  const me = (page: Page, name: "Jira" | "Azure DevOps") => control(page, `This is me, in ${name}`);

  test("is the read token's owner as the sync found them, or whom I picked, and says which", async ({ page }) => {
    await page.goto("/settings");
    await unfold(page, "Jira", "Azure DevOps");
    await expect(me(page, "Jira")).toHaveText("Sanne de Vries (the read token's owner)");
    await expect(row(page, "connections.jira.me")).toContainText("Found from the read token.");
    await expect(row(page, "connections.jira.me")).not.toContainText("Changed");
    await expect(me(page, "Azure DevOps")).toHaveText("Sanne de Vries");
    await expect(row(page, "connections.azureDevOps.me")).toContainText("You picked this yourself.");
    await expect(row(page, "connections.azureDevOps.me")).toContainText("Changed");
  });

  test("lists the people the sync has seen in that tool, saves a pick at once, and the app follows", async ({ page, request }) => {
    await page.goto("/settings");
    await unfold(page, "Azure DevOps");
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
    await unfold(page, "Azure DevOps");
    await expect(me(page, "Azure DevOps")).toHaveText(other);

    // Back to the token's owner, whom Azure DevOps didn't name here: the line goes out, and only Jira's is me then.
    await me(page, "Azure DevOps").click();
    await page.getByRole("option", { name: "The read token's owner (not found yet)" }).click();
    await expect(row(page, "connections.azureDevOps.me")).toContainText("Azure DevOps didn't say whose read token this is. Pick yourself");
    await expect.poll(mine).toEqual(["sanne@example.com"]);
    expect(await fileLines(request)).not.toHaveProperty(["connections.azureDevOps.me"]);
  });
});

test.describe("the mapping on the Settings page", () => {
  test("shows each tool's fields as sluis found them, with what the tool calls them and no board switched on", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await expect(jira).toContainText("In use");
    await expect(control(page, "Jira: story points field")).toHaveValue("customfield_10016");
    await expect(row(page, "mapping.jira.storyPointsField")).toContainText("“Story point estimate” in Jira.");
    // Found by sluis, not set by me: nothing to reset.
    await expect(row(page, "mapping.jira.storyPointsField")).not.toContainText("Changed");
    await openMenu(page, "Jira: story points field");
    await expect(resetItem(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(control(page, "Jira: sprint field")).toHaveValue("customfield_10020");
    await expect(control(page, "Jira: rank field")).toHaveValue("customfield_10019");
    await expect(control(page, "Jira: start date field")).toHaveValue("customfield_10015");
    await expect(jira.getByLabel("Jira: kinds by issue type: name 1")).toHaveValue("Bug");
    await expect(jira).toContainText(/What Jira offers here is as sluis found it on /);
    // Which boards are read is mine to say: the ones there are, all off.
    for (const board of ["Read SHOP board (scrum, SHOP, board 42)", "Read SHOP support (kanban, SHOP, board 43)"]) await expect(jira.getByRole("switch", { name: board })).not.toBeChecked();

    const ado = mapping(page, "Azure DevOps");
    await expect(control(page, "Azure DevOps: story points field")).toHaveValue("Microsoft.VSTS.Scheduling.StoryPoints");
    await expect(row(page, "mapping.azureDevOps.resolvedStatus").getByRole("radio", { name: "Still in progress" })).toBeChecked();
    await expect(row(page, "mapping.azureDevOps.resolvedStatus")).toContainText("Resolved is still in progress, until it's closed.");
    await expect(ado.getByRole("switch", { name: "Read Phoenix Team: Stories (Phoenix)" })).not.toBeChecked();
    await expect(ado.getByRole("switch", { name: "Read Phoenix Team: Epics (Phoenix)" })).not.toBeChecked();
  });

  test("takes another field the tool has at a click, and a board switched on, each saved as it's changed", async ({ page, request }) => {
    await page.goto("/settings?section=mapping");
    const jira = mapping(page, "Jira");
    await jira.getByRole("button", { name: "Story Points (customfield_10028)" }).click();
    await expect(control(page, "Jira: story points field")).toHaveValue("customfield_10028");
    await expect(saved(page, "mapping.jira.storyPointsField")).toHaveText("Saved.");
    await jira.getByRole("switch", { name: "Read SHOP board (scrum, SHOP, board 42)" }).click();
    await expect(saved(page, "mapping.jira.boards")).toHaveText("Saved.");
    await jira.getByLabel("Other Jira boards, by id").fill("57");
    await jira.getByLabel("Other Jira boards, by id").press("Enter");
    await expect.poll(async () => (await fileLines(request))["mapping.jira.boards"]).toEqual([42, 57]);

    await page.reload();
    await expect(control(page, "Jira: story points field")).toHaveValue("customfield_10028");
    // The other field is the one on offer now.
    await expect(jira.getByRole("button", { name: "Story point estimate (customfield_10016)" })).toBeVisible();
    await expect(jira.getByRole("switch", { name: "Read SHOP board (scrum, SHOP, board 42)" })).toBeChecked();
    await expect(jira.getByRole("switch", { name: "Read SHOP support (kanban, SHOP, board 43)" })).not.toBeChecked();
    await expect(jira.getByLabel("Other Jira boards, by id")).toHaveValue("57");
    const lines = await fileLines(request);
    expect(lines["mapping.jira.storyPointsField"]).toBe("customfield_10028");
    // Only what I changed is in the file: what sluis found isn't, and Azure DevOps's part is as it was.
    expect(Object.keys(lines).filter((id) => id.startsWith("mapping."))).toEqual(["mapping.jira.storyPointsField", "mapping.jira.boards"]);

    // Reset goes back to what sluis found, and says so.
    await openMenu(page, "Jira: story points field");
    await expect(resetItem(page)).toHaveAttribute("title", "Takes it out of settings.jsonc, so it goes back to what sluis found: customfield_10016.");
    await resetItem(page).click();
    await expect(control(page, "Jira: story points field")).toHaveValue("customfield_10016");
    await expect.poll(async () => fileLines(request)).not.toHaveProperty(["mapping.jira.storyPointsField"]);
  });

  test("saves Azure DevOps's boards, another type's kind, and what Resolved counts as", async ({ page, request }) => {
    await page.goto("/settings?section=mapping");
    const ado = mapping(page, "Azure DevOps");
    await ado.getByRole("switch", { name: "Read Phoenix Team: Stories (Phoenix)" }).click();
    await expect(saved(page, "mapping.azureDevOps.boards")).toHaveText("Saved.");
    await ado.getByRole("button", { name: "Add a type" }).click();
    await ado.getByLabel("Azure DevOps: kinds by work item type: name 2").fill("Issue");
    await ado.getByLabel("Azure DevOps: kinds by work item type: name 2").press("Enter");
    await expect(saved(page, "mapping.azureDevOps.kinds")).toHaveText("Saved.");
    await ado.getByRole("combobox", { name: 'Azure DevOps: kinds by work item type: what "Issue" counts as' }).click();
    await page.getByRole("option", { name: "Story", exact: true }).click();
    await row(page, "mapping.azureDevOps.resolvedStatus").getByRole("radio", { name: "Done" }).click();
    await expect(saved(page, "mapping.azureDevOps.resolvedStatus")).toHaveText("Saved.");
    await expect(row(page, "mapping.azureDevOps.resolvedStatus")).toContainText("Resolved is done.");

    await expect
      .poll(async () => inUse(request))
      .toMatchObject({
        "mapping.azureDevOps.kinds": { Bug: "bug", Issue: "story" },
        "mapping.azureDevOps.resolvedStatus": "done",
        "mapping.azureDevOps.boards": [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }],
      });
  });

  test("puts back what counts when a field that sluis filled in is emptied, and takes my own line out", async ({ page, request }) => {
    await page.goto("/settings?section=mapping");
    // Found by sluis: there's no line of mine to take out, so it shows again.
    const rank = control(page, "Jira: rank field");
    await rank.fill("");
    await rank.press("Enter");
    await expect(rank).toHaveValue("customfield_10019");
    // Spaces around what I typed don't count.
    const points = control(page, "Jira: story points field");
    await points.fill("  customfield_10028 ");
    await points.press("Enter");
    await expect(points).toHaveValue("customfield_10028");
    await expect(saved(page, "mapping.jira.storyPointsField")).toHaveText("Saved.");
    // A board that's listed, typed by its id: it's the same board.
    const jira = mapping(page, "Jira");
    await jira.getByLabel("Other Jira boards, by id").fill("43");
    await jira.getByLabel("Other Jira boards, by id").press("Enter");
    await expect(jira.getByRole("switch", { name: "Read SHOP support (kanban, SHOP, board 43)" })).toBeChecked();
    await expect(jira.getByLabel("Other Jira boards, by id")).toHaveValue("");

    // My own line, emptied, goes out: what sluis found counts again.
    await points.fill("");
    await points.press("Enter");
    await expect(points).toHaveValue("customfield_10016");
    expect(await fileLines(request)).not.toHaveProperty(["mapping.jira.storyPointsField"]);
  });

  test("says what's wrong at the row, saves nothing, and Escape goes back to what was saved", async ({ page, request }) => {
    await page.goto("/settings?section=mapping");
    const zone = control(page, "Azure DevOps: time zone of dates");
    await expect(zone).toHaveValue("Europe/Amsterdam");
    await zone.fill("Mars/Olympus");
    await zone.press("Enter");
    await expect(row(page, "mapping.azureDevOps.timeZone").getByRole("alert")).toContainText("Not a time zone I know. Use a name such as Europe/Amsterdam.");
    await expect(zone).toHaveAttribute("aria-invalid", "true");
    expect(await fileLines(request)).not.toHaveProperty(["mapping.azureDevOps.timeZone"]);
    await zone.press("Escape");
    await expect(zone).toHaveValue("Europe/Amsterdam");
    await expect(row(page, "mapping.azureDevOps.timeZone").getByRole("alert")).toHaveCount(0);

    // A board's id is a number: said before anything is sent.
    const jira = mapping(page, "Jira");
    await jira.getByLabel("Other Jira boards, by id").fill("the first one");
    await jira.getByLabel("Other Jira boards, by id").press("Enter");
    await expect(row(page, "mapping.jira.boards")).toContainText("A board's id is a number, such as 42");
    expect(await fileLines(request)).not.toHaveProperty(["mapping.jira.boards"]);
  });

  test("has nothing to fill in for a tool that isn't connected, and says where to connect when none is", async ({ page }) => {
    await page.goto("/settings");
    for (const name of ["Jira", "Azure DevOps"] as const) {
      await unfold(page, name);
      await tool(page, name).getByRole("button", { name: "Remove connection" }).click();
      await tool(page, name).getByRole("group", { name: "Remove this connection?" }).getByRole("button", { name: "Remove", exact: true }).click();
      await expect(tool(page, name)).toHaveCount(0);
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
  });

  test("says when the app runs on sample data, which doesn't use it", async ({ page }) => {
    await page.goto("/settings?section=mapping");
    await expect(page.getByRole("region", { name: "Mapping", exact: true })).toContainText("This sluis runs on sample data, which has a mapping of its own.");
  });
});

test.describe("settings.jsonc and the page", () => {
  const planning = (page: Page) => page.getByRole("region", { name: "Planning", exact: true });
  const renamed = (page: Page) => page.getByRole("region", { name: /^\d+ lines of settings\.jsonc have new (names|places|names or places)$|^A line of settings\.jsonc has a new (name|place)$/ });

  test("lines under an id their setting had before still count, and Rename them gives each its id of today where it is (M36)", async ({ page, request }) => {
    await writeFile(request, '{\n  // mine\n  "duplicates.enabled": true,\n  "planning.days": "working",\n  "sync.full.at": "03:00", // late\n}\n');
    await page.goto("/settings?section=jobs");
    await expect(renamed(page)).toHaveAccessibleName("2 lines of settings.jsonc have new names");
    // Not something wrong: they work as they are.
    await expect(page.getByRole("region", { name: "What's wrong in settings.jsonc" })).toBeHidden();
    expect((await inUse(request))["jobs.fullSync.at"]).toBe("03:00");
    await renamed(page).getByText("More", { exact: true }).click();
    await expect(renamed(page).getByRole("list", { name: "Lines with a new name" }).getByRole("listitem")).toHaveText(["Line 3: duplicates.enabled → ai.duplicates.enabled", "Line 5: sync.full.at → jobs.fullSync.at"]);

    await renamed(page).getByRole("button", { name: "Rename them" }).click();
    await expect(renamed(page)).toBeHidden();
    expect(await fileText(request)).toBe('{\n  // mine\n  "ai.duplicates.enabled": true,\n  "planning.days": "working",\n  "jobs.fullSync.at": "03:00", // late\n}\n');
    expect((await inUse(request))["jobs.fullSync.at"]).toBe("03:00");
  });

  test("a connection's lines written as lines of their own still count, and Rename them writes them inside the list of connections (M40)", async ({ page, request }) => {
    const before = await inUse(request);
    const text = await fileText(request);
    // The file as it was written before the list: each line of a connection on its own, under its id.
    const lines = await fileLines(request);
    const apart = `${JSON.stringify(lines, null, 2)}\n`;
    expect(text).toContain('"connections": {');
    expect(apart).toContain('"connections.jira.address":');
    await writeFile(request, apart);
    await page.goto("/settings");
    const count = Object.keys(lines).filter((id) => /^(connections|mapping)\./.test(id)).length;
    expect(count).toBeGreaterThan(3);
    await expect(renamed(page)).toHaveAccessibleName(`${count} lines of settings.jsonc have new places`);
    await expect(renamed(page)).toContainText('They still work. Rename them writes a connection\'s lines inside "connections", each under its connection and with its value.');
    // Not something wrong, and nothing waits for a yes: they say what they said.
    await expect(page.getByRole("region", { name: "What's wrong in settings.jsonc" })).toBeHidden();
    await expect(page.getByRole("region", { name: /^Use your changes? to settings\.jsonc\?$/ })).toBeHidden();
    expect(await inUse(request)).toEqual(before);
    await renamed(page).getByText("More", { exact: true }).click();
    await expect(renamed(page).getByRole("list", { name: "Lines with a new name or place" }).getByRole("listitem").filter({ hasText: "connections.jira.address" })).toHaveText(
      /^Line \d+: connections\.jira\.address → "connections" › "jira" › "address"$/,
    );

    await renamed(page).getByRole("button", { name: "Rename them" }).click();
    await expect(renamed(page)).toBeHidden();
    const after = await fileNow(request);
    expect(after.text).not.toContain('"connections.jira.address"');
    expect(after.text).toContain('"connections": {');
    expect(after.lines).toEqual(lines);
    expect(await inUse(request)).toEqual(before);
    await expect(page.getByRole("region", { name: /^Use your changes? to settings\.jsonc\?$/ })).toBeHidden();
  });

  const waiting = (page: Page) => page.getByRole("region", { name: /^Use your changes? to settings\.jsonc\?$/ });
  const waitingFor = (page: Page, title: string) => waiting(page).getByRole("listitem", { name: title, exact: true });
  const wrong = (page: Page) => page.getByRole("region", { name: "What's wrong in settings.jsonc" });
  const changedFilter = (page: Page) => page.getByRole("button", { name: "Changed", exact: true });
  const changed = (page: Page) => page.getByRole("region", { name: "Changed settings", exact: true });

  test("a setting changed in the window is in the file, which holds only what differs from the defaults, and Reset takes its line out", async ({ page, request }) => {
    const before = await fileLines(request);
    // Nothing that's at its default is in the file.
    for (const id of ["planning.days", "jobs.fullSync.at", "notifications.sync", "connections.jira.readToken", "mapping.jira.sprintField"]) expect(before).not.toHaveProperty([id]);

    await page.goto("/settings?section=planning");
    await expect(planning(page).getByRole("radio", { name: "Calendar days" })).toBeChecked();
    await expect(row(page, "planning.days")).not.toContainText("Changed");
    await planning(page).getByRole("radio", { name: "Working days" }).click();
    await expect(saved(page, "planning.days")).toHaveText("Saved.");
    await expect(row(page, "planning.days")).toContainText("Changed");
    await expect(row(page, "planning.days")).toHaveAttribute("data-changed", "true");
    expect(await fileLines(request)).toEqual({ ...before, "planning.days": "working" });

    // Back at the default by hand: there's nothing to say about it, so the line is gone.
    await planning(page).getByRole("radio", { name: "Calendar days" }).click();
    await expect(row(page, "planning.days")).not.toContainText("Changed");
    expect(await fileLines(request)).toEqual(before);

    await planning(page).getByRole("radio", { name: "Working days" }).click();
    await openMenu(page, "Count the critical path in");
    await expect(resetItem(page)).toHaveAttribute("title", "Takes it out of settings.jsonc, so it goes back to the default: Calendar days.");
    await resetItem(page).click();
    await expect(planning(page).getByRole("radio", { name: "Calendar days" })).toBeChecked();
    await expect(row(page, "planning.days")).toHaveAttribute("data-changed", "false");
    // Nothing is left to reset.
    await openMenu(page, "Count the critical path in");
    await expect(resetItem(page)).toBeDisabled();
    await page.keyboard.press("Escape");
    expect(await fileLines(request)).toEqual(before);
  });

  test("an edit of the file outside the app shows without a reload, and never writes over what I'm typing", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings?section=planning");
    await expect(planning(page).getByRole("radio", { name: "Calendar days" })).toBeChecked();
    await writeFile(request, { ...before, "planning.days": "working" });
    await expect(planning(page).getByRole("radio", { name: "Working days" })).toBeChecked();
    await expect(row(page, "planning.days")).toContainText("Changed");

    // A field I'm typing in keeps what I typed; the others follow the file.
    await sections(page).getByRole("link", { name: "Connections" }).click();
    await unfold(page, "Jira");
    const projects = control(page, "Jira projects");
    await projects.fill("SHOP, PAY");
    await writeFile(request, { ...before, "connections.jira.projects": ["SHOP", "DOCS"], "connections.jira.email": "jan@example.com" });
    await expect(control(page, "Jira account's email")).toHaveValue("jan@example.com");
    await expect(projects).toHaveValue("SHOP, PAY");
    // Escape gives it up: what the file says shows.
    await projects.press("Escape");
    await expect(projects).toHaveValue("SHOP, DOCS");
  });

  test("a restricted line written outside the app isn't used and waits until I say so; Put it back restores the file", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings");
    await unfold(page, "Jira");
    await expect(waiting(page)).toHaveCount(0);
    await writeFile(request, { ...before, "connections.jira.address": "https://other.atlassian.net" });

    // Listed, with what's in use and what the file says, and why sluis asks.
    await expect(waiting(page)).toContainText("The file was changed outside sluis.");
    await expect(waiting(page)).toContainText("This setting decides where a token is sent, so sluis asks first. Until you choose, nothing changes.");
    const address = waitingFor(page, "Jira's address");
    await expect(address).toContainText("In use nowhttps://example.atlassian.net");
    await expect(address).toContainText("The file sayshttps://other.atlassian.net");
    // Not in use: the row and the api have what counted before.
    await expect(control(page, "Jira's address")).toHaveValue("https://example.atlassian.net");
    await expect(row(page, "connections.jira.address")).toContainText("Waits for your yes");
    expect((await inUse(request))["connections.jira.address"]).toBe("https://example.atlassian.net");
    // One line only, so nothing to say yes to all at once.
    await expect(waiting(page).getByRole("button", { name: "Use all" })).toHaveCount(0);

    await address.getByRole("button", { name: "Put it back" }).click();
    await expect(waiting(page)).toHaveCount(0);
    expect(await fileLines(request)).toEqual(before);
    expect((await inUse(request))["connections.jira.address"]).toBe("https://example.atlassian.net");

    // Written again, and this time it's what I want.
    await writeFile(request, { ...before, "connections.jira.address": "https://other.atlassian.net" });
    await waitingFor(page, "Jira's address").getByRole("button", { name: "Use it" }).click();
    await expect(waiting(page)).toHaveCount(0);
    await expect(control(page, "Jira's address")).toHaveValue("https://other.atlassian.net");
    expect((await inUse(request))["connections.jira.address"]).toBe("https://other.atlassian.net");
    expect((await fileLines(request))["connections.jira.address"]).toBe("https://other.atlassian.net");
  });

  test("a connection under a name of my own, written in the file, is used after my yes as its tool's, takes another title, and is removed whole (M40)", async ({ page, request }) => {
    const before = await fileLines(request);
    const others = Object.fromEntries(Object.entries(before).filter(([id]) => !id.includes(".jira.")));
    const work = {
      "connections.work.tool": "jira",
      "connections.work.title": "Work",
      "connections.work.address": "https://example.atlassian.net",
      "connections.work.email": "sanne@example.com",
      "connections.work.projects": ["SHOP"],
    };
    const box = (name: string) => connections(page).getByRole("region", { name, exact: true });
    await openListening(page, "/settings");
    await expect(box("Jira")).toContainText("example.atlassian.net · SHOP");
    await writeFile(request, { ...others, ...work });

    // It's there under what it's called, with the tool it's of, and nothing of it is used: which tool a connection is of, and where, decide where a token goes.
    await expect(box("Work")).toContainText("Waits for your yes");
    await unfold(page, "Work");
    await expect(box("Work")).toContainText("It was added in settings.jsonc, outside sluis. Nothing is read from it until you've said yes to it, at the top of Settings.");
    await expect(box("Work").getByText("Jira", { exact: true })).toBeVisible();
    await expect(box("Jira")).toHaveCount(0);
    await expect(waitingFor(page, "Work: tool")).toContainText("The file saysjira");
    await expect(waitingFor(page, "Work's address")).toContainText("The file sayshttps://example.atlassian.net");
    expect(await inUse(request)).not.toHaveProperty(["connections.work.tool"]);
    expect(await inUse(request)).not.toHaveProperty(["connections.work.address"]);

    // My yes, and it's Jira's connection: its rows, its secrets by its own name and its mapping, in the menu too.
    await waiting(page).getByRole("button", { name: "Use all" }).click();
    await expect(waiting(page)).toHaveCount(0);
    await expect(box("Work")).toContainText("Project SHOP.");
    await expect(control(page, "Work's address")).toHaveValue("https://example.atlassian.net");
    await expect(row(page, "connections.work.readToken")).toContainText("work.read");
    await expect(row(page, "connections.work.writeToken")).toContainText("work.write");
    await expect(page.getByRole("region", { name: "Work mapping", exact: true })).toBeVisible();
    expect(await inUse(request)).toMatchObject({ "connections.work.tool": "jira", "connections.work.address": "https://example.atlassian.net" });

    // What it's shown as is a row like any other; its name stays.
    const shownAs = control(page, "Work: shown as");
    await shownAs.fill("Day job");
    await shownAs.press("Enter");
    await expect(box("Day job")).toContainText("Project SHOP.");
    await expect(control(page, "Day job's address")).toHaveValue("https://example.atlassian.net");
    expect((await fileLines(request))["connections.work.title"]).toBe("Day job");

    // Removed, every line of it goes, the one that says its tool too.
    await box("Day job").getByRole("button", { name: "Remove connection" }).click();
    await box("Day job").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(box("Day job")).toHaveCount(0);
    await expect(box("Jira")).toHaveCount(0);
    expect(await fileLines(request)).toEqual(others);
  });

  test("New connection, the list's last row, makes one of the tool I pick, with no dialog, and it's in use at once (M40)", async ({ page, request }) => {
    const before = await fileLines(request);
    await page.goto("/settings");
    const entries = connections(page).getByRole("list", { name: "Your connections" }).getByRole("listitem");
    await expect(entries).toHaveText([/^Azure DevOps/, /^Jira/, /^New connection/]);
    // Every tool is offered, also one that has a connection: several of a tool are read side by side.
    await expect(newRow(page).getByRole("button")).toHaveText(["Azure DevOps", "GitHub", "Jira"]);

    // The tool is all it asks. The connection is there right above it, unfolded to its rows, and the row is ready for another.
    await newRow(page).getByRole("button", { name: "GitHub", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(entries).toHaveText([/^Azure DevOps/, /^Jira/, /^GitHub.*Still needs a Project.*Not connected/, /^New connection/]);
    await expect(tool(page, "GitHub").getByRole("button", { name: /^GitHub/ }).first()).toBeFocused();
    await expect(newRow(page).getByRole("button", { name: "GitHub", exact: true })).toBeEnabled();
    // The first of a tool goes by the tool's own name, with a line that says it's there.
    expect(await fileLines(request)).toEqual({ ...before, "connections.github.tool": "github" });
    expect(await fileText(request)).toMatch(/"github": \{\s*"tool": "github"\s*\}/);
    // Nothing waits: adding it in the window is my yes to it.
    await expect(waiting(page)).toHaveCount(0);

    const projects = control(page, "GitHub Projects");
    await projects.fill("acme/1");
    await projects.press("Enter");
    await expect(tool(page, "GitHub")).toContainText("Project acme/1. Nothing can be read until the secret its read token names is saved.");
    await expect(row(page, "connections.github.readToken")).toContainText("github.read");
    // The next time the page opens it's in its place among the others, folded.
    await page.reload();
    await expect(entries).toHaveText([/^Azure DevOps/, /^GitHub.*github\.com · acme\/1/, /^Jira/, /^New connection/]);
    await expect(connections(page).locator("[data-setting]")).toHaveCount(0);
  });

  test("New connection adds a second one of a tool beside the first, which I can call what I like, and refuses it the first's site (M40, choice 4)", async ({ page, request }) => {
    const before = await fileLines(request);
    const box = (name: string) => connections(page).getByRole("region", { name, exact: true });
    // A Jira connection there was before left its token saved: the new one doesn't get its name, or it would get its token.
    expect((await request.put(`${API}/api/secrets/jira-2.read`, { data: { value: "not-a-token", use: "read" } })).ok()).toBe(true);
    await page.goto("/settings");
    await newRow(page).getByRole("button", { name: "Jira", exact: true }).click();
    // Both are there. Its name is made for it, with its tool beside it.
    await expect(box("jira-3").getByText("Jira", { exact: true })).toBeVisible();
    await expect(box("Jira")).toContainText("example.atlassian.net · SHOP");
    const shownAs = control(page, "jira-3: shown as");
    await shownAs.fill("Work");
    await shownAs.press("Enter");
    await expect(box("Work").getByText("Jira", { exact: true })).toBeVisible();

    // The site Jira's own connection is of is refused, in words, and nothing is written.
    const address = control(page, "Work's address");
    await address.fill("https://example.atlassian.net/");
    await address.press("Enter");
    await expect(row(page, "connections.jira-3.address").getByRole("alert")).toContainText("Jira is a connection to this site already, and one site is read once. Add the project to Jira instead.");
    expect(await fileLines(request)).toEqual({ ...before, "connections.jira-3.tool": "jira", "connections.jira-3.title": "Work" });

    // Another site is taken, and Jira's own stays as it was.
    await address.fill("https://work.atlassian.net");
    await address.press("Enter");
    await expect(row(page, "connections.jira-3.address").getByRole("alert")).toHaveCount(0);
    await expect.poll(async () => (await fileLines(request))["connections.jira-3.address"]).toBe("https://work.atlassian.net");
    expect((await inUse(request))["connections.jira.address"]).toBe("https://example.atlassian.net");
  });

  test("a second connection of a tool written in the file is read beside the first, and one to the first's site isn't, in words (M40)", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings");
    const homeLines = { "connections.home.tool": "jira", "connections.home.email": "sanne@example.com", "connections.home.projects": ["HOME"] };
    await writeFile(request, { ...before, ...homeLines, "connections.home.address": "https://home.atlassian.net" });
    const home = connections(page).getByRole("region", { name: "home", exact: true });
    // Without a title of its own it's called by its name. Its lines wait for my yes, as any the file brings do.
    await expect(connections(page).getByRole("region", { name: "Jira", exact: true })).toContainText("example.atlassian.net · SHOP");
    await waitingFor(page, "home: tool").getByRole("button", { name: "Use it" }).click();
    await waitingFor(page, "home's address").getByRole("button", { name: "Use it" }).click();
    await expect(waiting(page)).toHaveCount(0);
    // It's a connection of its own beside Jira's: nothing is wrong with it, and it has its own mapping.
    await expect(wrong(page)).toHaveCount(0);
    await expect(home).not.toContainText("Not read");
    await expect(home).toContainText("home.atlassian.net · HOME");
    expect((await inUse(request))["connections.home.projects"]).toEqual(["HOME"]);
    expect((await inUse(request))["connections.jira.projects"]).toEqual(["SHOP"]);

    // The same site as Jira's own, written by hand: said among the file's problems, and the first of the two is read.
    await writeFile(request, { ...before, ...homeLines, "connections.home.address": "https://example.atlassian.net" });
    await waitingFor(page, "home's address").getByRole("button", { name: "Use it" }).click();
    await expect(wrong(page)).toContainText("home (home) is of the same site as Jira (jira): https://example.atlassian.net. One site is read once, so home isn't read. Give it another site, or take it out in Settings, under Connections.");
    await expect(home).toContainText("Not read");
    await unfold(page, "home");
    await expect(home).toContainText("Jira is a connection to this site already, and one site is read once. Add the project to Jira instead.");
  });

  test("a list that waits shows only what differs, and both whole when I ask", async ({ page, request }) => {
    const kind = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: ["${variable:sluis.chatServer}"] };
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.pods": [kind] } } })).ok()).toBe(true);
    const before = await fileLines(request);
    await openListening(page, "/settings");
    await writeFile(request, { ...before, "terminals.pods": [{ ...kind, command: "sh", addresses: [...kind.addresses, "pypi.org:443", "github.com:443"] }] });
    const kinds = waitingFor(page, "Pods");
    await expect(waiting(page)).toContainText("This setting decides what a terminal runs and reaches, so sluis asks first.");
    await expect(kinds.getByRole("listitem")).toHaveText(["−bash", "+sh", "+pypi.org:443", "+github.com:443"]);
    await expect(kinds).toContainText("Shell, command");
    await expect(kinds).toContainText("Shell, network list");
    await expect(kinds).not.toContainText("docker.io/library/debian:13");
    await kinds.getByRole("button", { name: "Show both in full" }).click();
    await expect(kinds).toContainText("docker.io/library/debian:13");
    await kinds.getByRole("button", { name: "Hide the full text" }).click();
    await expect(kinds).not.toContainText("docker.io/library/debian:13");
    // The row says there's a change, and doesn't print it again.
    await expect(row(page, "terminals.pods")).toContainText("settings.jsonc has a change here, which isn't used until you say so, above.");
    await kinds.getByRole("button", { name: "Use it" }).click();
    await expect(waiting(page)).toHaveCount(0);
    expect((await inUse(request))["terminals.pods"]).toMatchObject([{ command: "sh" }]);
  });

  test("several lines that wait are used one by one or all at once, and a line that wasn't set goes out again when put back", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings?section=mapping");
    await writeFile(request, { ...before, "connections.jira.address": "https://other.atlassian.net", "mapping.jira.rankField": "customfield_1", "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1" });
    await expect(waiting(page).getByRole("list", { name: "Settings that wait for your yes" }).getByRole("listitem")).toHaveCount(3);
    await expect(waiting(page)).toContainText("These settings decide where a token is sent and what a change of yours writes, so sluis asks first.");
    // The notice is above every section, and the row itself says it waits.
    await expect(control(page, "Jira: rank field")).toHaveValue("customfield_10019");
    await expect(row(page, "mapping.jira.rankField")).toContainText("settings.jsonc says customfield_1 here, which isn't used until you say so, above.");
    await expect(waitingFor(page, "Embeddings model: address")).toContainText("In use nownot set");

    // What sluis found was in use: put back, the line goes out. So does one for a setting that wasn't set.
    await waitingFor(page, "Jira: rank field").getByRole("button", { name: "Put it back" }).click();
    await expect(waitingFor(page, "Jira: rank field")).toHaveCount(0);
    await waitingFor(page, "Embeddings model: address").getByRole("button", { name: "Put it back" }).click();
    await expect(waitingFor(page, "Embeddings model: address")).toHaveCount(0);
    expect(await fileLines(request)).toEqual({ ...before, "connections.jira.address": "https://other.atlassian.net" });

    await writeFile(request, { ...before, "connections.jira.address": "https://other.atlassian.net", "mapping.jira.rankField": "customfield_1" });
    await waiting(page).getByRole("button", { name: "Use all" }).click();
    await expect(waiting(page)).toHaveCount(0);
    await expect(control(page, "Jira: rank field")).toHaveValue("customfield_1");
    expect(await inUse(request)).toMatchObject({ "connections.jira.address": "https://other.atlassian.net", "mapping.jira.rankField": "customfield_1" });
  });

  test("a yes is refused when the line says something else by now, and what it says now is shown", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings");
    await writeFile(request, { ...before, "connections.jira.address": "https://other.atlassian.net" });
    await expect(waitingFor(page, "Jira's address")).toContainText("The file sayshttps://other.atlassian.net");

    // The file is written again between what the page showed and the yes arriving.
    await page.route("**/api/settings/confirm", async (route) => {
      await writeFile(request, { ...before, "connections.jira.address": "https://third.atlassian.net" });
      await route.continue();
    });
    await waitingFor(page, "Jira's address").getByRole("button", { name: "Use it" }).click();
    await expect(waitingFor(page, "Jira's address").getByRole("alert")).toContainText("connections.jira.address was changed in settings.jsonc again since you looked, so your yes was to something else.");
    await expect(waitingFor(page, "Jira's address")).toContainText("The file sayshttps://third.atlassian.net");
    // Neither is in use.
    expect((await inUse(request))["connections.jira.address"]).toBe("https://example.atlassian.net");

    // A yes to what it says now goes through.
    await page.unroute("**/api/settings/confirm");
    await waitingFor(page, "Jira's address").getByRole("button", { name: "Use it" }).click();
    await expect(waiting(page)).toHaveCount(0);
    expect((await inUse(request))["connections.jira.address"]).toBe("https://third.atlassian.net");
  });

  test("a mistake in the file is said with its line, and the rest of the file still counts", async ({ page, request }) => {
    const before = await fileLines(request);
    await openListening(page, "/settings?section=jobs");
    await expect(wrong(page)).toHaveCount(0);
    // Line 1 is the brace, so the two new lines are 2 and 3.
    const rest = JSON.stringify(before, null, 2).slice(1);
    await writeFile(request, `{\n  "jobs.fullSync.at": "25:99",\n  "planning.dayz": "working",${rest}\n`);
    await expect(wrong(page).getByRole("listitem")).toHaveCount(2);
    await expect(wrong(page).getByRole("listitem").filter({ hasText: "jobs.fullSync.at" })).toContainText("Line 2:");
    await expect(wrong(page).getByRole("listitem").filter({ hasText: "planning.dayz" })).toContainText("Line 3:");
    // The line with the mistake isn't used; the others are.
    await expect(page.getByLabel("Every night at")).toHaveValue("02:00");
    expect((await inUse(request))["connections.jira.projects"]).toEqual(["SHOP"]);

    // A file that can't be read at all says where it stops making sense.
    await writeFile(request, `{\n  "planning.days": "working"\n  "jobs.fullSync.at": "03:00"\n}\n`);
    await expect(wrong(page).getByRole("listitem").first()).toContainText(/Line [23]: settings\.jsonc can't be read: near line [23]/);

    // Mended, the notice is gone without a reload.
    await writeFile(request, before);
    await expect(wrong(page)).toHaveCount(0);
  });

  test("Changed shows every setting that has a line in the file, by section, each with its Reset", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    await expect(changedFilter(page)).toHaveAttribute("aria-pressed", "false");
    await changedFilter(page).click();
    await expect(changedFilter(page)).toHaveAttribute("aria-pressed", "true");
    // In place of the list.
    await expect(ai(page)).toHaveCount(0);
    const count = Object.keys(await fileLines(request)).length;
    // The button says how many there are, pressed or not.
    await expect(changedFilter(page)).toContainText(String(count));
    await expect(changedFilter(page)).toHaveAccessibleDescription(`${count} settings are changed`);
    await expect(changed(page)).toContainText(`${count} settings have a line in settings.jsonc.`);
    await expect(changed(page).locator("[data-setting]")).toHaveCount(count);
    await expect(changed(page).getByRole("region", { name: "Changed in Connections" }).locator("[data-setting]")).toHaveCount(6);
    await expect(changed(page).getByRole("region", { name: "Changed in AI" }).locator("[data-setting]")).toHaveCount(3);
    await expect(changed(page).getByRole("region", { name: "Changed in Planning" })).toHaveCount(0);

    // Reset takes one out of the file, and out of the list.
    await reset(page, "This is me, in Azure DevOps");
    await expect(changed(page).locator('[data-setting="connections.azureDevOps.me"]')).toHaveCount(0);
    await expect(changed(page)).toContainText(`${count - 1} settings have a line in settings.jsonc.`);
    await expect(changedFilter(page)).toContainText(String(count - 1));
    expect(await fileLines(request)).not.toHaveProperty(["connections.azureDevOps.me"]);

    // With words in the search, only the changed settings that have them.
    await page.getByRole("searchbox", { name: "Search settings" }).fill("projects");
    await expect(changed(page).locator("[data-setting]")).toHaveCount(2);
    await page.getByRole("searchbox", { name: "Search settings" }).fill("sprint");
    await expect(changed(page)).toContainText('No changed setting has "sprint".');
    await page.getByRole("searchbox", { name: "Search settings" }).fill("");

    // Off again, the list is back; a section picked from the menu ends it too.
    await changedFilter(page).click();
    await expect(ai(page)).toBeVisible();
    await changedFilter(page).click();
    await sections(page).getByRole("link", { name: "Planning" }).click();
    await expect(page.getByRole("region", { name: "Planning", exact: true })).toBeVisible();
    await expect(changedFilter(page)).toHaveAttribute("aria-pressed", "false");
  });

  test("Changed says so when no setting is changed", async ({ page, request }) => {
    // Every line taken out, the way Reset does one.
    const lines = Object.keys(await fileLines(request));
    expect((await request.patch(`${API}/api/settings`, { data: { reset: lines } })).ok()).toBe(true);
    await page.goto("/settings");
    await changedFilter(page).click();
    await expect(changed(page)).toContainText("No setting is changed: each is at its default, or as sluis found it.");
    await expect(changed(page).locator("[data-setting]")).toHaveCount(0);
  });

  test("a search result that is a setting opens its section and its row, which is marked for a moment", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    await page.goto("/settings");
    const search = page.getByRole("searchbox", { name: "Search settings" });
    const results = page.getByRole("region", { name: "Search results" });
    await search.fill("time zone");
    await results.getByRole("link", { name: /Azure DevOps: time zone of dates/ }).click();
    await expect(page).toHaveURL(/\/settings\?section=mapping&setting=mapping\.azureDevOps\.timeZone$/);
    const zone = row(page, "mapping.azureDevOps.timeZone");
    await expect(zone).toHaveAttribute("data-marked", "true");
    // Far down the section: it came into view.
    await expect(zone).toBeInViewport();
    await expect(search).toHaveValue("");
    await expect(zone).toHaveAttribute("data-marked", "false", { timeout: 6_000 });

    // A token's setting is a row of its own section, where it names its secret: its connection unfolds. A tool without a connection has no row to lead to.
    await search.fill("write token");
    await expect(results.getByRole("listitem").filter({ hasText: "connections.github.writeToken" })).toHaveCount(0);
    await results.getByRole("listitem").filter({ hasText: "connections.jira.writeToken" }).getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?setting=connections\.jira\.writeToken$/);
    await expect(row(page, "connections.jira.writeToken")).toHaveAttribute("data-marked", "true");
    await expect(row(page, "connections.jira.writeToken")).toBeInViewport();

    // When a job runs is a setting too, changed in the jobs' own table.
    await search.fill("nightly full sync at");
    await results.getByRole("listitem").filter({ hasText: "jobs.fullSync.at" }).getByRole("link").click();
    await expect(page).toHaveURL(/\/settings\?section=jobs&setting=jobs\.fullSync\.at$/);
    await expect(page.getByRole("main").locator('[data-setting="jobs.fullSync.at"]')).toHaveAttribute("data-marked", "true");
    // Picking a section from the list leaves the setting behind.
    await sections(page).getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(/\/settings\?section=about$/);
  });

  test("a row's gear copies the setting's id, and its line as settings.jsonc has it", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/settings");
    await unfold(page, "Jira");
    const copied = () => page.evaluate(() => navigator.clipboard.readText());
    await openMenu(page, "Jira projects");
    await expect(page.getByRole("menuitem")).toHaveText(["Reset setting", "Copy setting ID", "Copy as JSON"]);
    await page.getByRole("menuitem", { name: "Copy setting ID" }).click();
    await expect(row(page, "connections.jira.projects").getByRole("status").filter({ hasText: "Copied" })).toBeVisible();
    await expect.poll(copied).toBe("connections.jira.projects");
    await openMenu(page, "Jira projects");
    await page.getByRole("menuitem", { name: "Copy as JSON" }).click();
    // A connection's, as the list of connections has it.
    await expect.poll(copied).toBe('"connections": { "jira": { "projects": ["SHOP"] } }');
    // A token's setting copies the name of its secret, which is all it has.
    await openMenu(page, "Jira: read token");
    await page.getByRole("menuitem", { name: "Copy as JSON" }).click();
    await expect.poll(copied).toBe('"connections": { "jira": { "readToken": "${secret:jira.read}" } }');
    await page.goto("/settings?section=planning");
    await openMenu(page, "Count the critical path in");
    await page.getByRole("menuitem", { name: "Copy as JSON" }).click();
    await expect.poll(copied).toBe('"planning.days": "calendar"');
  });

  test("says where settings.jsonc is, and opens it from the command menu where sluis can open a file", async ({ page, request }) => {
    // The e2e api can't open a file, as a sluis in a browser can't: the path is there to copy, and no command offers to open it.
    await page.goto("/settings");
    await expect(page.getByRole("main")).toContainText("Every setting is a line of settings.jsonc. It's at");
    await expect(page.getByRole("main").locator("code").filter({ hasText: /settings\.jsonc$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open settings.jsonc" })).toHaveCount(0);
    const menu = await openCommandMenu(page);
    await menu.getByRole("combobox").fill("settings.jsonc");
    await expect(menu.getByRole("option", { name: "Open settings.jsonc" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // The desktop app can: the command asks the api to open it, and says so when that fails.
    await page.route("**/api/settings", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...((await response.json()) as Record<string, unknown>), canOpen: true } });
    });
    let opened = 0;
    await page.route("**/api/settings/open", async (route) => {
      opened += 1;
      if (opened <= 2) await route.fulfill({ json: { file: "/somewhere/settings.jsonc" } });
      else await route.fulfill({ status: 500, json: { error: "settings.jsonc couldn't be opened: no program is set to open it. It's at /somewhere/settings.jsonc." } });
    });
    await page.reload();
    // The page itself has no button for it, and doesn't spell the path out where the file opens from the menu.
    await expect(connections(page)).toBeVisible();
    await expect(page.getByRole("main").getByRole("button", { name: "Open settings.jsonc" })).toHaveCount(0);
    await expect(page.getByRole("main").locator("code").filter({ hasText: /settings\.jsonc$/ })).toHaveCount(0);
    // Not among what the menu opens with; a few letters find it, by its name or by what it is.
    await openCommandMenu(page);
    await expect(menu.getByRole("option", { name: "Open settings.jsonc" })).toHaveCount(0);
    for (const typed of ["json", "settings file", "open settings"]) {
      await menu.getByRole("combobox").fill(typed);
      await expect(menu.getByRole("option", { name: "Open settings.jsonc" }), typed).toBeVisible();
    }
    await menu.getByRole("option", { name: "Open settings.jsonc" }).click();
    await expect(menu).toBeHidden();
    await expect.poll(() => opened).toBe(1);
    await expect(toast(page, "settings.jsonc didn't open")).toHaveCount(0);

    // A row's gear opens the file too, and says which line is the setting's own.
    const line = (await fileText(request)).split("\n").findIndex((text) => text.trimStart().startsWith('"projects":')) + 1;
    expect(line).toBeGreaterThan(1);
    await unfold(page, "Jira");
    await openMenu(page, "Jira projects");
    const show = page.getByRole("menuitem", { name: /^Show in settings\.jsonc/ });
    await expect(show).toContainText(`line ${line}`);
    await show.click();
    await expect.poll(() => opened).toBe(2);
    // A setting the file has no line for has none to say.
    await openMenu(page, "Jira: read token");
    await expect(show).toHaveText("Show in settings.jsonc");
    await page.keyboard.press("Escape");

    await openCommandMenu(page);
    await menu.getByRole("combobox").fill("settings.jsonc");
    await page.keyboard.press("Enter");
    await expect(toast(page, "settings.jsonc didn't open")).toContainText("settings.jsonc couldn't be opened: no program is set to open it. It's at /somewhere/settings.jsonc.");
  });

  test("the search takes the width of the page, with Changed at the end of its row", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/settings");
    await expect(connections(page)).toBeVisible();
    const box = async (locator: Locator) => {
      const found = await locator.boundingBox();
      if (!found) throw new Error("It isn't on the page.");
      return found;
    };
    const field = await box(page.getByRole("main").getByRole("group").filter({ has: page.getByRole("searchbox", { name: "Search settings" }) }).first());
    const changed = await box(page.getByRole("button", { name: /^Changed/ }));
    const list = await box(connections(page));
    const menuBox = await box(sections(page));
    // One row: the field starts where the menu does, and Changed ends where the list does.
    expect(Math.abs(field.y + field.height / 2 - (changed.y + changed.height / 2))).toBeLessThan(2);
    expect(Math.abs(field.x - menuBox.x)).toBeLessThan(6);
    expect(Math.abs(changed.x + changed.width - (list.x + list.width))).toBeLessThan(2);
    // Nothing but the gap between them.
    expect(changed.x - (field.x + field.width)).toBeLessThan(12);
    expect(changed.x - (field.x + field.width)).toBeGreaterThan(0);

    // A narrow window: still one row, and neither is cut off.
    await page.setViewportSize({ width: 420, height: 800 });
    const narrowField = await box(page.getByRole("searchbox", { name: "Search settings" }));
    const narrowChanged = await box(page.getByRole("button", { name: /^Changed/ }));
    expect(Math.abs(narrowField.y + narrowField.height / 2 - (narrowChanged.y + narrowChanged.height / 2))).toBeLessThan(2);
    expect(narrowField.width).toBeGreaterThan(100);
    expect(narrowChanged.x + narrowChanged.width).toBeLessThanOrEqual(420);
  });
});

test.describe("the Settings page's sections", () => {
  test("show every setting's row in the section and the part its id names, as settings.jsonc's headings do (M36)", async ({ page, request }) => {
    // Terminals on, as the window would switch a cluster on, so their notification shows; and GitHub connected, so its part of the mapping does.
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.clusters.contexts": [{ name: "sluis-pretend", server: "https://pretend.example.com:6443" }], "connections.github.projects": ["acme/1"] } } })).ok()).toBe(true);
    await page.goto("/settings");
    await expect(connections(page)).toBeVisible();
    await unfold(page, "Azure DevOps", "GitHub", "Jira");
    await expect(page.locator('[data-setting="jobs.dailyCheck.at"]')).toBeVisible();
    const rows = await page
      .getByRole("main")
      .locator("[data-setting]")
      .evaluateAll((all) =>
        all.map((one) => {
          const places: string[] = [];
          for (let at = one.parentElement; at; at = at.parentElement) if (at.hasAttribute("data-settings-anchor")) places.push(at.id);
          return { id: one.getAttribute("data-setting") ?? "", places };
        }),
      );
    const seen = new Set<string>();
    for (const { id, places } of rows) {
      const section = settingSection(id);
      const part = settingPart(id);
      expect(section, id).toBeDefined();
      expect(places, id).toEqual([...(part ? [`settings-${section}-${part}`] : []), `settings-${section}`]);
      seen.add(part ? `${section}.${part}` : `${section}`);
    }
    // Every part has rows on the page: none is a heading of the file's alone.
    for (const section of Object.keys(SETTING_PARTS) as SettingSection[]) for (const part of Object.keys(SETTING_PARTS[section])) expect(seen, `${section}.${part}`).toContain(`${section}.${part}`);
  });

  test("are listed beside the page: the settings' sections, which are one list to scroll, and under a line what isn't a setting, each on its own", async ({ page }) => {
    await page.goto("/settings");
    // Secrets carries a mark while a secret wants looking at (secrets.spec.ts).
    await expect(sections(page).locator("> ul > li > a")).toHaveText(["Connections", "Mapping", "AI", "Terminals", "Keyboard shortcuts", "Planning", "Notifications", "Background jobs", "Variables", /^Secrets/, "About"]);
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
    await expect(connections(page)).toBeVisible();
    // Every section of the settings is on the page at once, and nothing of what isn't a setting.
    const title = (name: string) => page.getByRole("main").getByRole("heading", { name, exact: true, level: 2 });
    // Skills and MCP servers are parts of AI, each under a heading of its own there.
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["Connections", "Mapping", "AI", "Terminals", "Keyboard shortcuts", "Planning", "Notifications", "Background jobs"]);
    await expect(ai(page).getByRole("heading", { level: 3 })).toHaveText(["Chat model", "Memories", "Skills", "MCP servers", "Duplicate detection"]);

    // A section picked in the menu comes to the top of the list, and is in the address.
    for (const [link, address] of [
      ["Mapping", /\/settings\?section=mapping$/],
      ["AI", /\/settings\?section=ai$/],
      ["Terminals", /\/settings\?section=terminals$/],
      ["Keyboard shortcuts", /\/settings\?section=shortcuts$/],
      ["Planning", /\/settings\?section=planning$/],
      ["Notifications", /\/settings\?section=notifications$/],
      ["Background jobs", /\/settings\?section=jobs$/],
      ["Connections", /\/settings$/],
    ] as const) {
      await sections(page).getByRole("link", { name: link }).click();
      await expect(page).toHaveURL(address);
      await expect(sections(page).getByRole("link", { name: link })).toHaveAttribute("aria-current", "page");
      await expect(sections(page).locator('[aria-current="page"]')).toHaveCount(1);
      await expect(title(link)).toBeInViewport();
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveCount(8);
    }

    // What isn't a setting shows on its own, in place of the list.
    for (const [link, region, address] of [
      ["Secrets", "Secrets", /\/settings\?section=secrets$/],
      ["About", "About sluis", /\/settings\?section=about$/],
    ] as const) {
      await sections(page).getByRole("link", { name: link }).click();
      await expect(page).toHaveURL(address);
      await expect(sections(page).getByRole("link", { name: link })).toHaveAttribute("aria-current", "page");
      await expect(sections(page).locator('[aria-current="page"]')).toHaveCount(1);
      await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText([region]);
      await expect(title(region)).toBeInViewport();
    }
    // And back to the list, at the section picked.
    await sections(page).getByRole("link", { name: "Planning" }).click();
    await expect(title("Planning")).toBeInViewport();
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveCount(8);
  });

  test("the search and Changed stay at the top while the list scrolls, and what's found shows from its start", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/settings");
    const search = page.getByRole("searchbox", { name: "Search settings" });
    const changed = page.getByRole("button", { name: /^Changed/ });
    const title = (name: string) => page.getByRole("main").getByRole("heading", { name, exact: true, level: 2 });
    const edges = async (locator: Locator) => {
      const box = await locator.boundingBox();
      if (!box) throw new Error("It isn't on the page.");
      return { top: box.y, bottom: box.y + box.height };
    };
    await expect(connections(page)).toBeVisible();
    const atFirst = await edges(search);

    // A section far down, picked in the menu: its title comes to rest under the row, not behind it.
    await sections(page).getByRole("link", { name: "Notifications" }).click();
    await expect(title("Notifications")).toBeInViewport();
    await expect(sections(page).getByRole("link", { name: "Notifications" })).toHaveAttribute("aria-current", "page");
    await expect(search).toBeInViewport();
    await expect(changed).toBeInViewport();
    const row = await edges(search);
    expect(row.top).toBeLessThan(atFirst.top);
    const picked = await edges(title("Notifications"));
    expect(picked.top).toBeGreaterThan(row.bottom);
    expect(picked.top - row.bottom).toBeLessThan(40);
    // The menu beside the list is under the row too, and still whole.
    expect((await edges(sections(page))).top).toBeGreaterThan(row.bottom);
    await expect(sections(page).getByRole("link", { name: "Connections" })).toBeInViewport();

    // Scrolled on by hand, to the end of the list: the row hasn't moved, and the menu follows.
    await title("Notifications").hover();
    await page.mouse.wheel(0, 20_000);
    await expect(sections(page).getByRole("link", { name: "Background jobs" })).toHaveAttribute("aria-current", "page");
    expect((await edges(search)).top).toBe(row.top);
    await expect(changed).toBeInViewport();
    // What scrolls goes under the row: nothing of the list is over the field.
    expect(await search.evaluate((field) => {
      const box = field.getBoundingClientRect();
      const on = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return on === field || field.contains(on);
    })).toBe(true);

    // Looked for from down there: what's found shows from its start, under the row.
    await search.fill("time zone");
    const results = page.getByRole("region", { name: "Search results" });
    await expect(results.getByRole("heading", { name: "Search results" })).toBeInViewport();
    expect((await edges(results.getByRole("heading", { name: "Search results" }))).top).toBeGreaterThan((await edges(search)).bottom);
    await expect(search).toBeFocused();
    // And Changed, from down the list again.
    await search.fill("");
    await sections(page).getByRole("link", { name: "Background jobs" }).click();
    await expect(title("Background jobs")).toBeInViewport();
    await changed.click();
    const list = page.getByRole("region", { name: "Changed settings", exact: true });
    await expect(list.getByRole("heading", { name: "Changed settings" })).toBeInViewport();
    expect((await edges(list.getByRole("heading", { name: "Changed settings" }))).top).toBeGreaterThan((await edges(search)).bottom);

    // What isn't a setting has the row too: Secrets' table scrolls under it.
    await sections(page).getByRole("link", { name: /^Secrets/ }).click();
    await expect(page.getByRole("region", { name: "Secrets", exact: true })).toBeVisible();
    await expect(search).toBeInViewport();
  });

  test("the menu follows the list as it scrolls, and the address stays as it was", async ({ page }) => {
    await page.goto("/settings");
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
    // The list scrolled to where Planning starts.
    await page.getByRole("main").getByRole("heading", { name: "Planning", exact: true, level: 2 }).evaluate((title) => title.scrollIntoView({ block: "start" }));
    await expect(sections(page).getByRole("link", { name: "Planning" })).toHaveAttribute("aria-current", "page");
    await expect(sections(page).locator('[aria-current="page"]')).toHaveCount(1);
    await expect(page).toHaveURL(/\/settings$/);
    // The menu stays in sight beside it.
    await expect(sections(page).getByRole("link", { name: "Connections" })).toBeInViewport();
    // The window itself didn't move: only the page's list did.
    expect(await page.evaluate(() => [window.scrollY, document.body.scrollTop])).toEqual([0, 0]);
  });

  test("a section's parts are listed under it while it's in view, and a part comes into view at a click", async ({ page }) => {
    await page.goto("/settings");
    const parts = (section: string) => sections(page).getByRole("list", { name: `In ${section}` });
    // Connections' are its list, on the page itself.
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
    await expect(parts("Connections")).toHaveCount(0);

    await sections(page).getByRole("link", { name: "AI", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\?section=ai$/);
    await expect(parts("AI").getByRole("link")).toHaveText(["Chat model", "Memories", "Skills", "MCP servers", "Duplicate detection"]);
    await parts("AI").getByRole("link", { name: "Duplicate detection" }).click();
    await expect(ai(page).getByRole("heading", { name: "Duplicate detection", exact: true })).toBeInViewport();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=duplicates$/);
    // Skills and MCP servers are parts of AI, each with its settings.
    await parts("AI").getByRole("link", { name: "Skills" }).click();
    await expect(parts("AI").getByRole("link", { name: "Skills" })).toHaveAttribute("aria-current", "location");
    await expect(ai(page).getByRole("region", { name: "Skills", exact: true }).getByRole("switch", { name: "Use skills", exact: true })).toBeInViewport();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=skills$/);
    await parts("AI").getByRole("link", { name: "MCP servers" }).click();
    await expect(ai(page).getByRole("region", { name: "MCP servers", exact: true }).getByRole("heading", { name: "MCP servers", exact: true })).toBeInViewport();
    await expect(ai(page).getByRole("region", { name: "MCP servers", exact: true }).locator('[data-setting="ai.mcp.servers"]')).toBeVisible();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=mcp$/);
    // Memories holds the memories' settings: General knowledge first.
    await parts("AI").getByRole("link", { name: "Memories" }).click();
    await expect(parts("AI").getByRole("link", { name: "Memories" })).toHaveAttribute("aria-current", "location");
    await expect(ai(page).getByRole("region", { name: "Memories", exact: true }).getByRole("switch", { name: "General knowledge", exact: true })).toBeInViewport();
    // Picking a section takes the part out of the address, and another section's parts take their place.
    // A tool's mapping shows once it's connected, and both are here.
    await sections(page).getByRole("link", { name: "Mapping" }).click();
    await expect(page).toHaveURL(/\/settings\?section=mapping$/);
    await expect(parts("AI")).toHaveCount(0);
    await expect(parts("Mapping").getByRole("link")).toHaveText(["Azure DevOps", "Jira"]);
  });

  test("open on the section the address names, and on Connections when it names none that exists", async ({ page }) => {
    await page.goto("/settings?section=jobs");
    await expect(sections(page).getByRole("link", { name: "Background jobs" })).toHaveAttribute("aria-current", "page");
    // The list is scrolled to it.
    await expect(page.getByRole("main").getByRole("heading", { name: "Background jobs", exact: true, level: 2 })).toBeInViewport();
    await page.goto("/settings?section=nonsense");
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
  });

  test("open on the part of a section the address names, and on the section's top when it has no such part", async ({ page }) => {
    await page.goto("/settings?section=ai&part=skills");
    await expect(sections(page).getByRole("link", { name: "AI", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(sections(page).getByRole("list", { name: "In AI" }).getByRole("link", { name: "Skills" })).toHaveAttribute("aria-current", "location");
    await expect(ai(page).getByRole("heading", { name: "Skills", exact: true, level: 3 })).toBeInViewport();
    await expect(ai(page).getByRole("heading", { name: "Chat model", exact: true })).not.toBeInViewport();

    // A connection's address unfolds it, and no other.
    await page.goto("/settings?part=jira");
    await expect(row(page, "connections.jira.address")).toBeInViewport();
    await expect(connections(page).locator('[data-setting^="connections.azureDevOps."]')).toHaveCount(0);

    await page.goto("/settings?section=ai&part=nonsense");
    await expect(sections(page).getByRole("link", { name: "AI", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("main").getByRole("heading", { name: "AI", exact: true, level: 2 })).toBeInViewport();
    // Skills and MCP servers were sections of their own before 2026-12-18: their old addresses name none now.
    await page.goto("/settings?section=skills");
    await expect(sections(page).getByRole("link", { name: "Connections" })).toHaveAttribute("aria-current", "page");
  });

  test("going from section to section isn't a step to go back through", async ({ page }) => {
    await page.goto("/views/list");
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Settings" }).click();
    await sections(page).getByRole("link", { name: "AI", exact: true }).click();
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
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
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
    await expect(page).toHaveURL(/\/views\/list\?focus=jira(%3A|:)jira(%2F|\/)SHOP-14$/);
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
  const chat = (page: Page) => ai(page).getByRole("region", { name: "Chat model" });
  const duplicates = (page: Page) => ai(page).getByRole("region", { name: "Duplicate detection" });
  const embeddings = (page: Page) => ai(page).getByRole("region", { name: "Embeddings model" });
  /** There's no switch for AI: the chat model's heading says whether it's on. */
  const aiState = (page: Page) => chat(page).getByText(/^AI is (on|off)$/);

  test("shows the chat model, and takes another one by name, with its key named as a secret", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    await expect(control(page, "Chat model: address")).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    // The server there was asked for its models, and the one that's set is among them.
    await expect(chat(page).getByRole("combobox", { name: "Chat model: name", exact: true })).toHaveText("fake");
    // Its context, as the server says it with the model's levels: what the agent counts with.
    await expect(row(page, "ai.chat.model")).toContainText("Its context is 131,072 tokens, as the server says");
    await expect(control(page, "Agent effort")).toHaveText("Low");
    // The judge's effort is a setting of duplicate detection, and sits there.
    await expect(duplicates(page).getByRole("combobox", { name: "Judge effort", exact: true })).toHaveText("Off (quickest)");
    await expect(chat(page).getByRole("combobox", { name: "Judge effort", exact: true })).toHaveCount(0);
    // The key is a secret, by name: none is saved, and the page says so.
    await expect(control(page, "Chat model: key")).toHaveText("chat.key");

    // A name the server takes but doesn't list is typed.
    await chat(page).getByRole("button", { name: "Type a name instead" }).click();
    const name = chat(page).getByRole("textbox", { name: "Chat model: name", exact: true });
    await name.fill("qwen3.8-27b");
    await name.press("Enter");
    await expect(saved(page, "ai.chat.model")).toHaveText("Saved.");
    // The server doesn't say which levels that one has, so the usual ones are offered, nor its context, so the agent's own count shows.
    await expect(chat(page)).toContainText("The server doesn't say which levels this model has, so these are the usual ones.");
    await expect(row(page, "ai.chat.model")).toContainText("The server doesn't say this model's context, so the agent counts 64,000 tokens.");
    await control(page, "Agent effort").click();
    await expect(page.getByRole("option")).toHaveText(["Low", "Medium", "High", "Extra high"]);
    await page.getByRole("option", { name: "Medium" }).click();
    await expect(saved(page, "ai.chat.effort")).toHaveText("Saved.");
    expect(await fileLines(request)).toMatchObject({ "ai.chat.model": "qwen3.8-27b", "ai.chat.effort": "medium" });

    await page.reload();
    // Still the name that's set, though the server doesn't list it.
    await expect(chat(page).getByRole("combobox", { name: "Chat model: name", exact: true })).toHaveText("qwen3.8-27b (not in the server's list)");
    await expect(control(page, "Agent effort")).toHaveText("Medium");
  });

  test("say on top that any server with OpenAI's API works, suggest llama.cpp, and have the key right under the address", async ({ page }) => {
    await page.goto("/settings?section=ai");
    // Folded away while there's a chat model, which the sample data has.
    const note = ai(page).locator("details").filter({ hasText: "Which server can I use?" });
    await expect(note.getByText("Any server that speaks OpenAI's API works here")).toBeHidden();
    await note.getByText("Which server can I use?").click();
    await expect(note).toContainText("Any server that speaks OpenAI's API works here");
    await expect(note).toContainText("A suggestion: llama.cpp's llama-server on your own machine.");
    await expect(note.getByRole("link", { name: "llama.cpp" })).toHaveAttribute("href", "https://github.com/ggml-org/llama.cpp");

    const top = async (id: string) => (await row(page, id).boundingBox())!.y;
    expect((await note.boundingBox())!.y).toBeLessThan((await chat(page).boundingBox())!.y);
    expect(await top("ai.chat.address")).toBeLessThan(await top("ai.chat.key"));
    expect(await top("ai.chat.key")).toBeLessThan(await top("ai.chat.model"));
    // Nothing in the rows' own words asks for llama.cpp.
    await expect(chat(page)).not.toContainText("llama");
  });

  test("pick the model from the server's own list, and type it when the server gives none", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const choice = chat(page).getByRole("combobox", { name: "Chat model: name", exact: true });
    const typed = chat(page).getByRole("textbox", { name: "Chat model: name", exact: true });
    await expect(chat(page)).toContainText("From the server's own list.");
    await choice.click();
    await expect(page.getByRole("option", { name: "fake", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");

    // Typed instead, and back to the list: the name stays what it was.
    await chat(page).getByRole("button", { name: "Type a name instead" }).click();
    await expect(typed).toHaveValue("fake");
    await chat(page).getByRole("button", { name: "Choose from the server's list" }).click();
    await expect(choice).toHaveText("fake");

    // Nobody listens there: the reason is said, and the name is typed.
    const address = control(page, "Chat model: address");
    const before = await address.inputValue();
    await address.fill("http://127.0.0.1:9/v1");
    await address.press("Enter");
    await expect(chat(page)).toContainText("Nothing answers at 127.0.0.1:9. Check the address, and that the server is running. You can still type the model's name.");
    await expect(typed).toHaveValue("fake");
    await expect(choice).toHaveCount(0);

    // Back at the address it had, the list is there again.
    await address.fill(before);
    await address.press("Enter");
    await expect(choice).toHaveText("fake");
    await expect(chat(page)).toContainText("From the server's own list.");
  });

  test("offer the effort levels the server names for the model, and load a model to ask when that's what it takes", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const model = chat(page).getByRole("combobox", { name: "Chat model: name", exact: true });
    const agent = control(page, "Agent effort");
    const judge = control(page, "Judge effort");

    // The model's own levels: it has no medium, so none is offered.
    await expect(chat(page)).toContainText("The levels are the ones the server names for this model.");
    await agent.click();
    await expect(page.getByRole("option")).toHaveText(["Low", "High", "Extra high"]);
    await page.keyboard.press("Escape");
    await judge.click();
    await expect(page.getByRole("option")).toHaveText(["Off (quickest)", "Low", "High", "Extra high"]);
    await page.getByRole("option", { name: "Extra high" }).click();
    await expect(judge).toHaveText("Extra high");
    await expect(saved(page, "ai.duplicates.judgeEffort")).toHaveText("Saved.");

    // A model the server hasn't loaded: no levels to choose from until I have it loaded.
    await model.click();
    await page.getByRole("option", { name: "fake-unloaded" }).click();
    await expect(saved(page, "ai.chat.model")).toHaveText("Saved.");
    await expect(chat(page)).toContainText("The server names a model's levels only while the model is loaded, and it isn't now.");
    await expect(agent).toBeDisabled();
    await expect(agent).toHaveText("Low");
    await chat(page).getByRole("button", { name: "Load the model and ask" }).click();
    await expect(chat(page)).toContainText("The levels are the ones the server names for this model.");
    // The judge's level isn't one this model has: it stays, marked, until I pick another.
    await expect(judge).toHaveText("Extra high (not one of this model's)");
    await expect(duplicates(page)).toContainText("This model has no “Extra high”. Pick a level it has.");
    await judge.click();
    await expect(page.getByRole("option")).toHaveText(["Extra high (not one of this model's)", "Off (quickest)", "Low", "Medium", "High"]);
    await page.getByRole("option", { name: "Medium" }).click();
    await expect(duplicates(page)).not.toContainText("This model has no");
    await expect(judge).toHaveText("Medium");

    await page.reload();
    // Asked again without loading, the server doesn't tell: what it named before is offered, and it can be asked again.
    await expect(model).toHaveText("fake-unloaded");
    await expect(judge).toHaveText("Medium");
    await expect(chat(page)).toContainText("The levels are the ones the server named for this model when it last had it loaded.");
    await agent.click();
    await expect(page.getByRole("option")).toHaveText(["Low", "Medium", "High"]);
    await page.keyboard.press("Escape");
    await chat(page).getByRole("button", { name: "Load the model and ask again" }).click();
    await expect(chat(page)).toContainText("The levels are the ones the server names for this model.");
  });

  test("give the embeddings server the same three rows, with its key named as a secret and a model from its list", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    await expect(embeddings(page)).toContainText("None yet, so the first step compares words only.");
    // Address, then the key, then the model, as for the chat model.
    await expect(embeddings(page).locator("[data-setting]")).toHaveCount(3);
    expect(await embeddings(page).locator("[data-setting] label").allTextContents()).toEqual(["Embeddings model: address", "Embeddings model: key", "Embeddings model: name"]);
    await expect(row(page, "ai.duplicates.embeddingsModel")).toContainText("Give the server's address first: its models are listed here then.");
    await expect(control(page, "Embeddings model: key")).toHaveText("embeddings.key");

    // The chat model's server will do.
    const address = control(page, "Embeddings model: address");
    await address.fill(await control(page, "Chat model: address").inputValue());
    await address.press("Enter");
    await expect(saved(page, "ai.duplicates.embeddingsAddress")).toHaveText("Saved.");
    const model = embeddings(page).getByRole("combobox", { name: "Embeddings model: name", exact: true });
    await model.click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await expect(saved(page, "ai.duplicates.embeddingsModel")).toHaveText("Saved.");
    await expect(embeddings(page)).toContainText("Compares items by meaning, for the first step.");

    await page.reload();
    await expect(embeddings(page).getByRole("combobox", { name: "Embeddings model: name", exact: true })).toHaveText("fake");
    expect(await fileLines(request)).toMatchObject({ "ai.duplicates.embeddingsModel": "fake" });
  });

  test("say in three steps how a scan goes, and who does each", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    const steps = ai(page).getByRole("list", { name: "How a scan works" }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).toContainText("Finds the closest");
    await expect(steps.nth(0)).toContainText("By words only: no embeddings model yet");
    await expect(steps.nth(1)).toContainText("Judges each one");
    await expect(steps.nth(1)).toContainText("The chat model: fake");
    await expect(steps.nth(2)).toContainText("You decide");
    await expect(steps.nth(2)).toContainText("Nothing is linked or changed until you say so.");

    // The steps follow the settings: with an embeddings model named, the first compares by meaning too.
    const address = control(page, "Embeddings model: address");
    await address.fill("http://127.0.0.1:9/v1");
    await address.press("Enter");
    const name = embeddings(page).getByRole("textbox", { name: "Embeddings model: name", exact: true });
    await name.fill("qwen3-embedding-0.6b");
    await name.press("Enter");
    await expect(steps.nth(0)).toContainText("By meaning and by words: qwen3-embedding-0.6b");
    // Without the chat model AI is off, and no model is asked (CLAUDE.md, hard rule 10): the steps and the embeddings model go, and a scan compares words.
    expect((await request.patch(`${API}/api/settings`, { data: { reset: ["ai.chat.model"] } })).ok()).toBe(true);
    await expect(ai(page).getByRole("list", { name: "How a scan works" })).toHaveCount(0);
    await expect(embeddings(page)).toHaveCount(0);
    await expect(ai(page).getByRole("region", { name: "Duplicate detection" })).toContainText("While AI is off, a scan compares titles and words.");
  });

  test("refuse an address that isn't one, at its row", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    const address = control(page, "Embeddings model: address");
    await address.fill("localhost:8081");
    await address.press("Enter");
    await expect(row(page, "ai.duplicates.embeddingsAddress").getByRole("alert")).toContainText("Give the model server's address, such as http://localhost:8080/v1.");
    await expect(address).toHaveAttribute("aria-invalid", "true");
    expect(await fileLines(request)).not.toHaveProperty(["ai.duplicates.embeddingsAddress"]);
  });

  test("turn compaction off for the chat, and on again", async ({ page, request }) => {
    await page.goto("/settings?section=ai");
    const on = chat(page).getByRole("switch", { name: "Compaction", exact: true });
    await expect(on).toBeChecked();
    await expect(row(page, "ai.chat.compaction")).toContainText("clears older tool results from what the chat model is sent");
    await on.click();
    await expect(on).not.toBeChecked();
    await expect(saved(page, "ai.chat.compaction")).toHaveText("Saved.");
    expect(await fileLines(request)).toMatchObject({ "ai.chat.compaction": false });
    await on.click();
    await expect(on).toBeChecked();
    await expect(saved(page, "ai.chat.compaction")).toHaveText("Saved.");
  });

  test("turn duplicate detection off for the whole app, and on again", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const job = page.getByRole("region", { name: "Background jobs" }).locator('[data-job="embeddings"]');
    const on = ai(page).getByRole("switch", { name: "Duplicate detection", exact: true });

    await on.click();
    await expect(on).not.toBeChecked();
    await expect(saved(page, "ai.duplicates.enabled")).toHaveText("Saved.");
    await sections(page).getByRole("link", { name: "Background jobs" }).click();
    await expect(job).toContainText("Duplicate detection is off. It's turned on under AI.");

    await sections(page).getByRole("link", { name: "AI", exact: true }).click();
    await on.click();
    await expect(on).toBeChecked();
    await expect(saved(page, "ai.duplicates.enabled")).toHaveText("Saved.");
    await sections(page).getByRole("link", { name: "Background jobs" }).click();
    await expect(job).not.toContainText("Duplicate detection is off.");
  });

  test("say under the embeddings model when its server won't make embeddings with it, and no longer once it does", async ({ page }) => {
    await page.goto("/settings?section=ai");
    const steps = ai(page).getByRole("list", { name: "How a scan works" }).getByRole("listitem");
    const making = embeddings(page).getByRole("status").filter({ hasText: "Making the embeddings now" });
    const failed = embeddings(page).getByRole("alert").filter({ hasText: "The embeddings couldn't be made" });
    await expect(failed).toHaveCount(0);

    // A model the server has but doesn't make embeddings with: nothing answers at this address, so its name is typed.
    const address = control(page, "Embeddings model: address");
    await address.fill("http://127.0.0.1:9/v1");
    await address.press("Enter");
    const name = embeddings(page).getByRole("textbox", { name: "Embeddings model: name", exact: true });
    await name.fill("listed-but-not-for-embeddings");
    await name.press("Enter");
    // The change is tried at once, with nothing to click: first it says they're being made, then why they couldn't be.
    await expect(making).toBeVisible({ timeout: 10_000 });
    await expect(failed).toContainText("so scans compare words only.", { timeout: 15_000 });
    await expect(failed).toContainText("doesn't make embeddings with listed-but-not-for-embeddings. llama.cpp makes them only with a model it starts with --embeddings");
    await expect(steps.nth(0)).toContainText("By words only for now: the embeddings couldn't be made");

    // Try again runs it again: to the same end, while nothing changed.
    await failed.getByRole("button", { name: "Try again" }).click();
    await expect(making).toBeVisible({ timeout: 10_000 });
    await expect(failed).toBeVisible({ timeout: 15_000 });

    // Another name is tried at once too, and what the last try said is gone once this one worked.
    await name.fill("qwen3-embedding-0.6b");
    await name.press("Enter");
    await expect(steps.nth(0)).toContainText("By meaning and by words: qwen3-embedding-0.6b", { timeout: 15_000 });
    await expect(failed).toHaveCount(0);
    await expect(making).toHaveCount(0);
  });

  test("is on while a chat model is set and off without one: there's no switch for it", async ({ page, request }) => {
    // A new installation: no model, so AI is off and the app has no agent.
    expect((await request.patch(`${API}/api/settings`, { data: { reset: ["ai.chat.address", "ai.chat.model"] } })).ok()).toBe(true);
    await page.goto("/settings?section=ai");
    await expect(ai(page).getByRole("switch", { name: "Use AI" })).toHaveCount(0);
    await expect(aiState(page)).toHaveText("AI is off");
    await expect(chat(page)).toContainText("AI is on once this model is set: its server's address, and its name.");
    // Which server to use is open while there's no chat model.
    await expect(ai(page).getByText("Any server that speaks OpenAI's API works here")).toBeVisible();
    // Duplicate detection stays, by words, with its switch alone; the rest of AI isn't there (CLAUDE.md, hard rule 10).
    const duplicates = ai(page).getByRole("region", { name: "Duplicate detection" });
    await expect(duplicates.getByRole("switch")).toHaveCount(1);
    await expect(duplicates).toContainText("While AI is off, a scan compares titles and words.");
    await expect(ai(page).getByRole("list", { name: "How a scan works" })).toHaveCount(0);
    await expect(ai(page).getByRole("region", { name: "Embeddings model" })).toHaveCount(0);
    for (const part of ["Memories", "Skills", "MCP servers"]) await expect(ai(page).getByRole("region", { name: part, exact: true })).toHaveCount(0);
    await page.goto("/views/list");
    await expect(page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Agent" })).toHaveCount(0);

    // The address alone is no model yet.
    await page.goto("/settings?section=ai");
    const address = control(page, "Chat model: address");
    await address.fill("http://127.0.0.1:18099/v1");
    await address.press("Enter");
    await expect(saved(page, "ai.chat.address")).toHaveText("Saved.");
    await expect(aiState(page)).toHaveText("AI is off");

    // With its name it's a model: AI is on with nothing else to turn, and the agent is there.
    await chat(page).getByRole("combobox", { name: "Chat model: name", exact: true }).click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await expect(saved(page, "ai.chat.model")).toHaveText("Saved.");
    await expect(aiState(page)).toHaveText("AI is on");
    expect(await fileLines(request)).not.toHaveProperty(["ai.enabled"]);
    // And the rest of AI with it.
    for (const part of ["Memories", "Skills", "MCP servers"]) await expect(ai(page).getByRole("region", { name: part, exact: true })).toBeVisible();
    await expect(ai(page).getByRole("list", { name: "How a scan works" })).toBeVisible();
    // The suggestion is folded away once there's a model, and opens when asked.
    await expect(ai(page).getByText("Any server that speaks OpenAI's API works here")).toBeHidden();
    await ai(page).getByText("Which server can I use?").click();
    await expect(ai(page).getByText("Any server that speaks OpenAI's API works here")).toBeVisible();
    await page.goto("/views/list");
    await expect(page.getByRole("complementary", { name: "Agent" })).toBeVisible();
  });

  test("passes over the line the switch there was left in the file, and takes it out with the next change", async ({ page, request }) => {
    // As a file from before 2026-12-12 has it: sluis wrote the line itself, when AI was turned on.
    const before = await fileLines(request);
    await writeFile(request, { ...before, "ai.enabled": true });
    await openListening(page, "/settings?section=ai");
    await expect(aiState(page)).toHaveText("AI is on");
    await expect(page.getByRole("region", { name: "What's wrong in settings.jsonc" })).toHaveCount(0);
    expect(await fileLines(request)).toHaveProperty(["ai.enabled"], true);

    await control(page, "Agent effort").click();
    await page.getByRole("option", { name: "High", exact: true }).click();
    await expect(saved(page, "ai.chat.effort")).toHaveText("Saved.");
    const after = await fileLines(request);
    expect(after).not.toHaveProperty(["ai.enabled"]);
    expect(after).toMatchObject({ ...before, "ai.chat.effort": "high" });

    // One that says false no longer keeps AI off, and that is said.
    await writeFile(request, { ...before, "ai.enabled": false });
    await expect(page.getByRole("region", { name: "What's wrong in settings.jsonc" })).toContainText("ai.enabled is no longer a setting, so this line doesn't keep AI off");
    await expect(aiState(page)).toHaveText("AI is on");
  });

  test("without a chat model, hides the agent everywhere, and has it again once the model is back", async ({ page }) => {
    await page.goto("/settings?section=ai");
    await expect(aiState(page)).toHaveText("AI is on");
    // The model's name reset from its gear: AI is off, with the address kept.
    await gear(page, "Chat model: name").click();
    await resetItem(page).click();
    await expect(aiState(page)).toHaveText("AI is off");
    await expect(control(page, "Chat model: address")).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);

    // No sidebar, no Ask the agent, and no button that has it write.
    await page.goto(`/views/list?focus=${encodeURIComponent("jira:jira/SHOP-14")}`);
    const details = page.getByRole("complementary", { name: "Work item details" });
    await details.getByRole("tab", { name: "Description", exact: true }).click();
    await expect(details.getByRole("button", { name: /^(Edit the description|No description\. Click to add one\.)$/ })).toHaveCount(1);
    await expect(details.getByRole("button", { name: "Improve the description with the agent" })).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Agent" })).toHaveCount(0);
    await page.locator('[data-slot="top-bar"]').getByRole("button", { name: "Search or run a command" }).click();
    const menu = page.getByRole("dialog", { name: "Search or run a command" });
    await menu.getByRole("combobox").fill("checkout");
    await expect(menu.getByRole("option", { name: /^Filter the list by/ })).toBeVisible();
    await expect(menu.getByRole("option", { name: /^Ask the agent/ })).toHaveCount(0);
    // Nor anything else of AI (CLAUDE.md, hard rule 10): no Memories, no part of AI that's for a model, no setting that is.
    await menu.getByRole("combobox").fill("memories");
    await expect(menu.getByRole("option", { name: "Memories", exact: true })).toHaveCount(0);
    await expect(menu.getByRole("option", { name: /Open memories\.jsonc|Settings: AI › (Memories|Skills|MCP servers)/ })).toHaveCount(0);
    await menu.getByRole("combobox").fill("skills");
    await expect(menu.getByRole("option", { name: /Skill/ })).toHaveCount(0);
    await menu.getByRole("combobox").fill("New item");
    await menu.getByRole("option", { name: "New item", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New item" });
    await expect(dialog.getByLabel("Title")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Write the title from the description" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Write the description with the agent" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    // No Memories in the menu on the left, and its address and shortcut open the start page.
    await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Memories/ })).toHaveCount(0);
    await page.goto("/memories");
    await expect(page).toHaveURL(/\/$/);
    // Nor the Memories page's shortcut, the agent's notification or the embeddings job in Settings.
    await page.goto("/settings?section=shortcuts");
    await expect(page.getByRole("region", { name: "Pages", exact: true }).getByText("Memories", { exact: true })).toHaveCount(0);
    await page.goto("/settings?section=notifications");
    await expect(page.getByRole("region", { name: "What sluis tells you about" })).not.toContainText("agent");
    await page.goto("/settings?section=jobs");
    await expect(page.getByRole("region", { name: "After a sync" })).not.toContainText("mbedding");

    // The model picked again: AI is on, and the agent with it.
    await page.goto("/settings?section=ai");
    await chat(page).getByRole("combobox", { name: "Chat model: name", exact: true }).click();
    await page.getByRole("option", { name: "fake", exact: true }).click();
    await expect(aiState(page)).toHaveText("AI is on");
    await page.goto("/views/list");
    await expect(page.getByRole("complementary", { name: "Agent" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Memories/ })).toBeVisible();
  });
});

test.describe("About's Reset, which only the desktop app answers (M37)", () => {
  /** The desktop app's route, stood in for: a run answers until a reset is asked for, then the next one. What was asked is kept. */
  const standIn = async (page: Page): Promise<unknown[]> => {
    const asked: unknown[] = [];
    await page.route("**/api/reset", async (route) => {
      if (route.request().method() === "POST") {
        asked.push(route.request().postDataJSON());
        await route.fulfill({ status: 202, json: { run: "first" } });
      } else await route.fulfill({ json: { run: asked.length > 0 ? "next" : "first" } });
    });
    return asked;
  };
  const openDialog = async (page: Page): Promise<Locator> => {
    await page.goto("/settings?section=about");
    await page.getByRole("region", { name: "About sluis" }).getByRole("button", { name: "Reset…", exact: true }).click();
    return page.getByRole("dialog", { name: "Reset sluis" });
  };

  test("is a button in About that opens a dialog with every switch, and sends the parts picked", async ({ page }) => {
    const asked = await standIn(page);
    const dialog = await openDialog(page);
    await expect(page.getByRole("link", { name: "Reset", exact: true, includeHidden: true })).toHaveCount(0);
    const list = (name: string) => dialog.getByRole("list", { name, exact: true });
    await expect(list("In the database").locator("label > span:first-child")).toHaveText(["Work items", "Drafts and changes", "Duplicates", "Chats", "Terminals", "Job history", "Secrets"]);
    await expect(list("Files in the data folder").locator("label > span:first-child")).toHaveText(["settings.jsonc", "variables.jsonc", "memories.jsonc", "Skills"]);
    await expect(list("This window").getByRole("switch", { name: /This window's choices/ })).toBeVisible();
    await expect(list("Everything").getByRole("switch", { name: /^Factory reset/ })).toBeVisible();

    // The word alone isn't enough, and neither is a switch alone.
    const go = dialog.getByRole("button", { name: "Reset", exact: true });
    const word = dialog.getByLabel("Type reset to go on");
    await word.fill("reset");
    await expect(go).toBeDisabled();
    await word.fill("");
    // Picked out of order, sent in the dialog's order; none turns another on.
    await dialog.getByRole("switch", { name: /^settings\.jsonc/ }).click();
    await dialog.getByRole("switch", { name: /^Secrets/ }).click();
    await expect(dialog.getByRole("switch", { checked: true })).toHaveCount(2);
    await expect(dialog).toContainText("The copy of the data folder kept before the last update goes too");
    await expect(go).toBeDisabled();
    await word.fill("reset");
    await go.click();

    // sluis starts again, and About opens afresh and says what was reset and where to go next.
    await expect(page.getByRole("status")).toContainText("Reset: Secrets, settings.jsonc. Connect your tools again under Connections. Save your tokens and keys again under Secrets.");
    await expect(page).toHaveURL(/section=about/);
    expect(asked).toEqual([{ kind: "parts", parts: ["secrets", "settings"] }]);
    await expect(page.getByRole("link", { name: "Go to Secrets" })).toHaveAttribute("href", /section=secrets/);
    await expect(page.getByRole("link", { name: "Go to Connections" })).toBeVisible();
  });

  test("has Factory reset as its last switch, which turns the others on and holds them", async ({ page }) => {
    const asked = await standIn(page);
    const dialog = await openDialog(page);
    const chats = dialog.getByRole("switch", { name: /^Chats/ });
    const everything = dialog.getByRole("switch", { name: /^Factory reset/ });
    await chats.click();
    await everything.click();
    await expect(dialog.getByRole("switch", { checked: false })).toHaveCount(0);
    await expect(chats).toBeDisabled();
    // Off again, what was picked before is what's picked.
    await everything.click();
    await expect(dialog.getByRole("switch", { checked: true })).toHaveCount(1);
    await expect(chats).toBeEnabled();

    await everything.click();
    await dialog.getByLabel("Type reset to go on").fill("reset");
    await dialog.getByRole("button", { name: "Factory reset", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("sluis is as on its first start.");
    expect(asked).toEqual([{ kind: "factory" }]);
  });

  test("isn't in About where no reset is", async ({ page }) => {
    await page.goto("/settings?section=about");
    const about = page.getByRole("region", { name: "About sluis" });
    await expect(about.getByText("Built", { exact: true })).toBeVisible();
    await expect(about.getByRole("button", { name: "Reset…" })).toHaveCount(0);
  });
});
