import type { Meta } from "@planner/core";
import { describe, expect, it } from "vitest";
import { CUT_NOTE, EMPTY_REPORT, issueAddress, LONGEST_ADDRESS, NEW_ISSUE_URL, reportBody, reportText, reportTitle, technicalDetails, type ReportFacts } from "./bug-report";

const report = (fields: Partial<typeof EMPTY_REPORT>) => ({ ...EMPTY_REPORT, ...fields });

const meta: Meta = {
  tools: ["jira"],
  projects: [
    { source: "jira", connection: "jira", key: "SHOP", types: [], lastPollAt: "2026-12-11T09:00:00.000Z", lastFullAt: null, lastError: null },
    { source: "jira", connection: "jira", key: "OPS", types: [], lastPollAt: "2026-12-11T09:10:00.000Z", lastFullAt: null, lastError: "Jira answered 401: the read token was refused." },
  ],
  boards: [],
  sprints: [],
  people: [{ id: "p1", name: "Ada Lovelace", tools: ["jira"] }],
  tokenExpiry: { jira: null, azureDevOps: null, github: null },
  writable: { jira: true, azureDevOps: false, github: false },
  duplicates: false,
  ai: true,
  me: ["p1"],
};

const facts: ReportFacts = {
  about: { version: "0.57.0", commit: "b3b775c0123456789", builtAt: "2026-12-10T14:02:00.000Z" },
  window: "mac",
  userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15",
  size: { width: 1280, height: 820, scale: 2 },
  page: "/views/board",
  timeZone: "Europe/Amsterdam",
  meta,
  errors: [{ at: "2026-12-11T09:12:03.000Z", message: "The board didn't load.", times: 3 }],
};

describe("reportTitle", () => {
  it("is the summary when there is one", () => {
    expect(reportTitle(report({ summary: "  The board   stays empty ", happened: "Nothing shows" }))).toBe("The board stays empty");
  });

  it("is the first line of what happened, shortened, without a summary", () => {
    expect(reportTitle(report({ happened: "Dragging a card does nothing\nIt snaps back." }))).toBe("Dragging a card does nothing");
    const long = "word ".repeat(30);
    const title = reportTitle(report({ happened: long }));
    expect(title.length).toBeLessThanOrEqual(72);
    expect(title.endsWith("…")).toBe(true);
  });

  it("says Bug report with neither", () => {
    expect(reportTitle(EMPTY_REPORT)).toBe("Bug report");
  });
});

describe("reportBody", () => {
  it("has what happened, the written parts, the screenshot's place and the details", () => {
    const body = reportBody(report({ happened: "It broke.", expected: "It works." }), "- sluis v0.57.0", true);
    expect(body).toBe(
      [
        "### What happened?\n\nIt broke.",
        "### Expected result\n\nIt works.",
        "### Screenshot\n\n<!-- Paste the screenshot here: sluis copied it to the clipboard. -->",
        "### Technical details\n\n- sluis v0.57.0\n",
      ].join("\n\n"),
    );
  });

  it("asks for what happened when it's empty, and leaves out the screenshot without one", () => {
    const body = reportBody(EMPTY_REPORT, "details", false);
    expect(body).toContain("### What happened?\n\n<!-- Describe the problem you saw. -->");
    expect(body).not.toContain("Screenshot");
    expect(body).not.toContain("Steps to reproduce");
  });
});

describe("reportText", () => {
  it("starts with the title and has no place for a screenshot", () => {
    const text = reportText(report({ summary: "Stuck sync", happened: "It spins." }), "details");
    expect(text.startsWith("# Stuck sync\n\n### What happened?\n\nIt spins.")).toBe(true);
    expect(text).not.toContain("Screenshot");
  });
});

describe("issueAddress", () => {
  it("opens sluis's new-issue form with the title and the body, and nothing that needs a permission", () => {
    const { url, cut } = issueAddress(report({ summary: "Stuck sync", happened: "It spins & spins." }), "details", false);
    expect(cut).toBe(false);
    expect(url.startsWith(`${NEW_ISSUE_URL}?`)).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("title")).toBe("Stuck sync");
    expect([...params.keys()]).toEqual(["title", "body"]);
    expect(params.get("body")).toBe(reportBody(report({ summary: "Stuck sync", happened: "It spins & spins." }), "details", false));
  });

  it("cuts a body too long for the address, and says so at its end", () => {
    const fields = report({ happened: "é ".repeat(5_000) });
    const { url, cut } = issueAddress(fields, "details", false);
    expect(cut).toBe(true);
    expect(url.length).toBeLessThanOrEqual(LONGEST_ADDRESS);
    const body = new URL(url).searchParams.get("body")!;
    expect(body.endsWith(CUT_NOTE)).toBe(true);
    expect(body.startsWith("### What happened?\n\né é")).toBe(true);
  });

  it("doesn't cut between the two halves of a character", () => {
    const { url } = issueAddress(report({ happened: "🐞".repeat(3_000) }), "details", false);
    expect(new URL(url).searchParams.get("body")).not.toContain("�");
  });
});

describe("technicalDetails", () => {
  it("has a line for each tool in use, and says so when none is", () => {
    const two = technicalDetails({ ...facts, meta: { ...meta, tools: ["jira", "github"] } });
    expect(two).toContain("- Jira: 2 projects, with write token; GitHub: nothing read yet\n");
    expect(two).not.toContain("Azure DevOps");
    expect(technicalDetails({ ...facts, meta: { ...meta, tools: [], projects: [] } })).toContain("- No tool connected\n");
  });

  it("says the version, the window, the page and the tools, and the errors", () => {
    expect(technicalDetails(facts)).toBe(
      [
        "- sluis v0.57.0, commit b3b775c, built 2026-12-10T14:02:00.000Z",
        "- Window: sluis's own, on macOS",
        "- Engine: Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15",
        "- Size: 1280 × 820 at 2×",
        "- Page: /views/board",
        "- Time zone: Europe/Amsterdam",
        "- Jira: 2 projects, with write token",
        "- AI: on; duplicate detection: off",
        "- Last sync: 2026-12-11T09:10:00.000Z",
        "",
        "The sync's last errors:",
        "",
        "- Jira: Jira answered 401: the read token was refused.",
        "",
        "Errors in this window, oldest first:",
        "",
        "- 2026-12-11T09:12:03.000Z (3 times): The board didn't load.",
      ].join("\n"),
    );
  });

  it("names no project, person or item", () => {
    const details = technicalDetails(facts);
    for (const name of ["SHOP", "OPS", "Ada", "p1"]) expect(details).not.toContain(name);
  });

  it("says a browser, settings not loaded and no errors", () => {
    const details = technicalDetails({ ...facts, window: undefined, meta: undefined, errors: [] });
    expect(details).toContain("- Window: a browser");
    expect(details).toContain("- Settings: not loaded");
    expect(details.endsWith("No errors in this window since it opened.")).toBe(true);
  });
});
