/**
 * A browser for the agent's evals (PLAN.md M32, "Does the model use a browser well?", issue #14):
 * Playwright MCP 0.0.87's 25 tools as it listed them (browser/tools.json), and its answers on six
 * pages written for the evals (browser/pages/), played back from a recording (browser/pages.json;
 * docs/notes/agent-evals.md says how it was made). No browser runs here and nothing is reached:
 * an address that wasn't recorded answers as one that doesn't resolve.
 *
 * As the server does: browser_find searches the page's snapshot as Playwright MCP's own find.ts
 * does, ported line for line, so any text finds there what it would find in the server;
 * browser_snapshot gives the recorded snapshot, whole or at the depth asked, or the part under a
 * ref; a click on a link goes where the link goes, and browser_navigate_back goes back. Of
 * browser_evaluate's scripts only one that reads the whole page's text is played back, since that
 * text is all that was recorded (`readsWholePageText`). Any other call it has no answer for, a
 * script that picks out a part as well, answers with an error that says so, which run.ts reports:
 * a script written by the model isn't run here.
 */
import { readFileSync } from "node:fs";
import { agentToolNameOf, mcpToolProblem, type AgentMcpTool } from "@planner/core";
import { z } from "zod";

/** The name the server has in the evals, as in the README's example. */
const BROWSER_SERVER = "playwright";

const answerSchema = z.string();
const pageSchema = z.object({
  title: z.string(),
  navigate: answerSchema,
  snapshot: answerSchema,
  /** The snapshot at each depth that gives less than the whole page. */
  depths: z.record(z.string(), answerSchema),
  /** What `() => document.body.innerText` gave. */
  text: answerSchema,
  /** Some of what browser_find gave there, to hold this file's find to. */
  finds: z.record(z.string(), answerSchema),
});
const recordingSchema = z.object({
  recordedWith: z.string(),
  blank: answerSchema,
  unknown: z.object({ url: z.string(), text: answerSchema }),
  back: answerSchema,
  clickLink: z.object({ ref: z.string(), text: answerSchema }),
  clickOther: z.object({ ref: z.string(), text: answerSchema }),
  pages: z.record(z.string(), pageSchema),
});
type Recording = z.infer<typeof recordingSchema>;

const toolSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()),
  annotations: z.object({ readOnlyHint: z.boolean().optional() }).loose().optional(),
});

const here = (file: string) => new URL(`./browser/${file}`, import.meta.url);
export const recording: Recording = recordingSchema.parse(JSON.parse(readFileSync(here("pages.json"), "utf8")));
const listed = z.array(toolSchema).parse(JSON.parse(readFileSync(here("tools.json"), "utf8")));

/**
 * The tools as the agents get them once they're all switched on: as the api gives them
 * (`agentTools` in apps/api/src/mcp-servers/servers.ts), in the order of their names, each
 * as it was listed.
 */
export const browserTools: AgentMcpTool[] = [...listed]
  .sort((a, b) => a.name.localeCompare(b.name))
  .filter((tool) => !mcpToolProblem(BROWSER_SERVER, tool))
  .map((tool) => ({
    name: agentToolNameOf(BROWSER_SERVER, tool.name),
    server: BROWSER_SERVER,
    tool: tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema,
    ...(tool.annotations?.readOnlyHint !== undefined ? { readOnly: tool.annotations.readOnlyHint } : {}),
  }));

/**
 * Whether a call of browser_evaluate reads the whole page's text and nothing else: the one script
 * whose answer was recorded, and a whole page read (score.ts).
 */
export function readsWholePageText(input: unknown): boolean {
  const { function: script, target } = (input ?? {}) as { function?: unknown; target?: unknown };
  return typeof script === "string" && target === undefined && /document\.(body|documentElement)\.(innerText|textContent)/.test(script) && !/querySelector|getElement|closest|children|\$\(/.test(script);
}

/** An answer as an MCP server gives it: text, and whether it failed. */
interface BrowserAnswer {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}

const said = (text: string): BrowserAnswer => ({ content: [{ type: "text", text }] });
const failed = (text: string): BrowserAnswer => ({ content: [{ type: "text", text }], isError: true });

/** The YAML of a snapshot's answer: what's between its ```yaml and ```. */
export function yamlOf(answer: string): string {
  return /```yaml\n([\s\S]*?)\n?```/.exec(answer)?.[1] ?? "";
}

const indentOf = (line: string) => line.length - line.trimStart().length;

function ancestorIndices(lines: readonly string[], indents: readonly number[], index: number): number[] {
  const result: number[] = [];
  let indent = indents[index]!;
  for (let i = index - 1; i >= 0 && indent > 0; i--) {
    if (!lines[i]!.trim()) continue;
    if (indents[i]! < indent) {
      result.push(i);
      indent = indents[i]!;
    }
  }
  return result.reverse();
}

const CONTEXT_LINES = 3;

/** A regex as browser_find takes one: `/…/flags`, or the pattern alone. */
function compileRegex(text: string): RegExp {
  const slashed = /^\/(.*)\/([dgimsuvy]*)$/s.exec(text);
  return slashed ? new RegExp(slashed[1]!, slashed[2]) : new RegExp(text);
}

/** browser_find on a snapshot's YAML: Playwright MCP 0.0.87's find.ts, its result's text. */
export function findIn(snapshot: string, input: { text?: unknown; regex?: unknown; maxResults?: unknown }): BrowserAnswer {
  const text = typeof input.text === "string" ? input.text : undefined;
  const regex = typeof input.regex === "string" ? input.regex : undefined;
  if (!text && !regex) return failed(`### Error\nProvide either "text" or "regex" to search for.`);
  if (text && regex) return failed(`### Error\nProvide only one of "text" or "regex", not both.`);
  const maxResults = input.maxResults;
  if (maxResults !== undefined && (typeof maxResults !== "number" || !Number.isInteger(maxResults) || maxResults <= 0)) return failed(`### Error\n"maxResults" must be a positive integer.`);
  let query: string;
  let matches: (line: string) => boolean;
  if (regex) {
    let re: RegExp;
    try {
      re = compileRegex(regex);
    } catch {
      return failed(`### Error\nInvalid arguments for tool "browser_find":\n✖ Invalid regular expression\n  → at regex`);
    }
    query = String(re);
    matches = (line) => {
      re.lastIndex = 0;
      return re.test(line);
    };
  } else {
    query = `"${text}"`;
    const needle = text!.toLowerCase();
    matches = (line) => line.toLowerCase().includes(needle);
  }
  const lines = snapshot.split("\n");
  const indents = lines.map(indentOf);
  const matched: number[] = [];
  for (let i = 0; i < lines.length; i++) if (matches(lines[i]!)) matched.push(i);
  if (matched.length === 0) return said(`### Result\nNo matches found for ${query}.`);
  const total = matched.length;
  const shown = typeof maxResults === "number" && maxResults < total ? matched.slice(0, maxResults) : matched;
  const windows: { start: number; end: number }[] = [];
  for (const line of shown) {
    const start = Math.max(0, line - CONTEXT_LINES);
    const end = Math.min(lines.length - 1, line + CONTEXT_LINES);
    const last = windows.at(-1);
    if (last && start <= last.end + 1) last.end = Math.max(last.end, end);
    else windows.push({ start, end });
  }
  const path = new Set<number>();
  for (const match of shown) {
    path.add(match);
    for (const ancestor of ancestorIndices(lines, indents, match)) path.add(ancestor);
  }
  const snippets = windows.map((window) => {
    const indices = ancestorIndices(lines, indents, window.start);
    for (let i = window.start; i <= window.end; i++) indices.push(i);
    const out: string[] = [];
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i]!;
      if (i > 0 && index > indices[i - 1]! + 1 && !path.has(index) && !path.has(indices[i - 1]!)) out.push(`${" ".repeat(indents[index]!)}...`);
      out.push(lines[index]!);
    }
    return out.join("\n");
  });
  const word = total === 1 ? "match" : "matches";
  const header = shown.length < total ? `Found ${total} ${word} for ${query} (showing first ${shown.length}):` : `Found ${total} ${word} for ${query}:`;
  return said(`### Result\n${header}\n\n${snippets.join("\n\n----\n\n")}`);
}

/** An address as browser_navigate takes it: one without a scheme gets https, or http for this machine (Playwright MCP's checkUrlAndNavigate). */
function withScheme(url: string): string {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url) || /^(about|data|blob|javascript):/i.test(url)) return url;
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])/.test(url) ? `http://${url}` : `https://${url}`;
}

/** The recorded page an address is, as a browser would load it: the same with or without its last slash at a site's root. */
function pageAt(url: string): string | undefined {
  let href: string;
  try {
    href = new URL(url).href;
  } catch {
    return undefined;
  }
  return Object.hasOwn(recording.pages, href) ? href : undefined;
}

/** A browser, from no page, that plays back the recording. Every call is kept, with the characters it answered. */
export function scriptedBrowser() {
  /** The pages it went through, the current one last; about:blank at the start. */
  let history: string[] = ["about:blank"];
  let snapshotNumber = 1;
  const current = () => history.at(-1)!;
  const page = () => recording.pages[current()];
  const numbered = (text: string) => text.replace(/### Snapshot r\d+/g, `### Snapshot r${snapshotNumber}`);

  /** browser_navigate's answer, or a click's on a link: the page's recorded one, or the one for an address that doesn't resolve. */
  function goTo(url: string): BrowserAnswer {
    const found = pageAt(url);
    if (!found) return failed(recording.unknown.text.split(recording.unknown.url).join(url));
    history.push(found);
    snapshotNumber += 1;
    return said(numbered(recording.pages[found]!.navigate.replace(/await page\.goto\('[^']*'\);/, `await page.goto('${url.replace(/'/g, "\\'")}');`)));
  }

  /** browser_navigate_back's answer on a page: the recorded one's form with that page. */
  function backFrom(url: string): string {
    const title = recording.pages[url]?.title ?? "";
    return recording.back.replace(/- Page URL: .*/, `- Page URL: ${url}`).replace(/- Page Title: .*/, `- Page Title: ${title}`);
  }

  function snapshot(input: Record<string, unknown>): BrowserAnswer {
    const now = page();
    if (!now) return said(recording.blank.replace(/### Snapshot r\d+/, `### Snapshot r${snapshotNumber}`));
    if (typeof input.target === "string") {
      const lines = yamlOf(now.snapshot).split("\n");
      const at = lines.findIndex((line) => line.includes(`[ref=${input.target}]`));
      if (at < 0) return failed(`### Error\nError: Ref ${input.target} not found in the current page snapshot. Try capturing new snapshot.`);
      const indent = indentOf(lines[at]!);
      let end = at + 1;
      while (end < lines.length && indentOf(lines[end]!) > indent) end++;
      const part = lines.slice(at, end).map((line) => line.slice(indent));
      return said(`### Page\n- Page URL: ${current()}\n- Page Title: ${now.title}\n### Snapshot\n\`\`\`yaml\n${part.join("\n")}\n\`\`\``);
    }
    if (typeof input.depth === "number") {
      const depth = Math.max(1, Math.floor(input.depth));
      const shallow = now.depths[String(depth)];
      if (shallow) return said(shallow);
      // Deeper than any depth that leaves something out: the whole page, under a plain heading as with a depth.
      return said(now.snapshot.replace(/### Snapshot r\d+/, "### Snapshot"));
    }
    return said(numbered(now.snapshot));
  }

  function click(input: Record<string, unknown>): BrowserAnswer {
    const now = page();
    const target = typeof input.target === "string" ? input.target : "";
    const lines = now ? yamlOf(now.snapshot).split("\n") : [];
    const at = target ? lines.findIndex((line) => line.includes(`[ref=${target}]`)) : -1;
    if (!now || at < 0) return failed(`### Error\nError: Ref ${target} not found in the current page snapshot. Try capturing new snapshot.`);
    const line = lines[at]!;
    const role = /^\s*- (\w+)/.exec(line)?.[1] ?? "generic";
    const name = /^\s*- \w+ "((?:[^"\\]|\\.)*)"/.exec(line)?.[1] ?? "";
    const link = role === "link" ? /^\s*- \/url: (.*)$/.exec(lines[at + 1] ?? "")?.[1] : undefined;
    if (link) {
      const url = new URL(link, current()).href;
      const went = goTo(url);
      if (went.isError) return went;
      const title = recording.pages[pageAt(url)!]!.title;
      return said(
        numbered(recording.clickLink.text)
          .replace(/getByRole\('link', \{ name: '[^']*'/, `getByRole('link', { name: '${name.replace(/'/g, "\\'")}'`)
          .replace(/- Page URL: .*/, `- Page URL: ${url}`)
          .replace(/- Page Title: .*/, `- Page Title: ${title}`),
      );
    }
    return said(
      recording.clickOther.text
        .replace(/getByRole\('heading', \{ name: '[^']*' \}\)/, `getByRole('${role}', { name: '${name.replace(/'/g, "\\'")}' })`)
        .replace(/- Page URL: .*/, `- Page URL: ${current()}`)
        .replace(/- Page Title: .*/, `- Page Title: ${now.title}`)
        .replace(/r\d+/g, `r${snapshotNumber}`),
    );
  }

  return {
    /** A call of one of the server's tools, by its own name (browser_navigate). */
    call(tool: string, input: Record<string, unknown>): BrowserAnswer {
      switch (tool) {
        case "browser_navigate":
          return typeof input.url === "string" ? goTo(withScheme(input.url)) : failed(`### Error\nInvalid arguments for tool "browser_navigate":\n✖ Invalid input: expected string, received ${typeof input.url}\n  → at url`);
        case "browser_navigate_back":
          if (history.length > 1) history = history.slice(0, -1);
          snapshotNumber += 1;
          return said(numbered(page() ? backFrom(current()) : recording.back.replace(/- Page URL: .*\n- Page Title: .*/, "- Page URL: about:blank")));
        case "browser_snapshot":
          return snapshot(input);
        case "browser_find":
          return findIn(page() ? yamlOf(page()!.snapshot) : "", input);
        case "browser_click":
          return click(input);
        case "browser_evaluate":
          // Only the whole page's text was recorded.
          if (readsWholePageText(input)) return said(page()?.text ?? `### Result\n""`);
          break;
        case "browser_tabs":
          if (input.action === "list") return said(`### Result\n- 0: (current) [${page()?.title ?? ""}](${current()})`);
          break;
      }
      return failed(`### Error\nThis eval's browser plays back recorded pages, and has no answer recorded for ${tool} with this input.`);
    },
  };
}
