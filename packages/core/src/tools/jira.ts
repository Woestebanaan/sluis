/** Jira, as data: what it's called, how its ids are written, and what it holds an item to (tool.ts; PLAN.md M40). */
import type { ToolDescription } from "./tool";

export const jira: ToolDescription = {
  label: "Jira",
  order: 0,
  id: {
    prefix: "jira",
    ofConnection: true,
    shown: (externalId) => externalId,
    example: "SHOP-14",
    // A key, in whatever case: "shop-14" is SHOP-14.
    typed: (text) => (/^[A-Za-z][A-Za-z0-9_]*-[0-9]+$/.test(text) ? text.toUpperCase() : undefined),
  },
  words: {
    item: "issue",
    state: "status",
    sprint: "sprint",
    label: { one: "label", many: "labels" },
    endDate: "Due date",
    addressLink: "a remote link",
    descriptionFormat: "its own document format",
    connectionNeeds: "Address, email, project, token",
  },
  parents: { kinds: "levels", features: false, bugUnderStory: false, sameProject: true },
  sprintsNest: false,
  links: { types: ["blocks", "duplicates", "relates", "clones", "link"], toAddress: "Remote link" },
  labels: {},
  delete: {
    offered: {
      does: "Jira deletes are permanent.",
      means: "Jira deletes are permanent. It can't be undone, from here or in Jira, and its comments and history go with it.",
      button: "Delete from Jira for good",
    },
    done: "Jira deletes are permanent, so this can't be reverted.",
  },
  imagesRefused: "Images can't go into a Jira description from here yet. Add the image as a file under Attachments instead.",
  agent: { retyping: "Jira only changes the type when the new type has the issue's status." },
};
