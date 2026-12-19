/**
 * Settings › Terminals (PLAN.md M31), on the pretend cluster of the e2e api
 * (packages/clusters/src/pretend.ts): terminals off to start with, kubectl's file as the
 * variable KUBECONFIG writes it, a context switched on only once its cluster was looked at and
 * its namespace is made ready, the kubectl to copy for one that isn't (the YAML inside it), a
 * context sluis can't use, the Mac's Local Network link under one that doesn't answer, the kinds of terminal with their secrets by name, and how long an
 * ended terminal stays. Each is a line of settings.jsonc, which the tests read as it is on disk.
 * No sign-in and no secret's value is anywhere on the page.
 */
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
const context = (page: Page, name: string) => row(page, "terminals.clusters.contexts").locator(`[data-context="${name}"]`);
const contextSwitch = (page: Page, name: string) => page.getByRole("switch", { name: `Terminals on ${name}`, exact: true });
const kind = (page: Page, name: string) => row(page, "terminals.pods").locator(`[data-kind="${name}"]`);
const clusters = (page: Page) => page.getByRole("region", { name: "Clusters", exact: true });
/** The menu's Terminals, there only while terminals are on. */
const menuButton = (page: Page) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: /^Terminals/ });

/** settings.jsonc's lines by id, as sluis reads them from disk. */
const fileLines = async (request: APIRequestContext) => ((await (await request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines;
async function writeFile(request: APIRequestContext, file: Record<string, unknown>) {
  expect((await request.post(`${API}/__test/settings-file`, { data: { text: `${JSON.stringify(file, null, 2)}\n` } })).ok()).toBe(true);
}

async function open(page: Page) {
  const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
  await page.goto("/settings?section=terminals");
  await listening;
  await expect(row(page, "terminals.clusters.contexts")).toBeVisible();
}

test.describe("Settings, Terminals", () => {
  test("is off to start with, with no switch of its own: the contexts are listed, and each can be switched on but one sluis can't use", async ({ page, request }) => {
    await open(page);
    await expect(clusters(page)).toContainText("Terminals are off");
    await expect(clusters(page)).toContainText("Terminals are on once a cluster is switched on here");
    await expect(menuButton(page)).toHaveCount(0);
    await expect(row(page, "terminals.clusters.kubeconfig").getByRole("textbox")).toHaveValue("~/.kube/config");
    await expect(row(page, "terminals.clusters.contexts").getByRole("listitem")).toHaveCount(3);
    for (const name of ["sluis-pretend", "pretend"]) await expect(contextSwitch(page, name)).toBeEnabled();
    await expect(contextSwitch(page, "work")).toBeDisabled();
    await expect(context(page, "sluis-pretend")).toContainText(`${ADDRESS}, namespace sluis`);
    await expect(context(page, "sluis-pretend")).toContainText("Signs in with a token. The token runs out Jun 1, 2027.");
    // Nothing answers yet: no cluster is asked anything before I switch it on.
    await expect(row(page, "terminals.clusters.contexts").getByText("Answers")).toHaveCount(0);
    expect(await fileLines(request)).not.toHaveProperty("terminals.clusters.contexts");
  });

  test("switches a context on by its name and its address, once its cluster was looked at and is made ready: terminals are on with it, and off with the last", async ({ page, request }) => {
    await open(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    await expect(context(page, "sluis-pretend")).toContainText("Answers");
    expect(await fileLines(request)).toMatchObject({ "terminals.clusters.contexts": [{ name: "sluis-pretend", server: ADDRESS }] });
    await expect(clusters(page)).toContainText("Terminals are on");
    await expect(menuButton(page)).toBeVisible();

    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(clusters(page)).toContainText("Terminals are off");
    await expect(menuButton(page)).toHaveCount(0);
    // None is what it is without a line, so the line is out of the file.
    await expect.poll(async () => fileLines(request)).not.toHaveProperty("terminals.clusters.contexts");
  });

  test("tests a cluster's network once it's switched on, and takes a list from a kind where no cluster I switched on holds it", async ({ page, request }) => {
    // The pretend cluster holds its terminals to their network; here a test found it doesn't, from the second look on.
    let held = true;
    await page.route("**/api/terminals/clusters", async (route) => {
      const response = await route.fetch();
      const view = (await response.json()) as { contexts: { network?: object }[] };
      await route.fulfill({ response, json: held ? view : { ...view, contexts: view.contexts.map((one) => (one.network ? { ...one, network: { ...one.network, held: false } } : one)) } });
    });
    await open(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    await expect(context(page, "sluis-pretend")).toContainText("It holds a terminal to its network. Test again");

    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    const shell = kind(page, "Shell");
    await expect(shell.getByLabel("Shell: network")).toHaveText("The addresses listed");
    await expect(shell.getByRole("button", { name: /^Shell/ }).first()).toContainText("no secret, no network");
    await expect(shell).not.toContainText("No cluster you switched on holds a terminal to its network");

    held = false;
    await context(page, "sluis-pretend").getByRole("button", { name: "Test the network of sluis-pretend again" }).click();
    await expect(context(page, "sluis-pretend")).toContainText("sluis-pretend doesn't hold a terminal to its network, so a list would let it reach anything. The cluster needs a network plugin that enforces NetworkPolicies.");
    await expect(shell).toContainText("No cluster you switched on holds a terminal to its network, so this would let it reach anything. Choose the internet.");
    // And only that: an empty list doesn't reach nothing there.
    await expect(shell).not.toContainText("Nothing is listed");
    await shell.getByLabel("Shell: network").click();
    await expect(page.getByRole("option")).toHaveText(["The addresses listed", "The internet"]);
    await expect(page.getByRole("option", { name: "The addresses listed" })).toBeDisabled();
    await page.getByRole("option", { name: "The internet" }).click();
    await expect(shell.getByLabel("Shell: network")).toHaveText("The internet");
    await expect(shell).not.toContainText("No cluster you switched on holds a terminal to its network");

    await page.unrouteAll({ behavior: "ignoreErrors" });
    // As I'd say it in the app: the reset's file is written outside it, and a cluster or a kind taken out there waits for a yes.
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.clusters.contexts": [], "terminals.pods": [] } } })).ok()).toBe(true);
  });

  test("doesn't switch on a context whose namespace isn't made ready, and says how it's made so", async ({ page, request }) => {
    await open(page);
    await contextSwitch(page, "pretend").click();
    await expect(context(page, "pretend")).toContainText("Not made ready");
    await expect(contextSwitch(page, "pretend")).not.toBeChecked();
    await expect(clusters(page)).toContainText("Terminals are off");
    // The kubectl to copy: the namespace's YAML inside the first command, no file to save. This
    // Chrome says it's on Windows, so the YAML is in PowerShell's here-string; a Mac's and Linux's
    // shell get a here-document (makeReadyCommands' test in packages/core).
    const commands = context(page, "pretend").getByLabel("The kubectl that makes pretend ready");
    await expect(commands).toContainText("@'# Makes a cluster ready for sluis's terminals.");
    await expect(commands).toContainText("name: sluis-nothing-by-itself");
    await expect(commands).toContainText("'@ | kubectl --context pretend apply -f -");
    await expect(commands).toContainText("kubectl config set-context sluis-pretend --cluster=pretend --user=pretend --namespace=sluis");
    await expect(context(page, "pretend").getByRole("link", { name: /^Save/ })).toHaveCount(0);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await commands.hover();
    await context(page, "pretend").getByRole("button", { name: "Copy" }).click();
    await expect(context(page, "pretend").getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.startsWith("@'\n# Makes a cluster ready for sluis's terminals.")).toBe(true);
    expect(copied).toContain("\nkind: Namespace\n");
    expect(copied.endsWith("\n'@ | kubectl --context pretend apply -f -\nkubectl config set-context sluis-pretend --cluster=pretend --user=pretend --namespace=sluis")).toBe(true);
    // The pretend kubectl's file has sluis-pretend already.
    await expect(context(page, "pretend")).toContainText("sluis-pretend is listed now: switch that one on.");
    expect(await fileLines(request)).not.toHaveProperty("terminals.clusters.contexts");

    // What it makes is behind More.
    await context(page, "pretend").getByRole("button", { name: "More about making pretend ready" }).click();
    await expect(context(page, "pretend")).toContainText("sluis runs none of it: you do, once.");

    // Make it ready closes and opens the commands.
    await context(page, "pretend").getByRole("button", { name: "Make it ready" }).click();
    await expect(commands).toHaveCount(0);
  });

  test("lists the context Make it ready's second command adds as soon as kubectl's file has it, without a reload", async ({ page }) => {
    // kubectl's file without sluis-pretend, until the second command is run.
    let added = false;
    await page.route("**/api/terminals/clusters", async (route) => {
      const response = await route.fetch();
      const view = (await response.json()) as { contexts: { name: string }[] };
      await route.fulfill({ response, json: added ? view : { ...view, contexts: view.contexts.filter((one) => one.name !== "sluis-pretend") } });
    });
    await open(page);
    await contextSwitch(page, "pretend").click();
    await expect(context(page, "pretend")).toContainText("Run these on this computer. Then sluis-pretend shows in this list: switch that one on.");
    await expect(context(page, "sluis-pretend")).toHaveCount(0);

    added = true;
    await expect(context(page, "sluis-pretend")).toBeVisible({ timeout: 8000 });
    await expect(context(page, "pretend")).toContainText("sluis-pretend is listed now: switch that one on.");
    await expect(contextSwitch(page, "sluis-pretend")).toBeEnabled();
  });

  test("links to the Mac's Local Network setting under a cluster on the local network that doesn't answer, in the Mac's app alone", async ({ page, request }) => {
    const silent = { state: "silent", said: "The cluster didn't answer. Check that it runs and that this machine reaches it." };
    let server = "https://192.168.64.2:8443";
    await page.route("**/api/terminals/clusters/look", (route) => route.fulfill({ json: silent }));
    await page.route("**/api/terminals/clusters", async (route) => {
      const response = await route.fetch();
      const view = (await response.json()) as { contexts: { name: string; server: string }[] };
      await route.fulfill({ response, json: { ...view, contexts: view.contexts.map((one) => (one.name === "sluis-pretend" ? { ...one, server } : one)) } });
    });
    const hint = context(page, "sluis-pretend").getByText("macOS may keep sluis off the local network.");
    const link = context(page, "sluis-pretend").getByRole("button", { name: "Open Local Network settings" });

    // In a browser: no shell, so no link.
    await open(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(context(page, "sluis-pretend")).toContainText("Doesn't answer");
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(hint).toHaveCount(0);
    expect(await fileLines(request)).not.toHaveProperty("terminals.clusters.contexts");

    // In the Mac's app, as the shell marks its window (title-bar.spec.ts: the root may not be there yet), with a stand-in for its invoke.
    await page.addInitScript(() => {
      const calls: string[] = [];
      Object.assign(window, { __calls: calls, __TAURI_INTERNALS__: { invoke: (command: string) => (calls.push(command), Promise.resolve(undefined)) } });
      const mark = () => {
        document.documentElement.dataset.titleBar = "mac";
      };
      if (document.documentElement) mark();
      else
        new MutationObserver((_, observer) => {
          if (!document.documentElement) return;
          observer.disconnect();
          mark();
        }).observe(document, { childList: true });
    });
    await page.reload();
    await contextSwitch(page, "sluis-pretend").click();
    await expect(context(page, "sluis-pretend")).toContainText("Doesn't answer");
    await link.click();
    expect(await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls)).toContain("open_local_network_settings");

    // Not for one on this machine, which macOS never keeps an app from.
    server = "https://127.0.0.1:52345";
    await page.reload();
    await contextSwitch(page, "sluis-pretend").click();
    await expect(context(page, "sluis-pretend")).toContainText("Doesn't answer");
    await expect(hint).toHaveCount(0);
  });

  test("lists a context that signs in through a program, which can't be switched on", async ({ page }) => {
    await open(page);
    await expect(context(page, "work")).toContainText("Signs in with a program. It signs in through a program, aws, which sluis doesn't run yet.");
    await expect(contextSwitch(page, "work")).toBeDisabled();
    await expect(contextSwitch(page, "pretend")).toBeEnabled();
  });

  test("takes kubectl's file as the variable KUBECONFIG is written, and then says which file a context is from", async ({ page, request }) => {
    await open(page);
    await expect(context(page, "sluis-pretend")).not.toContainText("from ~/.kube/config");
    const field = row(page, "terminals.clusters.kubeconfig").getByRole("textbox");
    await field.fill("~/.kube/config:~/.kube/homelab.yaml");
    await field.press("Enter");
    await expect(saved(page, "terminals.clusters.kubeconfig")).toHaveText("Saved.");
    expect((await fileLines(request))["terminals.clusters.kubeconfig"]).toEqual(["~/.kube/config", "~/.kube/homelab.yaml"]);
    await expect(context(page, "sluis-pretend")).toContainText("from ~/.kube/config");

    // Emptied, it's kubectl's own file again, and the line is out of settings.jsonc.
    await field.fill("");
    await field.press("Enter");
    await expect(field).toHaveValue("~/.kube/config");
    await expect.poll(async () => fileLines(request)).not.toHaveProperty("terminals.clusters.kubeconfig");
  });

  test("what's written into settings.jsonc outside the app switches nothing on: it waits for my yes", async ({ page, request }) => {
    // Off is what I last said in the app, whatever a test before this one said there.
    expect((await request.patch(`${API}/api/settings`, { data: { set: { "terminals.clusters.contexts": [] } } })).ok()).toBe(true);
    await writeFile(request, {
      "terminals.clusters.kubeconfig": ["~/.kube/written-outside.yaml"],
      "terminals.clusters.contexts": [{ name: "sluis-pretend", server: "https://written-outside.example.com" }],
      "terminals.pods": [{ name: "Written outside", image: "docker.io/library/debian:13", command: "bash", secrets: [{ as: "JIRA_TOKEN", secret: "jira.write" }], network: "internet" }],
    });
    await open(page);
    for (const id of ["terminals.clusters.kubeconfig", "terminals.clusters.contexts", "terminals.pods"]) await expect(row(page, id), id).toContainText("Waits for your yes");
    await expect(clusters(page)).toContainText("Terminals are off");
    await expect(row(page, "terminals.clusters.kubeconfig").getByRole("textbox")).toHaveValue("~/.kube/config");
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(kind(page, "Written outside")).toHaveCount(0);
    const inUse = ((await (await request.get(`${API}/api/settings`)).json()) as { values: Record<string, unknown> }).values;
    expect(inUse).toMatchObject({ "terminals.clusters.kubeconfig": ["~/.kube/config"], "terminals.clusters.contexts": [], "terminals.pods": [] });
  });

  test("says an enabled context's address changed, and uses it again once it's switched on at the new one", async ({ page, request }) => {
    await open(page);
    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    // As if kubectl's file had another address when it was switched on: saved through the app, so it's in use.
    expect((await page.request.patch("/api/settings", { data: { set: { "terminals.clusters.contexts": [{ name: "sluis-pretend", server: "https://before.example.com" }] } } })).ok()).toBe(true);
    await page.reload();
    await expect(context(page, "sluis-pretend")).toContainText("Address changed");
    await expect(context(page, "sluis-pretend")).toContainText("It was switched on at another address, so it isn't used until you switch it on again.");
    await expect(contextSwitch(page, "sluis-pretend")).not.toBeChecked();
    await expect(context(page, "sluis-pretend").getByText("Answers")).toHaveCount(0);

    await contextSwitch(page, "sluis-pretend").click();
    await expect(contextSwitch(page, "sluis-pretend")).toBeChecked();
    await expect(context(page, "sluis-pretend")).toContainText("Answers");
    expect((await fileLines(request))["terminals.clusters.contexts"]).toEqual([{ name: "sluis-pretend", server: ADDRESS }]);
  });

  test("adds a kind from a start, changes its lines, and removes it after asking", async ({ page, request }) => {
    await open(page);
    await expect(row(page, "terminals.pods")).toContainText("None yet. Add one to start a terminal.");
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Shell", "Claude Code", "Qwen Code", "An empty one"]);
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();

    // It opens by itself, as lines of text to change.
    const shell = kind(page, "Shell");
    await expect(shell.getByLabel("Shell: image")).toHaveValue("docker.io/library/debian:13");
    await expect(shell.getByLabel("Shell: command")).toHaveValue("bash");
    // An empty field says what counts then: no limit for two of them, and a number for its memory (2026-12-19).
    await expect(shell.getByLabel("Shell: memory", { exact: true })).toHaveAttribute("placeholder", "4");
    for (const none of ["longest run", "processors"]) await expect(shell.getByLabel(`Shell: ${none}`, { exact: true })).toHaveAttribute("placeholder", "No limit");
    await expect(shell).toContainText("A terminal that needs more is ended, and its files go with it.");
    // Nor does a slider stand anywhere else: at 4 GB, and at its end, which is no limit.
    const memory = shell.getByRole("slider", { name: "Shell: memory, slider" });
    const processors = shell.getByRole("slider", { name: "Shell: processors, slider" });
    await expect(memory).toHaveAttribute("aria-valuetext", "4 GB");
    await expect(processors).toHaveAttribute("aria-valuetext", "No limit");
    await shell.getByLabel("Shell: command").fill("zsh");
    await shell.getByLabel("Shell: command").press("Enter");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { command: string }[] | undefined)?.[0]?.command).toBe("zsh");

    await shell.getByLabel("Shell: longest run").fill("4");
    await shell.getByLabel("Shell: longest run").press("Enter");
    await shell.getByLabel("Shell: setup").fill("apt-get update\napt-get install -y git");
    await shell.getByLabel("Shell: setup").blur();
    await expect
      .poll(async () => (await fileLines(request))["terminals.pods"])
      .toEqual([{ name: "Shell", image: "docker.io/library/debian:13", setup: "apt-get update\napt-get install -y git", command: "zsh", secrets: [], network: "addresses", addresses: [], longestRunHours: 4 }]);

    // A second one from the same start gets a name of its own.
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    await expect(kind(page, "Shell 2")).toBeVisible();

    await kind(page, "Shell 2").getByRole("button", { name: "Remove this pod…" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Keep it" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Remove this pod…" }).click();
    await kind(page, "Shell 2").getByRole("button", { name: "Remove Shell 2" }).click();
    await expect(kind(page, "Shell 2")).toHaveCount(0);
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as unknown[]).length).toBe(1);
  });

  test("a pod's memory and processors are sliders that end where the cluster does, with a number that can be typed past it", async ({ page, request }) => {
    const pod = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "internet", addresses: [] };
    const set = { "terminals.clusters.contexts": [{ name: "sluis-pretend", server: ADDRESS }], "terminals.pods": [pod] };
    expect((await request.patch(`${API}/api/settings`, { data: { set } })).ok()).toBe(true);
    const limits = async () => {
      const { memoryGb, processors } = ((await fileLines(request))["terminals.pods"] as { memoryGb?: number; processors?: number }[])[0] ?? {};
      return [memoryGb, processors];
    };
    await open(page);
    const shell = kind(page, "Shell");
    await shell.getByRole("button", { name: /^Shell/ }).first().click();
    const memory = shell.getByRole("slider", { name: "Shell: memory, slider" });
    const processors = shell.getByRole("slider", { name: "Shell: processors, slider" });
    await expect(shell.getByRole("group", { name: "Memory", exact: true })).toContainText("sluis-pretend allows up to 24 GB.");
    await expect(shell.getByRole("group", { name: "Processors", exact: true })).toContainText("sluis-pretend allows up to 16.");
    await expect(memory).toHaveAttribute("aria-valuemax", "24");

    // Dragged to its end: the number goes along, and it's saved when I let go.
    await memory.scrollIntoViewIfNeeded();
    const thumb = (await memory.boundingBox())!;
    await page.mouse.move(thumb.x + thumb.width / 2, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(thumb.x + 60, thumb.y + thumb.height / 2, { steps: 4 });
    await expect(shell.getByLabel("Shell: memory", { exact: true })).not.toHaveValue("");
    expect(await limits()).toEqual([undefined, undefined]);
    await page.mouse.move(thumb.x + 600, thumb.y + thumb.height / 2, { steps: 4 });
    await expect(shell.getByLabel("Shell: memory", { exact: true })).toHaveValue("24");
    await page.mouse.up();
    await expect.poll(limits).toEqual([24, undefined]);

    // By the keys: one step back from no limit is all the cluster has, and the end again is no limit.
    await processors.press("ArrowLeft");
    await expect(processors).toHaveAttribute("aria-valuetext", "16");
    await expect.poll(limits).toEqual([24, 16]);
    await processors.press("End");
    await expect(processors).toHaveAttribute("aria-valuetext", "No limit");
    await expect.poll(limits).toEqual([24, undefined]);

    // Typed past the end: kept, since a quota can be raised, and said.
    await shell.getByLabel("Shell: memory", { exact: true }).fill("32");
    await shell.getByLabel("Shell: memory", { exact: true }).press("Enter");
    await expect.poll(limits).toEqual([32, undefined]);
    await expect(shell).toContainText("sluis-pretend allows a terminal 24 GB at most.");
    await expect(memory).toHaveAttribute("aria-valuetext", "32 GB");
    // Emptied, it's 4 GB again.
    await shell.getByLabel("Shell: memory", { exact: true }).fill("");
    await shell.getByLabel("Shell: memory", { exact: true }).press("Enter");
    await expect.poll(limits).toEqual([undefined, undefined]);
    await expect(memory).toHaveAttribute("aria-valuetext", "4 GB");
  });

  test("has no MCP servers on a kind: they're ticked at each start, in New terminal alone (PLAN.md M31)", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Claude Code", exact: true }).click();
    const claude = kind(page, "Claude Code");
    await expect(claude.getByLabel("Claude Code: command")).toHaveValue('claude --mcp-config /sluis/mcp.json -- "Read /sluis/task.md and start on it"');
    await expect(claude.getByRole("checkbox")).toHaveCount(0);
    await expect(claude).not.toContainText("MCP servers");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as Record<string, unknown>[] | undefined)?.[0]?.name).toBe("Claude Code");
    expect(((await fileLines(request))["terminals.pods"] as Record<string, unknown>[])[0]).not.toHaveProperty("mcp");
  });

  test("a kind's config files: the harness's own settings file with telemetry off, changed as text, held to strict JSON, and Add a file", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Qwen Code", exact: true }).click();
    const qwen = kind(page, "Qwen Code");
    const settings = qwen.getByLabel("Qwen Code: ~/.qwen/settings.json");
    await expect(settings).toHaveValue(/"usageStatisticsEnabled": false/);
    await expect(settings).toHaveValue(/"telemetry": \{\n\s+"enabled": false/);
    // The Qwen team's image, and a setup that asks the server for its model and copies nothing over the file.
    await expect(qwen.getByLabel("Qwen Code: image")).toHaveValue("ghcr.io/qwenlm/qwen-code:0.30.6");
    await expect(qwen.getByLabel("Qwen Code: setup")).toHaveValue(/^# The model: OPENAI_MODEL in the environment, or else the first one the server lists\.\nnode /);
    // The server and the model are in its environment, and not in its file too.
    await expect(qwen.getByLabel("Qwen Code: OPENAI_BASE_URL")).toHaveValue("${variable:sluis.chatAddress}");
    await expect(qwen.getByLabel("Qwen Code: OPENAI_MODEL")).toHaveValue("${variable:sluis.chatModel}");
    await expect(settings).not.toHaveValue(/OPENAI_BASE_URL|OPENAI_MODEL/);
    await expect(settings).toHaveValue(/"approvalMode": "yolo"/);
    await expect(qwen).not.toContainText("which sluis writes before the setup runs");

    // Not strict JSON: refused, and said under the kinds; nothing of it is saved.
    await settings.fill('{ "telemetry": { "enabled": false }, }');
    await settings.blur();
    await expect(row(page, "terminals.pods").getByRole("alert")).toContainText("~/.qwen/settings.json isn't strict JSON");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { files: { text: string }[] }[])[0]?.files[0]?.text).toContain("usageStatisticsEnabled");
    await settings.fill('{ "telemetry": { "enabled": false } }');
    await settings.blur();
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { files: unknown[] }[])[0]?.files).toEqual([{ path: "~/.qwen/settings.json", text: '{ "telemetry": { "enabled": false } }' }]);

    // A secret named in it is listed with the kind's, and is filled in at a start (2026-12-19).
    await settings.fill('{ "env": { "OPENAI_API_KEY": "${secret:chat.key}" } }');
    await settings.blur();
    await expect(qwen).toContainText("chat.key in ~/.qwen/settings.json");
    await expect(qwen).toContainText("No secret is saved as chat.key yet. Save it under Secrets.");
    await settings.fill('{ "telemetry": { "enabled": false } }');
    await settings.blur();
    await expect(qwen).not.toContainText("chat.key");

    // Add a file: a harness's own, once each, or an empty one.
    await qwen.getByRole("button", { name: "Add a file" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Claude Code's settings", "Qwen Code's settings", "An empty one"]);
    await expect(page.getByRole("menuitem", { name: "Qwen Code's settings" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "An empty one" }).click();
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { files: { path: string }[] }[])[0]?.files.map((file) => file.path)).toEqual(["~/.qwen/settings.json", "~/.config/file"]);
    await qwen.getByRole("button", { name: "Take ~/.config/file out of Qwen Code" }).click();
    await qwen.getByRole("button", { name: "Take ~/.qwen/settings.json out of Qwen Code" }).click();
    // The last one taken out, the kind has none, as one that never had any.
    await expect.poll(async () => (await fileLines(request))["terminals.pods"] as Record<string, unknown>[]).toEqual([expect.not.objectContaining({ files: expect.anything() })]);
    await expect(qwen).toContainText("None.");

    // A setup that copies over one of them, as Qwen Code's did until 0.68.2, says what that does.
    await qwen.getByRole("button", { name: "Add a file" }).click();
    await page.getByRole("menuitem", { name: "Qwen Code's settings" }).click();
    await qwen.getByLabel("Qwen Code: setup").fill("npm install -g @qwen-code/qwen-code && mkdir -p ~/.qwen && cp /sluis/mcp.json ~/.qwen/settings.json");
    await qwen.getByLabel("Qwen Code: setup").blur();
    await expect(qwen).toContainText("Its setup or command writes over ~/.qwen/settings.json, which sluis writes before the setup runs");
  });

  test("adds a secret to a kind by its name, says when it isn't saved or is one for changing, and never has a value", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Claude Code", exact: true }).click();
    const claude = kind(page, "Claude Code");
    // The start names the secret its program looks for; nothing is saved under that name here.
    await expect(claude).toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await expect(claude).toContainText("No secret is saved as claude-code.token yet. Save it under Secrets.");

    await claude.getByLabel("A name in Claude Code's environment").fill("JIRA_TOKEN");
    await claude.getByLabel("The secret to add to Claude Code").fill("jira.write");
    await claude.getByRole("button", { name: "Add", exact: true }).click();
    await expect(claude).toContainText("Saved for changing: a program in the terminal can do with it whatever it allows, without asking you.");
    await expect
      .poll(async () => ((await fileLines(request))["terminals.pods"] as { secrets: unknown[] }[])[0]?.secrets)
      .toEqual([{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" }, { as: "JIRA_TOKEN", secret: "jira.write" }]);

    await claude.getByRole("button", { name: "Take JIRA_TOKEN out of Claude Code" }).click();
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { secrets: unknown[] }[])[0]?.secrets).toEqual([{ as: "CLAUDE_CODE_OAUTH_TOKEN", secret: "claude-code.token" }]);

    // A name the container keeps for itself is refused, and says so.
    await claude.getByLabel("A name in Claude Code's environment").fill("SLUIS_KEEP");
    await claude.getByLabel("The secret to add to Claude Code").fill("jira.read");
    await claude.getByRole("button", { name: "Add", exact: true }).click();
    await expect(row(page, "terminals.pods").getByRole("alert")).toContainText("That name is taken by the container itself. Choose another.");
  });

  test("adds a text and a variable to a kind's environment, changes one in place, and says when a name is taken or a key would be plain text", async ({ page, request }) => {
    expect((await request.put(`${API}/api/variables/model.name`, { data: { value: "made-up-model" } })).ok()).toBe(true);
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    const shell = kind(page, "Shell");
    const environment = shell.getByRole("group", { name: "Environment" });
    const saved = async () => {
      const [first] = (await fileLines(request))["terminals.pods"] as { env?: unknown; secrets?: unknown }[];
      return [first?.env, first?.secrets];
    };
    const choose = async (way: string) => {
      await environment.getByRole("combobox", { name: "What to add to Shell's environment" }).click();
      await page.getByRole("option", { name: way, exact: true }).click();
    };
    // A secret to start with, so a key isn't kept as text by not looking.
    await expect(environment.getByRole("combobox", { name: "What to add to Shell's environment" })).toHaveText("Secret");

    await choose("Text");
    await environment.getByLabel("A name in Shell's environment").fill("API_KEY");
    await expect(environment).toContainText("A text is kept as it is in settings.jsonc. For a real key, choose Secret.");
    await environment.getByLabel("A name in Shell's environment").fill("MODE");
    await expect(environment).not.toContainText("For a real key");
    await environment.getByLabel("The text to add to Shell").fill("fast");
    await environment.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(saved).toEqual([{ MODE: "fast" }, []]);

    await choose("Variable");
    await environment.getByLabel("A name in Shell's environment").fill("OPENAI_MODEL");
    await environment.getByLabel("The variable to add to Shell").fill("model.name");
    await environment.getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(saved).toEqual([{ MODE: "fast", OPENAI_MODEL: "${variable:model.name}" }, []]);
    await expect(environment.getByLabel("Shell: OPENAI_MODEL")).toHaveValue("${variable:model.name}");
    await expect(shell.getByRole("button", { name: /^Shell/ }).first()).toContainText("2 texts in its environment");

    // Changed in place; a variable without a value is said.
    await environment.getByLabel("Shell: OPENAI_MODEL").fill("${variable:gone}");
    await environment.getByLabel("Shell: OPENAI_MODEL").press("Enter");
    await expect(environment).toContainText("gone has no value under Variables, so no terminal starts from this pod.");

    // One name, one value.
    await environment.getByLabel("A name in Shell's environment").fill("MODE");
    await expect(environment).toContainText("MODE is in it already. Take that one out first.");
    await environment.getByRole("button", { name: "Take OPENAI_MODEL out of Shell" }).click();
    await environment.getByRole("button", { name: "Take MODE out of Shell" }).click();
    await expect.poll(saved).toEqual([undefined, []]);
  });

  test("opens a missing secret's Add on Secrets from its link under a kind, with the cursor in its value", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Claude Code", exact: true }).click();
    const claude = kind(page, "Claude Code");
    // No longest run to start with.
    await expect(claude.getByLabel("Claude Code: longest run")).toHaveValue("");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as Record<string, unknown>[] | undefined)?.[0]?.name).toBe("Claude Code");
    expect(((await fileLines(request))["terminals.pods"] as Record<string, unknown>[])[0]).not.toHaveProperty("longestRunHours");

    await claude.getByRole("link", { name: "Secrets" }).click();
    const secret = page.getByRole("rowgroup", { name: "claude-code.token" });
    await expect(secret).toContainText("Terminal: Claude Code");
    const value = secret.getByRole("group", { name: "Add claude-code.token" }).getByLabel("The value of claude-code.token");
    await expect(value).toBeFocused();
    // Once: the address no longer asks, so going back to it doesn't open it again.
    await expect.poll(() => new URL(page.url()).searchParams.get("secret")).toBeNull();
    await value.fill("not-a-token");
    await value.press("Enter");
    await expect(secret.getByRole("button", { name: "Replace claude-code.token" })).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText("not-a-token");

    // Saved, the kind says no more that it's missing.
    await secret.getByRole("link", { name: "Terminal: Claude Code" }).click();
    await kind(page, "Claude Code").getByRole("button", { expanded: false }).click();
    await expect(kind(page, "Claude Code")).toContainText("CLAUDE_CODE_OAUTH_TOKEN");
    await expect(kind(page, "Claude Code")).not.toContainText("No secret is saved as");
  });

  test("opens New secret with the name filled in when the address asks for one the table hasn't", async ({ page }) => {
    const listening = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/events");
    await page.goto("/settings?section=secrets&secret=somewhere.token");
    await listening;
    const dialog = page.getByRole("dialog", { name: "A new secret" });
    await expect(dialog.getByLabel("Name")).toHaveValue("somewhere.token");
    await expect(dialog.getByLabel("Value")).toBeFocused();
  });

  test("gives a kind the addresses and names it lists as its network, New terminal's to start with, and refuses what's neither", async ({ page, request }) => {
    await open(page);
    await row(page, "terminals.pods").getByRole("button", { name: "Add a pod" }).click();
    await page.getByRole("menuitem", { name: "Shell", exact: true }).click();
    const shell = kind(page, "Shell");
    await expect(shell.getByRole("combobox", { name: "Shell: network" })).toHaveText("The addresses listed");
    await expect(shell).toContainText("New terminal starts with it, and can choose another for one start.");
    await expect(shell).toContainText("Nothing is listed, so it reaches nothing and looks no name up: a program that installs something, or asks a model's server as Claude Code and Qwen Code do, won't work.");
    // What's no address and no name isn't saved, such as a name with * in it.
    await shell.getByLabel("Shell: addresses").fill("*.example.com:443");
    await shell.getByLabel("Shell: addresses").press("Enter");
    await expect(row(page, "terminals.pods").getByRole("alert")).toContainText("*.example.com:443: a name with * in it can't be looked up. List each name.");
    expect(((await fileLines(request))["terminals.pods"] as { addresses: string[] }[])[0]?.addresses).toEqual([]);

    await shell.getByLabel("Shell: addresses").fill("model.example.com:443, 192.168.1.20:9931, 203.0.113.0/24");
    await shell.getByLabel("Shell: addresses").press("Enter");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { network: string; addresses: string[] }[])[0]).toMatchObject({ network: "addresses", addresses: ["model.example.com:443", "192.168.1.20:9931", "203.0.113.0/24"] });
    await expect(shell).not.toContainText("Nothing is listed");
    await expect(shell).toContainText("It reaches only these, and the cluster's name server.");
    // Emptied, it reaches nothing again.
    await shell.getByLabel("Shell: addresses").fill("");
    await shell.getByLabel("Shell: addresses").press("Enter");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { addresses: string[] }[])[0]?.addresses).toEqual([]);
    await expect(shell).toContainText("Nothing is listed, so it reaches nothing");

    await shell.getByRole("combobox", { name: "Shell: network" }).click();
    await page.getByRole("option", { name: "The internet" }).click();
    await expect(shell).toContainText("It reaches every address but the private ranges");
    await expect.poll(async () => ((await fileLines(request))["terminals.pods"] as { network: string }[])[0]?.network).toBe("internet");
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
