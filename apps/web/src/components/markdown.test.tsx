import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown";

const html = (text: string) => renderToStaticMarkup(<Markdown>{text}</Markdown>);

describe("Markdown", () => {
  it("renders what the sync's conversion produces", () => {
    const output = html("## Heading\n\nSome **bold** text\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(output).toContain("<h2>Heading</h2>");
    expect(output).toContain("<strong>bold</strong>");
    expect(output).toContain("<li>one</li>");
    expect(output).toContain("<table>");
  });

  it("shows literal text like <tag> as text, in a sentence", () => {
    const output = html("Wrap it in a <tag> first.");
    expect(output).toContain("&lt;tag&gt;");
    expect(output).not.toContain("<tag>");
  });

  it("never creates elements from raw HTML", () => {
    for (const text of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", '<div onclick="alert(1)">x</div>', "<iframe src=https://example.com></iframe>"]) {
      const output = html(text);
      expect(output, text).not.toMatch(/<(script|img|div onclick|iframe)/);
    }
  });

  it("shows an image stored here, but no link to a path of the app", () => {
    expect(html("![image.png](/api/attachments/att_1)")).toContain('<img src="/api/attachments/att_1" alt="image.png"/>');
    expect(html("![x](/api/meta)")).not.toContain('src="/api/meta"');
    expect(html("[file](/api/attachments/att_1)")).not.toContain('href="/api/attachments/att_1"');
  });

  it("keeps code samples as code", () => {
    expect(html("Use `<b>` here")).toContain("<code>&lt;b&gt;</code>");
  });

  it("opens links in a new tab, without giving that tab access to this one", () => {
    expect(html("[site](https://example.com)")).toBe(
      '<div class="markdown"><p><a href="https://example.com" target="_blank" rel="noreferrer noopener">site</a></p></div>',
    );
  });

  it("strips links that could run something", () => {
    for (const url of ["javascript:alert(1)", "data:text/html,x", "vbscript:x"]) {
      const output = html(`[click](${url})`);
      expect(output, url).not.toContain(url.split(":")[0] + ":");
      expect(output, url).toContain("<span>click</span>");
      expect(output, url).not.toContain("<a");
    }
  });
});
