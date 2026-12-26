import { describe, expect, it } from "vitest";
import { sampleItems } from "./sample";
import { taskFile } from "./task-file";
import { terminalItemOf, terminalStartSchema } from "./terminal";
import { PROPOSED_TASK_MAX, proposedTaskFile, terminalProposalRequestSchema } from "./terminal-proposal";

const AT = "2026-12-13T10:00:00.000Z";
const shop14 = sampleItems.find((item) => item.id === "jira:jira/SHOP-14")!;

describe("what the agent proposes", () => {
  it("is a task, a kind and maybe an item: no folder, no secret, no cluster", () => {
    expect(terminalProposalRequestSchema.parse({ task: "  Fix the rounding.  ", kind: " Claude Code ", itemId: "jira:jira/SHOP-14" })).toEqual({ task: "Fix the rounding.", kind: "Claude Code", itemId: "jira:jira/SHOP-14" });
    for (const more of [{ folders: [{ path: "/Users" }] }, { secrets: [{ as: "TOKEN", secret: "jira.read" }] }, { context: "minikube" }]) {
      expect(terminalProposalRequestSchema.safeParse({ task: "Fix it.", kind: "Shell", ...more }).success).toBe(false);
    }
    expect(terminalProposalRequestSchema.safeParse({ task: " ", kind: "Shell" }).error?.issues[0]?.message).toBe("Say what the terminal is for: the task, in the person's words.");
    expect(terminalProposalRequestSchema.safeParse({ task: "x".repeat(PROPOSED_TASK_MAX + 1), kind: "Shell" }).success).toBe(false);
  });

  it("is started by my start, which names it by its id", () => {
    expect(terminalStartSchema.parse({ kind: "Shell", context: "minikube", proposal: "tpr_1" })).toMatchObject({ proposal: "tpr_1" });
  });
});

describe("the task's file of a terminal started from a proposal", () => {
  it("is the proposal's text under a line that says whose it is", () => {
    const file = proposedTaskFile("Find why the total rounds wrong.\n\nDon't touch the payment code.", AT);
    expect(file.text).toBe(
      [
        "# The task",
        "",
        "sluis wrote this file on 13 Dec 2026. Its agent proposed this terminal with the text below, and the person read it and started the terminal.",
        "",
        "---",
        "",
        "## What it's for",
        "",
        "Find why the total rounds wrong.\n\nDon't touch the payment code.",
      ].join("\n"),
    );
    expect(file.cut).toEqual([]);
  });

  it("has the item's own file after it, with what that left out", () => {
    const item = taskFile({ item: shop14, parents: [], linked: [], relations: [], comments: [] }, { at: AT });
    const file = proposedTaskFile("Do it.", AT, { ...item, cut: ["3 comments are left out."] });
    expect(file.text).toContain("The work item it's about follows it.");
    expect(file.text.indexOf("# The task: SHOP-14")).toBeGreaterThan(file.text.indexOf("## What it's for"));
    expect(file.cut).toEqual(["3 comments are left out."]);
  });

  it("names an item as a terminal does", () => {
    expect(terminalItemOf(shop14)).toEqual({ id: "jira:jira/SHOP-14", displayId: "SHOP-14", title: shop14.title, system: "jira", type: "Story", kind: "story" });
  });
});
