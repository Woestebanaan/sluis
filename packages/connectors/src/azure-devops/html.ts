/**
 * Azure DevOps stores descriptions as HTML. htmlToMarkdown reads them as Markdown,
 * and markdownToHtml writes Markdown back as HTML (PLAN.md section 8).
 */
import { Marked, type Tokens } from "marked";
import TurndownService from "turndown";

/**
 * The parts of a DOM node these rules look at. Written out because this package is
 * compiled by others that don't include the browser's types.
 */
interface DomNode {
  nodeName: string;
  parentNode?: DomNode | null;
  firstChild?: DomNode | null;
  childNodes?: ArrayLike<DomNode>;
  hasAttribute?(name: string): boolean;
  querySelectorAll?(selector: string): ArrayLike<unknown>;
}

const dom = (node: unknown) => node as DomNode;

function createTurndown(): TurndownService {
  const service = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
  });

  // A mention is a link with a dummy href. Keep the name, drop the link.
  service.addRule("mention", {
    filter: (node) => dom(node).nodeName === "A" && dom(node).hasAttribute?.("data-vss-mention") === true,
    replacement: (content) => content,
  });

  // Turndown has no table support of its own, and without this cells run together.
  service.addRule("tableCell", {
    filter: ["td", "th"],
    replacement: (content) => ` ${content.trim().replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")} |`,
  });
  service.addRule("tableRow", {
    filter: "tr",
    replacement: (content, node) => {
      const row = `|${content}\n`;
      const parent = dom(node).parentNode;
      const isHeader =
        parent?.nodeName === "THEAD" ||
        ((parent?.nodeName === "TABLE" || parent?.nodeName === "TBODY") && parent.firstChild === dom(node) && !hasHead(parent));
      if (!isHeader) return row;
      const cells = dom(node).querySelectorAll?.("td, th").length ?? 0;
      return `${row}|${" --- |".repeat(cells)}\n`;
    },
  });
  service.addRule("table", {
    filter: "table",
    replacement: (content) => `\n\n${content.trim()}\n\n`,
  });
  service.addRule("tableSection", {
    filter: ["thead", "tbody", "tfoot"],
    replacement: (content) => content,
  });
  return service;
}

function hasHead(section: DomNode): boolean {
  const table = section.nodeName === "TBODY" ? section.parentNode : section;
  return Array.from(table?.childNodes ?? []).some((child) => child.nodeName === "THEAD");
}

const turndown = createTurndown();

/** Converts HTML to Markdown. Empty input and markup with no content give undefined. */
export function htmlToMarkdown(html: string | null | undefined): string | undefined {
  if (!html || html.trim() === "") return undefined;
  const markdown = turndown.turndown(html).trim();
  return markdown === "" ? undefined : markdown;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Links keep only web and mail addresses. Anything else, such as javascript:, stays as text. */
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href.trim()) ? href.trim() : undefined);

/**
 * `inlineImage`: images at these addresses show in the item, as Azure DevOps shows its own: the
 * organization's attachment store. Any other image stays a link.
 */
const makeHtml = (inlineImage: (url: string) => boolean) =>
  new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      // Raw HTML in a description is text that happens to have angle brackets. Show it, never run it.
      html: ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text),
      link({ href, title, tokens }: Tokens.Link) {
        const inner = this.parser.parseInline(tokens);
        const safe = safeHref(href);
        if (!safe) return inner;
        return `<a href="${escapeHtml(safe)}"${title ? ` title="${escapeHtml(title)}"` : ""}>${inner}</a>`;
      },
      image({ href, text }: Tokens.Image) {
        const safe = safeHref(href);
        if (safe && inlineImage(safe)) return `<img src="${escapeHtml(safe)}" alt="${escapeHtml(text)}">`;
        // A picture on another site would load whenever someone opens the item. A link keeps it reachable.
        return safe ? `<a href="${escapeHtml(safe)}">${escapeHtml(text || safe)}</a>` : escapeHtml(text);
      },
    },
  });

const toHtml = makeHtml(() => false);

export interface MarkdownToHtmlOptions {
  /** Images at these addresses show inline: the organization's own attachments. Others become links. */
  inlineImage?: (url: string) => boolean;
}

/** Converts Markdown to HTML for an Azure DevOps text field. Empty text gives an empty string, which clears it. */
export function markdownToHtml(markdown: string | null | undefined, options: MarkdownToHtmlOptions = {}): string {
  if (!markdown || markdown.trim() === "") return "";
  const marked = options.inlineImage ? makeHtml(options.inlineImage) : toHtml;
  return (marked.parse(markdown, { async: false }) as string).trim();
}
