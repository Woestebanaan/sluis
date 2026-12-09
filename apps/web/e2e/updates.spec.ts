/**
 * Updates on the page (PLAN.md M27, step 9d): the top bar's Restart to update, Settings' Updates
 * and About, the command menu, and What's new. The shell isn't here: a stand-in takes its place
 * in the window, as the shell's `invoke` (`__TAURI_INTERNALS__`) and its `sluis:update` events,
 * and remembers what it was asked. What the shell itself does is its own tests' (updates.rs).
 * What's new needs the desktop app's GET /api/version, which Playwright's api hasn't got: it's
 * answered here.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string };

type Report = Record<string, unknown>;
const idle: Report = { current: version, mode: "automatic", installs: "app", lastLook: null, state: "idle" };

declare global {
  interface Window {
    /** The stand-in shell: what it says now, what it was asked, and a way to say something new. */
    shell: { report: Report; asked: [string, unknown][]; tell(report: Report): void };
  }
}

/** Puts a stand-in shell in the window before the page loads, saying `report` first. */
async function withShell(page: Page, report: Report) {
  await page.addInitScript((first: Report) => {
    const shell: Window["shell"] = {
      report: first,
      asked: [],
      tell(next) {
        shell.report = next;
        window.dispatchEvent(new CustomEvent("sluis:update", { detail: next }));
      },
    };
    window.shell = shell;
    const answers: Record<string, (args?: { mode?: string }) => Report> = {
      update_state: () => shell.report,
      update_mode: (args) => (shell.report = { ...shell.report, mode: args?.mode }),
      update_look: () => (shell.report = { ...shell.report, state: "looking" }),
      update_restart: () => {
        if (shell.report.state !== "ready") throw "No new version is downloaded yet, so there's nothing to restart for.";
        return (shell.report = { ...shell.report, state: "restarting" });
      },
    };
    Object.assign(window, {
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args?: { mode?: string }) => {
          shell.asked.push([command, args]);
          const answer = answers[command];
          if (!answer) throw `The page may not ask for ${command}.`;
          return answer(args);
        },
      },
    });
  }, report);
}

const asked = (page: Page) => page.evaluate(() => window.shell.asked.map(([command, args]) => (args === undefined ? [command] : [command, args])));
const tell = (page: Page, report: Report) => page.evaluate((next) => window.shell.tell(next), report);
const topBar = (page: Page) => page.locator('[data-slot="top-bar"]');
const about = (page: Page) => page.getByRole("region", { name: "About sluis" });
const menu = (page: Page) => page.getByRole("dialog", { name: "Search or run a command" });
const openMenu = async (page: Page, words: string) => {
  await page.getByRole("button", { name: "Search or run a command" }).click();
  await menu(page).getByRole("combobox").fill(words);
};

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
});

test.describe("in a browser, which has no shell", () => {
  test("nothing about updates shows, and What's new is still in the menu", async ({ page }) => {
    await page.goto("/settings?section=about");
    await expect(about(page)).toContainText(`Versionv${version}`);
    await expect(page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Updates" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Check for updates" })).toHaveCount(0);
    await page.goto("/settings?section=updates");
    await expect(page.getByRole("region", { name: "Updates" })).toContainText("This is a browser, so there's nothing to set here.");
    await openMenu(page, "update");
    await expect(menu(page).getByRole("option", { name: "Check for updates", exact: true })).toHaveCount(0);
    await menu(page).getByRole("combobox").fill("what's new");
    await expect(menu(page).getByRole("option", { name: "What's new", exact: true })).toBeVisible();
  });
});

test.describe("in the app's own window", () => {
  test("Settings, Updates picks when sluis looks, and the shell keeps it", async ({ page }) => {
    await withShell(page, idle);
    await page.goto("/settings");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Updates" }).click();
    await expect(page).toHaveURL(/\/settings\?section=updates$/);
    const updates = page.getByRole("region", { name: "Updates" });
    await expect(updates.getByRole("radio", { name: "Automatically" })).toBeChecked();
    await expect(updates).toContainText("every 6 hours");
    await expect(updates).toContainText("It never restarts by itself");
    await updates.getByRole("radio", { name: "Only when I ask" }).click();
    await expect(updates.getByRole("radio", { name: "Only when I ask" })).toBeChecked();
    await expect(updates).toContainText("sluis asks nothing of the network until you press Check for updates");
    expect(await asked(page)).toEqual([["update_state"], ["update_mode", { mode: "manual" }]]);
  });

  test("About says how it's going: a look, the download, and Restart to update once it's ready", async ({ page }) => {
    await withShell(page, idle);
    await page.goto("/settings?section=about");
    const status = about(page).getByRole("status");
    await expect(status).toHaveText("sluis looks for a new version shortly after it starts.");
    // Nothing in the top bar while there's nothing to restart for.
    await expect(topBar(page).getByRole("button", { name: /Restart to update/ })).toHaveCount(0);

    await about(page).getByRole("button", { name: "Check for updates" }).click();
    await expect(status).toHaveText("Looking for a new version…");
    await expect(about(page).getByRole("button", { name: "Check for updates" })).toBeDisabled();
    await tell(page, { ...idle, state: "downloading", version: "9.9.9", received: 45, total: 100 });
    await expect(status).toHaveText("Downloading sluis 9.9.9: 45%.");
    await tell(page, { ...idle, state: "ready", version: "9.9.9" });
    await expect(status).toContainText("sluis 9.9.9 is downloaded. Restart sluis to update");
    await expect(about(page).getByRole("button", { name: "Restart to update" })).toBeVisible();
    await expect(topBar(page).getByRole("button", { name: "Restart to update to sluis 9.9.9" })).toBeVisible();
    expect(await asked(page)).toEqual([["update_state"], ["update_look"]]);
  });

  test("a look that failed says why, and no network isn't shown as an error", async ({ page }) => {
    await withShell(page, { ...idle, state: "failed", reason: "No network: sluis couldn't reach the place it looks for new versions. It looks again later.", offline: true });
    await page.goto("/settings?section=about");
    const status = about(page).getByRole("status");
    await expect(status).toHaveText("No network: sluis couldn't reach the place it looks for new versions. It looks again later.");
    await expect(status.locator(".text-destructive")).toHaveCount(0);
    await expect(about(page).getByRole("button", { name: "Check for updates" })).toBeEnabled();
    await tell(page, { ...idle, state: "failed", reason: "A new version was found, but its signature isn't sluis's, so it was thrown away and nothing changed.", offline: false });
    await expect(status.locator(".text-destructive")).toHaveText(/its signature isn't sluis's/);
  });

  test("Restart to update in the top bar asks the shell to restart, once", async ({ page }) => {
    await withShell(page, { ...idle, state: "ready", version: "9.9.9" });
    await page.goto("/views/list");
    const restart = topBar(page).getByRole("button", { name: "Restart to update to sluis 9.9.9" });
    await restart.click();
    await expect(topBar(page).getByRole("button", { name: "Restarting as sluis 9.9.9" })).toBeDisabled();
    expect(await asked(page)).toEqual([["update_state"], ["update_restart"]]);
  });

  test("a .deb or .rpm only says a version is out, and the link opens About", async ({ page }) => {
    await withShell(page, { ...idle, installs: "system", state: "available", version: "9.9.9" });
    await page.goto("/views/list");
    await topBar(page).getByRole("link", { name: "sluis 9.9.9 is out. Open About." }).click();
    await expect(page).toHaveURL(/\/settings\?section=about$/);
    await expect(about(page).getByRole("status")).toHaveText("sluis 9.9.9 is out. Your system's own updater installs it (apt or dnf).");
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Updates" }).click();
    await expect(page.getByRole("region", { name: "Updates" })).toContainText("updated by your system's own updater (apt or dnf)");
    expect((await asked(page)).filter(([command]) => command === "update_restart")).toEqual([]);
  });

  test("the command menu checks for updates, and restarts once a version is ready", async ({ page }) => {
    await withShell(page, idle);
    await page.goto("/views/list");
    await openMenu(page, "update");
    await expect(menu(page).getByRole("option", { name: "Restart to update", exact: true })).toHaveCount(0);
    await menu(page).getByRole("option", { name: "Check for updates", exact: true }).click();
    // About says how the look goes.
    await expect(page).toHaveURL(/\/settings\?section=about$/);
    await expect(about(page).getByRole("status")).toHaveText("Looking for a new version…");

    await tell(page, { ...idle, state: "ready", version: "9.9.9" });
    await openMenu(page, "update");
    await expect(menu(page).getByRole("option", { name: "Check for updates", exact: true })).toHaveCount(0);
    await menu(page).getByRole("option", { name: "Restart to update", exact: true }).click();
    expect(await asked(page)).toEqual([["update_state"], ["update_look"], ["update_restart"]]);
  });

  test("a copy that doesn't update itself says why, and offers nothing to do", async ({ page }) => {
    await withShell(page, { ...idle, installs: "not", state: "off", reason: "A development build of sluis doesn't update itself." });
    await page.goto("/settings?section=updates");
    await expect(page.getByRole("region", { name: "Updates" })).toContainText("A development build of sluis doesn't update itself.");
    await expect(page.getByRole("radio")).toHaveCount(0);
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "About" }).click();
    await expect(about(page).getByRole("status")).toHaveText("A development build of sluis doesn't update itself.");
    await expect(about(page).getByRole("button")).toHaveCount(0);
  });
});

test.describe("What's new", () => {
  /** The desktop app's answer: this version, after an older one. */
  const after = (page: Page, lastOpenedBy: string | undefined) =>
    page.route("**/api/version", (route) => route.fulfill({ json: { version, ...(lastOpenedBy ? { lastOpenedBy } : {}) } }));

  test("shows once on a new version's first start, what came since the version before", async ({ page }) => {
    await after(page, "0.0.1");
    await page.goto("/views/list");
    const dialog = page.getByRole("dialog", { name: `What's new in sluis ${version}` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Since sluis 0.0.1, the version you had before.");
    await expect(dialog.getByRole("region", { name: `sluis ${version}` })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    // Closed, it doesn't come back for this version.
    await page.reload();
    await expect(page.getByRole("button", { name: "Search or run a command" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(dialog).toBeHidden();
    // The command menu opens it again.
    await openMenu(page, "what's new");
    await menu(page).getByRole("option", { name: "What's new", exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("This version's changes.");
  });

  test("doesn't show on a first start, nor when the version is the same", async ({ page }) => {
    await after(page, undefined);
    await page.goto("/views/list");
    await expect(page.getByRole("button", { name: "Search or run a command" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.unroute("**/api/version");
    await after(page, version);
    await page.reload();
    await expect(page.getByRole("button", { name: "Search or run a command" })).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
