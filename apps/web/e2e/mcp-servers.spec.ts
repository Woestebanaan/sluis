/**
 * MCP servers, under AI on the Settings page (PLAN.md M32): Add from a pasted config, with every value of its env kept
 * as a secret, a look that starts the server and lists its tools, switching tools on for the
 * agents with what they take of each question, Try it, a start that failed and why, changing a
 * server's line and removing it. The e2e api starts the servers for real (apps/api/src/e2e-server.ts), and
 * the only one these tests add is packages/mcp-servers' scripted server: never a real one.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../packages/mcp-servers/test/scripted-server.mjs");
/** Made up: opens nothing, and never shows on the page or in the file. */
const KEY = "made-up-scripted-key";
const CONFIG = JSON.stringify({ mcpServers: { scripted: { command: process.execPath, args: [SCRIPT], env: { SCRIPT_KEY: KEY } } } }, null, 2);

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

const section = (page: Page) => page.getByRole("main").locator('[data-setting="ai.mcp.servers"]');
const server = (page: Page, name: string) => section(page).getByRole("rowgroup", { name, exact: true });
const dialog = (page: Page) => page.getByRole("dialog");
const fileText = async (page: Page) => ((await (await page.request.get(`${API}/__test/settings-file`)).json()) as { text: string }).text;

async function addScripted(page: Page, config = CONFIG) {
  await page.goto("/settings?section=ai&part=mcp");
  await section(page).getByRole("button", { name: "Add servers" }).first().click();
  await dialog(page).getByRole("textbox", { name: "The config" }).fill(config);
}

/** The tools the agent's MCP endpoint lists, as another MCP client reaches it through the page's own address. */
async function endpointTools(page: Page): Promise<string[]> {
  const response = await page.request.post("/agent/mcp", {
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} },
  });
  // With none on, the server has no tools to list, and says so as an error.
  const body = (await response.json()) as { result?: { tools: { name: string }[] }; error?: unknown };
  return (body.result?.tools ?? []).map((tool) => tool.name).sort();
}

test.describe("Settings, MCP servers", () => {
  test("has sluis's own server first, built in: every tool on until I switch one off, which the file keeps and its endpoint follows", async ({ page }) => {
    await page.goto("/settings?section=ai&part=mcp");
    const sluis = server(page, "sluis");
    await expect(sluis).toContainText("Built in");
    await expect(sluis).toContainText(/11 of 11 tools, about [\d,]+ tokens/);
    await expect(sluis).toContainText("/agent/mcp");
    // Not changed or removed: a lock where a server I added has its buttons.
    await expect(sluis.getByRole("img", { name: "Part of sluis: it can't be changed or removed" })).toBeVisible();
    await expect(sluis.getByRole("button", { name: /Change|Remove|Look|Try/ })).toHaveCount(0);
    const row = page.getByRole("main").locator('[data-setting="ai.mcp.sluisToolsOff"]');
    await expect(row).toContainText("Every tool is on: all 11");
    expect(await endpointTools(page)).toHaveLength(11);

    // The Draft group off, and show_view by itself.
    await sluis.getByRole("button", { name: "Tools of sluis" }).click();
    const tools = sluis.getByRole("group", { name: "Tools of sluis" });
    await tools.getByRole("checkbox", { name: "sluis, Draft" }).click();
    await expect(sluis).toContainText(/8 of 11 tools/);
    await tools.getByRole("checkbox", { name: "show_view" }).click();
    await expect(sluis).toContainText(/7 of 11 tools/);
    await expect(sluis.getByRole("checkbox", { name: "All tools of sluis" })).toHaveAttribute("data-state", "indeterminate");
    await expect(tools.getByRole("group", { name: "Draft" })).toContainText("0 of 3");
    await expect(row).toContainText("7 of 11 tools are on. Off: propose_changes, propose_work_item, edit_draft, show_view");
    expect(await fileText(page)).toMatch(/"ai\.mcp\.sluisToolsOff": \[\s*"propose_changes",\s*"propose_work_item",\s*"edit_draft",\s*"show_view"\s*\]/);
    // Another MCP client gets the rest alone.
    expect(await endpointTools(page)).toEqual(["analyze_item", "count_work_items", "get_work_item", "list_drafts", "list_tags", "search_work_items", "traverse"]);

    // Every one on again: the line goes.
    await sluis.getByRole("checkbox", { name: "All tools of sluis" }).click();
    await expect(sluis).toContainText(/Off: none of 11 tools/);
    expect(await endpointTools(page)).toEqual([]);
    await sluis.getByRole("checkbox", { name: "All tools of sluis" }).click();
    await expect(sluis).toContainText(/11 of 11 tools/);
    await expect(row).toContainText("Every tool is on: all 11");
    expect(await fileText(page)).not.toContain("ai.mcp.sluisToolsOff");
    expect(await endpointTools(page)).toHaveLength(11);
  });

  test("adds a server from a pasted config, keeping its key as a secret, and never shows the key", async ({ page }) => {
    await page.goto("/settings?section=ai&part=mcp");
    await expect(page.getByRole("complementary", { name: "A tool that's on is the agents' to use" })).toBeVisible();
    await expect(section(page).getByText("No servers added yet.")).toBeVisible();
    await addScripted(page);
    const read = dialog(page).getByRole("listitem", { name: "scripted" });
    await expect(read).toContainText("sluis starts");
    await expect(read.getByRole("checkbox", { name: "Keep SCRIPT_KEY as a secret" })).toBeChecked();
    await expect(read.getByRole("textbox", { name: "The secret's name for SCRIPT_KEY" })).toHaveValue("scripted");
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await expect(dialog(page)).toBeHidden();

    await expect(server(page, "scripted")).toContainText("Not looked at yet");
    await expect(server(page, "scripted")).toContainText("SCRIPT_KEY=${secret:scripted}");
    expect(await fileText(page)).toContain("${secret:scripted}");
    expect(await fileText(page)).not.toContain(KEY);
    await expect(page.getByRole("main")).not.toContainText(KEY);
    // Secrets lists it, for reading, used by the servers.
    const secrets = (await (await page.request.get("/api/secrets")).json()) as { secrets: { name: string; use: string; usedBy: { id: string }[] }[] };
    expect(secrets.secrets.find((secret) => secret.name === "scripted")).toMatchObject({ use: "read", usedBy: [{ id: "ai.mcp.servers" }] });
  });

  test("looks at a server's tools, which starts it, and switches tools on for the agents with what they take", async ({ page }) => {
    await addScripted(page);
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await server(page, "scripted").getByRole("button", { name: "Look at scripted's tools" }).click();
    await expect(server(page, "scripted")).toContainText(/Running since/);
    const tools = server(page, "scripted").getByRole("group", { name: "Tools of scripted" });
    await expect(tools.getByRole("checkbox")).toHaveCount(5);
    await expect(tools).toContainText("says it only reads");
    await expect(server(page, "scripted")).toContainText("Off: none of 5 tools");

    // A click, not check(): the tick follows the api's answer, a moment later.
    await tools.getByRole("checkbox", { name: "echo", exact: true }).click();
    await expect(tools.getByRole("checkbox", { name: "echo", exact: true })).toBeChecked();
    await expect(server(page, "scripted")).toContainText(/1 of 5 tools, about \d+ tokens/);
    await expect(page.getByRole("main").locator('[data-setting="ai.mcp.tools"]')).toContainText(/On for the chat and the fields' agents: 1 tool, about \d+ tokens of every question/);
    // Against a sixteenth of the chat model's context, as its server says it: the fake model's 131,072.
    await expect(page.getByRole("main").locator('[data-setting="ai.mcp.tools"]')).toContainText("of 8,192, a sixteenth of the model's context of 131,072");
    expect(await fileText(page)).toMatch(/"ai\.mcp\.tools": \{\s*"scripted": \[\s*"echo"\s*\]/);

    // The server's own tick: some on, so all off.
    await server(page, "scripted").getByRole("checkbox", { name: "All tools of scripted" }).click();
    await expect(server(page, "scripted")).toContainText("Off: none of 5 tools");
    expect(await fileText(page)).not.toContain('"ai.mcp.tools"');
  });

  test("lets the chat call a tool that's on, with its step and what was sent, and lists the call", async ({ page }) => {
    await addScripted(page);
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await server(page, "scripted").getByRole("button", { name: "Look at scripted's tools" }).click();
    const tools = server(page, "scripted").getByRole("group", { name: "Tools of scripted" });
    await tools.getByRole("checkbox", { name: "echo", exact: true }).click();
    await expect(tools.getByRole("checkbox", { name: "echo", exact: true })).toBeChecked();

    const panel = page.getByRole("complementary", { name: "Agent" });
    const expand = panel.getByRole("button", { name: "Expand the agent" });
    const box = panel.getByRole("textbox", { name: "Message the agent" });
    await expect(expand.or(box)).toBeVisible();
    if (await expand.isVisible()) await expand.click();
    await box.fill("Echo hello from the page with scripted");
    await box.press("Enter");
    const steps = panel.getByRole("list", { name: "What the agent did" });
    await expect(steps).toContainText("Used scripted's echo");
    await expect(panel.locator("[data-role=assistant]").last()).toContainText("The server said: hello from the page");
    // What was sent, on a click; what came back is the model's to read.
    await expect(steps.getByText('"text": "hello from the page"')).toBeHidden();
    await steps.getByText("What was sent").click();
    await expect(steps.getByText('"text": "hello from the page"')).toBeVisible();

    // The call is kept, by the chat, with what was sent and not what came back.
    await page.reload();
    const calls = page.getByRole("main").getByRole("region", { name: "The calls the agents made" });
    await expect(calls).toContainText("echo");
    await expect(calls).toContainText("hello from the page");

    // Switched off, by the server's own tick, the next question has no such tool.
    await server(page, "scripted").getByRole("checkbox", { name: "All tools of scripted" }).click();
    await expect(server(page, "scripted")).toContainText("Off: none of 5 tools");
    if (await expand.isVisible()) await expand.click();
    await box.fill("Echo once more with scripted");
    await box.press("Enter");
    await expect(panel.locator("[data-role=assistant]").last()).toContainText("I have no tool scripted_echo");
  });

  test("tries a tool that's off with Try it: what came back, nothing switched on, and the call listed as mine", async ({ page }) => {
    await addScripted(page);
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    // Before a look there's nothing to try.
    await expect(server(page, "scripted").getByRole("button", { name: "Try one of scripted's tools" })).toBeDisabled();
    await server(page, "scripted").getByRole("button", { name: "Look at scripted's tools" }).click();
    await expect(server(page, "scripted")).toContainText(/Running since/);
    await server(page, "scripted").getByRole("button", { name: "Try one of scripted's tools" }).click();
    await expect(dialog(page)).toContainText("Try one of scripted's tools");
    // The first tool, with what it takes listed and an input to start from.
    await expect(dialog(page).getByRole("combobox", { name: "Tool" })).toContainText("echo (off)");
    await expect(dialog(page).getByRole("list", { name: "What it takes" })).toContainText("text string");
    await expect(dialog(page).getByRole("textbox", { name: "What it gets" })).toHaveValue("{}");
    await dialog(page).getByRole("textbox", { name: "What it gets" }).fill("{ not json");
    await expect(dialog(page).getByRole("alert")).toContainText("That isn't valid JSON.");
    await expect(dialog(page).getByRole("button", { name: "Call it" })).toBeDisabled();
    await dialog(page).getByRole("textbox", { name: "What it gets" }).fill('{ "text": "hello from Try it" }');
    await dialog(page).getByRole("button", { name: "Call it" }).click();
    const came = dialog(page).getByRole("region", { name: "What came back" });
    await expect(came).toContainText("It answered");
    await expect(came).toContainText("17 characters");
    await expect(came.locator("pre")).toHaveText("hello from Try it");
    await dialog(page).getByRole("button", { name: "Close" }).first().click();
    // Nothing was switched on by it, and the call is listed as mine.
    await expect(server(page, "scripted")).toContainText("Off: none of 5 tools");
    const calls = page.getByRole("region", { name: "The calls the agents made" });
    await expect(calls).toContainText("You, with Try it");
    await expect(calls).toContainText('{"text":"hello from Try it"}');
    expect(await fileText(page)).not.toContain('"ai.mcp.tools"');
  });

  test("keeps its buttons inside the dialog with a Windows folder, which has nowhere to break", async ({ page }) => {
    const folder = String.raw`C:\Users\Sanne.Vandenberg\AppData\Roaming\cloud.smeding.sluis\data-mcp-servers\scripted`;
    await page.route("**/api/mcp-servers", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const view = (await response.json()) as { servers: { folder?: string }[] };
      await route.fulfill({ response, json: { ...view, servers: view.servers.map((one) => ({ ...one, ...(one.folder ? { folder } : {}) })) } });
    });
    await addScripted(page, JSON.stringify({ mcpServers: { scripted: { command: process.execPath, args: [SCRIPT] } } }));
    await dialog(page).getByRole("button", { name: /^Add/ }).click();
    await expect(dialog(page)).toBeHidden();
    await page.reload();
    for (const [opens, button] of [["Empty scripted's folder", "Empty it"], ["Remove scripted", "Remove"]] as const) {
      await server(page, "scripted").getByRole("button", { name: opens }).click();
      await expect(dialog(page)).toContainText(folder);
      const [box, inner] = [await dialog(page).boundingBox(), await dialog(page).getByRole("button", { name: button, exact: true }).boundingBox()];
      expect(inner!.x + inner!.width).toBeLessThan(box!.x + box!.width);
      expect(await dialog(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      await dialog(page).getByRole("button", { name: "Keep it" }).click();
      await expect(dialog(page)).toBeHidden();
    }
    await page.unrouteAll({ behavior: "wait" });
  });

  test("empties the folder of a server that has a command, saying what goes, and stops it", async ({ page }) => {
    await addScripted(page, JSON.stringify({ mcpServers: { scripted: { command: process.execPath, args: [SCRIPT] }, remote: { url: "http://127.0.0.1:9/mcp" } } }));
    await dialog(page).getByRole("button", { name: "Add 2 servers" }).click();
    await expect(dialog(page)).toBeHidden();
    // One at an address runs where I started it: sluis keeps no folder for it.
    await expect(server(page, "remote").getByRole("button", { name: "Empty remote's folder" })).toHaveCount(0);
    await server(page, "scripted").getByRole("button", { name: "Look at scripted's tools" }).click();
    await expect(server(page, "scripted")).toContainText(/Running since/);

    await server(page, "scripted").getByRole("button", { name: "Empty scripted's folder" }).click();
    await expect(dialog(page)).toContainText(/sluis stops it and empties .*-mcp-servers[\\/]scripted: what it kept there goes, such as a browser's profile with your sign-ins/);
    await dialog(page).getByRole("button", { name: "Empty it" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(server(page, "scripted")).toContainText("Not running");

    // Remove says it empties it too.
    await server(page, "scripted").getByRole("button", { name: "Remove scripted" }).click();
    await expect(dialog(page)).toContainText(/sluis stops it and empties its folder, .*-mcp-servers[\\/]scripted: what it kept there goes/);
    await dialog(page).getByRole("button", { name: "Keep it" }).click();
  });

  test("says why a server couldn't start, with what it wrote", async ({ page }) => {
    await addScripted(page, JSON.stringify({ mcpServers: { broken: { command: process.execPath, args: [SCRIPT], env: { SCRIPT_FAIL_START: "on purpose" } } } }));
    await dialog(page).getByRole("listitem", { name: "broken" }).getByRole("checkbox", { name: "Keep SCRIPT_FAIL_START as a secret" }).uncheck();
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await server(page, "broken").getByRole("button", { name: "Look at broken's tools" }).click();
    await expect(server(page, "broken").getByRole("alert")).toContainText("broken couldn't start");
    await expect(server(page, "broken")).toContainText("Couldn't start");
    await server(page, "broken").getByText("What it wrote").click();
    await expect(server(page, "broken")).toContainText("can't start: on purpose");
  });

  test("refuses a key written out, and a name that's taken", async ({ page }) => {
    await addScripted(page, JSON.stringify({ mcpServers: { keyed: { command: "keyed", env: { API_KEY: KEY } } } }));
    await dialog(page).getByRole("checkbox", { name: "Keep API_KEY as a secret" }).uncheck();
    await expect(dialog(page)).toContainText("API_KEY looks like it holds a key");
    await expect(dialog(page).getByRole("button", { name: "Add the server" })).toBeDisabled();
    await dialog(page).getByRole("checkbox", { name: "Keep API_KEY as a secret" }).check();
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await expect(server(page, "keyed")).toBeVisible();
    await section(page).getByRole("button", { name: "Add servers" }).click();
    await dialog(page).getByRole("textbox", { name: "The config" }).fill(JSON.stringify({ mcpServers: { Keyed: { command: "other" } } }));
    await expect(dialog(page)).toContainText("There's a server called Keyed already.");
  });

  test("changes a server's line, and removes it", async ({ page }) => {
    await addScripted(page);
    await dialog(page).getByRole("button", { name: "Add the server" }).click();
    await server(page, "scripted").getByRole("button", { name: "Change scripted" }).click();
    const config = dialog(page).getByRole("textbox", { name: "The config" });
    await expect(config).toHaveValue(/\$\{secret:scripted\}/);
    await config.fill(JSON.stringify({ mcpServers: { scripted: { command: process.execPath, args: [SCRIPT, "--headless"], env: { SCRIPT_KEY: "${secret:scripted}" } } } }));
    await dialog(page).getByRole("button", { name: "Save" }).click();
    await expect(server(page, "scripted")).toContainText("--headless");

    await server(page, "scripted").getByRole("button", { name: "Remove scripted" }).click();
    await expect(dialog(page)).toContainText("Its secrets stay under Secrets: scripted.");
    await dialog(page).getByRole("button", { name: "Remove" }).click();
    await expect(section(page).getByText("No servers added yet.")).toBeVisible();
    expect(await fileText(page)).not.toContain("ai.mcp.servers");
  });
});
