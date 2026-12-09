/**
 * Items the agent names in its answers, so the chat can make each a link that opens the item
 * in the details beside the page. The agent writes ids the way the
 * tools show them, #1207 and SHOP-14 (apps/agent/src/prompt.ts), and sometimes a link into the
 * app with the item as `focus`.
 *
 * Only what can be an item here counts: #<number> when Azure DevOps is connected, and
 * KEY-<number> for a Jira project the app syncs, so words like UTF-8 or ISO-8601 stay words.
 */
import type { Meta } from "@planner/core";

export interface ItemRefContext {
  ado: boolean;
  jiraKeys: ReadonlySet<string>;
}

export interface ItemRef {
  start: number;
  end: number;
  id: string;
}

/** What the synced projects allow. */
export function itemRefContext(meta: Meta | undefined): ItemRefContext {
  const projects = meta?.projects ?? [];
  return {
    ado: projects.some((project) => project.source === "azure-devops"),
    jiraKeys: new Set(projects.filter((project) => project.source === "jira").map((project) => project.key)),
  };
}

// Not inside a word, a web address's #fragment or an HTML entity (&#123;), and not running on into one.
const REF = /(?<![\w&/#-])(?:#(\d+)|([A-Z][A-Z0-9_]*)-(\d+))(?![\w-])/g;

/** The item ids in `text`, in order. */
export function findItemRefs(text: string, context: ItemRefContext): ItemRef[] {
  const refs: ItemRef[] = [];
  for (const match of text.matchAll(REF)) {
    const [whole, number, key, keyNumber] = match;
    const id = number !== undefined ? (context.ado ? `ado:${number}` : null) : key !== undefined && context.jiraKeys.has(key) ? `jira:${key}-${keyNumber}` : null;
    if (id) refs.push({ start: match.index, end: match.index + whole.length, id });
  }
  return refs;
}

/** A link into this app, such as /views/graph?focus=jira:SHOP-14: a path on this site, not another one's. */
export const isAppPath = (href: string): boolean => href.startsWith("/") && !href.startsWith("//");
