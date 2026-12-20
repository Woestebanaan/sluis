/**
 * The start page at `/` and the pages' shortcuts (PLAN.md section 15): what the page offers with
 * nothing connected, without a token and once connected; the keys that open each page; and
 * changing them in Settings.
 */
import { expect, test, type Page } from "@playwright/test";

const API = "http://127.0.0.1:18080";
/** A Mac's, so ⌘ is what the shortcuts read. */
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const main = (page: Page) => page.getByRole("main");
const row = (page: Page, name: RegExp) => main(page).getByRole("button", { name });
const menu = (page: Page) => page.getByRole("navigation", { name: "Menu" });
const START = /:14173\/$/;

/** settings.jsonc with these lines alone, on a sluis that reads real tools: the tests' own says it runs on sample data. */
async function connectedTo(page: Page, lines: Record<string, unknown>): Promise<void> {
  expect((await page.request.post(`${API}/__test/settings-file`, { data: { text: JSON.stringify(lines) } })).ok()).toBe(true);
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...((await response.json()) as object), sampleData: false } });
  });
}
const lineOf = async (page: Page, id: string) => ((await (await page.request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines[id];

test.beforeEach(async ({ page }) => {
  expect((await page.request.post(`${API}/__test/reset`)).ok()).toBe(true);
  page.on("pageerror", (error) => {
    throw error;
  });
});
test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

test.describe("the start page", () => {
  test("with nothing connected has each tool to connect, in place of the banner", async ({ page }) => {
    await connectedTo(page, {});
    await page.goto("/");
    await expect(row(page, /^Connect /)).toHaveText([/Azure DevOps.*Organization/, /GitHub.*Project, token/, /Jira.*Address/]);
    await expect(row(page, /^Open the/)).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: "Nothing is connected yet" })).toHaveCount(0);
    await row(page, /^Connect GitHub/).click();
    await expect(page).toHaveURL(/\/settings\?part=github$/);
    // On any other page the banner says it.
    await expect(page.getByRole("alert").filter({ hasText: "Nothing is connected yet" })).toBeVisible();
  });

  test("with a tool connected and no token for it asks for the token", async ({ page }) => {
    await connectedTo(page, { "connections.github.projects": ["acme/1"] });
    await page.goto("/");
    await expect(main(page)).toContainText("sluis reads nothing until it has a token");
    await row(page, /^Save GitHub's read token/).click();
    await expect(page).toHaveURL(/\/settings\?part=github$/);
  });

  test("once connected leads to the pages, the command menu and the agent", async ({ page }) => {
    await page.goto("/");
    await expect(main(page).getByRole("listitem")).toHaveText([/^Open the graph/, /^Open the board/, /^Open the list/, /^Open Planning/, /^Search or run a command/, /^Switch on a board/, /^Ask the agent/]);
    await row(page, /^Search or run a command/).click();
    await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
    await page.keyboard.press("Escape");
    await row(page, /^Ask the agent/).click();
    await expect(page.getByRole("button", { name: "Collapse the agent" })).toBeVisible();
    await row(page, /^Switch on a board/).click();
    await expect(page).toHaveURL(/\/settings\?section=mapping$/);
  });

  test("offers to set up the agent while AI is off", async ({ page }) => {
    await connectedTo(page, { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] });
    await page.goto("/");
    await row(page, /^Set up the agent/).click();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=chat$/);
  });

  test("shows again when the open page's icon is clicked, and an item opened on it has its details", async ({ page }) => {
    await page.goto("/views/list?focus=jira:SHOP-14");
    await menu(page).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(/\/views\/board/);
    await menu(page).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(START);
    await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(0);
    await page.goto("/?focus=jira:SHOP-14");
    await expect(page.getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
  });
});

test.describe("the pages' shortcuts", () => {
  test("open each page with Ctrl on Windows and Linux", async ({ browser }) => {
    const page = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" });
    await page.goto("/");
    await expect(row(page, /^Open the board/)).toContainText("Ctrl2");
    await page.keyboard.press("Control+2");
    await expect(page).toHaveURL(/\/views\/board/);
    await page.close();
  });

  test.describe("on a Mac", () => {
    test.use({ userAgent: MAC });

    test("open each page, also from the command menu and a field, and not from behind a dialog", async ({ page }) => {
      await page.goto("/");
      await expect(row(page, /^Open the graph/)).toBeVisible();
      for (const [key, address] of [["1", /\/views\/graph/], ["2", /\/views\/board/], ["3", /\/views\/list/], ["4", /\/views\/plan/], ["5", /\/activity/], ["7", /\/memories/], [",", /\/settings/], ["0", START]] as const) {
        await page.keyboard.press(`Meta+${key}`);
        await expect(page).toHaveURL(address);
      }
      // From the command menu, which shows them, and closes.
      await page.keyboard.press("Meta+k");
      const commands = page.getByRole("dialog", { name: "Search or run a command" });
      await expect(commands.getByRole("option", { name: /^Board/ })).toContainText("⌘2");
      await page.keyboard.press("Meta+5");
      await expect(page).toHaveURL(/\/activity/);
      await expect(commands).toBeHidden();
      // From a field on the page.
      await main(page).getByRole("searchbox").or(main(page).getByRole("textbox")).first().click();
      await page.keyboard.press("Meta+3");
      await expect(page).toHaveURL(/\/views\/list/);
      // New item is open: what's typed there isn't lost to another page.
      await page.keyboard.press("Meta+k");
      await commands.getByRole("option", { name: "New item" }).click();
      await expect(page.getByRole("dialog", { name: /New item/ })).toBeVisible();
      await page.keyboard.press("Meta+1");
      await expect(page.getByRole("dialog", { name: /New item/ })).toBeVisible();
      await expect(page).toHaveURL(/\/views\/list/);
    });

    test("show in the menu's tooltips", async ({ page }) => {
      await page.goto("/");
      const board = menu(page).getByRole("link", { name: "Board" });
      await expect(board).toHaveAttribute("aria-keyshortcuts", "Meta+2");
      await board.hover();
      await expect(page.getByRole("tooltip")).toContainText("Board (⌘2)");
    });

    test("are changed in Settings by pressing other keys, and refused with why", async ({ page }) => {
      await page.goto("/settings?section=shortcuts");
      const setting = (id: string) => page.locator(`[data-setting="shortcuts.${id}"]`);
      const keys = (id: string, name: string) => setting(id).getByRole("button", { name: new RegExp(`^${name}`) }).first();
      await keys("board", "Board").click();
      await page.keyboard.press("Meta+Shift+B");
      await expect(setting("board")).toContainText("Saved.");
      await expect.poll(() => lineOf(page, "shortcuts.board")).toBe("mod+shift+b");
      // The command menu's: refused, and the menu stays closed.
      await keys("list", "List").click();
      await page.keyboard.press("Meta+K");
      await expect(setting("list").getByRole("alert")).toHaveText("mod+k already opens the command menu. Pick other keys.");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Another page's: both say so.
      await keys("planning", "Planning").click();
      await page.keyboard.press("Meta+1");
      await expect(setting("planning")).toContainText("Graph has the same keys.");
      await expect(setting("graph")).toContainText("Planning has the same keys.");
      // None, and left as it was.
      await keys("memories", "Memories").click();
      await page.keyboard.press("Backspace");
      await expect(setting("memories")).toContainText("None");
      await keys("activity", "Activity").click();
      await expect(setting("activity")).toContainText("Press the keys…");
      await page.keyboard.press("Escape");
      await expect(setting("activity")).not.toContainText("Press the keys…");
      expect(await lineOf(page, "shortcuts.activity")).toBeUndefined();

      await page.keyboard.press("Meta+7");
      await expect(page).toHaveURL(/\/settings/);
      await page.keyboard.press("Meta+Shift+B");
      await expect(page).toHaveURL(/\/views\/board/);
    });
  });
});
