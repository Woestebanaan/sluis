/**
 * Atlassian Document Format to and from Markdown (PLAN.md section 4). Reading goes
 * through adfToMarkdown; writing a description goes through markdownToAdf.
 *
 * Handles the nodes Jira's editor produces. An unknown node keeps its text and
 * children, so a new node type loses formatting at worst, never content.
 * Node reference: https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/
 */
import { Lexer, type Token, type Tokens } from "marked";

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
}

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** Escapes what would otherwise turn plain text into formatting. */
function escapeText(text: string): string {
  return text.replace(/([\\`*[\]])/g, "\\$1").replace(/(^|\s)_(?=\S)|(?<=\S)_(?=\s|$)/g, (match) => match.replace("_", "\\_"));
}

/** Plain text that starts a line can read as a heading, list or quote. */
function escapeLineStart(text: string): string {
  return text.replace(/^(\s*)(#{1,6}\s|[-+]\s|>|\d+[.)]\s)/, (_, space: string, marker: string) => `${space}\\${marker}`);
}

function renderText(node: AdfNode): string {
  const marks = node.marks ?? [];
  const isCode = marks.some((mark) => mark.type === "code");
  let text = node.text ?? "";
  if (!text) return "";
  if (isCode) {
    const fence = text.includes("`") ? "``" : "`";
    text = `${fence}${text}${fence}`;
  } else {
    text = escapeText(text);
  }
  // Formatting goes on the words, not on surrounding spaces, or Markdown won't read it.
  const [, lead = "", core = "", trail = ""] = text.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? [];
  let out = core;
  for (const mark of marks) {
    if (mark.type === "strong") out = `**${out}**`;
    else if (mark.type === "em") out = `*${out}*`;
    else if (mark.type === "strike") out = `~~${out}~~`;
    else if (mark.type === "link") {
      const href = str(mark.attrs?.href);
      if (href) out = `[${out}](${href})`;
    }
  }
  return `${lead}${out}${trail}`;
}

function renderInline(nodes: AdfNode[] | undefined): string {
  return (nodes ?? [])
    .map((node) => {
      switch (node.type) {
        case "text":
          return renderText(node);
        case "hardBreak":
          return "  \n";
        case "mention":
          return str(node.attrs?.text) ?? "";
        case "emoji":
          return str(node.attrs?.text) ?? str(node.attrs?.shortName) ?? "";
        case "inlineCard":
        case "blockCard":
        case "embedCard": {
          const url = str(node.attrs?.url);
          return url ? `<${url}>` : "";
        }
        case "date": {
          const timestamp = Number(node.attrs?.timestamp);
          return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : "";
        }
        case "status":
          return str(node.attrs?.text) ?? "";
        default:
          return node.text ? escapeText(node.text) : renderInline(node.content);
      }
    })
    .join("");
}

/** Indents every line after the first, for content inside a list item. */
const indent = (text: string, by: string) => text.replace(/\n(?=.)/g, `\n${by}`);

function renderList(node: AdfNode, marker: (index: number) => string): string {
  return (node.content ?? [])
    .map((item, index) => {
      const prefix = marker(index);
      return `${prefix}${indent(renderBlocks(item.content), " ".repeat(prefix.length))}`;
    })
    .join("\n");
}

function renderTable(node: AdfNode): string {
  const rows = (node.content ?? []).map((row) =>
    (row.content ?? []).map((cell) => renderBlocks(cell.content).replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")),
  );
  const [header, ...body] = rows;
  if (!header) return "";
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...body.map(line)].join("\n");
}

function renderBlock(node: AdfNode): string {
  switch (node.type) {
    case "paragraph":
      return escapeLineStart(renderInline(node.content));
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
      return `${"#".repeat(level)} ${renderInline(node.content)}`;
    }
    case "bulletList":
      return renderList(node, () => "- ");
    case "orderedList": {
      const start = Number(node.attrs?.order) || 1;
      return renderList(node, (index) => `${start + index}. `);
    }
    case "taskList":
      return (node.content ?? [])
        .map((item) => `- [${item.attrs?.state === "DONE" ? "x" : " "}] ${renderInline(item.content)}`)
        .join("\n");
    case "decisionList":
      return (node.content ?? []).map((item) => `- ${renderInline(item.content)}`).join("\n");
    case "codeBlock": {
      const text = (node.content ?? []).map((child) => child.text ?? "").join("");
      const fence = text.includes("```") ? "````" : "```";
      return `${fence}${str(node.attrs?.language) ?? ""}\n${text}\n${fence}`;
    }
    case "blockquote":
    case "panel":
      return renderBlocks(node.content)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "rule":
      return "---";
    case "table":
      return renderTable(node);
    case "expand":
    case "nestedExpand": {
      const title = str(node.attrs?.title);
      return [title ? `**${escapeText(title)}**` : "", renderBlocks(node.content)].filter(Boolean).join("\n\n");
    }
    case "mediaSingle":
    case "mediaGroup":
      return "[attachment]";
    case "blockCard":
    case "embedCard":
      return renderInline([node]);
    default: {
      // Unknown block: keep whatever it holds. Children may be blocks or inline nodes.
      if (node.text) return escapeText(node.text);
      const children = node.content ?? [];
      return children.some((child) => child.type === "text" || child.type === "hardBreak")
        ? renderInline(children)
        : renderBlocks(children);
    }
  }
}

function renderBlocks(nodes: AdfNode[] | undefined): string {
  return (nodes ?? [])
    .map(renderBlock)
    .filter((block) => block.trim() !== "")
    .join("\n\n");
}

/** Converts an ADF document to Markdown. Anything that isn't a document gives undefined. */
export function adfToMarkdown(doc: unknown): string | undefined {
  if (!doc || typeof doc !== "object") return undefined;
  const markdown = renderBlocks((doc as AdfNode).content).trim();
  return markdown === "" ? undefined : markdown;
}

// ---------------------------------------------------------------------------
// Markdown to ADF
// ---------------------------------------------------------------------------

type Mark = { type: "strong" | "em" | "strike" | "code" } | { type: "link"; attrs: { href: string } };

export interface AdfDocument {
  type: "doc";
  version: 1;
  content: AdfNode[];
}

/** Links keep only web and mail addresses. Anything else, such as javascript:, stays as text. */
function safeHref(href: string): string | undefined {
  return /^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : undefined;
}

/** A code mark can only go with a link, so code wins over the rest. */
function withMark(marks: readonly Mark[], mark: Mark): Mark[] {
  if (marks.some((m) => m.type === "code")) return mark.type === "link" ? [...marks, mark] : [...marks];
  if (mark.type === "code") return [...marks.filter((m) => m.type === "link"), mark];
  return marks.some((m) => m.type === mark.type) ? [...marks] : [...marks, mark];
}

function textNode(text: string, marks: readonly Mark[]): AdfNode[] {
  // A newline inside a paragraph is a soft break: a space, as Markdown shows it.
  const value = text.replace(/\n/g, " ");
  if (value === "") return [];
  return [{ type: "text", text: value, ...(marks.length > 0 ? { marks: marks.map((m) => ({ ...m })) } : {}) }];
}

/** Adjacent text nodes with the same marks become one, which is how Jira's editor stores them. */
function mergeText(nodes: AdfNode[]): AdfNode[] {
  const merged: AdfNode[] = [];
  for (const node of nodes) {
    const last = merged.at(-1);
    if (last?.type === "text" && node.type === "text" && JSON.stringify(last.marks ?? []) === JSON.stringify(node.marks ?? [])) {
      last.text = `${last.text ?? ""}${node.text ?? ""}`;
    } else {
      merged.push({ ...node });
    }
  }
  return merged;
}

function inlineNodes(tokens: readonly Token[] | undefined, marks: readonly Mark[] = []): AdfNode[] {
  const nodes: AdfNode[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case "text":
        if (token.tokens && token.tokens.length > 0) nodes.push(...inlineNodes(token.tokens, marks));
        else nodes.push(...textNode(token.text, marks));
        break;
      case "escape":
        nodes.push(...textNode(token.text, marks));
        break;
      case "strong":
        nodes.push(...inlineNodes(token.tokens, withMark(marks, { type: "strong" })));
        break;
      case "em":
        nodes.push(...inlineNodes(token.tokens, withMark(marks, { type: "em" })));
        break;
      case "del":
        nodes.push(...inlineNodes(token.tokens, withMark(marks, { type: "strike" })));
        break;
      case "codespan":
        nodes.push(...textNode(token.text, withMark(marks, { type: "code" })));
        break;
      case "br":
        nodes.push({ type: "hardBreak" });
        break;
      case "link": {
        const href = safeHref((token as Tokens.Link).href);
        nodes.push(...inlineNodes(token.tokens, href ? withMark(marks, { type: "link", attrs: { href } }) : marks));
        break;
      }
      case "image": {
        // ADF images are attachments, which need an upload. A link to the picture keeps it reachable.
        const image = token as Tokens.Image;
        const href = safeHref(image.href);
        nodes.push(...textNode(image.text || image.href, href ? withMark(marks, { type: "link", attrs: { href } }) : marks));
        break;
      }
      default:
        // Raw HTML and anything new stays as the text it was written as. Jira shows it, and runs nothing.
        nodes.push(...textNode(token.raw, marks));
    }
  }
  return mergeText(nodes);
}

function paragraph(tokens: readonly Token[] | undefined): AdfNode {
  const content = inlineNodes(tokens);
  return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" };
}

let taskIds = 0;

function listNode(list: Tokens.List): AdfNode {
  if (list.items.length > 0 && list.items.every((item) => item.task)) {
    return {
      type: "taskList",
      attrs: { localId: `task-list-${++taskIds}` },
      content: list.items.map((item) => ({
        type: "taskItem",
        attrs: { localId: `task-${++taskIds}`, state: item.checked ? "DONE" : "TODO" },
        content: inlineNodes(item.tokens.filter((t) => t.type !== "checkbox" && t.type !== "list").flatMap((t) => ("tokens" in t && t.tokens ? t.tokens : [t]))),
      })),
    };
  }
  const items: AdfNode[] = list.items.map((item) => {
    const content = blockNodes(item.tokens.filter((t) => t.type !== "checkbox"));
    // A list item has to start with a paragraph, a list or a code block.
    return { type: "listItem", content: content.length > 0 ? content : [{ type: "paragraph" }] };
  });
  return list.ordered
    ? { type: "orderedList", attrs: { order: typeof list.start === "number" ? list.start : 1 }, content: items }
    : { type: "bulletList", content: items };
}

function tableNode(table: Tokens.Table): AdfNode {
  const cell = (type: "tableHeader" | "tableCell") => (c: Tokens.TableCell): AdfNode => ({ type, content: [paragraph(c.tokens)] });
  return {
    type: "table",
    attrs: { isNumberColumnEnabled: false, layout: "default" },
    content: [
      { type: "tableRow", content: table.header.map(cell("tableHeader")) },
      ...table.rows.map((row) => ({ type: "tableRow", content: row.map(cell("tableCell")) })),
    ],
  };
}

function blockNodes(tokens: readonly Token[]): AdfNode[] {
  const nodes: AdfNode[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "def":
        break;
      case "paragraph":
        nodes.push(paragraph(token.tokens));
        break;
      case "text":
        // Tight list items hold their text as a block-level text token.
        nodes.push(paragraph(token.tokens ?? [token]));
        break;
      case "heading":
        nodes.push({ type: "heading", attrs: { level: Math.min(6, Math.max(1, (token as Tokens.Heading).depth)) }, content: inlineNodes(token.tokens) });
        break;
      case "code": {
        const code = token as Tokens.Code;
        nodes.push({
          type: "codeBlock",
          ...(code.lang ? { attrs: { language: code.lang } } : {}),
          ...(code.text ? { content: [{ type: "text", text: code.text }] } : {}),
        });
        break;
      }
      case "blockquote": {
        const content = blockNodes(token.tokens ?? []);
        if (content.length > 0) nodes.push({ type: "blockquote", content });
        break;
      }
      case "list":
        nodes.push(listNode(token as Tokens.List));
        break;
      case "table":
        nodes.push(tableNode(token as Tokens.Table));
        break;
      case "hr":
        nodes.push({ type: "rule" });
        break;
      default: {
        // Raw HTML blocks and anything new: keep the text, as written.
        const text = token.raw.trim();
        if (text) nodes.push({ type: "paragraph", content: [{ type: "text", text }] });
      }
    }
  }
  return nodes;
}

/**
 * Converts Markdown to an ADF document for Jira. Empty text gives null, which is
 * how Jira clears a description. Raw HTML is kept as text, never as markup.
 */
export function markdownToAdf(markdown: string | null | undefined): AdfDocument | null {
  if (!markdown || markdown.trim() === "") return null;
  taskIds = 0;
  const content = blockNodes(new Lexer({ gfm: true }).lex(markdown));
  return content.length > 0 ? { type: "doc", version: 1, content } : null;
}
