/** Azure DevOps, as data: what it's called, how its ids are written, and what it holds an item to (tool.ts; PLAN.md M40). */
import type { ToolDescription } from "./tool";

export const azureDevOps: ToolDescription = {
  label: "Azure DevOps",
  order: 1,
  id: {
    prefix: "ado",
    ofConnection: true,
    shown: (externalId) => `#${externalId}`,
    example: "1207",
    // A number, with or without its #.
    typed: (text) => (/^#?[0-9]+$/.test(text) ? text.replace(/^#/, "") : undefined),
  },
  words: {
    item: "work item",
    state: "state",
    sprint: "iteration",
    label: { one: "tag", many: "tags" },
    endDate: "Target date",
    addressLink: "a hyperlink",
    descriptionFormat: "HTML",
    connectionNeeds: "Organization, project, token",
  },
  parents: { kinds: "levels", features: true, bugUnderStory: true, sameProject: true },
  sprintsNest: true,
  links: { types: ["blocks", "duplicates", "relates", "tests", "link"], toAddress: "Hyperlink" },
  labels: { mostOnOneItem: 100 },
  delete: {
    offered: {
      does: "It goes to the Azure DevOps Recycle Bin.",
      means: "It goes to the Azure DevOps Recycle Bin, where it can be restored. This app can't restore it for you.",
      button: "Delete from Azure DevOps",
    },
    done: "The item is in the Azure DevOps Recycle Bin. Restore it there.",
  },
  agent: {},
};
