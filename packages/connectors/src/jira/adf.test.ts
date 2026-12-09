import { describe, expect, it } from "vitest";
import { adfToMarkdown, markdownToAdf } from "./adf";

const doc = (...content: unknown[]) => ({ type: "doc", version: 1, content });
const text = (value: string, ...marks: unknown[]) => ({ type: "text", text: value, ...(marks.length ? { marks } : {}) });
const p = (...content: unknown[]) => ({ type: "paragraph", content });
const li = (...content: unknown[]) => ({ type: "listItem", content });

describe("adfToMarkdown", () => {
  it("gives undefined for nothing", () => {
    expect(adfToMarkdown(null)).toBeUndefined();
    expect(adfToMarkdown(undefined)).toBeUndefined();
    expect(adfToMarkdown("a string")).toBeUndefined();
    expect(adfToMarkdown(doc())).toBeUndefined();
    expect(adfToMarkdown(doc(p()))).toBeUndefined();
  });

  it("converts paragraphs and headings", () => {
    expect(adfToMarkdown(doc({ type: "heading", attrs: { level: 3 }, content: [text("Title")] }, p(text("One")), p(text("Two"))))).toBe(
      "### Title\n\nOne\n\nTwo",
    );
  });

  it("converts text marks", () => {
    expect(
      adfToMarkdown(
        doc(
          p(
            text("bold", { type: "strong" }),
            text(" "),
            text("em", { type: "em" }),
            text(" "),
            text("gone", { type: "strike" }),
            text(" "),
            text("x = 1", { type: "code" }),
            text(" "),
            text("site", { type: "link", attrs: { href: "https://example.com" } }),
          ),
        ),
      ),
    ).toBe("**bold** *em* ~~gone~~ `x = 1` [site](https://example.com)");
  });

  it("combines marks, and keeps surrounding spaces outside them", () => {
    expect(adfToMarkdown(doc(p(text("a"), text(" both ", { type: "strong" }, { type: "em" }), text("b"))))).toBe("a ***both*** b");
  });

  it("converts nested lists", () => {
    const nested = {
      type: "bulletList",
      content: [li(p(text("inner one"))), li(p(text("inner two")))],
    };
    expect(adfToMarkdown(doc({ type: "bulletList", content: [li(p(text("outer")), nested), li(p(text("second")))] }))).toBe(
      "- outer\n\n  - inner one\n  - inner two\n- second",
    );
  });

  it("numbers ordered lists from their start", () => {
    expect(adfToMarkdown(doc({ type: "orderedList", attrs: { order: 3 }, content: [li(p(text("c"))), li(p(text("d")))] }))).toBe("3. c\n4. d");
  });

  it("converts code blocks and doesn't escape inside them", () => {
    expect(adfToMarkdown(doc({ type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = b * c;")] }))).toBe(
      "```ts\nconst a = b * c;\n```",
    );
  });

  it("converts quotes, panels, rules and hard breaks", () => {
    expect(adfToMarkdown(doc({ type: "blockquote", content: [p(text("said"))] }))).toBe("> said");
    expect(adfToMarkdown(doc({ type: "panel", attrs: { panelType: "info" }, content: [p(text("note"))] }))).toBe("> note");
    expect(adfToMarkdown(doc(p(text("a")), { type: "rule" }, p(text("b"))))).toBe("a\n\n---\n\nb");
    expect(adfToMarkdown(doc(p(text("a"), { type: "hardBreak" }, text("b"))))).toBe("a  \nb");
  });

  it("converts mentions, emoji, cards, dates and status", () => {
    expect(
      adfToMarkdown(
        doc(
          p(
            { type: "mention", attrs: { id: "abc", text: "@Sanne" } },
            text(" "),
            { type: "emoji", attrs: { shortName: ":tada:", text: "🎉" } },
            text(" "),
            { type: "inlineCard", attrs: { url: "https://example.com/a" } },
            text(" "),
            { type: "date", attrs: { timestamp: "1793952000000" } },
            text(" "),
            { type: "status", attrs: { text: "ON HOLD", color: "red" } },
          ),
        ),
      ),
    ).toBe("@Sanne 🎉 <https://example.com/a> 2026-11-06 ON HOLD");
  });

  it("converts tables", () => {
    const cell = (type: string, value: string) => ({ type, content: [p(text(value))] });
    expect(
      adfToMarkdown(
        doc({
          type: "table",
          content: [
            { type: "tableRow", content: [cell("tableHeader", "Name"), cell("tableHeader", "Note")] },
            { type: "tableRow", content: [cell("tableCell", "a"), cell("tableCell", "x|y")] },
          ],
        }),
      ),
    ).toBe("| Name | Note |\n| --- | --- |\n| a | x\\|y |");
  });

  it("converts task lists, and shows attachments rather than dropping them", () => {
    expect(
      adfToMarkdown(
        doc(
          {
            type: "taskList",
            content: [
              { type: "taskItem", attrs: { state: "DONE" }, content: [text("done")] },
              { type: "taskItem", attrs: { state: "TODO" }, content: [text("open")] },
            ],
          },
          { type: "mediaSingle", content: [{ type: "media", attrs: { id: "x" } }] },
        ),
      ),
    ).toBe("- [x] done\n- [ ] open\n\n[attachment]");
  });

  it("escapes what would otherwise become formatting", () => {
    expect(adfToMarkdown(doc(p(text("2 * 3 and [not a link] and `tick`"))))).toBe("2 \\* 3 and \\[not a link\\] and \\`tick\\`");
    expect(adfToMarkdown(doc(p(text("# not a heading"))))).toBe("\\# not a heading");
    expect(adfToMarkdown(doc(p(text("- not a list"))))).toBe("\\- not a list");
    expect(adfToMarkdown(doc(p(text("1. not a list"))))).toBe("\\1. not a list");
  });

  it("leaves underscores inside words alone", () => {
    expect(adfToMarkdown(doc(p(text("snake_case_name stays"))))).toBe("snake_case_name stays");
  });

  it("keeps the text of a node it doesn't know", () => {
    expect(adfToMarkdown(doc({ type: "someNewBlock", content: [p(text("kept"))] }))).toBe("kept");
    expect(adfToMarkdown(doc({ type: "someNewInline", content: [text("kept too")] }))).toBe("kept too");
    expect(adfToMarkdown(doc(p({ type: "unknownInline", content: [text("inner")] })))).toBe("inner");
    expect(adfToMarkdown(doc(p({ type: "unknownWithText", text: "direct" })))).toBe("direct");
  });
});

describe("markdownToAdf", () => {
  it("gives null for nothing, which clears a description in Jira", () => {
    expect(markdownToAdf("")).toBeNull();
    expect(markdownToAdf("   \n\n ")).toBeNull();
    expect(markdownToAdf(undefined)).toBeNull();
  });

  it("writes paragraphs, headings and marks the way Jira's editor stores them", () => {
    expect(markdownToAdf("## Plan\n\nShip **this** *now*, ~~not~~ `later`.\nSame paragraph.")).toEqual(
      doc(
        { type: "heading", attrs: { level: 2 }, content: [text("Plan")] },
        p(
          text("Ship "),
          text("this", { type: "strong" }),
          text(" "),
          text("now", { type: "em" }),
          text(", "),
          text("not", { type: "strike" }),
          text(" "),
          text("later", { type: "code" }),
          text(". Same paragraph."),
        ),
      ),
    );
  });

  it("keeps a code mark alone, apart from a link, as ADF requires", () => {
    expect(markdownToAdf("**`x`** and [`y`](https://e.com)")).toEqual(
      doc(p(text("x", { type: "code" }), text(" and "), text("y", { type: "link", attrs: { href: "https://e.com" } }, { type: "code" }))),
    );
  });

  it("drops links to anything but web and mail addresses, and keeps their text", () => {
    expect(markdownToAdf("[run](javascript:alert(1)) [mail](mailto:a@b.c)")).toEqual(
      doc(p(text("run "), text("mail", { type: "link", attrs: { href: "mailto:a@b.c" } }))),
    );
  });

  it("keeps raw HTML as text, never as markup", () => {
    expect(markdownToAdf("Wrap it in a <tag> first.")).toEqual(doc(p(text("Wrap it in a <tag> first."))));
    expect(markdownToAdf("<script>alert(1)</script>")).toEqual(doc(p(text("<script>alert(1)</script>"))));
  });

  it("writes lists, nested lists, code blocks, quotes, rules and tables", () => {
    const adf = markdownToAdf("- one\n- two\n  1. inner\n\n```ts\nconst a = 1;\n```\n\n> said\n\n---\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(adf).toEqual(
      doc(
        {
          type: "bulletList",
          content: [li(p(text("one"))), li(p(text("two")), { type: "orderedList", attrs: { order: 1 }, content: [li(p(text("inner")))] })],
        },
        { type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = 1;")] },
        { type: "blockquote", content: [p(text("said"))] },
        { type: "rule" },
        {
          type: "table",
          attrs: { isNumberColumnEnabled: false, layout: "default" },
          content: [
            { type: "tableRow", content: [{ type: "tableHeader", content: [p(text("a"))] }, { type: "tableHeader", content: [p(text("b"))] }] },
            { type: "tableRow", content: [{ type: "tableCell", content: [p(text("1"))] }, { type: "tableCell", content: [p(text("2"))] }] },
          ],
        },
      ),
    );
  });

  it("writes task lists with the ids ADF needs", () => {
    expect(markdownToAdf("- [x] done\n- [ ] open")).toEqual(
      doc({
        type: "taskList",
        attrs: { localId: "task-list-1" },
        content: [
          { type: "taskItem", attrs: { localId: "task-2", state: "DONE" }, content: [text("done")] },
          { type: "taskItem", attrs: { localId: "task-3", state: "TODO" }, content: [text("open")] },
        ],
      }),
    );
  });

  it("comes back as the same Markdown when read", () => {
    for (const markdown of [
      "### Title\n\nOne **two** *three* ~~four~~ `five`",
      "1. first\n2. second",
      "```js\nlet x = 1;\n```",
      "> quoted\n\n---",
      "Line one  \nline two",
      "[a link](https://example.com/docs)",
      "| a | b |\n| --- | --- |\n| 1 | 2 |",
      "- [x] done\n- [ ] open",
    ]) {
      expect(adfToMarkdown(markdownToAdf(markdown))).toBe(markdown);
    }
  });

  it("keeps a nested list the same through a read and a write", () => {
    // The reader puts a blank line before a nested list. That's the same list in Markdown.
    const adf = markdownToAdf("- a\n- b\n  - c");
    expect(markdownToAdf(adfToMarkdown(adf))).toEqual(adf);
  });
});
