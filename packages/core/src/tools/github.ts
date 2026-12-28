/** GitHub, as data: what it's called, how its ids are written, and what it holds an issue to (tool.ts; PLAN.md M34 and M40). */
import type { ToolDescription } from "./tool";

export const github: ToolDescription = {
  label: "GitHub",
  order: 2,
  id: {
    prefix: "gh",
    ofConnection: false,
    shown: (externalId) => externalId,
    example: "acme/shop#12",
    // An issue as GitHub writes it: its repository with its owner, and its number.
    typed: (text) => (/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[0-9]+$/.test(text) ? text : undefined),
  },
  words: {
    item: "issue",
    state: "status",
    sprint: "iteration",
    label: { one: "label", many: "labels" },
    // A Project names its date fields itself, so this is sluis's own word.
    endDate: "End date",
    addressLink: "a link",
    descriptionFormat: "Markdown, as it is",
    connectionNeeds: "Project, token",
  },
  // Any issue under any other, with GitHub's own limits (docs/notes/github-api.md).
  parents: { kinds: "any", sameProject: false, maxChildren: 100, maxLevelsBelow: 8 },
  sprintsNest: false,
  // An issue blocks, relates to, or is closed as a duplicate of another. No link to an address.
  links: { types: ["blocks", "duplicates", "relates"], toAddress: null },
  labels: {},
  delete: { offered: null, done: "GitHub deletes are permanent, so this can't be reverted." },
  // PLAN.md M34, choice 6.
  imagesRefused: "Images can't go into a GitHub description from here: GitHub's API takes no file. Add the image on GitHub itself.",
  // What the writer takes so far and what it refuses (packages/connectors/src/github/writer.ts; PLAN.md M34, "Writing").
  agent: {
    about:
      "A GitHub issue is changed from this app in part: its title, description, labels, type, assignees, status and parent. Its priority, points, sprint, dates, links, files and place in a column aren't yet, a new issue needs a parent, which says its repository, and none is deleted from here. A draft for one of those waits like any other, but applying it is refused: say so when you draft one.",
  },
};
