/**
 * Sample data ported from the prototype, for Playwright's api, the evals and tests.
 * In the running app, the worker's sync jobs produce items and placements.
 *
 * The prototype's items don't have the newer required fields, so the helpers
 * fill them in with fixed values. updatedAt falls by one hour per item, so
 * sorting newest first (the query default) gives the same order as this list.
 * Tags (PLAN.md M17) are shared across both tools, one Azure DevOps tag has a space,
 * and "reliability" and "Reliability" differ only in case.
 */
import type { Placement, UnifiedBoardConfig } from "./board";
import { pairKey, type DuplicateCandidate } from "./duplicates";
import type { ItemAttachment, ItemComment, Person, Relation, WorkItem } from "./schemas";
import type { SprintSighting } from "./sync";

export const JIRA_BOARD = "jira:jira/42";
export const ADO_BOARD = "ado:azureDevOps/phoenix-stories";

export const sampleConfig: UnifiedBoardConfig = {
  columns: [
    { id: "todo", title: "To do", category: "todo" },
    { id: "in-progress", title: "In progress", category: "in_progress" },
    { id: "review", title: "Review", category: "in_progress" },
    { id: "done", title: "Done", category: "done" },
  ],
  boards: [
    {
      id: JIRA_BOARD,
      system: "jira",
      name: "SHOP board",
      columns: [
        { name: "To Do", category: "todo" },
        { name: "In Progress", category: "in_progress" },
        { name: "In Review", category: "in_progress" },
        { name: "Done", category: "done" },
      ],
    },
    {
      id: ADO_BOARD,
      system: "azure-devops",
      name: "Phoenix stories",
      columns: [
        { name: "New", category: "todo" },
        { name: "Approved", category: "todo" },
        { name: "Dev", category: "in_progress" },
        { name: "Code review", category: "in_progress" },
        { name: "Closed", category: "done" },
      ],
    },
  ],
  // Only the columns that the category fallback would place wrongly need an entry.
  columnMap: {
    [`${JIRA_BOARD}::In Review`]: "review",
    [`${ADO_BOARD}::Code review`]: "review",
  },
};

const person = (name: string, email: string): Person => ({ id: email, name, email });

const people = {
  sanne: person("Sanne de Vries", "sanne@example.com"),
  daan: person("Daan Bakker", "daan@example.com"),
  priya: person("Priya Nair", "priya@example.com"),
  lucas: person("Lucas Jansen", "lucas@example.com"),
};

export const samplePeople: Person[] = Object.values(people);

const NEWEST = Date.UTC(2026, 0, 31, 12);
const HOUR = 60 * 60 * 1000;
const CREATED_AT = new Date(NEWEST - 30 * 24 * HOUR).toISOString();
let nextItem = 0;
const nextUpdatedAt = () => new Date(NEWEST - nextItem++ * HOUR).toISOString();

function jira(
  key: string,
  kind: WorkItem["kind"],
  type: string,
  title: string,
  status: string,
  extra: Partial<WorkItem> = {},
): WorkItem {
  const category: WorkItem["status"] =
    status === "Done" ? "done" : status === "To Do" ? "todo" : "in_progress";
  const updatedAt = nextUpdatedAt();
  return {
    id: `jira:jira/${key}`,
    kind,
    title,
    status: category,
    labels: [],
    createdAt: CREATED_AT,
    updatedAt,
    source: {
      system: "jira",
      project: "SHOP",
      externalId: key,
      url: `https://example.atlassian.net/browse/${key}`,
      type,
      state: status,
      revision: updatedAt,
    },
    ...extra,
  };
}

function ado(
  id: number,
  kind: WorkItem["kind"],
  type: string,
  title: string,
  state: string,
  extra: Partial<WorkItem> = {},
): WorkItem {
  const category: WorkItem["status"] =
    state === "Closed" ? "done" : state === "New" ? "todo" : "in_progress";
  return {
    id: `ado:azureDevOps/${id}`,
    kind,
    title,
    status: category,
    labels: [],
    createdAt: CREATED_AT,
    updatedAt: nextUpdatedAt(),
    source: {
      system: "azure-devops",
      project: "Phoenix",
      externalId: String(id),
      url: `https://dev.azure.com/example/Phoenix/_workitems/edit/${id}`,
      type,
      state,
      revision: "1",
    },
    ...extra,
  };
}

// Some have planning dates (PLAN.md M20): both, one of them, or none. #1215 ends after #1207, which it
// blocks, has started, and #1220 after #1230 has.
export const sampleItems: WorkItem[] = [
  // Parents. They are not on either board but give the "Parent" lanes their names.
  jira("SHOP-1", "epic", "Epic", "Checkout redesign", "In Progress", { startDate: "2026-01-05", endDate: "2026-03-27" }),
  ado(101, "epic", "Epic", "Payments platform", "Active", { startDate: "2026-01-05", endDate: "2026-03-13" }),

  jira("SHOP-14", "story", "Story", "Show the delivery date on the cart page", "To Do", {
    startDate: "2026-02-02", endDate: "2026-02-13",
    parentId: "jira:jira/SHOP-1", assignee: people.sanne, priority: 3, rank: "0|i0000g:", labels: ["cart", "ux"],
  }),
  jira("SHOP-23", "story", "Story", "Gift wrapping option at checkout", "To Do", {
    parentId: "jira:jira/SHOP-1", priority: 4, rank: "0|i0000k:", labels: ["ux"],
  }),
  jira("SHOP-15", "story", "Story", "Save address book entries per customer", "In Progress", {
    startDate: "2026-01-19", endDate: "2026-01-30",
    parentId: "jira:jira/SHOP-1", assignee: people.daan, priority: 2, rank: "0|i00008:",
  }),
  jira("SHOP-18", "bug", "Bug", "Coupon field accepts expired codes", "In Progress", {
    assignee: people.priya, priority: 1, rank: "0|i00004:", labels: ["coupons", "regression"],
  }),
  jira("SHOP-25", "bug", "Bug", "Expired coupons still give a discount", "To Do", {
    assignee: people.priya, priority: 2, rank: "0|i00006:", labels: ["coupons"],
  }),
  jira("SHOP-21", "task", "Task", "Add iDEAL to the payment method list", "In Review", {
    endDate: "2026-02-06",
    parentId: "jira:jira/SHOP-1", assignee: people.lucas, priority: 2, rank: "0|i0000c:", labels: ["payments"],
  }),
  jira("SHOP-9", "story", "Story", "Guest checkout without an account", "Done", {
    parentId: "jira:jira/SHOP-1", assignee: people.sanne, priority: 2, rank: "0|i00002:",
  }),

  ado(1207, "story", "User Story", "Retry failed card payments automatically", "Active", {
    startDate: "2026-02-02", endDate: "2026-02-20",
    parentId: "ado:azureDevOps/101", assignee: people.priya, priority: 2, rank: "1999800", labels: ["payments", "reliability"],
  }),
  ado(1215, "bug", "Bug", "Webhook signature check fails on retries", "Active", {
    startDate: "2026-01-26", endDate: "2026-02-06",
    parentId: "ado:azureDevOps/101", assignee: people.lucas, priority: 1, rank: "1999700", labels: ["payments", "Reliability", "webhooks"],
  }),
  ado(1211, "story", "User Story", "Refund API for partial refunds", "Active", {
    startDate: "2026-02-23", endDate: "2026-03-06",
    parentId: "ado:azureDevOps/101", assignee: people.daan, priority: 2, rank: "1999900", labels: ["payments", "refunds"],
  }),
  ado(1220, "story", "User Story", "Upgrade the payment SDK to version 5", "New", {
    startDate: "2026-02-09", endDate: "2026-02-20",
    parentId: "ado:azureDevOps/101", assignee: people.sanne, priority: 3, rank: "2000100", labels: ["tech debt"],
  }),
  ado(1224, "story", "User Story", "Remove the legacy PayLater integration", "New", {
    priority: 4, rank: "2000200", labels: ["tech debt"],
  }),
  ado(1198, "story", "User Story", "Export settlement reports to CSV", "Closed", {
    parentId: "ado:azureDevOps/101", assignee: people.priya, priority: 3, rank: "1999500",
  }),

  // The same work tracked twice. The web team plans checkout in Jira, the platform team
  // plans in Azure DevOps, and some items ended up in both. Azure DevOps uses
  // Epic > Feature > Story, so Jira's epic matches an Azure DevOps feature.
  jira("SHOP-26", "epic", "Epic", "Payment platform improvements", "In Progress"),
  jira("SHOP-27", "story", "Story", "Partial refunds through the refund API", "To Do", {
    parentId: "jira:jira/SHOP-26", assignee: people.daan, priority: 3, rank: "0|i0000m:", labels: ["refunds"],
  }),
  ado(100, "epic", "Epic", "Online store", "Active"),
  ado(140, "feature", "Feature", "Checkout revamp", "Active", { parentId: "ado:azureDevOps/100", startDate: "2026-01-12" }),
  ado(1189, "story", "User Story", "Guest checkout without account", "Closed", {
    parentId: "ado:azureDevOps/140", assignee: people.sanne, priority: 2, rank: "1999400",
  }),
  ado(1230, "story", "User Story", "Support iDEAL payment method", "Active", {
    startDate: "2026-02-16", endDate: "2026-02-27",
    parentId: "ado:azureDevOps/140", assignee: people.lucas, priority: 2, rank: "2000300", labels: ["payments", "checkout"],
  }),
  ado(1231, "story", "User Story", "Show expected delivery date in the cart", "New", {
    parentId: "ado:azureDevOps/140", priority: 3, rank: "2000400", labels: ["checkout", "ux"],
  }),
  ado(1216, "bug", "Bug", "Expired coupon codes are still accepted", "Active", {
    parentId: "ado:azureDevOps/140", assignee: people.priya, priority: 1, rank: "1999600", labels: ["coupons"],
  }),
  // No dates of its own: its sprint plans it.
  ado(1232, "story", "User Story", "Save payment cards per customer", "New", {
    parentId: "ado:azureDevOps/101", priority: 4, rank: "2000500", sprint: { id: "ado:azureDevOps/Phoenix\\Sprint 12", name: "Sprint 12", start: "2026-02-02", end: "2026-02-13" },
  }),
];

/**
 * Both tools' sprints, two weeks each around the sample's dates. Azure DevOps keeps an
 * iteration's days as midnight UTC; Jira's sprints start and end during the day.
 */
export const sampleSprints: SprintSighting[] = [
  { id: "jira:jira/37", source: "jira", name: "Sprint 37", state: "active", start: "2026-02-02T08:00:00.000Z", end: "2026-02-13T16:00:00.000Z" },
  { id: "ado:azureDevOps/Phoenix\\Sprint 12", source: "azure-devops", name: "Sprint 12", state: "active", start: "2026-02-02T00:00:00.000Z", end: "2026-02-13T00:00:00.000Z" },
  { id: "ado:azureDevOps/Phoenix\\Sprint 11", source: "azure-devops", name: "Sprint 11", state: "closed", start: "2026-01-19T00:00:00.000Z", end: "2026-01-30T00:00:00.000Z" },
  { id: "jira:jira/38", source: "jira", name: "Sprint 38", state: "future", start: "2026-02-16T08:00:00.000Z", end: "2026-02-27T16:00:00.000Z" },
];

export const samplePlacements: Placement[] = [
  { itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "To Do" },
  { itemId: "jira:jira/SHOP-23", boardId: JIRA_BOARD, column: "To Do" },
  { itemId: "jira:jira/SHOP-25", boardId: JIRA_BOARD, column: "To Do" },
  { itemId: "jira:jira/SHOP-15", boardId: JIRA_BOARD, column: "In Progress" },
  { itemId: "jira:jira/SHOP-18", boardId: JIRA_BOARD, column: "In Progress" },
  { itemId: "jira:jira/SHOP-21", boardId: JIRA_BOARD, column: "In Review" },
  { itemId: "jira:jira/SHOP-9", boardId: JIRA_BOARD, column: "Done" },
  { itemId: "ado:azureDevOps/1207", boardId: ADO_BOARD, column: "Dev" },
  { itemId: "ado:azureDevOps/1215", boardId: ADO_BOARD, column: "Dev" },
  { itemId: "ado:azureDevOps/1211", boardId: ADO_BOARD, column: "Code review" },
  { itemId: "ado:azureDevOps/1220", boardId: ADO_BOARD, column: "Approved" },
  { itemId: "ado:azureDevOps/1224", boardId: ADO_BOARD, column: "New" },
  { itemId: "ado:azureDevOps/1198", boardId: ADO_BOARD, column: "Closed" },
  { itemId: "jira:jira/SHOP-27", boardId: JIRA_BOARD, column: "To Do" },
  { itemId: "ado:azureDevOps/1189", boardId: ADO_BOARD, column: "Closed" },
  { itemId: "ado:azureDevOps/1230", boardId: ADO_BOARD, column: "Dev" },
  { itemId: "ado:azureDevOps/1231", boardId: ADO_BOARD, column: "New" },
  { itemId: "ado:azureDevOps/1216", boardId: ADO_BOARD, column: "Approved" },
  { itemId: "ado:azureDevOps/1232", boardId: ADO_BOARD, column: "New" },
];

/**
 * Links between work items. Links inside one tool come from that tool;
 * links between Jira and Azure DevOps can't be stored in either, so this app keeps them.
 */
export const sampleRelations: Relation[] = [
  // Jira issue links
  { from: "jira:jira/SHOP-25", to: "jira:jira/SHOP-18", type: "duplicates", source: { system: "jira", rawType: "Duplicate", linkId: "10231" } },
  { from: "jira:jira/SHOP-15", to: "jira:jira/SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } },
  { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-23", type: "relates", source: { system: "jira", rawType: "Relates", linkId: "10233" } },

  // Azure DevOps work item links
  { from: "ado:azureDevOps/1215", to: "ado:azureDevOps/1207", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },
  { from: "ado:azureDevOps/1220", to: "ado:azureDevOps/1211", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },
  { from: "ado:azureDevOps/1220", to: "ado:azureDevOps/1224", type: "relates", source: { system: "azure-devops", rawType: "System.LinkTypes.Related" } },
  { from: "ado:azureDevOps/1220", to: "ado:azureDevOps/1230", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },

  // Cross-tool links, stored in this app
  {
    from: "ado:azureDevOps/1220", to: "jira:jira/SHOP-21", type: "blocks",
    comment: "iDEAL support ships with version 5 of the payment SDK.",
    source: { system: "app", rawType: "blocks" },
  },
  {
    from: "ado:azureDevOps/1211", to: "jira:jira/SHOP-9", type: "relates",
    comment: "Guest orders need partial refunds too.",
    source: { system: "app", rawType: "relates" },
  },
  {
    from: "ado:azureDevOps/1189", to: "jira:jira/SHOP-9", type: "duplicates",
    comment: "Built once, tracked by both teams.",
    source: { system: "app", rawType: "duplicates" },
  },
];

/**
 * The possible duplicates the sample data starts with: the confirmed pair behind the
 * "duplicates" link above, then the suggestions, best first. Written out by hand: they were
 * the prototype matcher's answer at its balanced setting, and that matcher is gone.
 */
export const sampleDuplicates: DuplicateCandidate[] = [
  pair("jira:jira/SHOP-9", "ado:azureDevOps/1189", 1, "confirmed", ["Confirmed as the same work", "Built once, tracked by both teams."]),
  pair("jira:jira/SHOP-27", "ado:azureDevOps/1211", 0.97, "suggested", ["Titles match 82%: partial, refunds, api", "Parents match too: SHOP-26 and #101", "Same assignee: Daan Bakker"]),
  pair("jira:jira/SHOP-21", "ado:azureDevOps/1230", 0.95, "suggested", ["Titles match 89%: add, ideal, payment, method", "Jira task and Azure DevOps story often describe the same work", "Parents match too: SHOP-1 and #140", "Same assignee: Lucas Jansen"]),
  pair("jira:jira/SHOP-1", "ado:azureDevOps/140", 0.95, "suggested", ["Titles match 100%: checkout, redesign", "Jira epic and Azure DevOps feature often describe the same work"]),
  pair("jira:jira/SHOP-14", "ado:azureDevOps/1231", 0.89, "suggested", ["Titles match 79%: show, delivery, date, cart", "Parents match too: SHOP-1 and #140"]),
  pair("jira:jira/SHOP-18", "ado:azureDevOps/1216", 0.83, "suggested", ["Titles match 78%: coupon, accepts, expired, codes", "Same assignee: Priya Nair"]),
  pair("jira:jira/SHOP-26", "ado:azureDevOps/101", 0.79, "suggested", ["Titles match 79%: payment, platform"]),
  pair("jira:jira/SHOP-25", "ado:azureDevOps/1216", 0.64, "suggested", ["Titles match 59%: expired, coupons, still", "Same assignee: Priya Nair"]),
];

function pair(a: string, b: string, score: number, status: "confirmed" | "suggested", reasons: string[]): DuplicateCandidate {
  const item = (id: string) => sampleItems.find((candidate) => candidate.id === id)!;
  return { id: pairKey(a, b), a: item(a), b: item(b), score, reasons, status };
}

/** A little discussion on two items, oldest first, as the sync would store it. */
export const sampleComments: ItemComment[] = [
  {
    id: "ado:azureDevOps/1207/101",
    itemId: "ado:azureDevOps/1207",
    author: { id: people.priya.id, name: people.priya.name },
    body: "Declines with code **51** (insufficient funds) shouldn't be retried. Only network errors and timeouts.",
    createdAt: "2026-11-02T09:14:00.000Z",
  },
  {
    id: "ado:azureDevOps/1207/102",
    itemId: "ado:azureDevOps/1207",
    author: { id: people.lucas.id, name: people.lucas.name },
    body: "Agreed. One retry after 30 seconds, then show the error.",
    createdAt: "2026-11-03T15:40:00.000Z",
  },
  {
    id: "jira:jira/SHOP-14/10001",
    itemId: "jira:jira/SHOP-14",
    author: { id: people.sanne.id, name: people.sanne.name },
    body: "The carrier's API gives a delivery window, not a date. Show the window?",
    createdAt: "2026-11-04T10:02:00.000Z",
  },
];

/** A few files attached to two items, as the sync would store them. Azure DevOps doesn't say who attached a file. */
export const sampleAttachments: ItemAttachment[] = [
  {
    id: "ado:azureDevOps/1207/5f0c1a2e-7d43-4b8e-9a61-2c3d4e5f6a7b",
    itemId: "ado:azureDevOps/1207",
    name: "declined-payment.png",
    size: 184_320,
    url: "https://dev.azure.com/example/_apis/wit/attachments/5f0c1a2e-7d43-4b8e-9a61-2c3d4e5f6a7b?fileName=declined-payment.png",
    createdAt: "2026-11-02T09:10:00.000Z",
  },
  {
    id: "jira:jira/SHOP-14/10010",
    itemId: "jira:jira/SHOP-14",
    name: "carrier-api.pdf",
    size: 2_457_600,
    mimeType: "application/pdf",
    url: "https://example.atlassian.net/rest/api/3/attachment/content/10010",
    author: { id: people.sanne.id, name: people.sanne.name },
    createdAt: "2026-11-04T09:58:00.000Z",
  },
];
