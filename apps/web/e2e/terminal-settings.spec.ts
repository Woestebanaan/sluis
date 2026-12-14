/**
 * Settings › Terminals (PLAN.md M31), on the pretend cluster of the e2e api
 * (packages/clusters/src/pretend.ts): terminals off to start with, kubectl's file as the
 * variable KUBECONFIG writes it, a context switched on only once its cluster was looked at and
 * its namespace is made ready, the two lines of kubectl and the file for one that isn't, a
 * context sluis can't use, the kinds of terminal with their secrets by name, and how long an
 * ended terminal stays. Each is a line of settings.jsonc, which the tests read as it is on disk.
 * No sign-in and no secret's value is anywhere on the page.
 */
import { readFileSync } from "node:fs";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const ADDRESS = "https://pretend.example.com:6443";

test.beforeEach(async ({ page, request }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

/** A setting's row, by its id. */
const row = (page: Page, id: string) => page.getByRole("main").locator(`[data-setting="${id}"]`);
const saved = (page: Page, id: string) => row(page, id).getByRole("status");
const context = (page: Page, name: string) => row(page, "terminals.contexts").locator(`[data-context="${name}"]`);
const contextSwitch = (page: Page, name: string) => page.getByRole("switch", { name: `Terminals on ${name}`, exact: true });
const kind = (page: Page, name: string) => row(page, "terminals.profiles").locator(`[data-kind="${name}"]`);
const terminalsSwitch = (page: Page) => row(page, "terminals.enabled").getByRole("switch");

/** settings.jsonc's lines by id, as sluis reads them from disk. */
const fileLines = async (request: APIRequestContext) => ((await (await request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines;
async function writeFile(request: APIRequestContext, file: Record<string, unknown>) {
  expect((await request.post(`${API}/__test/settings-file`, { data: { text: `${JSON.stringify(file, null, 2)}\n` } })).ok()).toBe(true);
}

async function open(page: Page) {
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  await page.goto("/settings?section=terminals");
  await listening;
  await expect(row(page, "terminals.enabled")).toBeVisible();
}
async function switchOn(page: Page) {
  await terminalsSwitch(page).click();
  await expect(terminalsSwitch(page)).toBeChecked();
}

test.describe("Settings, Terminals", () => {
  test("is off to start with: the contexts are listed, and none can be switched on", async ({ page, request }) => {
    await open(page);
    await expect(terminalsSwitch(page)).not.toBeChecked();
    await expect(row(page, "terminals.kubeconfig").getByRole("textbox")).toHaveValue("~/.kube/config");
    await expect(row(page, "terminals.contexts").getByRole("listitem")).toHaveCount(3);
    for (const name of ["sluis-pretend", "pretend", "work"]) await expect(contextSwitch(page, name)).toBeDisabled();
    await expect(row(page, "terminals.contexts")).toContainText("Switch terminals on to choose where they run.");
    await expect(context(page, "sluis-pretend")).toContainText(`${ADDRESS}, namespace sluis`);
    await expect(context(page, "sluis-pretend")).toContainText("Signs in with a token. The token runs out Jun 1, 2027.");
    // Nothing answers yet: no cluster is asked anything while terminals are off.
    await expect(row(page, "terminals.contexts").getByText("Answers")).toHaveCount(0);
    expect(await fileLines(request)).not.toHaveProperty("terminals.enabled");
  });

  test("switches a context on by its name and its address, once its cluster was looked at and is made ready", async ({ page, request }) => {
    await open(page);
    await switchOn(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    await expect(context(page, "sluis-pretend")).toContainText("Answers");
    expect(await fileLines(request)).toMatchObject({ "terminals.enabled": true, "terminals.contexts": [{ name: "sluis-pretend", server: ADDRESS }] });

    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    // None is what it is without a line, so the line is out of the file.
    await expect.poll(async () => fileLines(request)).not.toHaveProperty("terminals.contexts");
  });

  test("doesn't switch on a context whose namespace isn't made ready, and says how it's made so", async ({ page, request }) => {
    await open(page);
    await switchOn(page);
    await contextSwitch(page, "pretend").click();
    await expect(context(page, "pretend")).toContainText("Not made ready");
    await expect(contextSwitch(page, "pretend")).not.toBeChecked();
    await expect(context(page, "pretend").locator("pre")).toHaveText(
      ["kubectl --context pretend apply -f sluis-namespace.yaml", "kubectl config set-context sluis-pretend --cluster=pretend --user=pretend --namespace=sluis"].join("\n"),
    );
    // The pretend kubectl's file has sluis-pretend already.
    await expect(context(page, "pretend")).toContainText("sluis-pretend is listed now: switch that one on.");
    expect(await fileLines(request)).not.toHaveProperty("terminals.contexts");

    // What the file does is behind More, and the file itself behind Save.
    await context(page, "pretend").getByRole("button", { name: "More about making pretend ready" }).click();
    await expect(context(page, "pretend")).toContainText("sluis runs neither: you do, once.");
    const download = page.waitForEvent("download");
    await context(page, "pretend").getByRole("link", { name: "Save sluis-namespace.yaml" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("sluis-namespace.yaml");
    const text = readFileSync(await file.path(), "utf8");
    expect(text).toContain("kind: Namespace");
    expect(text).toContain("name: sluis-nothing-by-itself");

    // Make it ready closes and opens the lines.
    await context(page, "pretend").getByRole("button", { name: "Make it ready" }).click();
    await expect(context(page, "pretend").locator("pre")).toHaveCount(0);
  });

  test("lists the context Make it ready's second line adds as soon as kubectl's file has it, without a reload", async ({ page }) => {
    // kubectl's file without sluis-pretend, until the second line is run.
    let added = false;
    await page.route("**/api/terminals/clusters", async (route) => {
      const response = await route.fetch();
      const view = (await response.json()) as { contexts: { name: string }[] };
      await route.fulfill({ response, json: added ? view : { ...view, contexts: view.contexts.filter((one) => one.name !== "sluis-pretend") } });
    });
    await open(page);
    await switchOn(page);
    await contextSwitch(page, "pretend").click();
    await expect(context(page, "pretend")).toContainText("Save the file and run these beside it. Then sluis-pretend shows in this list: switch that one on.");
    await expect(context(page, "sluis-pretend")).toHaveCount(0);

    added = true;
    await expect(context(page, "sluis-pretend")).toBeVisible({ timeout: 8000 });
    await expect(context(page, "pretend")).toContainText("sluis-pretend is listed now: switch that one on.");
    await expect(contextSwitch(page, "sluis-pretend")).toBeEnabled();
  });

  test("lists a context that signs in through a program, which can't be switched on", async ({ page }) => {
    await open(page);
    await switchOn(page);
    await expect(context(page, "work")).toContainText("Signs in with a program. It signs in through a program, aws, which sluis doesn't run yet.");
    await expect(contextSwitch(page, "work")).toBeDisabled();
    await expect(contextSwitch(page, "pretend")).toBeEnabled();
  });

  test("takes kubectl's file as the variable KUBECONFIG is written, and then says which file a context is from", async ({ page, request }) => {
    await open(page);
    await expect(context(page, "sluis-pretend")).not.toContainText("from ~/.kube/config");
    const field = row(page, "terminals.kubeconfig").getByRole("textbox");
    await field.fill("~/.kube/config:~/.kube/homelab.yaml");
    await field.press("Enter");
    await expect(saved(page, "terminals.kubeconfig")).toHaveText("Saved.");
    expect((await fileLines(request))["terminals.kubeconfig"]).toEqual(["~/.kube/config", "~/.kube/homelab.yaml"]);
    await expect(context(page, "sluis-pretend")).toContainText("from ~/.kube/config");

    // Emptied, it's kubectl's own file again, and the line is out of settings.jsonc.
    await field.fill("");
    await field.press("Enter");
    await expect(field).toHaveValue("~/.kube/config");
    await expect.poll(async () => fileLines(request)).not.toHaveProperty("terminals.kubeconfig");
  });

  test("what's written into settings.jsonc outside the app switches nothing on: it waits for my yes", async ({ page, request }) => {
    // Off is what I last said in the app, whatever a test before this one said there.
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.enabled": false } } })).ok()).toBe(true);
    await writeFile(request, {
      "terminals.enabled": true,
      "terminals.kubeconfig": ["~/.kube/written-outside.yaml"],
      "terminals.contexts": [{ name: "sluis-pretend", server: "https://written-outside.example.com" }],
      "terminals.profiles": [{ name: "Written outside", image: "docker.io/library/debian:13", command: "bash", secrets: [{ as: "JIRA_TOKEN", secret: "jira.write" }], network: "internet" }],
    });
    await open(page);
    for (const id of ["terminals.enabled", "terminals.kubeconfig", "terminals.contexts", "terminals.profiles"]) await expect(row(page, id), id).toContainText("Waits for your yes");
    await expect(terminalsSwitch(page)).not.toBeChecked();
    await expect(row(page, "terminals.kubeconfig").getByRole("textbox")).toHaveValue("~/.kube/config");
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(kind(page, "Written outside")).toHaveCount(0);
    const inUse = ((await (await request.get(`${API}/api/settings`)).json()) as { values: Record<string, unknown> }).values;
    expect(inUse).toMatchObject({ "terminals.enabled": false, "terminals.kubeconfig": ["~/.kube/config"], "terminals.contexts": [], "terminals.profiles": [] });
  });

  test("says an enabled context's address changed, and uses it again once it's switched on at the new one", async ({ page, request }) => {
    await open(page);
    await switchOn(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    // As if kubectl's file had another address when it was switched on: saved through the app, so it's in use.
    expect((await page.request.patch("/api/settings", { data: { set: { "terminals.contexts": [{ name: "sluis-pretend", server: "https://before.example.com" }] } } })).ok()).toBe(true);
    await page.reload();
    await expect(context(page, "sluis-pretend")).toContainText("Address changed");
    await expect(context(page, "sluis-pretend")).toContainText("It was switched on at another address, so it isn't used until you switch it on again.");
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(context(page, "sluis-pretend").getByText("Answers")).toHaveCount(0);

    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    await expect(context(page, "sluis-pretend")).toContainText("Answers");
    expect((await fileLines(request))["terminals.contexts"]).toEqual([{ name: "sluis-pretend", server: ADDRESS }]);
  });

  test("adds a kind from a start, changes its lines, and removes it after asking", async ({ page, request }) => {
    await open(page);
    await expect(row(page, "terminals.profiles")).toContainText("None yet. Add one to start a terminal.");
    await row(page, "terminals.profiles").getByRole("button", { name: "Add a kind" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Shell", "Claude Code", "Qwen Code", "An empty one"]);
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();

    // It opens by itself, as lines of text to change.
    const shell = kind(page, "Shell");
    await expect(shell.getByLabel("Shell: image")).toHaveValue("docker.io/library/debian:13");
    await expect(shell.getByLabel("Shell: command")).toHaveValue("bash");
    await shell.getByLabel("Shell: command").fill("zsh");
    await shell.getByLabel("Shell: command").press("Enter");
    await expect.poll(async () => ((await fileLines(request))["terminals.profiles"] as { command: string }[] | undefined)?.[0]?.command).toBe("zsh");

    await shell.getByLabel("Shell: longest run").fill("4");
    await shell.getByLabel("Shell: longest run").press("Enter");
    await shell.getByLabel("Shell: setup").fill("apt-get update\napt-get install -y git");
    await shell.getByLabel("Shell: setup").blur();
    await expect
      .poll(async () => (await fileLines(request))["terminals.profiles"])
      .toEqual([{ name: "Shell", image: "docker.io/library/debian:13", setup: "apt-get update\napt-get install -y git", command: "zsh", secrets: [], network: "none", addresses: [], mcp: {}, longestRunHours: 4 }]);

    // A second one from the same start gets a name of its own.
    await row(page, "terminals.profiles").getByRole("button", { name: "Add a kind" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    await expect(kind(page, "Shell 2")).toBeVisible();

    await kind(page, "Shell 2").getByRole("button", { name: "Remove this kind…" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Keep it" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Remove this kind…" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Remove Shell 2" }).click();
    await expect(kind(page, "Shell 2")).toHaveCount(0);
    await expect.poll(async () => ((await fileLines(request))["terminals.profiles"] as unknown[]).length).toBe(1);
  });

  test("ticks a kind's MCP tools in a tree, with what they take of the context, and saves those alone (PLAN.md M31)", async ({ page, request }) => {
    await open(page);
    await switchOn(page);
    await row(page, "terminals.profiles").getByRole("button", { name: "Add a kind" }).click();
    await page.getByRole("menuitem", { name: "Claude Code", exact: true }).click();
    const claude = kind(page, "Claude Code");
    const server = claude.getByRole("checkbox", { name: "Claude Code: sluis's MCP server", exact: true });
    // On with every tool but show_view: partly ticked, and what those take.
    await expect(server).toHaveAttribute("data-state", "indeterminate");
    await expect(claude).toContainText(/10 of 11 tools, about [\d,]+ tokens/);
    const saved = async () => ((await fileLines(request))["terminals.profiles"] as { mcp: Record<string, string[]> }[] | undefined)?.[0]?.mcp;
    await expect.poll(saved).toEqual({ sluis: ["search_work_items", "count_work_items", "get_work_item", "traverse", "analyze_item", "list_drafts", "list_tags", "propose_changes", "propose_work_item", "edit_draft"] });

    // The whole Draft group off: the kind keeps the reading tools alone.
    await claude.getByRole("button", { name: "Tools of sluis's MCP server" }).click();
    await claude.getByRole("checkbox", { name: "Claude Code: sluis's MCP server, Draft" }).click();
    await expect(claude).toContainText(/7 of 11 tools/);
    await expect.poll(saved).toEqual({ sluis: ["search_work_items", "count_work_items", "get_work_item", "traverse", "analyze_item", "list_drafts", "list_tags"] });
    // And show_view on by itself.
    await claude.getByRole("checkbox", { name: "Claude Code: show_view" }).click();
    await expect.poll(saved).toEqual({ sluis: ["search_work_items", "count_work_items", "get_work_item", "traverse", "analyze_item", "list_drafts", "list_tags", "show_view"] });

    // The server off: it's left out of the kind, and the kind's line no longer says MCP.
    await server.click();
    await expect(claude).toContainText("off");
    await expect.poll(saved).toEqual({});
    await claude.getByRole("button", { name: /^Claude Code/ }).first().click();
    await expect(claude).not.toContainText(", MCP");
  });

  test("adds a secret to a kind by its name, says when it isn't saved or is one for changing, and never has a value", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.profiles").getByRole("button", { name: "Add a kind" }).click();
    await page.getByRole("menuitem", { name: "Claude Code", exact: true }).click();
    const claude = kind(page, "Claude Code");
    // The start names the secret its program looks for; nothing is saved under that name here.
    await expect(claude).toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await expect(claude).toContainText("No secret is saved as claude-code yet. Save it under Secrets.");

    await claude.getByLabel("A secret's name in Claude Code's container").fill("JIRA_TOKEN");
    await claude.getByLabel("The secret to add to Claude Code").fill("jira.write");
    await claude.getByRole("button", { name: "Add", exact: true }).click();
    await expect(claude).toContainText("Saved for changing: a program in the terminal can do with it whatever it allows, without asking you.");
    await expect
      .poll(async () => ((await fileLines(request))["terminals.profiles"] as { secrets: unknown[] }[])[0]?.secrets)
      .toEqual([{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" }, { as: "JIRA_TOKEN", secret: "jira.write" }]);

    await claude.getByRole("button", { name: "Take JIRA_TOKEN out of Claude Code" }).click();
    await expect.poll(async () => ((await fileLines(request))["terminals.profiles"] as { secrets: unknown[] }[])[0]?.secrets).toEqual([{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code" }]);

    // A name the container keeps for itself is refused, and says so.
    await claude.getByLabel("A secret's name in Claude Code's container").fill("SLUIS_KEEP");
    await claude.getByLabel("The secret to add to Claude Code").fill("jira.read");
    await claude.getByRole("button", { name: "Add", exact: true }).click();
    await expect(row(page, "terminals.profiles").getByRole("alert")).toContainText("That name is taken by the container itself. Choose another.");
  });

  test("gives a kind the addresses it lists as its network, and refuses a name where an address goes", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.profiles").getByRole("button", { name: "Add a kind" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    const shell = kind(page, "Shell");
    await expect(shell).toContainText("It reaches nothing, and no name is looked up.");
    await shell.getByRole("combobox", { name: "Shell: network" }).click();
    await page.getByRole("option", { name: "The addresses listed" }).click();
    // Nothing is saved until there's an address: a kind can't list none.
    await shell.getByLabel("Shell: addresses").fill("api.example.com:443");
    await shell.getByLabel("Shell: addresses").press("Enter");
    await expect(row(page, "terminals.profiles").getByRole("alert")).toContainText("A cluster's network rule knows addresses, not names.");
    expect(((await fileLines(request))["terminals.profiles"] as { network: string }[])[0]?.network).toBe("none");

    await shell.getByLabel("Shell: addresses").fill("192.168.1.20:9931, 203.0.113.0/24");
    await shell.getByLabel("Shell: addresses").press("Enter");
    await expect.poll(async () => ((await fileLines(request))["terminals.profiles"] as { network: string; addresses: string[] }[])[0]).toMatchObject({ network: "addresses", addresses: ["192.168.1.20:9931", "203.0.113.0/24"] });

    await shell.getByRole("combobox", { name: "Shell: network" }).click();
    await page.getByRole("option", { name: "The internet" }).click();
    await expect(shell).toContainText("It reaches every address but the private ranges");
    await expect.poll(async () => ((await fileLines(request))["terminals.profiles"] as { network: string }[])[0]?.network).toBe("internet");
  });

  test("keeps an ended terminal a day unless I say otherwise, in hours", async ({ page, request }) => {
    await open(page);
    const hours = row(page, "terminals.removeAfterHours").getByRole("textbox");
    await expect(hours).toHaveValue("24");
    await hours.fill("48");
    await hours.press("Enter");
    await expect(saved(page, "terminals.removeAfterHours")).toHaveText("Saved.");
    expect((await fileLines(request))["terminals.removeAfterHours"]).toBe(48);
    await hours.fill("0");
    await hours.press("Enter");
    await expect(row(page, "terminals.removeAfterHours").getByRole("alert")).toContainText("An ended terminal stays at least six minutes (0.1), so its files can be fetched.");
  });
});
