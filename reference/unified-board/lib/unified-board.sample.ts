/**
 * Example data for trying the unified board without live connections.
 * In your app, the adapters produce items and placements from Jira and Azure DevOps.
 */
import type { BoardAdapter, Placement, UnifiedBoardConfig, WorkItem } from "./unified-board";
import type { Relation } from "./work-graph";

const JIRA_BOARD = "jira:42";
const ADO_BOARD = "ado:phoenix-stories";

export const sampleConfig: UnifiedBoardConfig = {
  columns: [
    { id: "todo", title: "To do", category: "todo" },
    { id: "in-progress", title: "In progress", category: "in_progress", wipLimit: 4 },
    { id: "review", title: "Review", category: "in_progress", wipLimit: 3 },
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
      // Jira lanes are JQL queries on the board, e.g. priority = Highest.
      lanes: ["Expedite", "Everything else"],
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
      lanes: ["Default lane", "Urgent", "Tech debt"],
    },
  ],
  // Only the columns that the category fallback would place wrongly need an entry.
  columnMap: {
    [`${JIRA_BOARD}::In Review`]: "review",
    [`${ADO_BOARD}::Code review`]: "review",
  },
  // Jira's "Expedite" and Azure DevOps' "Urgent" become one lane.
  laneMap: {
    [`${JIRA_BOARD}::Expedite`]: "Expedite",
    [`${JIRA_BOARD}::Everything else`]: "Standard",
    [`${ADO_BOARD}::Urgent`]: "Expedite",
    [`${ADO_BOARD}::Default lane`]: "Standard",
    [`${ADO_BOARD}::Tech debt`]: "Tech debt",
  },
  lanes: ["Expedite", "Standard", "Tech debt"],
  defaultLane: "Standard",
};

const people = {
  sanne: { id: "u-sanne", name: "Sanne de Vries" },
  daan: { id: "u-daan", name: "Daan Bakker" },
  priya: { id: "u-priya", name: "Priya Nair" },
  lucas: { id: "u-lucas", name: "Lucas Jansen" },
};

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
  return {
    id: `jira:${key}`,
    kind,
    title,
    status: category,
    source: {
      system: "jira",
      project: "SHOP",
      externalId: key,
      url: `https://example.atlassian.net/browse/${key}`,
      type,
      state: status,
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
    id: `ado:${id}`,
    kind,
    title,
    status: category,
    source: {
      system: "azure-devops",
      project: "Phoenix",
      externalId: String(id),
      url: `https://dev.azure.com/example/Phoenix/_workitems/edit/${id}`,
      type,
      state,
    },
    ...extra,
  };
}

export const sampleItems: WorkItem[] = [
  // Parents. They are not on either board but give the "Parent" lanes their names.
  jira("SHOP-1", "epic", "Epic", "Checkout redesign", "In Progress"),
  ado(101, "epic", "Epic", "Payments platform", "Active"),

  jira("SHOP-14", "story", "Story", "Show the delivery date on the cart page", "To Do", {
    parentId: "jira:SHOP-1", assignee: people.sanne, priority: 3, rank: "0|i0000g:",
  }),
  jira("SHOP-23", "story", "Story", "Gift wrapping option at checkout", "To Do", {
    parentId: "jira:SHOP-1", priority: 4, rank: "0|i0000k:",
  }),
  jira("SHOP-15", "story", "Story", "Save address book entries per customer", "In Progress", {
    parentId: "jira:SHOP-1", assignee: people.daan, priority: 2, rank: "0|i00008:",
  }),
  jira("SHOP-18", "bug", "Bug", "Coupon field accepts expired codes", "In Progress", {
    assignee: people.priya, priority: 1, rank: "0|i00004:",
  }),
  jira("SHOP-25", "bug", "Bug", "Expired coupons still give a discount", "To Do", {
    assignee: people.priya, priority: 2, rank: "0|i00006:",
  }),
  jira("SHOP-21", "task", "Task", "Add iDEAL to the payment method list", "In Review", {
    parentId: "jira:SHOP-1", assignee: people.lucas, priority: 2, rank: "0|i0000c:",
  }),
  jira("SHOP-9", "story", "Story", "Guest checkout without an account", "Done", {
    parentId: "jira:SHOP-1", assignee: people.sanne, priority: 2, rank: "0|i00002:",
  }),

  ado(1207, "story", "User Story", "Retry failed card payments automatically", "Active", {
    parentId: "ado:101", assignee: people.priya, priority: 2, rank: "1999800",
  }),
  ado(1215, "bug", "Bug", "Webhook signature check fails on retries", "Active", {
    parentId: "ado:101", assignee: people.lucas, priority: 1, rank: "1999700",
  }),
  ado(1211, "story", "User Story", "Refund API for partial refunds", "Active", {
    parentId: "ado:101", assignee: people.daan, priority: 2, rank: "1999900",
  }),
  ado(1220, "story", "User Story", "Upgrade the payment SDK to version 5", "New", {
    parentId: "ado:101", assignee: people.sanne, priority: 3, rank: "2000100",
  }),
  ado(1224, "story", "User Story", "Remove the legacy PayLater integration", "New", {
    priority: 4, rank: "2000200",
  }),
  ado(1198, "story", "User Story", "Export settlement reports to CSV", "Closed", {
    parentId: "ado:101", assignee: people.priya, priority: 3, rank: "1999500",
  }),

  // The same work tracked twice. The web team plans checkout in Jira, the platform team
  // plans in Azure DevOps, and some items ended up in both. Azure DevOps uses
  // Epic > Feature > Story, so Jira's epic matches an Azure DevOps feature.
  jira("SHOP-26", "epic", "Epic", "Payment platform improvements", "In Progress"),
  jira("SHOP-27", "story", "Story", "Partial refunds through the refund API", "To Do", {
    parentId: "jira:SHOP-26", assignee: people.daan, priority: 3, rank: "0|i0000m:",
  }),
  ado(100, "epic", "Epic", "Online store", "Active"),
  ado(140, "feature", "Feature", "Checkout revamp", "Active", { parentId: "ado:100" }),
  ado(1189, "story", "User Story", "Guest checkout without account", "Closed", {
    parentId: "ado:140", assignee: people.sanne, priority: 2, rank: "1999400",
  }),
  ado(1230, "story", "User Story", "Support iDEAL payment method", "Active", {
    parentId: "ado:140", assignee: people.lucas, priority: 2, rank: "2000300",
  }),
  ado(1231, "story", "User Story", "Show expected delivery date in the cart", "New", {
    parentId: "ado:140", priority: 3, rank: "2000400",
  }),
  ado(1216, "bug", "Bug", "Expired coupon codes are still accepted", "Active", {
    parentId: "ado:140", assignee: people.priya, priority: 1, rank: "1999600",
  }),
  ado(1232, "story", "User Story", "Save payment cards per customer", "New", {
    parentId: "ado:101", priority: 4, rank: "2000500",
  }),
];

export const samplePlacements: Placement[] = [
  { itemId: "jira:SHOP-14", boardId: JIRA_BOARD, column: "To Do", lane: "Everything else" },
  { itemId: "jira:SHOP-23", boardId: JIRA_BOARD, column: "To Do", lane: "Everything else" },
  { itemId: "jira:SHOP-25", boardId: JIRA_BOARD, column: "To Do", lane: "Everything else" },
  { itemId: "jira:SHOP-15", boardId: JIRA_BOARD, column: "In Progress", lane: "Everything else" },
  { itemId: "jira:SHOP-18", boardId: JIRA_BOARD, column: "In Progress", lane: "Expedite" },
  { itemId: "jira:SHOP-21", boardId: JIRA_BOARD, column: "In Review", lane: "Everything else" },
  { itemId: "jira:SHOP-9", boardId: JIRA_BOARD, column: "Done", lane: "Everything else" },
  { itemId: "ado:1207", boardId: ADO_BOARD, column: "Dev", lane: "Default lane" },
  { itemId: "ado:1215", boardId: ADO_BOARD, column: "Dev", lane: "Urgent" },
  { itemId: "ado:1211", boardId: ADO_BOARD, column: "Code review", lane: "Default lane" },
  { itemId: "ado:1220", boardId: ADO_BOARD, column: "Approved", lane: "Tech debt" },
  { itemId: "ado:1224", boardId: ADO_BOARD, column: "New", lane: "Tech debt" },
  { itemId: "ado:1198", boardId: ADO_BOARD, column: "Closed", lane: "Default lane" },
  { itemId: "jira:SHOP-27", boardId: JIRA_BOARD, column: "To Do", lane: "Everything else" },
  { itemId: "ado:1189", boardId: ADO_BOARD, column: "Closed", lane: "Default lane" },
  { itemId: "ado:1230", boardId: ADO_BOARD, column: "Dev", lane: "Default lane" },
  { itemId: "ado:1231", boardId: ADO_BOARD, column: "New", lane: "Default lane" },
  { itemId: "ado:1216", boardId: ADO_BOARD, column: "Approved", lane: "Urgent" },
  { itemId: "ado:1232", boardId: ADO_BOARD, column: "New", lane: "Default lane" },
];

/**
 * Links between work items. Links inside one tool come from that tool;
 * links between Jira and Azure DevOps can't be stored in either, so your app keeps them.
 */
export const sampleRelations: Relation[] = [
  // Jira issue links
  { from: "jira:SHOP-25", to: "jira:SHOP-18", type: "duplicates", source: { system: "jira", rawType: "Duplicate", linkId: "10231" } },
  { from: "jira:SHOP-15", to: "jira:SHOP-14", type: "blocks", source: { system: "jira", rawType: "Blocks", linkId: "10232" } },
  { from: "jira:SHOP-14", to: "jira:SHOP-23", type: "relates", source: { system: "jira", rawType: "Relates", linkId: "10233" } },

  // Azure DevOps work item links
  { from: "ado:1215", to: "ado:1207", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },
  { from: "ado:1220", to: "ado:1211", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },
  { from: "ado:1220", to: "ado:1224", type: "relates", source: { system: "azure-devops", rawType: "System.LinkTypes.Related" } },
  { from: "ado:1220", to: "ado:1230", type: "blocks", source: { system: "azure-devops", rawType: "System.LinkTypes.Dependency-Forward" } },

  // Cross-tool links, stored in your app
  {
    from: "ado:1220", to: "jira:SHOP-21", type: "blocks",
    comment: "iDEAL support ships with version 5 of the payment SDK.",
    source: { system: "app", rawType: "blocks" },
  },
  {
    from: "ado:1211", to: "jira:SHOP-9", type: "relates",
    comment: "Guest orders need partial refunds too.",
    source: { system: "app", rawType: "relates" },
  },
  {
    from: "ado:1189", to: "jira:SHOP-9", type: "duplicates",
    comment: "Built once, tracked by both teams.",
    source: { system: "app", rawType: "duplicates" },
  },
];

/** Allowed status changes in the demo Jira workflow. To Do can't jump straight to Done. */
const JIRA_TRANSITIONS: Record<string, string[]> = {
  "To Do": ["In Progress"],
  "In Progress": ["To Do", "In Review", "Done"],
  "In Review": ["In Progress", "Done"],
  Done: ["To Do", "In Progress"],
};

/** Fake adapters that wait a moment and then accept or refuse the move, like the real APIs would. */
export function createDemoAdapters(delayMs = 400): BoardAdapter[] {
  const wait = () => new Promise<void>((resolve) => setTimeout(resolve, delayMs));
  return [
    {
      system: "jira",
      async moveCard(plan) {
        await wait();
        const allowed = JIRA_TRANSITIONS[plan.fromColumn] ?? [];
        if (!allowed.includes(plan.toColumn)) {
          throw new Error(`Jira's workflow has no transition from ${plan.fromColumn} to ${plan.toColumn}.`);
        }
      },
    },
    {
      system: "azure-devops",
      async moveCard() {
        await wait();
      },
    },
  ];
}
