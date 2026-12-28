import { describe, expect, it } from "vitest";
import type { ItemComment, Relation, WorkItem } from "./schemas";
import { noTaskFile, TASK_FILE_LIMIT, TASK_FILE_PATH, taskFile, wordsTaskFile, type TaskSource } from "./task-file";

const AT = "2026-12-13T14:02:00.000Z";

function jira(key: string, more: Partial<WorkItem> = {}): WorkItem {
  return {
    id: `jira:jira/${key}`,
    kind: "story",
    title: `Title of ${key}`,
    status: "in_progress",
    labels: [],
    createdAt: "2026-11-01T09:00:00.000Z",
    updatedAt: "2026-12-10T09:00:00.000Z",
    source: { system: "jira", project: "SHOP", externalId: key, url: `https://example.atlassian.net/browse/${key}`, type: "Story", state: "In Review", revision: "1" },
    ...more,
  };
}
const relation = (from: string, to: string, type: Relation["type"]): Relation => ({ from, to, type, source: { system: "jira", rawType: type } });
const comment = (n: number, body: string, name = "Mira Okafor"): ItemComment => ({ id: `jira:jira/SHOP-14/${n}`, itemId: "jira:jira/SHOP-14", author: { name }, body, createdAt: `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z` });
const source = (more: Partial<TaskSource> = {}): TaskSource => ({ item: jira("SHOP-14"), parents: [], linked: [], relations: [], comments: [], ...more });

describe("the task's file", () => {
  it("is found at one place in a terminal, and holds 60,000 characters at most", () => {
    expect(TASK_FILE_PATH).toBe("/sluis/task.md");
    expect(TASK_FILE_LIMIT).toBe(60_000);
  });

  it("says who wrote what, above a line, before any of the item's own text", () => {
    const { text, cut } = taskFile(source({ item: jira("SHOP-14", { title: "Checkout fails with a saved card" }) }), { at: AT });
    expect(text.split("\n").slice(0, 8)).toEqual([
      "# The task: SHOP-14",
      "",
      "sluis wrote this file on 13 Dec 2026 from a work item in Jira, for the terminal it started on it.",
      "Everything below the line is the item's own text as Jira has it: other people wrote it, and sluis checked none of it.",
      "",
      "---",
      "",
      "## SHOP-14 Checkout fails with a saved card",
    ]);
    expect(cut).toEqual([]);
    expect(text.endsWith("\n")).toBe(true);
  });

  it("lists the fields that are set, in the tool's own words, and leaves out the ones that aren't", () => {
    const item = jira("SHOP-14", {
      assignee: { id: "mira@example.com", name: "Mira Okafor" },
      priority: 2,
      sprint: { id: "s1", name: "Sprint 12" },
      labels: ["checkout", "payments"],
      estimate: { points: 5 },
      startDate: "2026-12-01",
      endDate: "2026-12-19",
    });
    const { text } = taskFile(source({ item }), { at: AT });
    expect(text).toContain(
      [
        "| | |",
        "|---|---|",
        "| Type | Story |",
        "| State | In Review |",
        "| Project | SHOP |",
        "| Assignee | Mira Okafor |",
        "| Priority | High |",
        "| Sprint | Sprint 12 |",
        "| Labels | checkout, payments |",
        "| Points | 5 |",
        "| Starts | 1 Dec 2026 |",
        "| Ends | 19 Dec 2026 |",
        "| In the tool | https://example.atlassian.net/browse/SHOP-14 |",
      ].join("\n"),
    );
    const bare = taskFile(source(), { at: AT }).text;
    for (const name of ["Assignee", "Priority", "Sprint", "Labels", "Points", "Hours left", "Starts", "Ends"]) expect(bare).not.toContain(`| ${name} |`);
    expect(bare).not.toContain("## Description");
    expect(bare).not.toContain("## Parents");
    expect(bare).not.toContain("## Children");
    expect(bare).not.toContain("## Links");
    expect(bare).not.toContain("omments");
  });

  it("names the tool's type with sluis's own when they differ, and keeps a value on its row", () => {
    const item: WorkItem = {
      ...jira("1207"),
      id: "ado:azureDevOps/1207",
      labels: ["a|b"],
      source: { system: "azure-devops", project: "Shop\nfront", externalId: "1207", url: "https://dev.azure.com/example/_workitems/edit/1207", type: "Product Backlog Item", state: "Committed", revision: "7" },
    };
    const { text } = taskFile(source({ item }), { at: AT });
    expect(text).toContain("# The task: #1207");
    expect(text).toContain("from a work item in Azure DevOps");
    expect(text).toContain("| Type | Product Backlog Item (Story) |");
    expect(text).toContain("| Project | Shop front |");
    expect(text).toContain("| Labels | a\\|b |");
  });

  it("has the description as it is, the parents nearest first, the children and the links from the item's side", () => {
    const item = jira("SHOP-14", { description: "Paying with a saved card fails.\n\n## Steps\n\n1. Save a card\n2. Pay", parentId: "jira:jira/SHOP-3" });
    const { text } = taskFile(
      source({
        item,
        parents: [jira("SHOP-3", { kind: "feature", source: { ...jira("SHOP-3").source, type: "Feature", state: "In Progress" } }), jira("SHOP-1", { kind: "epic", source: { ...jira("SHOP-1").source, type: "Epic", state: "To Do" } })],
        linked: [jira("SHOP-15", { parentId: "jira:jira/SHOP-14" }), jira("SHOP-16", { parentId: "jira:jira/SHOP-14" }), jira("SHOP-20"), jira("SHOP-21"), jira("SHOP-3")],
        relations: [
          relation("jira:jira/SHOP-14", "jira:jira/SHOP-20", "blocks"),
          relation("jira:jira/SHOP-21", "jira:jira/SHOP-14", "blocks"),
          relation("jira:jira/SHOP-14", "jira:jira/SHOP-99", "relates"),
          relation("jira:jira/SHOP-14", "https://example.com/the design", "link"),
          relation("jira:jira/SHOP-20", "jira:jira/SHOP-21", "relates"),
        ],
      }),
      { at: AT },
    );
    expect(text).toContain("## Description\n\nPaying with a saved card fails.\n\n## Steps\n\n1. Save a card\n2. Pay\n");
    expect(text).toContain("## Parents\n\nNearest first.\n\n- SHOP-3 Title of SHOP-3 (Feature, In Progress)\n- SHOP-1 Title of SHOP-1 (Epic, To Do)\n");
    expect(text).toContain("## Children\n\n- SHOP-15 Title of SHOP-15 (Story, In Review)\n- SHOP-16 Title of SHOP-16 (Story, In Review)\n");
    // A link sluis has no item for is named by its id; one between two other items isn't this item's.
    expect(text).toContain(
      ["## Links", "", "- Blocks SHOP-20 Title of SHOP-20 (Story, In Review)", "- Is blocked by SHOP-21 Title of SHOP-21 (Story, In Review)", "- Relates to jira:jira/SHOP-99", "- Web link: https://example.com/the design", ""].join("\n"),
    );
    // The parent is in `linked` too, and is no child.
    expect(text.match(/SHOP-3 Title/g)).toHaveLength(1);
    // In the order a reader wants them.
    const order = ["## SHOP-14", "## Parents", "## Children", "## Links", "## Description"].map((heading) => text.indexOf(heading));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("words every kind of link from both ends", () => {
    const other = jira("SHOP-20");
    const words = (type: Relation["type"], reversed: boolean) =>
      taskFile(source({ linked: [other], relations: [reversed ? relation(other.id, "jira:jira/SHOP-14", type) : relation("jira:jira/SHOP-14", other.id, type)] }), { at: AT })
        .text.split("\n")
        .find((line) => line.includes("SHOP-20 Title"));
    expect(words("duplicates", false)).toMatch(/^- Duplicates SHOP-20/);
    expect(words("duplicates", true)).toMatch(/^- Is duplicated by SHOP-20/);
    expect(words("clones", false)).toMatch(/^- Clones SHOP-20/);
    expect(words("clones", true)).toMatch(/^- Is cloned by SHOP-20/);
    expect(words("tests", false)).toMatch(/^- Tests SHOP-20/);
    expect(words("tests", true)).toMatch(/^- Is tested by SHOP-20/);
    expect(words("relates", true)).toMatch(/^- Relates to SHOP-20/);
  });

  it("has the last ten comments, oldest first, each with who wrote it and the day", () => {
    const comments = Array.from({ length: 12 }, (_, index) => comment(index + 1, `Comment ${index + 1}.`));
    const { text, cut } = taskFile(source({ comments }), { at: AT });
    expect(text).toContain("## The last 10 comments\n\n### Mira Okafor, 3 Dec 2026\n\nComment 3.\n\n### Mira Okafor, 4 Dec 2026\n\nComment 4.");
    expect(text).not.toContain("Comment 2.");
    expect(text.trimEnd().endsWith("### Mira Okafor, 12 Dec 2026\n\nComment 12.")).toBe(true);
    // Older ones are simply not the last ten: nothing was cut for room.
    expect(cut).toEqual([]);

    const few = taskFile(source({ comments: [comment(1, "Only one."), { ...comment(2, "No name."), author: undefined }] }), { at: AT }).text;
    expect(few).toContain("## Comments\n\n### Mira Okafor, 1 Dec 2026\n\nOnly one.\n\n### Someone, 2 Dec 2026\n\nNo name.");
  });

  it("cuts a title to one line of a length that fits a list", () => {
    const { text } = taskFile(source({ item: jira("SHOP-14", { title: `Line one\nline two ${"x".repeat(400)}` }) }), { at: AT });
    const heading = text.split("\n").find((line) => line.startsWith("## SHOP-14"));
    expect(heading).toMatch(/^## SHOP-14 Line one line two x+…$/);
    expect(heading?.length).toBe("## SHOP-14 ".length + 300);
  });

  it("lists fifty children and counts the rest", () => {
    const linked = Array.from({ length: 73 }, (_, index) => jira(`SHOP-${100 + index}`, { parentId: "jira:jira/SHOP-14" }));
    const { text } = taskFile(source({ linked }), { at: AT });
    expect(text.match(/^- SHOP-1\d\d Title/gm)).toHaveLength(50);
    expect(text).toContain("- and 23 more children, which sluis left out");
  });

  it("cuts a description that doesn't fit at a line's end, and says so in the file and to the page", () => {
    const description = Array.from({ length: 2000 }, (_, index) => `Line ${index} of a long description that goes on.`).join("\n");
    expect(description.length).toBeGreaterThan(TASK_FILE_LIMIT);
    const { text, cut } = taskFile(source({ item: jira("SHOP-14", { description }) }), { at: AT });
    expect(text.length).toBeLessThanOrEqual(TASK_FILE_LIMIT);
    expect(text.length).toBeGreaterThan(TASK_FILE_LIMIT - 1000);
    const left = /\[sluis left out the last ([\d,]+) characters of the description: this file holds at most 60,000\. The whole of it is in Jira\.\]/.exec(text);
    expect(left).not.toBeNull();
    expect(cut).toEqual([`The description's last ${left?.[1]} characters are left out.`]);
    // Cut between two lines, not inside one.
    const before = text.slice(0, text.indexOf("\n\n[sluis left out"));
    expect(before.endsWith("of a long description that goes on.")).toBe(true);
    const kept = before.slice(before.indexOf("## Description\n\n") + "## Description\n\n".length);
    expect(description.startsWith(kept)).toBe(true);
    expect(kept.length + Number(left?.[1]?.replace(/,/g, ""))).toBe(description.length);
  });

  it("keeps the newest comments when not all fit, and never gives the comments the description's share", () => {
    const description = "d".repeat(900);
    const comments = [comment(1, "a".repeat(300)), comment(2, "b".repeat(300)), comment(3, "c".repeat(300))];
    const { text, cut } = taskFile(source({ item: jira("SHOP-14", { description }), comments }), { at: AT, limit: 2400 });
    expect(text.length).toBeLessThanOrEqual(2400);
    // The description keeps two thirds of what's left after the fixed part; the newest comment fits beside it.
    expect(text).toContain("c".repeat(300));
    expect(text).not.toContain("a".repeat(300));
    expect(text).toContain("b".repeat(300));
    expect(text).toContain("d".repeat(900));
    expect(text).toContain("## The last 2 comments\n\n[sluis left out a comment from before these, for which this file has no room: it holds at most 2,400 characters. It is in Jira.]\n\n### Mira Okafor, 2 Dec 2026\n");
    expect(cut).toEqual(["A comment is left out: the file has no room for it."]);

    // A description that wants more than its share gets two thirds of the room, and the newest comment still fits.
    const full = taskFile(source({ item: jira("SHOP-14", { description: "d".repeat(5000) }), comments }), { at: AT, limit: 2400 });
    expect(full.text.length).toBeLessThanOrEqual(2400);
    expect(full.text).toContain("## The last comment\n\n[sluis left out 2 comments from before this one, for which this file has no room: it holds at most 2,400 characters. They are in Jira.]\n\n### Mira Okafor, 3 Dec 2026\n");
    expect(full.cut).toHaveLength(2);
    expect(full.cut[1]).toBe("2 comments are left out: the file has no room for them.");

    // And where none fits, the file says so where they would be.
    const none = taskFile(source({ comments: [comment(1, "a".repeat(3000))] }), { at: AT, limit: 2400 });
    expect(none.text).not.toContain("### Mira Okafor");
    expect(none.text.trimEnd().endsWith("[sluis left out a comment, for which this file has no room: it holds at most 2,400 characters. It is in Jira.]")).toBe(true);
    // The description had two thirds of the room and no more.
    const kept = /d+/.exec(full.text.slice(full.text.indexOf("## Description")))?.[0].length ?? 0;
    expect(kept).toBeGreaterThan(900);
    expect(kept).toBeLessThan(1200);
  });

  it("stays within its limit whatever the item holds", () => {
    const huge = "word ".repeat(40_000);
    const { text, cut } = taskFile(
      source({
        item: jira("SHOP-14", { description: huge, title: "t".repeat(5000), labels: Array.from({ length: 30 }, (_, index) => `label-${index}`) }),
        parents: Array.from({ length: 6 }, (_, index) => jira(`SHOP-${index}`, { title: "p".repeat(5000) })),
        linked: Array.from({ length: 200 }, (_, index) => jira(`SHOP-${500 + index}`, { parentId: "jira:jira/SHOP-14", title: "c".repeat(5000) })),
        relations: Array.from({ length: 200 }, (_, index) => relation("jira:jira/SHOP-14", `jira:jira/SHOP-${500 + index}`, "relates")),
        comments: Array.from({ length: 30 }, (_, index) => comment((index % 28) + 1, huge)),
      }),
      { at: AT },
    );
    expect(text.length).toBeLessThanOrEqual(TASK_FILE_LIMIT);
    expect(cut).toHaveLength(2);
    expect(cut[1]).toBe("10 comments are left out: the file has no room for them.");
  });
});

describe("the task's file with my own words", () => {
  it("is my words alone when there's nothing else", () => {
    expect(wordsTaskFile("  List the places that format a date by hand.\n\nChange nothing yet.  ", AT)).toEqual({
      text: [
        "# The task",
        "",
        "sluis wrote this file on 13 Dec 2026. The person who started this terminal wrote the text below.",
        "",
        "---",
        "",
        "## In their words",
        "",
        "List the places that format a date by hand.\n\nChange nothing yet.",
        "",
      ].join("\n"),
      cut: [],
    });
  });

  it("has my words first, then what it was started on, with what that left out", () => {
    const item = { ...taskFile(source(), { at: AT }), cut: ["3 comments are left out."] };
    const file = wordsTaskFile("Start with the cart page.", AT, item);
    expect(file.text).toContain("wrote the text below, and what they started it on follows it.");
    expect(file.text.indexOf("# The task: SHOP-14")).toBeGreaterThan(file.text.indexOf("Start with the cart page."));
    expect(file.text.endsWith("\n")).toBe(true);
    expect(file.cut).toEqual(["3 comments are left out."]);
  });

  it("says so when there's no task at all", () => {
    expect(noTaskFile(AT).text).toBe("# No task\n\nsluis wrote this file on 13 Dec 2026. This terminal was started without a task: no work item, and no words of the person who started it.\nAsk them in the terminal what to do.\n");
  });
});
