import { describe, expect, it } from "vitest";
import { JIRA_BOARD, ADO_BOARD, sampleItems, samplePlacements, sampleRelations } from "../sample";
import type { BoardSnapshot } from "../sync";
import { baseRevisionFor, checkDrafts, draftProblemText, type DraftFacts } from "./validate";

const boards: BoardSnapshot[] = [
  {
    id: JIRA_BOARD,
    source: "jira",
    name: "SHOP board",
    config: {
      tool: "jira",
      type: "scrum",
      projects: ["SHOP"],
      columns: [
        { name: "To Do", category: "todo", statusIds: ["1"] },
        { name: "In Progress", category: "in_progress", statusIds: ["3"] },
        { name: "Done", category: "done", statusIds: ["10"] },
      ],
    },
  },
  {
    id: ADO_BOARD,
    source: "azure-devops",
    name: "Phoenix stories",
    config: {
      tool: "azure-devops",
      project: "Phoenix",
      team: "Phoenix Team",
      backlog: "Stories",
      columns: [
        { name: "New", category: "todo", stateMappings: { "User Story": "New" }, isSplit: false },
        { name: "Dev", category: "in_progress", stateMappings: { "User Story": "Active" }, isSplit: false },
        { name: "Closed", category: "done", stateMappings: { "User Story": "Closed" }, isSplit: false },
      ],
      fields: { column: "WEF_1_Kanban.Column" },
    },
  },
];

const facts: DraftFacts = {
  items: new Map(sampleItems.map((item) => [item.id, item])),
  relations: sampleRelations,
  projects: [
    {
      source: "jira",
      connection: "jira",
      key: "SHOP",
      types: [
        { name: "Story", states: ["To Do", "In Progress", "In Review", "Done"].map((name) => ({ name, category: name === "Done" ? "done" : name === "To Do" ? "todo" : "in_progress" })) },
        { name: "Bug", states: [] },
      ],
    },
    { source: "azure-devops", connection: "azureDevOps", key: "Phoenix", types: [{ name: "User Story", states: [{ name: "New", category: "todo" }, { name: "Active", category: "in_progress" }, { name: "Closed", category: "done" }] }] },
  ],
  boards,
  placements: samplePlacements,
  people: new Map([
    ["sanne@example.com", { name: "Sanne de Vries", tools: ["jira", "azure-devops"] as const }],
    ["lucas@example.com", { name: "Lucas Jansen", tools: ["azure-devops"] as const }],
  ]),
  sprints: new Map([
    ["jira:jira/37", { source: "jira" as const, name: "Sprint 37" }],
    ["ado:azureDevOps/Phoenix\\Sprint 12", { source: "azure-devops" as const, name: "Sprint 12" }],
  ]),
};

const messages = (problems: { message: string }[]) => problems.map((p) => p.message);

describe("checkDrafts", () => {
  it("accepts drafts that fit the workflow and the data", () => {
    expect(
      checkDrafts(
        [
          { kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "In Progress", assigneeId: "sanne@example.com", sprintId: "jira:jira/37", parentId: "jira:jira/SHOP-26" } },
          { kind: "update", itemId: "ado:azureDevOps/1207", fields: { state: "Closed", sprintId: "ado:azureDevOps/Phoenix\\Sprint 12" } },
          { kind: "move", itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "Done" },
          { kind: "add-link", relation: { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-27", type: "blocks", source: { system: "jira", rawType: "Blocks" } } },
          { kind: "delete", itemId: "ado:azureDevOps/1224" },
        ],
        facts,
      ),
    ).toEqual([]);
  });

  it("names the workflow's states when one isn't in it", () => {
    const [problem] = checkDrafts([{ kind: "update", itemId: "jira:jira/SHOP-14", fields: { state: "Doen" } }], facts);
    expect(problem?.message).toBe('"Doen" isn\'t a status of Story in SHOP. Use one of: To Do, In Progress, In Review, Done.');
  });

  it("skips the state check when the type's states aren't known", () => {
    expect(checkDrafts([{ kind: "update", itemId: "jira:jira/SHOP-18", fields: { state: "Anything" } }], facts)).toEqual([]);
  });

  it("finds ids that don't exist, items that are gone, and changes to nothing", () => {
    const gone = new Map(facts.items);
    gone.set("jira:jira/SHOP-23", { ...gone.get("jira:jira/SHOP-23")!, status: "removed" });
    expect(
      messages(
        checkDrafts(
          [
            { kind: "update", itemId: "jira:jira/SHOP-999", fields: { title: "x" } },
            { kind: "delete", itemId: "jira:jira/SHOP-23" },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: {} },
          ],
          { ...facts, items: gone },
        ),
      ),
    ).toEqual([
      "There's no item jira:jira/SHOP-999. Search for it to find its id; ids look like jira:jira/SHOP-14, ado:azureDevOps/1207 or gh:acme/shop#12.",
      "jira:jira/SHOP-23 is gone from Jira, so it can't be changed.",
      "This draft changes nothing. Give at least one field to change.",
    ]);
  });

  it("refuses a start after the end, counting the date the item keeps", () => {
    // SHOP-14 runs from 2 to 13 February in the sample.
    expect(
      messages(
        checkDrafts(
          [
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { startDate: "2026-02-16" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { endDate: "2026-01-30" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { startDate: "2026-03-09", endDate: "2026-03-02" } },
          ],
          facts,
        ),
      ),
    ).toEqual([
      "The start date (16 Feb 2026) would be after the due date (13 Feb 2026). Change both in one draft, or move the other one first.",
      "The start date (2 Feb 2026) would be after the due date (30 Jan 2026). Change both in one draft, or move the other one first.",
      "The start date (9 Mar 2026) would be after the due date (2 Mar 2026). Change both in one draft, or move the other one first.",
    ]);
    // In order, moved together, cleared, or on an item without the other date: fine.
    expect(
      checkDrafts(
        [
          { kind: "update", itemId: "jira:jira/SHOP-14", fields: { startDate: "2026-02-16", endDate: "2026-02-27" } },
          { kind: "update", itemId: "jira:jira/SHOP-14", fields: { startDate: "2026-02-13" } },
          { kind: "update", itemId: "jira:jira/SHOP-14", fields: { endDate: null, startDate: "2026-06-01" } },
          { kind: "update", itemId: "jira:jira/SHOP-23", fields: { startDate: "2026-06-01" } },
        ],
        facts,
      ),
    ).toEqual([]);
  });

  it("checks people, sprints and parents against the tool", () => {
    expect(
      messages(
        checkDrafts(
          [
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { assigneeId: "lucas@example.com" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { sprintId: "ado:azureDevOps/Phoenix\\Sprint 12" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: "ado:azureDevOps/101" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { parentId: "jira:jira/SHOP-14" } },
            { kind: "update", itemId: "jira:jira/SHOP-14", fields: { assigneeId: "nobody@example.com" } },
          ],
          facts,
        ),
      ),
    ).toEqual([
      "Lucas Jansen hasn't been seen in Jira, so Jira can't assign them.",
      "The sprint Sprint 12 is in Azure DevOps, not Jira.",
      "A parent has to be in the same tool. Link the items instead: Jira can't hold a parent from another tool.",
      "An item can't be its own parent.",
      "There's no person nobody@example.com. People are named by their id, usually an email address.",
    ]);
  });

  it("refuses a parent that is under the item itself, by what's stored, what waits and what's drafted along with it", () => {
    const under = (itemId: string, parentId: string | null) => ({ kind: "update" as const, itemId, fields: { parentId } });
    const parents = new Map([
      ["jira:jira/SHOP-14", "jira:jira/SHOP-21"],
      ["jira:jira/SHOP-21", "jira:jira/SHOP-1"],
      ["jira:jira/SHOP-1", null],
    ]);
    const loop = "SHOP-14 is under this item already, or a draft that waits puts it there, so it can't be its parent.";
    expect(messages(checkDrafts([under("jira:jira/SHOP-1", "jira:jira/SHOP-14")], { ...facts, parents }))).toEqual([loop]);
    expect(checkDrafts([under("jira:jira/SHOP-26", "jira:jira/SHOP-14")], { ...facts, parents })).toEqual([]);
    // Another draft of the same batch takes it out from under the item first.
    expect(checkDrafts([under("jira:jira/SHOP-21", null), under("jira:jira/SHOP-1", "jira:jira/SHOP-14")], { ...facts, parents })).toEqual([]);
    // Two that are fine on their own, and a loop together.
    expect(messages(checkDrafts([under("jira:jira/SHOP-14", "jira:jira/SHOP-26"), under("jira:jira/SHOP-26", "jira:jira/SHOP-14")], { ...facts, parents: new Map() }))).toHaveLength(2);
    // A loop that's in the data already doesn't hang the check.
    const looped = new Map([["jira:jira/SHOP-14", "jira:jira/SHOP-21"], ["jira:jira/SHOP-21", "jira:jira/SHOP-14"]]);
    expect(checkDrafts([under("jira:jira/SHOP-1", "jira:jira/SHOP-14")], { ...facts, parents: looped })).toEqual([]);
  });

  it("checks boards and columns for a move", () => {
    expect(
      messages(
        checkDrafts(
          [
            { kind: "move", itemId: "jira:jira/SHOP-14", boardId: "jira:jira/99", column: "Done" },
            { kind: "move", itemId: "jira:jira/SHOP-14", boardId: JIRA_BOARD, column: "Shipped" },
            { kind: "move", itemId: "jira:jira/SHOP-14", boardId: ADO_BOARD, column: "Dev" },
          ],
          facts,
        ),
      ),
    ).toEqual([
      "There's no board jira:jira/99. Boards: jira:jira/42 (SHOP board).",
      'The board SHOP board has no column "Shipped". Its columns are: To Do, In Progress, Done.',
      "The board Phoenix stories is in Azure DevOps, but jira:jira/SHOP-14 is in Jira.",
    ]);
  });

  it("lets no draft name a draft item, not even one made in the same batch", () => {
    const create = { kind: "create" as const, tempId: "new:1", target: { system: "jira" as const, project: "SHOP", type: "Story" }, fields: { title: "Stored cards", parentId: "jira:jira/SHOP-26" } };
    expect(checkDrafts([create], facts)).toEqual([]);
    const link = { kind: "add-link" as const, relation: { from: "new:1", to: "jira:jira/SHOP-14", type: "relates" as const, source: { system: "jira" as const, rawType: "Relates" } } };
    expect(checkDrafts([create, link], facts)).toEqual([{ index: 1, message: expect.stringMatching(/^new:1 is a draft item, and a draft item can't be linked or changed/) }]);
    // Each problem once, though both checks see it.
    expect(messages(checkDrafts([{ kind: "update", itemId: "new:1", fields: { title: "x" } }], facts))).toEqual([expect.stringMatching(/^new:1 is a draft item/)]);
    const child = { ...create, tempId: "new:2", fields: { title: "Card token", parentId: "new:1" } };
    expect(messages(checkDrafts([create, child], facts))).toEqual([expect.stringMatching(/^new:1 is a draft item, and a draft item can't be a parent/)]);
  });

  it("keeps an item to the sprints of its own connection: two of a tool are two sites (M40)", () => {
    const [shop] = facts.projects;
    const two: DraftFacts = {
      ...facts,
      projects: [...facts.projects, { ...shop!, connection: "work" }],
      sprints: new Map([...facts.sprints, ["jira:work/5", { source: "jira" as const, name: "Sprint 5" }]]),
    };
    const into = (itemOrTarget: string, sprintId: string) =>
      messages(
        checkDrafts(
          [itemOrTarget === "new" ? { kind: "create", tempId: "new:1", target: { system: "jira", connection: "work", project: "SHOP", type: "Story" }, fields: { title: "x", sprintId } } : { kind: "update", itemId: itemOrTarget, fields: { sprintId } }],
          two,
        ),
      );
    expect(into("jira:jira/SHOP-14", "jira:work/5")).toEqual(["The sprint Sprint 5 is of another connection of Jira than the item, which can't be in it."]);
    expect(into("jira:jira/SHOP-14", "jira:jira/37")).toEqual([]);
    expect(into("new", "jira:jira/37")).toEqual(["The sprint Sprint 37 is of another connection of Jira than the item, which can't be in it."]);
    expect(into("new", "jira:work/5")).toEqual([]);
  });

  it("asks which connection a new item goes to, where two of its tool have a project of that key (M40)", () => {
    const [shop] = facts.projects;
    const two: DraftFacts = { ...facts, projects: [...facts.projects, { ...shop!, connection: "work", types: [{ name: "Incident", states: [] }] }] };
    const create = (target: { connection?: string; type: string }) => checkDrafts([{ kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", ...target }, fields: { title: "x" } }], two);
    expect(messages(create({ type: "Story" }))).toEqual(['jira and work each have a Jira project "SHOP". Say which connection the new item goes to, in its target.']);
    // With its connection said, it's checked against that connection's project.
    expect(messages(create({ connection: "work", type: "Incident" }))).toEqual([]);
    expect(messages(create({ connection: "jira", type: "Story" }))).toEqual([]);
    expect(messages(create({ connection: "work", type: "Story" }))).toEqual(['"Story" isn\'t a type in SHOP. Use one of: Incident.']);
    expect(messages(create({ connection: "gone", type: "Story" }))[0]).toMatch(/^This app doesn't read a Jira project "SHOP"/);
  });

  it("checks a new item's project and type", () => {
    expect(
      messages(
        checkDrafts(
          [
            { kind: "create", tempId: "new:1", target: { system: "jira", project: "PAY", type: "Story" }, fields: { title: "x" } },
            { kind: "create", tempId: "new:2", target: { system: "jira", project: "SHOP", type: "Feature" }, fields: { title: "x" } },
          ],
          facts,
        ),
      ),
    ).toEqual([
      'This app doesn\'t read a Jira project "PAY". Projects: SHOP.',
      '"Feature" isn\'t a type in SHOP. Use one of: Story, Bug.',
    ]);
  });

  it("refuses links that exist, links the tool doesn't have, and removing links that don't exist", () => {
    const existing = sampleRelations.find((r) => r.source.system !== "app" && r.type !== "link")!;
    expect(
      messages(
        checkDrafts(
          [
            { kind: "add-link", relation: existing },
            { kind: "add-link", relation: { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-15", type: "tests", source: { system: "jira", rawType: "Tests" } } },
            { kind: "remove-link", relation: { from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-15", type: "blocks", source: { system: "jira", rawType: "Blocks" } } },
            { kind: "add-link", relation: { from: "jira:jira/SHOP-14", to: "ftp://x", type: "link", source: { system: "jira", rawType: "Remote link" } } },
          ],
          facts,
        ),
      ),
    ).toEqual([
      `That link already exists: ${existing.from} ${existing.type} ${existing.to}.`,
      'Jira has no "tests" link. Use one of: blocks, duplicates, relates, clones, link.',
      'There\'s no "blocks" link between jira:jira/SHOP-14 and jira:jira/SHOP-15 to remove.',
      'A web link needs an address that starts with https://, not "ftp://x".',
    ]);
  });
});

describe("baseRevisionFor and draftProblemText", () => {
  it("bases a draft on its item's current revision", () => {
    const item = facts.items.get("jira:jira/SHOP-14")!;
    expect(baseRevisionFor({ kind: "update", itemId: item.id, fields: { title: "x" } }, facts)).toBe(item.source.revision);
    expect(baseRevisionFor({ kind: "create", tempId: "new:1", target: { system: "jira", project: "SHOP", type: "Story" }, fields: { title: "x" } }, facts)).toBeUndefined();
  });

  it("numbers problems only when there are several drafts", () => {
    expect(draftProblemText([{ index: 1, message: "Wrong." }], 3)).toBe("Draft 2: Wrong.");
    expect(draftProblemText([{ index: 0, message: "Wrong." }], 1)).toBe("Wrong.");
  });
});
