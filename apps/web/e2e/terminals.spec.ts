/**
 * The Terminals page (PLAN.md M31), on the pretend cluster of the e2e api
 * (packages/clusters/src/pretend.ts), whose program echoes what's typed and knows a handful of
 * commands. Off, there's no button and the page says so. On: a terminal started from New
 * terminal with what it gets shown first, its screen drawn by xterm.js and typed in, an item's
 * task in its file, a secret by its name and never its value, a bell that the menu counts until
 * I've looked, an end, Stop, and Remove behind a yes.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const ADDRESS = "https://pretend.example.com:6443";
const SHELL = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "none", addresses: [] };

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

/** Terminals on, on the pretend cluster that's made ready, with the kinds given. */
async function switchOn(request: APIRequestContext, kinds: unknown[] = [SHELL]) {
  const set = { "terminals.enabled": true, "terminals.contexts": [{ name: "sluis-pretend", server: ADDRESS }], "terminals.profiles": kinds };
  const answer = await request.patch(`${API}/api/settings`, { data: { set } });
  expect(answer.ok(), await answer.text()).toBe(true);
}

async function open(page: Page, address = "/terminals") {
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  await page.goto(address);
  await listening;
}

const list = (page: Page) => page.getByRole("complementary", { name: "Terminals" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "New terminal" });
const screen = (page: Page) => page.getByTestId("terminal-screen");
const menuButton = (page: Page) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Terminals/ });

/** Starts one from New terminal as it stands, and waits until its program runs. */
async function start(page: Page) {
  await list(page).getByRole("button", { name: "New terminal" }).click();
  await dialog(page).getByRole("button", { name: "Start" }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(screen(page)).toContainText("/workspace #");
}

/** Types in the terminal, as a keyboard does. */
async function type(page: Page, text: string) {
  await screen(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}

const terminals = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/terminals`)).json()) as { terminals: { id: string; state: string; wantsMe: boolean }[] }).terminals;

test.describe("Terminals", () => {
  test("off: no button in the menu, and the page says where to switch them on", async ({ page }) => {
    await open(page);
    await expect(page.getByText("Terminals are switched off.")).toBeVisible();
    await expect(menuButton(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Settings, under Terminals" }).click();
    await expect(page).toHaveURL(/\/settings\?section=terminals/);
  });

  test("starts one from New terminal, shows what it was given, and takes what I type", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await expect(menuButton(page)).toBeVisible();
    await expect(page.getByText("No terminals yet.")).toBeVisible();
    await expect(list(page)).toContainText("sluis-pretend");

    await list(page).getByRole("button", { name: "New terminal" }).click();
    // All it gets, before it starts: no task, the kind's command and image, the cluster, no secret, no network.
    await expect(dialog(page)).toContainText("None. Open a terminal from an item to give it that item as its task.");
    await expect(dialog(page)).toContainText("bash");
    await expect(dialog(page)).toContainText("in docker.io/library/debian:13");
    await expect(dialog(page).getByRole("combobox", { name: "Where" })).toContainText("sluis-pretend");
    await expect(dialog(page)).toContainText("It reaches nothing, and no name is looked up.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();

    // sluis's own first lines, then the program's prompt.
    await expect(screen(page)).toContainText("[sluis] Image    docker.io/library/debian:13");
    await expect(screen(page)).toContainText("[sluis] Secrets  none");
    await expect(screen(page)).toContainText("[sluis] Network  none");
    await expect(screen(page)).toContainText("/workspace #");
    await expect(list(page).getByRole("img", { name: "Running" })).toBeVisible();
    // The selected one is in the address.
    await expect(page).toHaveURL(/terminal=[a-z0-9]+/);

    await type(page, "echo hello from the page");
    await expect(screen(page)).toContainText("hello from the page");

    // A program that asks its terminal something is answered once: by this window, which is in front.
    await type(page, "where");
    await expect(screen(page)).toContainText(/at \d+ \d+/);
    await page.waitForTimeout(300);
    expect(((await screen(page).textContent()) ?? "").match(/at \d+ \d+/g)).toHaveLength(1);

    // Read again, the screen is drawn as it was: the backend keeps it.
    await page.reload();
    await expect(screen(page)).toContainText("hello from the page");
    await expect(screen(page)).toContainText("[sluis] Image    docker.io/library/debian:13");
  });

  test("from an item: its task is shown before the start, and is the terminal's file", async ({ page, request }) => {
    await switchOn(request);
    await open(page, "/views/list?focus=jira%3ASHOP-14");
    await page.getByRole("complementary", { name: "Work item details" }).getByRole("link", { name: "Open a terminal" }).click();
    await expect(dialog(page)).toContainText("SHOP-14");
    await dialog(page).getByRole("button", { name: "Show" }).click();
    await expect(dialog(page).getByLabel("The task's file")).toContainText("# The task: SHOP-14");
    await expect(dialog(page).getByLabel("The task's file")).toContainText("other people wrote it, and sluis checked none of it");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Task     /sluis/task.md, from SHOP-14");
    await expect(screen(page)).toContainText("/workspace #");
    await expect(list(page).getByRole("link", { name: /SHOP-14/ })).toBeVisible();

    // The file is longer than the screen: its last lines are what's in view.
    await type(page, "cat /sluis/task.md");
    await expect(screen(page)).toContainText("| In the tool | https://example.atlassian.net/browse/SHOP-14 |");
    await expect(screen(page)).toContainText("## Comments");

    // The file as it was given, from the bar.
    await page.getByRole("button", { name: "Show the task it was given" }).click();
    await expect(page.getByRole("dialog", { name: "The task it was given" }).getByLabel("The task's file")).toContainText("# The task: SHOP-14");
  });

  test("a secret goes in by its name, can be left out of one start, and is never shown", async ({ page, request }) => {
    expect((await request.put(`${API}/api/secrets/claude-code`, { data: { value: "the-secret-itself", use: "read" } })).ok()).toBe(true);
    await switchOn(request, [{ ...SHELL, name: "Harness", secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" }], network: "internet" }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await expect(dialog(page)).toContainText("from claude-code");
    await expect(dialog(page)).toContainText("its secrets are in reach of the internet");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Secrets  CLAUDE_CODE_OAUTH_TOKEN");
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "env");
    await expect(screen(page)).toContainText("CLAUDE_CODE_OAUTH_TOKEN=(a secret)");
    expect(await (await request.get(`${API}/api/terminals`)).text()).not.toContain("the-secret-itself");

    // Left out of the next start: listed is added, and what isn't listed isn't in the container.
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await dialog(page).getByRole("button", { name: "Leave CLAUDE_CODE_OAUTH_TOKEN out of this terminal" }).click();
    await expect(dialog(page)).not.toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Secrets  none");
  });

  test("refuses a start whose secret isn't saved, and says which", async ({ page, request }) => {
    await switchOn(request, [{ ...SHELL, name: "Harness", secrets: [{ as: "OPENAI_API_KEY", secret: "qwen-code" }] }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("No secret is saved as qwen-code.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("qwen-code");
    expect(await terminals(request)).toHaveLength(0);
  });

  test("counts a terminal that rang while I was elsewhere, until I've looked", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    const [terminal] = await terminals(request);
    // Looked at, a bell is no news.
    await type(page, "bell");
    await expect(screen(page)).toContainText("bell");
    await expect(page.getByTestId("terminals-count")).toHaveCount(0);

    // Elsewhere: its program asks, and rings.
    await page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Activity" }).click();
    await expect(page).toHaveURL(/\/activity/);
    // A second bell within two seconds of one isn't written down again: wait them out.
    await page.waitForTimeout(2100);
    expect((await request.post(`${API}/api/terminals/${terminal!.id}/input`, { data: Buffer.from("ask\r"), headers: { "content-type": "application/octet-stream" } })).ok()).toBe(true);
    await expect(page.getByTestId("terminals-count")).toHaveText("1");
    await expect(menuButton(page)).toHaveAccessibleName("Terminals: 1 wants you");

    await menuButton(page).click();
    await expect(screen(page)).toContainText("Do you want to go on? (y/n)");
    await expect(page.getByTestId("terminals-count")).toHaveCount(0);
  });

  test("says how a program ended, and stops one on my click", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await type(page, "exit 2");
    await expect(page.getByRole("status").filter({ hasText: "Ended with code 2." })).toBeVisible();
    await expect(list(page).getByRole("heading", { name: "Ended 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop its program" })).toHaveCount(0);

    await start(page);
    await page.getByRole("button", { name: "Stop its program" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Stopped." })).toBeVisible();
    await expect(list(page).getByRole("heading", { name: "Ended 2" })).toBeVisible();
    expect((await terminals(request)).map((one) => one.state)).toEqual(["ended", "ended"]);
  });

  test("removes one only behind a yes", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await page.getByRole("button", { name: "Remove, with its container and its files" }).click();
    const sure = page.getByRole("dialog", { name: "Remove Shell?" });
    await expect(sure).toContainText("Its container goes from sluis-pretend, with every file in it.");
    await sure.getByRole("button", { name: "Keep it" }).click();
    await expect(sure).toBeHidden();
    expect(await terminals(request)).toHaveLength(1);

    await page.getByRole("button", { name: "Remove, with its container and its files" }).click();
    await sure.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("No terminals yet.")).toBeVisible();
    expect(await terminals(request)).toHaveLength(0);
  });

  test("a key pressed in the terminal is the terminal's: Ctrl+K opens no command menu there", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await screen(page).click();
    await page.keyboard.type("echo one");
    await page.keyboard.press("Control+k");
    await page.keyboard.press("Enter");
    await expect(screen(page)).toContainText("one");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // With ⌘ it's the app's, there as anywhere.
    await page.keyboard.press("Meta+k");
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("the command menu has Terminals and New terminal while they're on", async ({ page, request }) => {
    await switchOn(request);
    await open(page, "/views/list");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("new terminal");
    await page.getByRole("option", { name: "New terminal", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/terminals/);
  });
});
