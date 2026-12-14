/**
 * Descriptions, written in the tools and converted to Markdown by the sync, and the agent's
 * answers.
 *
 * Raw HTML stays off: react-markdown builds React elements, and shows anything that
 * looks like a tag as the text it is. A description can hold literal text like
 * `<tag>` (docs/notes/ado-read-api.md), which should read as written and never run.
 * Nothing here uses dangerouslySetInnerHTML, and links can only go to web addresses.
 *
 * The agent's answers (`items`) also link the items they name: each id (#1207, SHOP-14) opens
 * the item (lib/item-refs.ts), and the links it writes into the app work (ItemAnchor).
 *
 * Fenced code, in both, is shadcn's Code Block (code.tsx), coloured when the fence names a
 * language and with its copy button.
 */
import { isStoredFilePath } from "@planner/core";
import { useRouter } from "@tanstack/react-router";
import { memo, useMemo, type MouseEvent, type ReactNode } from "react";
import ReactMarkdown, { type Components, type ExtraProps, type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Code } from "@/components/code";
import { FocusLink } from "@/lib/details";
import { safeUrl } from "@/lib/format";
import { findItemRefs, isAppPath, type ItemRefContext } from "@/lib/item-refs";

type HastNode = NonNullable<ExtraProps["node"]>["children"][number];

/** A node's text, as it was written. */
const textOf = (node: HastNode): string => (node.type === "text" ? node.value : "children" in node ? node.children.map(textOf).join("") : "");

/** A fenced block of code: its text and the language its fence names (```ts), in the Code Block. */
function FencedCode({ node }: ExtraProps) {
  const code = node?.children.find((child) => child.type === "element" && child.tagName === "code");
  if (!code || code.type !== "element") return null;
  const classes = code.properties.className;
  const language = Array.isArray(classes) ? classes.map(String).find((name) => name.startsWith("language-"))?.slice("language-".length) : undefined;
  return <Code code={textOf(code)} language={language} wrap />;
}

const components: Components = {
  pre: FencedCode,
  // urlTransform below empties a link it won't allow, and that leaves its words as plain text.
  a: ({ node: _node, href, children, ...props }) =>
    href ? (
      <a {...props} href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
};

const plugins = [remarkGfm];

/** Web addresses, and an image stored here that a description shows until Apply sends it (lib/description-images.ts). */
const descriptionUrl = (url: string, key: string) => safeUrl(url) ?? (key === "src" && isStoredFilePath(url) ? url : "");

/** Memoized: converting Markdown is the costly part of a chat message, and the conversation renders on every key press and every streamed word. */
export const Markdown = memo(function Markdown({ children, items }: { children: string; items?: ItemRefContext | undefined }) {
  if (items) return <AgentMarkdown items={items}>{children}</AgentMarkdown>;
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={descriptionUrl}>
        {children}
      </ReactMarkdown>
    </div>
  );
});

// ---------------------------------------------------------------------------
// The agent's answers
// ---------------------------------------------------------------------------

/** The parts of the Markdown tree this needs (mdast). */
interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
  data?: { hProperties?: Record<string, string> };
}

/** Where an id is only text: code, and what's already a link. */
const NOT_LINKED = new Set(["link", "linkReference", "inlineCode", "code", "definition", "html"]);

/** Each item id in the text becomes a link carrying the item (`data-item`), which ItemAnchor opens. */
function linkItems(node: MdNode, context: ItemRefContext): void {
  if (!node.children) return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && child.value) return splitAtItems(child.value, context);
    if (!NOT_LINKED.has(child.type)) linkItems(child, context);
    return [child];
  });
}

function splitAtItems(value: string, context: ItemRefContext): MdNode[] {
  const refs = findItemRefs(value, context);
  if (refs.length === 0) return [{ type: "text", value }];
  const parts: MdNode[] = [];
  let at = 0;
  for (const ref of refs) {
    if (ref.start > at) parts.push({ type: "text", value: value.slice(at, ref.start) });
    parts.push({ type: "link", url: "", data: { hProperties: { dataItem: ref.id } }, children: [{ type: "text", value: value.slice(ref.start, ref.end) }] });
    at = ref.end;
  }
  if (at < value.length) parts.push({ type: "text", value: value.slice(at) });
  return parts;
}

type Plugins = NonNullable<Options["remarkPlugins"]>;

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

/** A link into the app that isn't about one item: it opens in place, without loading the page again. */
function AppLink({ href, children }: { href: string; children: ReactNode }) {
  const router = useRouter();
  return (
    <a
      href={href}
      onClick={(event) => {
        if (!plainClick(event)) return;
        event.preventDefault();
        void router.navigate({ href });
      }}
    >
      {children}
    </a>
  );
}

/** An id opens its item in the details beside the page. A link into the app goes where it says. */
function ItemAnchor({ href, item, children }: { href: string | undefined; item: string | undefined; children: ReactNode }) {
  if (item) {
    return (
      <FocusLink id={item} title="Open it in the details">
        {children}
      </FocusLink>
    );
  }
  if (href && isAppPath(href)) return <AppLink href={href}>{children}</AppLink>;
  return href ? (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

const agentComponents: Components = {
  pre: FencedCode,
  a: ({ href, children, ...props }) => {
    const item = (props as Record<string, unknown>)["data-item"];
    return (
      <ItemAnchor href={href} item={typeof item === "string" ? item : undefined}>
        {children}
      </ItemAnchor>
    );
  },
};

// Web addresses, and paths in this app.
const agentUrl = (url: string) => safeUrl(url) ?? (isAppPath(url) ? url : "");

function AgentMarkdown({ children, items }: { children: string; items: ItemRefContext }) {
  const remarkPlugins = useMemo<Plugins>(() => [remarkGfm, () => (tree: MdNode) => linkItems(tree, items)], [items]);
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} components={agentComponents} urlTransform={agentUrl}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
