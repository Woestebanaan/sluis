/**
 * The bug report's words (PLAN.md section 15, "Reporting a bug"; the dialog is
 * components/bug-report.tsx): its title, the body GitHub's new-issue form is opened with, the
 * text Copy report keeps, and the technical details. sluis sends nothing itself: the form opens
 * in my browser with all of this in its address, and I submit it there, signed in to GitHub.
 * Reports are public, so the details name no project, person or item, and the page goes in
 * without its filters.
 */
import { lastSyncAt, SOURCE_LABELS, type Meta, type Source } from "@planner/core";
import type { RecentError } from "./recent-errors";
import type { TitleBar } from "./title-bar";

/** sluis's issues on GitHub, where a report goes. */
export const NEW_ISSUE_URL = "https://github.com/Woestebanaan/sluis/issues/new";

/**
 * GitHub refuses an address longer than its server's limit (414), which its docs don't give, so
 * a longer body is cut to fit under this one (docs/notes/bug-reports.md).
 */
export const LONGEST_ADDRESS = 7_500;

/** What I write in the dialog. */
export interface BugReportFields {
  summary: string;
  happened: string;
  steps: string;
  expected: string;
}

export const EMPTY_REPORT: BugReportFields = { summary: "", happened: "", steps: "", expected: "" };

/** How long the title may be when it comes from what happened. */
const TITLE_FROM_TEXT = 72;

/** The issue's title: the summary, or else the first line of what happened, shortened; "Bug report" with neither. */
export function reportTitle(fields: BugReportFields): string {
  const summary = fields.summary.trim().replace(/\s+/g, " ");
  if (summary) return summary;
  const line = fields.happened.trim().split("\n")[0]?.trim().replace(/\s+/g, " ") ?? "";
  if (!line) return "Bug report";
  return line.length > TITLE_FROM_TEXT ? `${line.slice(0, TITLE_FROM_TEXT - 1).trimEnd()}…` : line;
}

const section = (heading: string, text: string) => `### ${heading}\n\n${text}`;

/**
 * The issue's body, in GitHub's Markdown. What happened is always there, with a note to fill it
 * in on GitHub when it's empty; steps and the expected result only when written. With a
 * screenshot, a note where to paste it, which GitHub doesn't show once it's posted.
 */
export function reportBody(fields: BugReportFields, details: string, screenshot: boolean): string {
  const parts = [section("What happened?", fields.happened.trim() || "<!-- Describe the problem you saw. -->")];
  if (fields.steps.trim()) parts.push(section("Steps to reproduce", fields.steps.trim()));
  if (fields.expected.trim()) parts.push(section("Expected result", fields.expected.trim()));
  if (screenshot) parts.push(section("Screenshot", "<!-- Paste the screenshot here: sluis copied it to the clipboard. -->"));
  parts.push(section("Technical details", details));
  return `${parts.join("\n\n")}\n`;
}

/** The whole report as text, for Copy report: the title, then the body without the screenshot's place, which text can't hold. */
export const reportText = (fields: BugReportFields, details: string): string => `# ${reportTitle(fields)}\n\n${reportBody(fields, details, false)}`;

/** Said at the end of a body cut to fit the address. */
export const CUT_NOTE = "\n\n…(Cut off here: the rest didn't fit in the address. Paste it from Copy report in sluis.)";

/**
 * GitHub's new-issue form with the report filled in, and whether its body had to be cut to fit
 * the address (`cut`), in which case the end of it is still mine to paste. Only the title and
 * the body: GitHub answers 404 to a parameter the person may not use, such as `labels` from
 * someone who may not label sluis's issues (docs/notes/bug-reports.md).
 */
export function issueAddress(fields: BugReportFields, details: string, screenshot: boolean): { url: string; cut: boolean } {
  const title = reportTitle(fields);
  const body = reportBody(fields, details, screenshot);
  const address = (text: string) => `${NEW_ISSUE_URL}?${new URLSearchParams({ title, body: text }).toString()}`;
  const whole = address(body);
  if (whole.length <= LONGEST_ADDRESS) return { url: whole, cut: false };
  // The longest start of the body that fits with the note; the encoded length grows with it.
  let [fits, tooLong] = [0, body.length];
  while (tooLong - fits > 1) {
    const middle = Math.floor((fits + tooLong) / 2);
    if (address(body.slice(0, middle) + CUT_NOTE).length <= LONGEST_ADDRESS) fits = middle;
    else tooLong = middle;
  }
  // Not between the two halves of a character outside the basic plane.
  const end = /[\uD800-\uDBFF]/.test(body.charAt(fits - 1)) ? fits - 1 : fits;
  return { url: address(body.slice(0, end).trimEnd() + CUT_NOTE), cut: true };
}

/** What the technical details are made from, as the dialog finds them when it opens. */
export interface ReportFacts {
  about: { version: string; commit: string; builtAt: string };
  /** On which system's window the page is the app's own; nothing in a browser. */
  window: TitleBar | undefined;
  userAgent: string;
  size: { width: number; height: number; scale: number };
  /** The page's path, without its filters and selection. */
  page: string;
  timeZone: string;
  /** What `GET /api/meta` said, while it has. */
  meta: Meta | undefined;
  errors: readonly RecentError[];
}

const SYSTEMS: Record<TitleBar, string> = { mac: "macOS", windows: "Windows", linux: "Linux" };
const TOOLS: readonly Source[] = ["jira", "azure-devops"];
const WRITABLE: Record<Source, keyof Meta["writable"]> = { jira: "jira", "azure-devops": "azureDevOps" };
const onOff = (on: boolean) => (on ? "on" : "off");

/** One tool's line: how many projects it reads and whether changes can be applied, never their names. */
function toolLine(meta: Meta, tool: Source): string {
  const projects = meta.projects.filter((project) => project.source === tool).length;
  const writes = meta.writable[WRITABLE[tool]];
  if (projects === 0 && !writes) return `${SOURCE_LABELS[tool]}: not connected`;
  return `${SOURCE_LABELS[tool]}: ${projects} ${projects === 1 ? "project" : "projects"}, ${writes ? "with" : "no"} write token`;
}

/** The sync's own last errors, by tool, each once. */
function syncErrors(meta: Meta): string[] {
  const seen = new Set<string>();
  for (const project of meta.projects) if (project.lastError) seen.add(`- ${SOURCE_LABELS[project.source]}: ${project.lastError}`);
  return [...seen];
}

/** The technical details, as the report holds them: a list, the sync's errors, then the errors this window met. */
export function technicalDetails(facts: ReportFacts): string {
  const { about, meta } = facts;
  const lines = [
    `- sluis ${about.version ? `v${about.version}` : "(no version)"}, commit ${about.commit ? about.commit.slice(0, 7) : "unknown"}, built ${about.builtAt}`,
    `- Window: ${facts.window ? `sluis's own, on ${SYSTEMS[facts.window]}` : "a browser"}`,
    `- Engine: ${facts.userAgent}`,
    `- Size: ${facts.size.width} × ${facts.size.height} at ${facts.size.scale}×`,
    `- Page: ${facts.page}`,
    `- Time zone: ${facts.timeZone}`,
  ];
  if (meta) {
    lines.push(`- ${TOOLS.map((tool) => toolLine(meta, tool)).join("; ")}`);
    lines.push(`- AI: ${onOff(meta.ai)}; duplicate detection: ${onOff(meta.duplicates)}`);
    lines.push(`- Last sync: ${lastSyncAt(meta) ?? "none yet"}`);
  } else {
    lines.push("- Settings: not loaded");
  }
  const parts = [lines.join("\n")];
  const sync = meta ? syncErrors(meta) : [];
  if (sync.length > 0) parts.push(`The sync's last errors:\n\n${sync.join("\n")}`);
  const errors = facts.errors.map((error) => `- ${error.at}${error.times > 1 ? ` (${error.times} times)` : ""}: ${error.message}`);
  parts.push(errors.length > 0 ? `Errors in this window, oldest first:\n\n${errors.join("\n")}` : "No errors in this window since it opened.");
  return parts.join("\n\n");
}
