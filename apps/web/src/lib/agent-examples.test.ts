import type { WorkItem } from "@planner/core";
import { describe, expect, it } from "vitest";
import { agentExamples } from "./agent-examples";

const item = (over: Partial<WorkItem> & { system?: "jira" | "azure-devops"; externalId?: string }) =>
  ({
    id: "jira:jira/SHOP-14",
    title: "Show the delivery date",
    kind: "story",
    status: "todo",
    description: "As a customer…",
    source: { system: over.system ?? "jira", externalId: over.externalId ?? "SHOP-14" },
    ...over,
  }) as WorkItem;

describe("agentExamples", () => {
  it("offers general questions with nothing selected, the page's own first", () => {
    expect(agentExamples({}).about).toBeUndefined();
    expect(agentExamples({}).questions).toHaveLength(3);
    const onActivity = agentExamples({ page: "activity" }).questions;
    expect(onActivity[0]).toMatch(/drafts are waiting/);
    expect(onActivity).toHaveLength(4);
    expect(agentExamples({ page: "board" }).questions[0]).not.toBe(onActivity[0]);
  });

  it("names the selected item the way its tool does", () => {
    const story = agentExamples({ item: item({}), page: "list" });
    expect(story.about).toBe("About SHOP-14");
    expect(story.questions).toEqual([
      "Summarize SHOP-14: where it stands and what blocks it",
      "Draft the tasks SHOP-14 still needs",
      "Improve the description of SHOP-14",
      "Show SHOP-14 and what's around it on the graph",
    ]);
    expect(agentExamples({ item: item({ id: "ado:azureDevOps/140", system: "azure-devops", externalId: "140", kind: "feature" }) }).questions.slice(0, 2)).toEqual([
      "What's under #140, and what's still open?",
      "Draft the stories #140 still needs",
    ]);
  });

  it("follows what the item is and has", () => {
    expect(agentExamples({ item: item({ description: " " }) }).questions).toContain("Draft a description for SHOP-14");
    // A task has nothing under it, and a done item nothing left to draft.
    expect(agentExamples({ item: item({ kind: "task" }) }).questions.join()).not.toMatch(/still needs/);
    expect(agentExamples({ item: item({ status: "done" }) }).questions).toEqual(["Summarize SHOP-14: where it stands and what blocks it", "Show SHOP-14 and what's around it on the graph"]);
    // Only while duplicate detection is on, and never more than four.
    const withDuplicates = agentExamples({ item: item({}), duplicates: true }).questions;
    expect(withDuplicates).toContain("Is SHOP-14 tracked twice?");
    expect(withDuplicates).toHaveLength(4);
  });

  it("names a draft item by its title", () => {
    const draft = agentExamples({ item: item({ id: "draft:1", title: "Gift cards" }) });
    expect(draft.about).toBe("About this draft");
    expect(draft.questions[0]).toBe('Improve the title and description of the draft "Gift cards"');
  });
});
