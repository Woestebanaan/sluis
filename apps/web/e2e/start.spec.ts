/**
 * The start page at `/` and the pages' shortcuts (PLAN.md section 15): what the page offers with
 * nothing connected, without a token and once connected; the island behind it, in both themes and
 * in the bug report's screenshot; the keys that open each page; and changing them
 * and every other shortcut's in Settings.
 */
import type { Page } from "@playwright/test";
import { API, expect, test } from "./support";

/** A Mac's, so ⌘ is what the shortcuts read. */
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const main = (page: Page) => page.getByRole("main");
const row = (page: Page, name: RegExp) => main(page).getByRole("button", { name });
const menu = (page: Page) => page.getByRole("navigation", { name: "Menu" });
const START = /:14173\/$/;
const goTo = (page: Page) => main(page).getByRole("list", { name: "Go to" }).getByRole("listitem");
const toSetUp = (page: Page) => main(page).getByRole("list", { name: "To set up" }).getByRole("listitem");

// The island stands still, at its first moment, but in the tests of its motion.
test.use({ contextOptions: { reducedMotion: "reduce" } });

/** settings.jsonc with these lines alone, on a sluis that reads real tools: the tests' own says it runs on sample data. */
async function connectedTo(page: Page, lines: Record<string, unknown>): Promise<void> {
  expect((await page.request.post(`${API}/__test/settings-file`, { data: { lines } })).ok()).toBe(true);
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...((await response.json()) as object), sampleData: false } });
  });
}
const lineOf = async (page: Page, id: string) => ((await (await page.request.get(`${API}/__test/settings-file`)).json()) as { lines: Record<string, unknown> }).lines[id];

test.describe("the start page", () => {
  test("with nothing connected has each tool to connect, in place of the banner", async ({ page }) => {
    await connectedTo(page, {});
    await page.goto("/");
    await expect(row(page, /^Connect /)).toHaveText([/Azure DevOps.*Organization/, /GitHub.*Project, token/, /Jira.*Address/]);
    await expect(goTo(page)).toHaveText([/Search or run a command$/]);
    await expect(page.getByRole("alert").filter({ hasText: "Nothing is connected yet" })).toHaveCount(0);
    // One click makes the connection, as New connection does, and goes to its rows.
    await row(page, /^Connect GitHub/).click();
    await expect(page).toHaveURL(/\/settings\?part=github$/);
    await expect(main(page).locator('[data-setting="connections.github.projects"]')).toBeInViewport();
    expect(await lineOf(page, "connections.github.tool")).toBe("github");
    // On any other page the banner says it: nothing is read until it has a Project.
    await page.reload();
    await expect(page.getByRole("alert").filter({ hasText: "Nothing is connected yet" })).toBeVisible();
  });

  test("with a tool connected and no token for it asks for the token", async ({ page }) => {
    await connectedTo(page, { "connections.github.projects": ["acme/1"] });
    await page.goto("/");
    await expect(main(page)).toContainText("sluis reads nothing until it has a token");
    await row(page, /^Save GitHub's read token/).click();
    await expect(page).toHaveURL(/\/settings\?part=github$/);
  });

  test("once connected leads to the pages and the command menu, and says what isn't set up", async ({ page }) => {
    await page.goto("/");
    await expect(goTo(page)).toHaveText([/Graph$/, /Board$/, /List$/, /Planning$/, /Search or run a command$/]);
    // The agent is set up, so nothing asks for it.
    await expect(toSetUp(page)).toHaveText([/^Switch on a board/]);
    await row(page, /^Search or run a command/).click();
    await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
    await page.keyboard.press("Escape");
    await row(page, /^Switch on a board/).click();
    await expect(page).toHaveURL(/\/settings\?section=mapping$/);
  });

  test("offers to set up the agent while AI is off", async ({ page }) => {
    await connectedTo(page, { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] });
    await page.goto("/");
    await row(page, /^Set up the agent/).click();
    await expect(page).toHaveURL(/\/settings\?section=ai&part=chat$/);
  });

  test("draws the island in the theme's colours, and it's in the bug report's screenshot", async ({ page }) => {
    /** The middle of a picture of the island, in small: how many greys it has, its darkest and its lightest. */
    const looks = (selector: string) =>
      page.locator(selector).evaluate((source: HTMLCanvasElement | HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = 720;
        canvas.height = 450;
        const context = canvas.getContext("2d")!;
        context.drawImage(source, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(canvas.width / 2 - 50, canvas.height / 2 - 50, 100, 100);
        const greens = Array.from({ length: data.length / 4 }, (_, pixel) => data[pixel * 4 + 1]!);
        return { greys: new Set(greens).size, darkest: Math.min(...greens), lightest: Math.max(...greens) };
      });
    const island = '[data-slot="island"]';
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.locator(island)).toHaveAttribute("aria-hidden", "true");
    // Land in light is #423f39 in the dark theme, and lines in the page's own colour cut it.
    await expect.poll(async () => (await looks(island)).lightest).toBeGreaterThan(0x30);
    expect((await looks(island)).lightest).toBeLessThan(0x50);

    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(async () => (await looks(island)).darkest).toBeGreaterThan(0xa0);
    expect((await looks(island)).greys).toBeGreaterThan(5);

    await page.getByRole("button", { name: "Report a bug" }).click();
    const preview = '[data-slot="dialog-content"] img';
    await expect(page.locator(preview).first()).toBeVisible({ timeout: 15_000 });
    expect((await looks(`${preview} >> nth=0`)).greys).toBeGreaterThan(5);
  });

  test.describe("the island's motion", () => {
    /** Counts what's drawn. `wait`: how long the machine takes for a frame, in ms, whatever this one's graphics are. */
    const countDraws = (page: Page, wait: number) =>
      page.addInitScript((ms) => {
        const { drawArrays } = WebGLRenderingContext.prototype;
        const counted = Object.assign(window, { draws: 0 });
        WebGLRenderingContext.prototype.drawArrays = function (...how) {
          counted.draws++;
          drawArrays.apply(this, how);
        };
        // Reading a pixel is what waits for a frame to be drawn.
        WebGLRenderingContext.prototype.readPixels = () => {
          for (const until = performance.now() + ms; performance.now() < until; );
        };
      }, wait);
    const draws = (page: Page) => page.evaluate(() => (window as unknown as { draws: number }).draws);
    /** How many times it draws in half a second. */
    const pace = async (page: Page) => {
      const before = await draws(page);
      await page.waitForTimeout(500);
      return (await draws(page)) - before;
    };

    test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: "no-preference" }));

    test("follows the system's reduced-motion setting while the page is open, and rests while the window isn't in use", async ({ page }) => {
      await countDraws(page, 0);
      await page.goto("/");
      await expect.poll(() => pace(page)).toBeGreaterThan(2);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect.poll(() => pace(page)).toBe(0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await expect.poll(() => pace(page)).toBeGreaterThan(2);
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await expect.poll(() => pace(page)).toBe(0);
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect.poll(() => pace(page)).toBeGreaterThan(2);
    });

    test("ends after a few frames on a computer that draws it slowly, and the island stays", async ({ page }) => {
      await countDraws(page, 30);
      await page.goto("/");
      await expect.poll(() => draws(page)).toBeGreaterThan(2);
      await expect.poll(() => pace(page)).toBe(0);
      await expect(page.locator('[data-slot="island"]')).toBeVisible();
    });
  });

  test("shows its plain background, not a black canvas, where the island can't be drawn", async ({ page }) => {
    await page.addInitScript(() => {
      const { getProgramParameter } = WebGLRenderingContext.prototype;
      WebGLRenderingContext.prototype.getProgramParameter = function (program, name) {
        return name === this.LINK_STATUS ? false : getProgramParameter.call(this, program, name);
      };
    });
    await page.goto("/");
    await expect(goTo(page)).toHaveCount(5);
    await expect(page.locator('[data-slot="island"]')).toBeHidden();
  });

  test("hides the island while its WebGL context is lost, and draws it again once it's back", async ({ page }) => {
    await page.goto("/");
    const island = page.locator('[data-slot="island"]');
    await expect(island).toBeVisible();
    const lose = await island.evaluateHandle((canvas: HTMLCanvasElement) => canvas.getContext("webgl")!.getExtension("WEBGL_lose_context")!);
    await lose.evaluate((context) => context.loseContext());
    await expect(island).toBeHidden();
    await lose.evaluate((context) => context.restoreContext());
    await expect(island).toBeVisible();
  });

  test("keeps what's to set up within reach in a low window", async ({ page }) => {
    await page.setViewportSize({ width: 700, height: 320 });
    await connectedTo(page, {});
    await page.goto("/");
    await expect(toSetUp(page)).toHaveCount(3);
    await row(page, /^Connect Azure DevOps/).click();
    await expect(page).toHaveURL(/\/settings/);
  });

  test("shows again when the open page's icon is clicked, and an item opened on it has its details", async ({ page }) => {
    await page.goto("/views/list?focus=jira:jira/SHOP-14");
    await menu(page).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(/\/views\/board/);
    await menu(page).getByRole("link", { name: "Board" }).click();
    await expect(page).toHaveURL(START);
    await expect(menu(page).locator('[aria-current="page"]')).toHaveCount(0);
    await page.goto("/?focus=jira:jira/SHOP-14");
    await expect(page.getByRole("heading", { name: "Show the delivery date on the cart page" })).toBeVisible();
  });
});

test.describe("the pages' shortcuts", () => {
  test("open each page with Ctrl on Windows and Linux", async ({ browser }) => {
    const page = await browser.newPage({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36" });
    await page.goto("/");
    await expect(row(page, /^Board$/)).toContainText("Ctrl2");
    await page.keyboard.press("Control+2");
    await expect(page).toHaveURL(/\/views\/board/);
    await page.close();
  });

  test.describe("on a Mac", () => {
    test.use({ userAgent: MAC });

    test("open each page, also from the command menu and a field, and not from behind a dialog", async ({ page }) => {
      await page.goto("/");
      await expect(row(page, /^Graph$/)).toBeVisible();
      for (const [key, address] of [["1", /\/views\/graph/], ["2", /\/views\/board/], ["3", /\/views\/list/], ["4", /\/views\/plan/], ["5", /\/activity/], ["7", /\/memories/], [",", /\/settings/]] as const) {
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

    test("lead to the start page when their page is the one that's open", async ({ page }) => {
      await page.goto("/views/list?focus=jira:jira/SHOP-14");
      await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
      for (const [key, address] of [["3", /\/views\/list/], ["5", /\/activity/], [",", /\/settings/]] as const) {
        if (key !== "3") await page.keyboard.press(`Meta+${key}`);
        await expect(page).toHaveURL(address);
        await page.keyboard.press(`Meta+${key}`);
        await expect(page).toHaveURL(START);
      }
      // And back again. The start page has no keys of its own.
      await page.keyboard.press("Meta+3");
      await expect(page).toHaveURL(/\/views\/list/);
      await page.keyboard.press("Meta+0");
      await expect(page).toHaveURL(/\/views\/list/);
      await page.goto("/settings?section=shortcuts");
      await expect(page.locator('[data-setting="shortcuts.graph"]')).toBeVisible();
      await expect(page.locator('[data-setting="shortcuts.start"]')).toHaveCount(0);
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
      // Copying's: refused.
      await keys("list", "List").click();
      await page.keyboard.press("Meta+C");
      await expect(setting("list").getByRole("alert")).toHaveText("mod+c already copies. Pick other keys.");
      // The command menu's: both say so, and the menu stays closed while the keys are being set.
      await keys("list", "List").click();
      await page.keyboard.press("Meta+K");
      await expect(setting("list")).toContainText("Search or run a command has the same keys.");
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

    test("so are the other shortcuts, and the old keys do nothing any more", async ({ page }) => {
      await page.goto("/settings?section=shortcuts");
      const setting = (id: string) => page.locator(`[data-setting="shortcuts.${id}"]`);
      await expect(setting("back").getByRole("button").first()).toHaveText("⌘[or⌥←");
      const change = async (id: string, keys: string, written: string) => {
        await setting(id).getByRole("button").first().click();
        await page.keyboard.press(keys);
        await expect.poll(() => lineOf(page, `shortcuts.${id}`)).toBe(written);
        await expect(setting(id)).toContainText("Saved.");
      };
      await change("back", "Meta+ArrowLeft", "mod+left");
      await change("search", "Meta+p", "mod+p");
      await change("find", "Meta+Shift+f", "mod+shift+f");
      await change("filter", "g", "g");
      await change("details", "Meta+j", "mod+j");
      await change("send", "Alt+Enter", "alt+enter");

      // Back, with its new keys.
      await page.keyboard.press("Meta+3");
      await expect(page).toHaveURL(/\/views\/list/);
      await expect(page.getByRole("group", { name: "Page history" }).getByRole("button", { name: "Go back" })).toHaveAttribute("aria-keyshortcuts", "Meta+ArrowLeft");
      await page.keyboard.press("Meta+[");
      await expect(page).toHaveURL(/\/views\/list/);
      await page.keyboard.press("Meta+ArrowLeft");
      await expect(page).toHaveURL(/\/settings/);

      await page.goto("/views/list?focus=jira:jira/SHOP-14");
      await expect(page.locator('[data-row="jira:jira/SHOP-14"]')).toBeVisible();
      const details = page.locator('[data-side="right"]').first();
      await expect(details).toHaveAttribute("data-state", "expanded");
      await page.keyboard.press("Meta+b");
      await expect(details).toHaveAttribute("data-state", "expanded");
      await page.keyboard.press("Meta+j");
      await expect(details).toHaveAttribute("data-state", "collapsed");

      const commands = page.getByRole("dialog", { name: "Search or run a command" });
      for (const keys of ["Meta+k", "/", "Meta+f", "f"]) await page.keyboard.press(keys);
      await expect(commands).toHaveCount(0);
      await expect(page.getByRole("menu")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Search or run a command/ })).toContainText("⌘P");
      for (const keys of ["Meta+p", "Meta+Shift+f"]) {
        await page.keyboard.press(keys);
        await expect(commands).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(commands).toHaveCount(0);
      }

      // Save or send, in a field.
      await page.keyboard.press("Meta+p");
      await commands.getByRole("option", { name: "New item" }).click();
      const newItem = page.getByRole("dialog", { name: "New item" });
      await newItem.getByRole("textbox", { name: "Title" }).fill("Keys of my own");
      await newItem.getByRole("textbox", { name: "Description" }).fill("Set on the settings page.");
      await expect(newItem.locator('button[type="submit"]')).toHaveAttribute("title", "⌥Enter");
      await page.keyboard.press("Meta+Enter");
      await expect(newItem).toBeVisible();
      await page.keyboard.press("Alt+Enter");
      await expect(newItem).toHaveCount(0);
    });
  });
});
