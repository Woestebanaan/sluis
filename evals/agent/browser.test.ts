/**
 * The evals' browser (browser.ts) answers as Playwright MCP 0.0.87 did on the recorded pages:
 * its find gives what the server's gave, word for word, and its pages, depths, clicks and
 * going back are the recorded ones.
 */
import { describe, expect, it } from "vitest";
import { browserTools, findIn, readsWholePageText, recording, scriptedBrowser, yamlOf } from "./browser";

const text = (answer: { content: { text: string }[] }) => answer.content.map((part) => part.text).join("\n");
const withoutNumbers = (answer: string) => answer.replace(/r\d+/g, "r#");

describe("the evals' browser", () => {
  it("offers the 25 tools Playwright MCP 0.0.87 listed, by their names for the model, in order", () => {
    expect(browserTools).toHaveLength(25);
    expect(browserTools.map((tool) => tool.name)).toEqual([...browserTools.map((tool) => tool.name)].sort());
    expect(browserTools.every((tool) => tool.name === `playwright_${tool.tool}` && tool.server === "playwright")).toBe(true);
    expect(browserTools.filter((tool) => tool.readOnly).map((tool) => tool.tool)).toContain("browser_find");
  });

  it("finds what the server found, word for word, on every recorded search", () => {
    let searches = 0;
    for (const page of Object.values(recording.pages)) {
      for (const [query, found] of Object.entries(page.finds)) {
        expect(text(findIn(yamlOf(page.snapshot), { text: query }))).toBe(found);
        searches += 1;
      }
    }
    expect(searches).toBeGreaterThanOrEqual(10);
  });

  it("refuses a search without a text or with both, as the server does", () => {
    expect(findIn("", {}).isError).toBe(true);
    expect(findIn("", { text: "a", regex: "b" }).isError).toBe(true);
    expect(text(findIn("- heading \"Refunds\"", { regex: "/refunds/i", maxResults: 1 }))).toContain('Found 1 match for /refunds/i:');
  });

  it("plays back a page, its depths and the whole of it, and an address it doesn't know as one that doesn't resolve", () => {
    const browser = scriptedBrowser();
    const changelog = recording.pages["https://docs.paylane.example/changelog"]!;
    expect(withoutNumbers(text(browser.call("browser_navigate", { url: "https://docs.paylane.example/changelog" })))).toBe(withoutNumbers(changelog.navigate));
    expect(text(browser.call("browser_snapshot", { depth: 4 }))).toBe(changelog.depths["4"]);
    expect(yamlOf(text(browser.call("browser_snapshot", { depth: 30 })))).toBe(yamlOf(changelog.snapshot));
    expect(withoutNumbers(text(browser.call("browser_snapshot", {})))).toBe(withoutNumbers(changelog.snapshot));
    const nowhere = browser.call("browser_navigate", { url: "https://nowhere.example/x" });
    expect(nowhere.isError).toBe(true);
    expect(text(nowhere)).toContain("net::ERR_NAME_NOT_RESOLVED at https://nowhere.example/x");
  });

  it("takes an address without a scheme as https, as the server does", () => {
    const browser = scriptedBrowser();
    expect(text(browser.call("browser_navigate", { url: "status.paylane.example" }))).toContain("- Page URL: https://status.paylane.example/");
  });

  it("follows a link it's asked to click, and goes back", () => {
    const browser = scriptedBrowser();
    browser.call("browser_navigate", { url: "https://docs.paylane.example/" });
    const ref = /link "Webhooks guide" \[ref=(\w+)\]/.exec(recording.pages["https://docs.paylane.example/"]!.snapshot)![1]!;
    const clicked = text(browser.call("browser_click", { element: "Webhooks guide", target: ref }));
    expect(clicked).toContain("getByRole('link', { name: 'Webhooks guide', exact: true })");
    expect(clicked).toContain("- Page URL: https://docs.paylane.example/guides/webhooks");
    expect(text(browser.call("browser_find", { text: "72 hours" }))).toBe(recording.pages["https://docs.paylane.example/guides/webhooks"]!.finds["72 hours"]);
    expect(text(browser.call("browser_navigate_back", {}))).toContain("- Page URL: https://docs.paylane.example/");
    expect(browser.call("browser_click", { target: "e99999" }).isError).toBe(true);
  });

  it("answers a tool it has nothing recorded for with an error that says so", () => {
    const answer = scriptedBrowser().call("browser_take_screenshot", {});
    expect(answer.isError).toBe(true);
    expect(text(answer)).toContain("has no answer recorded for browser_take_screenshot");
  });

  it("plays back only the script that reads the whole page's text, and runs none", () => {
    const browser = scriptedBrowser();
    browser.call("browser_navigate", { url: "https://forms.paylane.example/beta" });
    expect(text(browser.call("browser_evaluate", { function: "() => document.body.innerText" }))).toBe(recording.pages["https://forms.paylane.example/beta"]!.text);
    expect(browser.call("browser_evaluate", { function: "() => document.querySelector('main').innerText" }).isError).toBe(true);
    expect(browser.call("browser_evaluate", { function: "(el) => el.innerText", target: "f5e4" }).isError).toBe(true);
    expect(readsWholePageText({ function: "() => document.documentElement.textContent.slice(0, 6000)" })).toBe(true);
  });
});
