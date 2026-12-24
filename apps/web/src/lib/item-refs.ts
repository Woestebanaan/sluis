/**
 * Items the agent names in its answers, so the chat can make each a link that opens the item
 * in the details beside the page. The agent writes ids the way the
 * tools show them, #1207, SHOP-14 and acme/shop#12 (apps/agent/src/prompt.ts), and sometimes a
 * link into the app with the item as `focus`.
 *
 * Only what can be an item here counts: #<number> when Azure DevOps is connected,
 * KEY-<number> for a Jira project the app syncs, and owner/repository#<number> when a GitHub
 * Project is synced, so words like UTF-8 or ISO-8601 stay words.
 */
import { SOURCE_PREFIX, type Meta } from "@planner/core";

export interface ItemRefContext {
  ado: boolean;
  /** A Project's issues are of any repository, so every owner/repository#<number> can be one. */
  github: boolean;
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
    github: projects.some((project) => project.source === "github"),
    jiraKeys: new Set(projects.filter((project) => project.source === "jira").map((project) => project.key)),
  };
}

// Not inside a word, a web address's #fragment or an HTML entity (&#123;), and not running on into
// one. GitHub's comes first, since its repository may look like a Jira key (acme/SHOP-1#12), and
// not after a dot: that's the end of an address (x.example/board#12), not an owner.
const REF = /(?<![\w&/#-])(?:(?<!\.)([A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#\d+)|#(\d+)|([A-Z][A-Z0-9_]*)-(\d+))(?![\w-])/g;

/** The id a match is, when its tool is one the app reads; none when it's only words. */
function idOf([, issue, number, key, keyNumber]: RegExpMatchArray, context: ItemRefContext): string | undefined {
  if (issue !== undefined) return context.github ? `${SOURCE_PREFIX.github}:${issue}` : undefined;
  if (number !== undefined) return context.ado ? `${SOURCE_PREFIX["azure-devops"]}:${number}` : undefined;
  return key !== undefined && context.jiraKeys.has(key) ? `${SOURCE_PREFIX.jira}:${key}-${keyNumber}` : undefined;
}

/** The item ids in `text`, in order. */
export function findItemRefs(text: string, context: ItemRefContext): ItemRef[] {
  const refs: ItemRef[] = [];
  for (const match of text.matchAll(REF)) {
    const id = idOf(match, context);
    if (id) refs.push({ start: match.index, end: match.index + match[0].length, id });
  }
  return refs;
}

/** A link into this app, such as /views/graph?focus=jira:SHOP-14: a path on this site, not another one's. */
export const isAppPath = (href: string): boolean => href.startsWith("/") && !href.startsWith("//");
