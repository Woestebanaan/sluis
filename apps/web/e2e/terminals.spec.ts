/**
 * The Terminals page (PLAN.md M31), on the pretend cluster of the e2e api
 * (packages/clusters/src/pretend.ts), whose program echoes what's typed and knows a handful of
 * commands. Off, there's no button and the page says so. On: a terminal started from New
 * terminal with what it gets shown first, its screen drawn by xterm.js and typed in, an item's
 * task in its file, a secret by its name and never its value, a bell that the menu counts until
 * I've looked, an end, Stop, and Remove behind a yes. And the chat agent's proposal: a card in
 * its answer, whose Start… opens New terminal filled in, and whose Don't start starts nothing
 * (the e2e agent's model is scripted: "Start Shell on SHOP-14"). And sluis's MCP server in a
 * terminal: switched on in New terminal, it reaches the real agent's MCP endpoint, whose tools
 * the pretend program's `mcp-tools` lists. And a server I added (M32): the scripted server,
 * ticked in New terminal, which the pretend container runs as its stand-in, with the tools I
 * ticked alone.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { APIRequestContext, Page } from "@playwright/test";
import { API, expect, test } from "./support";

/** packages/mcp-servers' scripted server, and a key for it that's made up. */
const SCRIPTED = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/mcp-servers/test/scripted-server.mjs");
const SCRIPTED_KEY = "made-up-scripted-key";
const ADDRESS = "https://pretend.example.com:6443";
const SHELL = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] };

/** Terminals on, on the pretend cluster that's made ready, with the kinds given. */
async function switchOn(request: APIRequestContext, kinds: unknown[] = [SHELL]) {
  const set = { "terminals.clusters.contexts": [{ name: "sluis-pretend", server: ADDRESS }], "terminals.pods": kinds };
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

/** Asks the agent in its sidebar, as the memories' test does. */
async function ask(page: Page, question: string) {
  const panel = page.getByRole("complementary", { name: "Agent" });
  const expand = panel.getByRole("button", { name: "Expand the agent" });
  const box = panel.getByRole("textbox", { name: "Message the agent" });
  await expect(expand.or(box)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
  await box.fill(question);
  await box.press("Enter");
  return panel;
}

const terminals = async (request: APIRequestContext) => ((await (await request.get(`${API}/api/terminals`)).json()) as { terminals: { id: string; state: string; wantsMe: boolean; mcp: Record<string, string[]> }[] }).terminals;

test.describe("Terminals", () => {
  test("off: no button in the menu, and the page says where to switch them on", async ({ page }) => {
    await open(page);
    await expect(page.getByText("Terminals are off. Switch a cluster on in Settings, under Terminals.")).toBeVisible();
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
    // All it gets, before it starts: no task, the kind, the cluster, no secret, no network. What the kind is, Settings says.
    await expect(dialog(page).getByRole("combobox", { name: "Task" })).toHaveText("No work item. Choose one…");
    await expect(dialog(page).getByRole("combobox", { name: "Start" })).toHaveText("Shell");
    await expect(dialog(page)).not.toContainText("docker.io/library/debian:13");
    await expect(dialog(page).getByRole("link", { name: "Pod settings" })).toHaveAttribute("href", /\/settings\?section=terminals&setting=terminals\.pods$/);
    await expect(dialog(page).getByRole("combobox", { name: "Where" })).toContainText("sluis-pretend");
    await expect(dialog(page).getByRole("combobox", { name: "Network" })).toHaveText("The addresses listed");
    await expect(dialog(page).getByRole("textbox", { name: "Addresses and names for this start" })).toHaveValue("");
    await expect(dialog(page)).toContainText("Nothing is listed, so it reaches nothing and looks no name up: a program that installs something, or asks a model's server as Claude Code and Qwen Code do, won't work.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();

    // sluis's own first lines, then the program's prompt.
    await expect(screen(page)).toContainText("[sluis] Image    docker.io/library/debian:13");
    await expect(screen(page)).toContainText("[sluis] Secrets  none");
    await expect(screen(page)).toContainText("[sluis] Network  nothing: no address is listed");
    await expect(page.getByText("Not allowed on the internet: it reaches nothing outside its container.")).toBeVisible();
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
    await open(page, "/views/list?focus=jira%3Ajira%2FSHOP-14");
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

  test("its task is chosen in New terminal, with my own words, and the kind's config files are written in and not shown there", async ({ page, request }) => {
    const settingsFile = { path: "~/.claude/settings.json", text: '{\n  "env": { "DISABLE_TELEMETRY": "1" }\n}\n' };
    await switchOn(request, [{ ...SHELL, name: "Configured", files: [settingsFile] }, SHELL]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    // The kind's config file is Settings' alone.
    await expect(dialog(page).getByRole("combobox", { name: "Start" })).toHaveText("Configured");
    await expect(dialog(page)).not.toContainText("settings.json");

    // A task chosen here, by searching, and taken back again.
    await dialog(page).getByRole("combobox", { name: "Task" }).click();
    await page.getByRole("combobox", { name: "Search for a work item" }).fill("delivery date on the cart");
    await page.getByRole("option", { name: /SHOP-14/ }).click();
    await expect(dialog(page).getByRole("combobox", { name: "Task" })).toContainText("SHOP-14");
    await dialog(page).getByRole("combobox", { name: "Task" }).click();
    await page.getByRole("option", { name: "No work item" }).click();
    await expect(dialog(page).getByRole("combobox", { name: "Task" })).toHaveText("No work item. Choose one…");
    await dialog(page).getByRole("combobox", { name: "Task" }).click();
    await page.getByRole("combobox", { name: "Search for a work item" }).fill("delivery date on the cart");
    await page.getByRole("option", { name: /SHOP-14/ }).click();
    await dialog(page).getByRole("textbox", { name: "Context" }).fill("Start with the cart page. Leave the checkout as it is.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Task     /sluis/task.md, from SHOP-14");
    await expect(screen(page)).toContainText("[sluis] Config   ~/.claude/settings.json");
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "cat ~/.claude/settings.json");
    await expect(screen(page)).toContainText('"env": { "DISABLE_TELEMETRY": "1" }');

    const [started] = await terminals(request);
    const task = (await (await request.get(`${API}/api/terminals/${started?.id}/task`)).json()) as { text: string };
    expect(task.text).toContain("## In their words\n\nStart with the cart page. Leave the checkout as it is.");
    expect(task.text.indexOf("# The task: SHOP-14")).toBeGreaterThan(task.text.indexOf("In their words"));
  });

  test("a secret the kind's config file names is shown before Start, and filled in in the container", async ({ page, request }) => {
    const file = { path: "~/.qwen/settings.json", text: '{ "env": { "OPENAI_API_KEY": "${secret:chat.key}" } }' };
    await switchOn(request, [{ ...SHELL, name: "Qwen Code", files: [file] }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("chat.keyin ~/.qwen/settings.json");
    await expect(dialog(page)).toContainText("No secret is saved as chat.key. Save it under Secrets in Settings.");
    expect((await request.put(`${API}/api/secrets/chat.key`, { data: { use: "read", value: "made-up-chat-key-0123" } })).ok()).toBe(true);
    // Still open after a reload, and the secret is saved now.
    await page.reload();
    await expect(dialog(page)).toContainText("chat.keyin ~/.qwen/settings.json");
    await expect(dialog(page)).not.toContainText("No secret is saved as chat.key");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Secrets  chat.key in a config file");
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "cat ~/.qwen/settings.json");
    await expect(screen(page)).toContainText('"OPENAI_API_KEY": "made-up-chat-key-0123"');
  });

  test("with my own words alone they're its task, and with nothing its file says so", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("With no work item, this is its task, as /sluis/task.md. Left empty too, the file says it has none.");
    await dialog(page).getByRole("textbox", { name: "Context" }).fill("List the places that format a date by hand.");
    await expect(dialog(page)).toContainText("Your own words, as /sluis/task.md: with no work item, this is its task.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "cat /sluis/task.md");
    await expect(screen(page)).toContainText("List the places that format a date by hand.");

    await list(page).getByRole("button", { name: "New terminal" }).click();
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Task     none, which /sluis/task.md says");
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "cat /sluis/task.md");
    await expect(screen(page)).toContainText("Ask them in the terminal what to do.");
  });

  test("can't choose a list on a cluster that doesn't hold a terminal to its network, and starts there with the internet", async ({ page, request }) => {
    await switchOn(request, [{ ...SHELL, files: [{ path: "~/.x.json", text: '{"baseUrl": "http://192.168.64.1:9931/v1"}' }] }]);
    // What a test container found there: the pretend cluster itself holds its terminals to their network.
    await page.route("**/api/terminals/clusters", async (route) => {
      const response = await route.fetch();
      const view = (await response.json()) as { contexts: { name: string }[] };
      await route.fulfill({ response, json: { ...view, contexts: view.contexts.map((one) => (one.name === "sluis-pretend" ? { ...one, network: { held: false, at: "2026-12-18T12:00:00.000Z", by: "test" } } : one)) } });
    });
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    const network = dialog(page).getByRole("combobox", { name: "Network" });
    await expect(network).toHaveText("The addresses listed");
    await expect(dialog(page)).toContainText("sluis-pretend doesn't hold a terminal to its network, so a list would let it reach anything. The cluster needs a network plugin that enforces NetworkPolicies. Choose the internet for this start.");
    // And only that: an empty list doesn't reach nothing there.
    await expect(dialog(page)).not.toContainText("Nothing is listed");
    await expect(dialog(page).getByRole("button", { name: "Start" })).toBeDisabled();
    await network.click();
    await expect(page.getByRole("option")).toHaveText(["The addresses listed", "The internet"]);
    await expect(page.getByRole("option", { name: "The addresses listed" })).toBeDisabled();
    await page.getByRole("option", { name: "The internet" }).click();
    await expect(dialog(page)).not.toContainText("doesn't hold a terminal to its network");
    await expect(dialog(page)).toContainText("It reaches everything, your own network too: sluis-pretend keeps nothing back.");
    // Nothing is kept from a server at home there, so there's no advice to list it, which can't be chosen.
    await expect(dialog(page)).not.toContainText("which the internet leaves out");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Network  the internet");
    await expect(page.getByText("Not allowed on the internet")).toHaveCount(0);
  });

  test("chooses a network for one start, with names it looks up in its container, and starts the next from the kind's again", async ({ page, request }) => {
    await switchOn(request, [{ ...SHELL, name: "Harness", network: "internet" }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    const network = dialog(page).getByRole("combobox", { name: "Network" });
    await expect(network).toHaveText("The internet");
    await expect(dialog(page)).toContainText("Harness's own, from Settings.");
    await network.click();
    await page.getByRole("option", { name: "The addresses listed" }).click();
    await expect(dialog(page)).toContainText("Harness's own is the internet.");
    // An empty list reaches nothing, which is said; one with what isn't an address or a name starts nothing.
    const addresses = dialog(page).getByRole("textbox", { name: "Addresses and names for this start" });
    await expect(dialog(page)).toContainText("Nothing is listed, so it reaches nothing and looks no name up");
    await expect(dialog(page).getByRole("button", { name: "Start" })).toBeEnabled();
    await addresses.fill("model.example.com:443, *.example.com");
    await expect(dialog(page)).toContainText("*.example.com: a name with * in it can't be looked up. List each name.");
    await expect(dialog(page).getByRole("button", { name: "Start" })).toBeDisabled();
    await addresses.fill("model.example.com:443, 192.0.2.128/25");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    // The name's addresses, as its container found them, and what the cluster lets it reach.
    await expect(screen(page)).toContainText("[sluis] Network  the addresses listed: model.example.com:443 (192.0.2.10, 192.0.2.11), 192.0.2.128/25");
    await expect(page.getByText("Not allowed on the internet: it reaches only model.example.com:443, 192.0.2.128/25.")).toBeVisible();
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "network");
    await expect(screen(page)).toContainText("192.0.2.128/25 192.0.2.10/32:443 192.0.2.11/32:443");

    // The next start is the kind's again, and a list left empty is a start that reaches nothing.
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(network).toHaveText("The internet");
    await network.click();
    await page.getByRole("option", { name: "The addresses listed" }).click();
    await expect(dialog(page)).toContainText("Nothing is listed, so it reaches nothing");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Network  nothing: no address is listed");
    await expect(page.getByText("Not allowed on the internet: it reaches nothing outside its container.")).toBeVisible();
  });

  test("says what the kind needs that the chosen network won't let through, from its config files and the list (PLAN.md M33)", async ({ page, request }) => {
    await switchOn(request, [{ ...SHELL, name: "Qwen Code", network: "internet", files: [{ path: "~/.qwen/settings.json", text: '{"baseUrl": "http://192.168.64.1:9931/v1"}' }] }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("192.168.64.1:9931, from ~/.qwen/settings.json: A private address, which the internet leaves out. Choose The addresses listed, and list 192.168.64.1:9931.");
    await dialog(page).getByRole("combobox", { name: "Network" }).click();
    await page.getByRole("option", { name: "The addresses listed" }).click();
    const addresses = dialog(page).getByRole("textbox", { name: "Addresses and names for this start" });
    await expect(dialog(page)).toContainText("192.168.64.1:9931, from ~/.qwen/settings.json: Nothing is listed. Add 192.168.64.1:9931.");
    await addresses.fill("192.168.64.1:443");
    await expect(dialog(page)).toContainText("192.168.64.1:9931, from ~/.qwen/settings.json: It's in the list for port 443 only. Add 192.168.64.1:9931.");
    await addresses.fill("192.168.64.1:9931");
    await expect(dialog(page)).not.toContainText("from ~/.qwen/settings.json");
  });

  test("a kind's texts are shown before Start with their variables filled in, go into its environment, and can be left out of one start", async ({ page, request }) => {
    expect((await request.put(`${API}/api/variables/model.name`, { data: { value: "made-up-model" } })).ok()).toBe(true);
    await switchOn(request, [{ ...SHELL, name: "Harness", env: { OPENAI_MODEL: "${variable:model.name}", MODE: "fast" } }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("OPENAI_MODELmade-up-model");
    await dialog(page).getByRole("button", { name: "Leave MODE out of this terminal" }).click();
    await expect(dialog(page)).not.toContainText("MODEfast");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "env");
    await expect(screen(page)).toContainText("OPENAI_MODEL=made-up-model");
    await expect(screen(page)).not.toContainText("MODE=fast");
  });

  test("a secret goes in by its name, can be left out of one start, and is never shown", async ({ page, request }) => {
    expect((await request.put(`${API}/api/secrets/claude-code`, { data: { value: "the-secret-itself", use: "read" } })).ok()).toBe(true);
    await switchOn(request, [{ ...SHELL, name: "Harness", secrets: [{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" }], network: "internet" }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page)).toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await expect(dialog(page)).toContainText("from claude-code");
    await expect(dialog(page)).toContainText("What's in the container can leave it: its secrets are in reach of the internet.");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Secrets  CLAUDE_CODE_OAUTH_TOKEN");
    await expect(screen(page)).toContainText("/workspace #");
    await type(page, "env");
    await expect(screen(page)).toContainText("CLAUDE_CODE_OAUTH_TOKEN=(a secret)");
    expect(await (await request.get(`${API}/api/terminals`)).text()).not.toContain("the-secret-itself");
    // Ended, it says its secret is still in its container until that goes.
    await type(page, "exit 0");
    await expect(page.getByRole("status").filter({ hasText: "Ended" })).toContainText("Its secret stays in it until then; Remove takes it away now.");

    // Left out of the next start: listed is added, and what isn't listed isn't in the container.
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await dialog(page).getByRole("button", { name: "Leave CLAUDE_CODE_OAUTH_TOKEN out of this terminal" }).click();
    await expect(dialog(page)).not.toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] Secrets  none");
  });

  test("asks before it copies more than a GB, by the folder's size, and refuses none for it", async ({ page, request }) => {
    const mine = mkdtempSync(path.join(tmpdir(), "sluis-e2e-large-"));
    try {
      for (const name of ["golang", "notes"]) {
        mkdirSync(path.join(mine, name));
        writeFileSync(path.join(mine, name, "readme.md"), "# Here\n");
      }
      await switchOn(request);
      // The first is said to be large: the copy itself is small.
      await page.route("**/api/terminals/folder", async (route) => {
        const { path: at } = route.request().postDataJSON() as { path: string };
        if (path.basename(at) === "golang") await route.fulfill({ json: { path: at, name: "golang", files: 1, bytes: 1_400_000_000 } });
        else await route.continue();
      });
      await open(page);
      await list(page).getByRole("button", { name: "New terminal" }).click();
      const folder = dialog(page).getByLabel("A folder to copy in");
      const start = dialog(page).getByRole("button", { name: "Start" });
      await folder.fill(path.join(mine, "golang"));
      await folder.press("Enter");
      await expect(dialog(page)).toContainText("1 file, 1.4 GB, to /workspace/golang");
      await expect(dialog(page)).toContainText("1.4 GB is a lot to copy: it can take a while, and it takes that much of the cluster's disk.");
      await expect(dialog(page)).not.toContainText("git");
      await expect(start).toBeDisabled();
      await dialog(page).getByRole("button", { name: "Copy it anyway" }).click();
      await expect(dialog(page)).toContainText("1.4 GB goes in, which can take a while.");
      await expect(start).toBeEnabled();
      // Another folder is another size to say yes to.
      await folder.fill(path.join(mine, "notes"));
      await folder.press("Enter");
      await expect(dialog(page)).toContainText("Together 1.4 GB.");
      await expect(start).toBeDisabled();
      await dialog(page).getByRole("button", { name: "Copy it anyway" }).click();
      const sent = page.waitForRequest((one) => one.method() === "POST" && new URL(one.url()).pathname === "/api/terminals");
      await start.click();
      expect((await sent).postDataJSON()).toMatchObject({ largeCopies: true });
      await expect(dialog(page)).toBeHidden();
      await expect(screen(page)).toContainText("[sluis] Copy     /workspace/golang (1 file");
    } finally {
      await page.unrouteAll({ behavior: "wait" });
      rmSync(mine, { recursive: true, force: true });
    }
  });

  test("copies a folder in, without what its .gitignore leaves out, and its .git's sign-in only when I say so", async ({ page, request }) => {
    const mine = mkdtempSync(path.join(tmpdir(), "sluis-e2e-folder-"));
    try {
      const shop = path.join(mine, "shop");
      for (const [inside, text] of [
        ["readme.md", "# Shop\n"],
        ["src/app.ts", "export {};\n"],
        [".gitignore", "*.log\n"],
        ["debug.log", "left out\n"],
        [".git/config", '[remote "origin"]\n\turl = https://a-token@example.com/shop.git\n'],
      ] as const) {
        mkdirSync(path.dirname(path.join(shop, inside)), { recursive: true });
        writeFileSync(path.join(shop, inside), text);
      }
      await switchOn(request);
      await open(page);
      await list(page).getByRole("button", { name: "New terminal" }).click();
      await expect(dialog(page)).toContainText("None: /workspace starts empty.");
      await dialog(page).getByLabel("A folder to copy in").fill(path.join(mine, "not-here"));
      await dialog(page).getByRole("button", { name: "Add", exact: true }).first().click();
      await expect(dialog(page).getByRole("alert")).toContainText("There's no folder at");
      await dialog(page).getByLabel("A folder to copy in").fill(shop);
      await dialog(page).getByLabel("A folder to copy in").press("Enter");
      await expect(dialog(page)).toContainText("4 files");
      await expect(dialog(page)).toContainText("to /workspace/shop");
      await expect(dialog(page)).toContainText("Copies: yours stay as they are. Files your project ignores stay out.");
      await expect(dialog(page)).toContainText("Its .git/config goes in without 1 address with a sign-in.");
      await dialog(page).getByRole("button", { name: "Copy them too" }).click();
      await expect(dialog(page)).toContainText("Its .git/config goes in with 1 address with a sign-in.");
      await dialog(page).getByRole("button", { name: "Leave them out" }).click();
      await dialog(page).getByRole("button", { name: "Start" }).click();
      await expect(dialog(page)).toBeHidden();
      await expect(screen(page)).toContainText("[sluis] Copy     /workspace/shop (4 files");
      await expect(screen(page)).toContainText("/workspace #");
      await type(page, "ls");
      await expect(screen(page)).toContainText("shop/readme.md");
      await expect(screen(page)).not.toContainText("debug.log");
      await type(page, "cat shop/.git/config");
      await expect(screen(page)).toContainText("url = https://example.com/shop.git");
      await expect(screen(page)).not.toContainText("a-token");

      // The work comes home: marked in a tree, downloaded one file or the ticked ones, and written back on my yes.
      await type(page, "write shop/new.txt made here");
      await type(page, "write shop/readme.md # Shop, changed");
      await page.getByRole("button", { name: "Its files", exact: true }).click();
      const files = page.getByRole("complementary", { name: "Files" });
      const tree = files.getByRole("tree", { name: "Files under /workspace" });
      await expect(files.getByRole("radio", { name: "What changed" })).toHaveAttribute("aria-checked", "true");
      await expect(tree.getByRole("treeitem", { name: "new.txt" })).toContainText("new");
      await expect(tree.getByRole("treeitem", { name: "readme.md" })).toContainText("changed");
      await expect(tree.getByRole("treeitem", { name: "app.ts" })).toBeHidden();
      await files.getByRole("radio", { name: "All files" }).click();
      // A folder where nothing changed starts closed.
      await expect(tree.getByRole("treeitem", { name: "src" })).toHaveAttribute("aria-expanded", "false");
      await tree.getByRole("button", { name: "src" }).click();
      await expect(tree.getByRole("treeitem", { name: "app.ts" })).toBeVisible();
      await files.getByRole("radio", { name: "What changed" }).click();
      await expect(tree.getByRole("treeitem", { name: "app.ts" })).toBeHidden();

      // One file, from the arrow its row shows.
      await tree.getByRole("treeitem", { name: "new.txt" }).hover();
      const [one] = await Promise.all([page.waitForEvent("download"), files.getByRole("link", { name: "Download shop/new.txt" }).click()]);
      expect(one.suggestedFilename()).toBe("new.txt");
      expect(readFileSync(await one.path(), "utf8")).toBe("made here\n");

      // Nothing ticked, nothing to do; the folder's tick ticks what it shows.
      await expect(files.getByRole("button", { name: "Update originals" })).toBeDisabled();
      await files.getByRole("checkbox", { name: "Tick shop", exact: true }).click();
      await expect(files.getByRole("checkbox", { name: "Tick shop/new.txt" })).toBeChecked();
      await expect(files.getByRole("checkbox", { name: "Tick shop/readme.md" })).toBeChecked();
      const [ticked] = await Promise.all([page.waitForEvent("download"), files.getByRole("button", { name: "Download the 2 ticked" }).click()]);
      expect(ticked.suggestedFilename()).toMatch(/^terminal-[a-z0-9]+-ticked\.tar$/);
      const archive = readFileSync(await ticked.path(), "latin1");
      expect(archive).toContain("shop/new.txt");
      expect(archive).toContain("# Shop, changed");
      expect(archive).not.toContain("shop/src/app.ts");

      // Mine changed meanwhile: the yes says so in red, and Cancel writes nothing.
      writeFileSync(path.join(shop, "readme.md"), "# Shop, mine\n");
      await files.getByRole("button", { name: "Update originals" }).click();
      const home = page.getByRole("dialog", { name: "Update the originals?" });
      await expect(home.getByRole("region", { name: "Changed in your folder since the start: overwritten" })).toContainText("shop/readme.md");
      await expect(home.getByRole("region", { name: "New in your folder" })).toContainText("shop/new.txt");
      await home.getByRole("button", { name: "Cancel" }).click();
      await expect(home).toBeHidden();
      expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop, mine\n");
      expect(existsSync(path.join(shop, "new.txt"))).toBe(false);

      await files.getByRole("button", { name: "Update originals" }).click();
      await home.getByRole("button", { name: "Overwrite and update 2 files" }).click();
      await expect(home).toBeHidden();
      await expect(files.getByRole("status")).toContainText("Wrote 2 files into your folder.");
      expect(readFileSync(path.join(shop, "readme.md"), "utf8")).toBe("# Shop, changed\n");
      expect(readFileSync(path.join(shop, "new.txt"), "utf8")).toBe("made here\n");
      // Its .git stays mine: the sign-in left out of the copy is still in my folder.
      expect(readFileSync(path.join(shop, ".git/config"), "utf8")).toContain("a-token@example.com");
    } finally {
      rmSync(mine, { recursive: true, force: true });
    }
  });

  test("in the app's window, a folder is chosen in the system's dialog, and one chosen before is offered again", async ({ page, request }) => {
    const mine = mkdtempSync(path.join(tmpdir(), "sluis-e2e-chosen-"));
    try {
      const notes = path.join(mine, "notes");
      mkdirSync(notes);
      writeFileSync(path.join(notes, "a.md"), "# A\n");
      // The shell as the app's window has it: its dialog answers with the folder I chose.
      await page.addInitScript((chosen) => {
        Object.assign(window, {
          __TAURI_INTERNALS__: {
            invoke: async (command: string) => {
              if (command === "pick_folder") return chosen;
              if (command === "update_state") return { current: "0.63.0", mode: "automatic", installs: "app", lastLook: null, state: "idle" };
              throw `The page may not ask for ${command}.`;
            },
          },
        });
      }, notes);
      await switchOn(request);
      await open(page);
      await list(page).getByRole("button", { name: "New terminal" }).click();
      await expect(dialog(page).getByLabel("A folder to copy in")).toHaveCount(0);
      await dialog(page).getByRole("button", { name: "Choose a folder…" }).click();
      await expect(dialog(page)).toContainText("1 file");
      await expect(dialog(page)).toContainText("to /workspace/notes");
      await dialog(page).getByRole("button", { name: "Start" }).click();
      await expect(screen(page)).toContainText("[sluis] Copy     /workspace/notes (1 file");
      // The next start offers it again, by its name.
      await list(page).getByRole("button", { name: "New terminal" }).click();
      await dialog(page).getByRole("button", { name: "notes", exact: true }).click();
      await expect(dialog(page)).toContainText("to /workspace/notes");
    } finally {
      rmSync(mine, { recursive: true, force: true });
    }
  });

  test("switched off while one is still there: Settings says so and removes it on my yes", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    const answer = await request.patch(`${API}/api/settings`, { data: { set: { "terminals.clusters.contexts": [] } } });
    expect(answer.ok()).toBe(true);
    await page.goto("/settings?section=terminals");
    const still = page.getByRole("status").filter({ hasText: "still on sluis-pretend" });
    await expect(still).toContainText("A terminal is still on sluis-pretend. It runs on, and goes 24 hours after its program ends.");
    await still.getByRole("button", { name: "Remove it" }).click();
    await page.getByRole("dialog", { name: "Remove the terminal?" }).getByRole("button", { name: "Remove" }).click();
    await expect(still).toBeHidden();
    expect(await terminals(request)).toEqual([]);
  });

  test("the agent proposes one: its card shows it whole, Start… opens New terminal filled in, and my Start starts it", async ({ page, request }) => {
    await switchOn(request);
    await open(page, "/views/list");
    const panel = await ask(page, "Start Shell on SHOP-14");
    await expect(panel.getByText("I proposed a terminal. It waits for your Start.")).toBeVisible();
    await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Proposed a Shell terminal for SHOP-14: it waits for your Start");
    const card = panel.getByRole("region", { name: "A terminal the agent proposed: Shell for SHOP-14" });
    await expect(card).toContainText("Work on SHOP-14: make it done, and say what you changed.");
    await expect(card).toContainText("Nothing starts until you do.");
    // Nothing started by itself.
    expect(await terminals(request)).toEqual([]);

    await card.getByRole("button", { name: "Start…" }).click();
    await expect(page).toHaveURL(/\/terminals\?proposal=tpr_/);
    await expect(dialog(page)).toContainText("What the agent proposed it for");
    await expect(dialog(page)).toContainText("Work on SHOP-14: make it done");
    await expect(dialog(page)).toContainText("SHOP-14");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("/workspace #");
    // Its task's file: the proposal's text first, as it was kept, then the item's.
    const [started] = await terminals(request);
    const task = (await (await request.get(`${API}/api/terminals/${started?.id}/task`)).json()) as { text: string };
    expect(task.text).toContain("## What it's for\n\nWork on SHOP-14: make it done, and say what you changed.");
    expect(task.text.indexOf("# The task: SHOP-14")).toBeGreaterThan(task.text.indexOf("What it's for"));
    await expect(card.getByRole("status")).toHaveText("Started.Open it");
    await expect(card.getByRole("link", { name: "Open it" })).toHaveAttribute("title", /^SHOP-14 /);
    await expect(card.getByRole("button", { name: "Start…" })).toHaveCount(0);
  });

  test("the agent's proposal I don't start: Don't start, and nothing starts", async ({ page, request }) => {
    await switchOn(request);
    await open(page, "/views/list");
    const panel = await ask(page, "Start Shell on SHOP-14");
    const card = panel.getByRole("region", { name: "A terminal the agent proposed: Shell for SHOP-14" });
    await card.getByRole("button", { name: "Don't start" }).click();
    await expect(card.getByRole("status")).toHaveText("Not started");
    expect(await terminals(request)).toEqual([]);
  });

  test("sluis's MCP server: switched on for one start with a tool left out, its program reaches the others alone, and the token is by its name only", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    // Off at a start; this start has it on.
    const mcp = dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true });
    await expect(mcp).not.toBeChecked();
    await expect(dialog(page)).toContainText("Off: its program reaches no MCP server through sluis.");
    await mcp.click();
    // On with what it has to start with: every tool but show_view, and what they take of the program's context.
    await expect(dialog(page)).toContainText(/10 of 11 tools, about [\d,]+ tokens/);
    await expect(dialog(page)).toContainText("Its program finds it in /sluis/mcp.json.");
    await expect(dialog(page)).not.toContainText("in reach of the internet");
    // Its tree: count_work_items left out of this start.
    await dialog(page).getByRole("button", { name: "Tools of sluis's MCP server" }).click();
    await expect(dialog(page).getByRole("checkbox", { name: "show_view" })).not.toBeChecked();
    await dialog(page).getByRole("checkbox", { name: "count_work_items" }).click();
    await expect(dialog(page)).toContainText(/9 of 11 tools, about [\d,]+ tokens/);
    await expect(dialog(page).getByRole("group", { name: "Read" })).toContainText("6 of 7");
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("/workspace #");
    await expect(screen(page)).toContainText("[sluis] MCP      sluis's MCP server (9 of 11 tools), in /sluis/mcp.json");

    // The agent's endpoint offers it those nine alone.
    await type(page, "mcp-tools");
    await expect(screen(page)).toContainText(/sluis's MCP server has 9 tools: .*search_work_items.*propose_changes/);
    await expect(screen(page)).not.toContainText("count_work_items");
    await expect(screen(page)).not.toContainText("show_view");
    await expect(screen(page)).not.toContainText("propose_terminal");
    await type(page, "env");
    await expect(screen(page)).toContainText("SLUIS_MCP_TOKEN=(a secret)");
    expect((await terminals(request))[0]?.mcp.sluis).toEqual(["search_work_items", "get_work_item", "traverse", "analyze_item", "list_drafts", "list_tags", "propose_changes", "propose_work_item", "edit_draft"]);
  });

  test("a server I added: ticked for one start with a tool left out, started in the container by sluis with its secret in its own environment, and reached with those tools alone", async ({ page, request }) => {
    await switchOn(request);
    // packages/mcp-servers' scripted server, added and looked at as Settings › AI › MCP servers does: never a real one.
    const added = await request.post(`${API}/api/mcp-servers`, { data: { servers: { scripted: { command: process.execPath, args: [SCRIPTED], env: { SCRIPT_KEY: "${secret:scripted}" } } }, secrets: [{ name: "scripted", value: SCRIPTED_KEY }] } });
    expect(added.ok(), await added.text()).toBe(true);
    expect((await request.post(`${API}/api/mcp-servers/scripted/look`)).ok()).toBe(true);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    const server = dialog(page).getByRole("checkbox", { name: "scripted", exact: true });
    await expect(server).not.toBeChecked();
    await server.click();
    await expect(dialog(page).getByRole("group", { name: "scripted", exact: true })).toContainText(/5 of 5 tools, about [\d,]+ tokens/);
    await dialog(page).getByRole("button", { name: "Tools of scripted" }).click();
    await dialog(page).getByRole("checkbox", { name: "crash", exact: true }).click();
    await expect(dialog(page).getByRole("group", { name: "scripted", exact: true })).toContainText(/4 of 5 tools/);
    // How it reaches the program, said before the start: its command in the container, its secret by name.
    await expect(dialog(page)).toContainText(`scripted: sluis starts ${process.execPath} ${SCRIPTED} in the container, so its image needs what that takes. Its secret scripted goes into its own environment there.`);
    await expect(dialog(page)).toContainText("The program has a shell in the container, so it could start a server there itself, with every tool.");
    await expect(dialog(page)).not.toContainText(SCRIPTED_KEY);
    await dialog(page).getByRole("button", { name: "Start" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(screen(page)).toContainText("[sluis] MCP      scripted (4 tools), in /sluis/mcp.json");

    await type(page, "mcp-tools scripted");
    await expect(screen(page)).toContainText("scripted has 4 tools: echo, slow, started_with, change");
    await type(page, "mcp-call scripted started_with SCRIPT_KEY");
    await expect(screen(page)).toContainText("scripted: SCRIPT_KEY is set");
    await type(page, "mcp-call scripted crash");
    await expect(screen(page)).toContainText("scripted said: scripted's crash isn't switched on for this terminal. Its tools that are on: echo, slow, started_with, change.");
    // Its secret is the server's alone: not in the container's environment, and never on the screen.
    await type(page, "env");
    await expect(screen(page)).toContainText("SLUIS_MCP_TOKEN=(a secret)");
    await expect(screen(page)).not.toContainText("SCRIPT_KEY=");
    await expect(screen(page)).not.toContainText(SCRIPTED_KEY);
    expect((await terminals(request))[0]?.mcp).toEqual({ scripted: ["echo", "slow", "started_with", "change"] });
  });

  test("sluis's MCP server's tree in New terminal: off at every start, a group or a tool at a time, and kept when I choose another kind", async ({ page, request }) => {
    await switchOn(request, [SHELL, { ...SHELL, name: "Other" }]);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    const server = dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true });
    await expect(server).not.toBeChecked();
    // On: every tool but show_view, so partly ticked.
    await server.click();
    await expect(server).toHaveAttribute("data-state", "indeterminate");
    await expect(dialog(page)).toContainText(/10 of 11 tools, about [\d,]+ tokens/);
    // The whole Draft group off, then show_view on by itself.
    await dialog(page).getByRole("button", { name: "Tools of sluis's MCP server" }).click();
    await dialog(page).getByRole("checkbox", { name: "sluis's MCP server, Draft" }).click();
    await expect(dialog(page)).toContainText(/7 of 11 tools/);
    await dialog(page).getByRole("checkbox", { name: "show_view" }).click();
    await expect(dialog(page)).toContainText(/8 of 11 tools/);
    // Another kind keeps what I ticked.
    await dialog(page).getByRole("combobox", { name: "Start" }).click();
    await page.getByRole("option", { name: "Other" }).click();
    await expect(dialog(page)).toContainText(/8 of 11 tools/);
    // The server off again.
    await server.click();
    await expect(dialog(page)).toContainText("Off: its program reaches no MCP server through sluis.");
    // Closed and opened again, it starts off.
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await expect(dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true })).not.toBeChecked();
    expect(await terminals(request)).toEqual([]);
  });

  test("sluis's MCP server's tree in New terminal leaves out the tools I switched off in Settings", async ({ page, request }) => {
    await switchOn(request);
    const off = await request.patch(`${API}/api/settings`, { data: { set: { "ai.mcp.sluisToolsOff": ["propose_changes", "propose_work_item", "edit_draft", "count_work_items"] } } });
    expect(off.ok(), await off.text()).toBe(true);
    try {
      await open(page);
      await list(page).getByRole("button", { name: "New terminal" }).click();
      await dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true }).click();
      // On with what it has to start with, less what's off: six of the seven tools left, show_view not among them.
      await expect(dialog(page)).toContainText(/6 of 7 tools, about [\d,]+ tokens/);
      await dialog(page).getByRole("button", { name: "Tools of sluis's MCP server" }).click();
      await expect(dialog(page).getByRole("group", { name: "Draft" })).toHaveCount(0);
      await expect(dialog(page).getByRole("checkbox", { name: "count_work_items" })).toHaveCount(0);
      await expect(dialog(page).getByRole("group", { name: "Read" })).toContainText("6 of 6");

      // Every one off: there's none to tick.
      expect((await request.patch(`${API}/api/settings`, { data: { set: { "ai.mcp.sluisToolsOff": ["search_work_items", "count_work_items", "get_work_item", "traverse", "analyze_item", "list_drafts", "list_tags", "propose_changes", "propose_work_item", "edit_draft", "show_view"] } } })).ok()).toBe(true);
      await open(page, "/terminals?new=true");
      await expect(dialog(page)).toContainText("sluis's MCP server: every tool of it is switched off, in Settings, under AI, MCP servers.");
      await expect(dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true })).toHaveCount(0);
    } finally {
      await request.patch(`${API}/api/settings`, { data: { reset: ["ai.mcp.sluisToolsOff"] } });
    }
  });

  test("New terminal stays inside a small window with the MCP tree open: Start in sight, and what's between scrolls", async ({ page, request }) => {
    await page.setViewportSize({ width: 1280, height: 640 });
    await switchOn(request);
    await open(page);
    await list(page).getByRole("button", { name: "New terminal" }).click();
    await dialog(page).getByRole("checkbox", { name: "sluis's MCP server", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Tools of sluis's MCP server" }).click();
    await expect(dialog(page).getByRole("checkbox", { name: "show_view" })).toBeAttached();
    const box = await dialog(page).boundingBox();
    expect(box && box.y >= 0 && box.y + box.height <= 640, JSON.stringify(box)).toBe(true);
    await expect(dialog(page).getByRole("button", { name: "Start" })).toBeInViewport();
    // The last tool is reached by scrolling inside the dialog.
    await dialog(page).getByRole("checkbox", { name: "show_view" }).scrollIntoViewIfNeeded();
    await expect(dialog(page).getByRole("checkbox", { name: "show_view" })).toBeInViewport();
    await expect(dialog(page).getByRole("button", { name: "Start" })).toBeInViewport();
  });

  test("the agent reads a terminal's screen only on my Allow this once, with its secret's value blanked out, and asks again the next time (PLAN.md M33)", async ({ page, request }) => {
    expect((await request.put(`${API}/api/secrets/qwen-code`, { data: { value: "sk-made-up-qwen-key", use: "read" } })).ok()).toBe(true);
    await switchOn(request, [{ ...SHELL, name: "Harness", secrets: [{ as: "OPENAI_API_KEY", secret: "qwen-code" }] }]);
    await open(page);
    await start(page);
    await type(page, "echo sk-made-up-qwen-key was refused");
    await expect(screen(page)).toContainText("sk-made-up-qwen-key was refused");
    const [terminal] = await terminals(request);

    const panel = await ask(page, `Read the terminal ${terminal!.id}`);
    const card = panel.getByRole("region", { name: "A read of the terminal Harness's screen the agent asked for" });
    await expect(card.getByRole("heading")).toHaveText("Read a terminal's screen?");
    await expect(card).toContainText("Harness on sluis-pretend, started");
    await expect(card).toContainText("Its last 100 lines go to the chat model, with the values of its secrets blanked out.");
    await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText("Asking to read a terminal's screen: it waits for your answer below");

    await card.getByRole("button", { name: "Allow this once" }).click();
    await expect(panel.getByText("Its last line says: /workspace #")).toBeVisible();
    await expect(panel.getByRole("list", { name: "What the agent did" })).toContainText(/Read the screen of Harness: \d+ lines/);
    await expect(card.getByRole("status")).toContainText(/Allowed: \d+ lines went to the chat model, with 2 values of secrets blanked out\./);
    await card.getByRole("button", { name: "Show" }).click();
    const sent = card.getByLabel("What went to the chat model");
    await expect(sent).toContainText("[secret qwen-code] was refused");
    await expect(sent).toContainText("It's a program's output, as it printed it");
    await expect(sent).not.toContainText("sk-made-up-qwen-key");

    // The next read asks again, and Don't allow reads nothing.
    await ask(page, `Read the terminal ${terminal!.id}`);
    const next = panel.getByRole("region", { name: "A read of the terminal Harness's screen the agent asked for" }).last();
    await next.getByRole("button", { name: "Don't allow" }).click();
    await expect(panel.getByText("You didn't allow it, so I didn't read it.")).toBeVisible();
    await expect(next.getByRole("status")).toHaveText("Not allowed: nothing was read.");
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

  test("says it ran out of memory when its cluster ended it for that, and where to give it more", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await type(page, "hog");
    await expect(page.getByRole("status").filter({ hasText: "It ran out of memory, and the cluster ended it. It may use 4 GB: give its pod more under Memory, in Settings, under Terminals. Its container is gone from sluis-pretend, with what was in it." })).toBeVisible();
  });

  test("says which command sluis ended for its memory, over a terminal that goes on", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await type(page, "greedy");
    await expect(page.getByRole("status").filter({ hasText: "sluis ended greedy, which used 3.4 GB, since this terminal was close to its 4 GB of memory." })).toBeVisible();
    await type(page, "echo still here");
    await expect(screen(page)).toContainText("still here");
    await expect(list(page).getByRole("heading", { name: "Ended 1" })).toHaveCount(0);
  });

  test("says how a program ended, and stops one from its row in the list", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    await type(page, "exit 2");
    await expect(page.getByRole("status").filter({ hasText: "Ended with code 2." })).toBeVisible();
    await expect(list(page).getByRole("heading", { name: "Ended 1" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop its program" })).toHaveCount(0);

    await start(page);
    // The row's own button: the selected row shows it, and the bar over the terminal has none.
    const running = list(page).getByRole("listitem").filter({ has: page.getByRole("img", { name: "Running" }) });
    const stop = running.getByRole("button", { name: "Stop its program" });
    await expect(stop).toHaveCSS("opacity", "1");
    await expect(page.getByRole("button", { name: "Stop its program" })).toHaveCount(1);
    // Another row shows its own while the pointer is on it, or the focus is in it.
    const ended = list(page).getByRole("listitem").filter({ has: page.getByRole("img", { name: "Ended" }) });
    const remove = ended.getByRole("button", { name: "Remove, with its container and its files" });
    await expect(remove).toHaveCSS("opacity", "0");
    await ended.hover();
    await expect(remove).toHaveCSS("opacity", "1");
    await page.mouse.move(800, 600);
    await expect(remove).toHaveCSS("opacity", "0");
    await ended.getByRole("link").focus();
    await expect(remove).toHaveCSS("opacity", "1");
    await stop.click();
    await expect(page.getByRole("status").filter({ hasText: "Stopped." })).toBeVisible();
    await expect(list(page).getByRole("heading", { name: "Ended 2" })).toBeVisible();
    expect((await terminals(request)).map((one) => one.state)).toEqual(["ended", "ended"]);
  });

  test("removes an ended one from its row, only behind a yes", async ({ page, request }) => {
    await switchOn(request);
    await open(page);
    await start(page);
    // While it runs, its row offers Stop and no Remove, and the bar over it offers neither.
    await expect(page.getByRole("button", { name: "Remove, with its container and its files" })).toHaveCount(0);
    await type(page, "exit 0");
    await expect(list(page).getByRole("heading", { name: "Ended 1" })).toBeVisible();

    // It's the selected one, so its row shows Remove.
    const row = list(page).getByRole("listitem");
    const remove = row.getByRole("button", { name: "Remove, with its container and its files" });
    await expect(remove).toHaveCSS("opacity", "1");
    await expect(page.getByRole("button", { name: "Remove, with its container and its files" })).toHaveCount(1);
    await remove.click();
    const sure = page.getByRole("dialog", { name: "Remove Shell?" });
    await expect(sure).toContainText("Its container goes from sluis-pretend, with every file in it.");
    await sure.getByRole("button", { name: "Keep it" }).click();
    await expect(sure).toBeHidden();
    expect(await terminals(request)).toHaveLength(1);

    await remove.click();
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
  });

  test.describe("on a Mac", () => {
    test.use({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15" });

    test("a key pressed with ⌘ is the app's, in the terminal as anywhere", async ({ page, request }) => {
      await switchOn(request);
      await open(page);
      await start(page);
      await screen(page).click();
      await page.keyboard.press("Meta+k");
      await expect(page.getByRole("dialog")).toBeVisible();
    });
  });

  test("the command menu has Terminals and New terminal while they're on", async ({ page, request }) => {
    await switchOn(request);
    await open(page, "/views/list");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("new terminal");
    await page.getByRole("option", { name: "New terminal", exact: true }).click();
    await expect(dialog(page)).toBeVisible();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/terminals/);
  });
});
