/**
 * Settings › Variables (PLAN.md M38): sluis's own with what they are, one of mine added, named
 * in a setting, changed and taken out, and a kind of terminal that follows this computer by itself.
 */
import { expect, test } from "@playwright/test";

const API = "http://127.0.0.1:18080";
const ADDRESS = "Chat model: address";

test.beforeEach(async ({ request }) => {
  expect((await request.post(`${API}/__test/reset`)).ok()).toBe(true);
});

// One api serves every spec: the next one finds no variable, no pod and terminals switched off.
test.afterAll(async ({ request }) => {
  await request.post(`${API}/__test/reset`);
});

test("lists this computer's own, above Secrets in the menu, with what each is now", async ({ page }) => {
  await page.goto("/settings");
  const menu = page.getByRole("navigation", { name: "Settings" });
  await expect(menu.locator("> ul > li > a").filter({ hasText: /^(Background jobs|Variables|Secrets)/ })).toHaveText(["Background jobs", "Variables", /^Secrets/]);
  await menu.getByRole("link", { name: "Variables" }).click();
  const own = page.getByRole("table", { name: "sluis's own variables" });
  await expect(own.getByRole("row", { name: "machine.clusterAddress" })).toContainText("192.0.2.1");
  await expect(own.getByRole("row", { name: "machine.home" })).toContainText("/Users/sanne");
  await expect(page.getByText("None yet.")).toBeVisible();
  await expect(own.getByRole("columnheader")).toHaveText(["Name", "Value", "Actions"]);
});

test("one of mine: added, named in a setting that shows it as written with what it is, changed, and asked about before it goes", async ({ page }) => {
  await page.goto("/settings?section=variables");
  await page.getByRole("button", { name: "New variable" }).click();
  const dialog = page.getByRole("dialog", { name: "New variable" });
  await dialog.getByLabel("Name").fill("machine.mine");
  await expect(dialog.getByText("sluis's own")).toBeVisible();
  await dialog.getByLabel("Name").fill("model.host");
  await dialog.getByLabel("Value").fill("models.example.com");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  const mine = page.getByRole("table", { name: "Your variables" });
  const value = mine.getByLabel("The value of model.host");
  await expect(value).toHaveValue("models.example.com");

  await page.goto("/settings?section=ai&setting=ai.chat.address");
  const row = page.getByRole("group", { name: ADDRESS });
  const field = row.getByRole("textbox");
  await field.fill("https://${variable:model.host}/v1");
  await field.press("Enter");
  await expect(row.getByText("Saved.")).toBeVisible();
  await expect(field).toHaveValue("https://${variable:model.host}/v1");
  await expect(row.getByRole("list", { name: "Variables in it" })).toContainText("model.host is models.example.com");

  await page.goto("/settings?section=variables");
  await value.fill("other.example.com");
  await value.press("Enter");
  await expect(page.getByRole("table", { name: "sluis's own variables" }).getByRole("row", { name: "sluis.chatAddress" })).toContainText("https://other.example.com/v1");

  await mine.getByRole("button", { name: "Remove model.host" }).click();
  await expect(mine.getByRole("group", { name: "Remove model.host?" })).toContainText(`${ADDRESS} names it.`);
  await mine.getByRole("group", { name: "Remove model.host?" }).getByRole("button", { name: "Remove", exact: true }).click();
  // Still named by the setting: it stays in the table without a value, to add where it shows.
  await expect(value).toHaveValue("");
  await expect(mine.getByText(`No value yet, so what needs it isn't used. Named by ${ADDRESS}.`)).toBeVisible();
  await value.fill("third.example.com");
  await value.press("Enter");
  await expect(mine.getByText(`No value yet, so what needs it isn't used. Named by ${ADDRESS}.`)).toBeHidden();
});

test("Qwen Code's kind is added on sluis's own chat model, with nothing of this computer typed", async ({ page, request }) => {
  const set = { "ai.chat.address": "http://127.0.0.1:9931/v1", "ai.chat.model": "qwen", "terminals.pods": [] };
  expect((await request.patch(`${API}/api/settings`, { data: { set } })).ok()).toBe(true);
  await page.goto("/settings?section=terminals&setting=terminals.pods");
  await page.getByRole("button", { name: "Add a pod" }).click();
  await page.getByRole("menuitem", { name: "Qwen Code" }).click();
  const kind = page.locator('[data-kind="Qwen Code"]');
  await expect(kind.getByLabel("Qwen Code: OPENAI_BASE_URL")).toHaveValue("${variable:sluis.chatAddress}");
  await expect(kind.getByLabel("Qwen Code: OPENAI_MODEL")).toHaveValue("${variable:sluis.chatModel}");
  // No key is saved for the chat model here, so none is named: a pod that names one that isn't saved starts nothing.
  await expect(kind).not.toContainText("OPENAI_API_KEY from");
  // It reaches that model's server and nothing else, by its variable too.
  await expect(kind.getByRole("combobox", { name: "Qwen Code: network" })).toHaveText("The addresses listed");
  await expect(kind.getByLabel("Qwen Code: addresses")).toHaveValue("${variable:sluis.chatServer}");
  await expect(kind.getByLabel("Qwen Code: ~/.qwen/settings.json")).toHaveValue(/"contextWindowSize": "\$\{variable:sluis\.chatContext\}"/);
  // What they are now is on the Variables page, not here.
  await expect(kind.getByRole("list", { name: "Variables in it" })).toHaveCount(0);

  // With a key saved for the chat model, the next one added gets that secret, by its name.
  expect((await request.put(`${API}/api/secrets/chat.key`, { data: { value: "made-up-chat-key-0123", use: "read" } })).ok()).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Add a pod" }).click();
  await page.getByRole("menuitem", { name: "Qwen Code" }).click();
  const second = page.locator('[data-kind="Qwen Code 2"]');
  await expect(second.getByRole("group", { name: "Environment" })).toContainText("OPENAI_API_KEYfrom chat.key");
  await expect(second).not.toContainText("No secret is saved as chat.key yet.");
  expect((await request.delete(`${API}/api/secrets/chat.key`)).ok()).toBe(true);
});
