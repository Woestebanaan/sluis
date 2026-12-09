import { describe, expect, it } from "vitest";
import { htmlToMarkdown, markdownToHtml } from "./html";

describe("markdownToHtml", () => {
  it("gives an empty string for nothing, which clears the field", () => {
    expect(markdownToHtml("")).toBe("");
    expect(markdownToHtml("  \n ")).toBe("");
    expect(markdownToHtml(null)).toBe("");
  });

  it("writes the usual Markdown as HTML", () => {
    expect(markdownToHtml("## Plan\n\nShip **this** *now*.\n\n- one\n- two")).toBe(
      "<h2>Plan</h2>\n<p>Ship <strong>this</strong> <em>now</em>.</p>\n<ul>\n<li>one</li>\n<li>two</li>\n</ul>",
    );
  });

  it("shows raw HTML as text and runs nothing", () => {
    expect(markdownToHtml("Wrap it in a <tag> first.")).toBe("<p>Wrap it in a &lt;tag&gt; first.</p>");
    expect(markdownToHtml("<script>alert(1)</script>")).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(markdownToHtml("<img src=x onerror=alert(1)>")).not.toContain("<img");
  });

  it("keeps web and mail links, and only the text of anything else", () => {
    expect(markdownToHtml("[docs](https://example.com/a?b=1&c=2)")).toBe('<p><a href="https://example.com/a?b=1&amp;c=2">docs</a></p>');
    expect(markdownToHtml("[run](javascript:alert(1))")).toBe("<p>run</p>");
  });

  it("turns a picture into a link to it", () => {
    expect(markdownToHtml("![chart](https://example.com/c.png)")).toBe('<p><a href="https://example.com/c.png">chart</a></p>');
  });

  it("shows the pictures it's told to inline, and keeps the rest links", () => {
    const own = (url: string) => url.startsWith("https://dev.azure.com/org/");
    expect(markdownToHtml("![flow](https://dev.azure.com/org/_apis/wit/attachments/g1?fileName=flow.png)\n\n![chart](https://example.com/c.png)", { inlineImage: own })).toBe(
      '<p><img src="https://dev.azure.com/org/_apis/wit/attachments/g1?fileName=flow.png" alt="flow"></p>\n<p><a href="https://example.com/c.png">chart</a></p>',
    );
    // An image Azure DevOps shows, read here and written back, is the same image again.
    const html = '<p><img src="https://dev.azure.com/org/_apis/wit/attachments/g1?fileName=flow.png" alt="flow"></p>';
    expect(markdownToHtml(htmlToMarkdown(html), { inlineImage: own })).toBe(html);
    // An address it can't vouch for never becomes an image, whatever the check says.
    expect(markdownToHtml("![x](javascript:alert(1))", { inlineImage: () => true })).toBe("<p>x</p>");
  });

  it("escapes code", () => {
    expect(markdownToHtml("`a < b`")).toBe("<p><code>a &lt; b</code></p>");
  });

  it("writes the same HTML again after a read, so an unchanged description stays unchanged", () => {
    // The reader pads list markers ("-   one"). That's the same list in Markdown.
    for (const markdown of ["## Plan\n\nShip **this** *now*.", "- one\n- two", "1. first\n2. second", "[docs](https://example.com/docs)", "```\nlet x = 1;\n```"]) {
      const html = markdownToHtml(markdown);
      expect(markdownToHtml(htmlToMarkdown(html))).toBe(html);
    }
  });
});
