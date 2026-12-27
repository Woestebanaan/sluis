import { describe, expect, it } from "vitest";
import { sampleItems } from "./sample";
import { sourceSchema, type Kind, type WorkItem } from "./schemas";
import {
  allowedChildKinds,
  allowedParentKinds,
  ancestorsOf,
  buildTree,
  checkMove,
  describeAllowedParents,
  isGroupId,
  PARENT_RULES,
  parseGroupId,
  toolHasFeatures,
  TREE_GROUP_IDS,
  type HierarchyOptions,
  type WorkTree,
} from "./tree";
import { withArticle } from "./words";

const tree = buildTree(sampleItems);

describe("withArticle", () => {
  it("puts a or an before a type's name, by how it's said", () => {
    expect(["Issue", "Epic", "Story", "User Story"].map(withArticle)).toEqual(["an Issue", "an Epic", "a Story", "a User Story"]);
  });
});
const item = (id: string) => sampleItems.find((i) => i.id === id)!;
const withChange = (id: string, change: Partial<WorkItem>) => sampleItems.map((i) => (i.id === id ? { ...i, ...change } : i));
const itemsOnly = (ids: string[]) => ids.filter((id) => !isGroupId(id));

describe("buildTree", () => {
  it("puts each tool's epics at the top, Jira first, with the groups after them", () => {
    expect(tree.roots).toEqual([
      "jira:jira/SHOP-1",
      "jira:jira/SHOP-26",
      "group:jira:bug",
      // Epics have no rank here, so priority and then the title decide.
      "ado:azureDevOps/100",
      "ado:azureDevOps/101",
      "group:azure-devops:story",
    ]);
  });

  it("follows each item's parent, in the tool's rank order", () => {
    expect(tree.children.get("ado:azureDevOps/100")).toEqual(["ado:azureDevOps/140"]);
    expect(new Set(tree.children.get("ado:azureDevOps/140"))).toEqual(new Set(["ado:azureDevOps/1189", "ado:azureDevOps/1230", "ado:azureDevOps/1231", "ado:azureDevOps/1216"]));
    expect(tree.children.get("jira:jira/SHOP-1")).toEqual(["jira:jira/SHOP-9", "jira:jira/SHOP-15", "jira:jira/SHOP-21", "jira:jira/SHOP-14", "jira:jira/SHOP-23"]);
  });

  it("groups items without a parent per tool and kind, named after the tool's type", () => {
    expect(tree.children.get("group:jira:bug")).toEqual(["jira:jira/SHOP-18", "jira:jira/SHOP-25"]);
    expect(tree.groups.get("group:jira:bug")).toMatchObject({ system: "jira", kind: "bug", type: "Bug", title: "Bugs without a parent" });
    expect(tree.groups.get("group:azure-devops:story")?.title).toBe("User Stories without a parent");
  });

  it("puts an item whose parent isn't in the view at the top, not in a group", () => {
    const partial = buildTree(sampleItems.filter((i) => i.id !== "ado:azureDevOps/140"));
    expect(partial.roots).toContain("ado:azureDevOps/1230");
    expect(partial.parent.get("ado:azureDevOps/1230")).toBeUndefined();
  });

  it("leaves removed items out", () => {
    const removed = buildTree(withChange("jira:jira/SHOP-14", { status: "removed" }));
    expect(removed.items.has("jira:jira/SHOP-14")).toBe(false);
    expect(removed.children.get("jira:jira/SHOP-1")).not.toContain("jira:jira/SHOP-14");
  });

  it("cuts a loop of parents instead of hiding the items in it", () => {
    const looped = buildTree(withChange("jira:jira/SHOP-1", { parentId: "jira:jira/SHOP-14" }));
    expect(looped.depth.has("jira:jira/SHOP-1")).toBe(true);
    expect(looped.depth.has("jira:jira/SHOP-14")).toBe(true);
    // Every item is still reached from the top.
    expect(new Set(itemsOnly([...looped.depth.keys()]))).toEqual(new Set(looped.items.keys()));
  });
});

describe("helpers", () => {
  it("lists the ancestors up to the top, including a group", () => {
    expect(ancestorsOf(tree, "ado:azureDevOps/1230")).toEqual(["ado:azureDevOps/140", "ado:azureDevOps/100"]);
    expect(ancestorsOf(tree, "jira:jira/SHOP-18")).toEqual(["group:jira:bug"]);
  });
});

describe("moving an item under another parent", () => {
  it("follows each tool's backlog levels", () => {
    const of = (id: string, options?: HierarchyOptions) => allowedParentKinds(item(id), options);
    expect(of("ado:azureDevOps/101")).toEqual([]);
    expect(of("ado:azureDevOps/140")).toEqual(["epic"]);
    expect(of("ado:azureDevOps/1230")).toEqual(["feature"]);
    expect(of("ado:azureDevOps/1216")).toEqual(["feature", "story"]);
    expect(of("jira:jira/SHOP-14")).toEqual(["epic"]);
    expect(of("jira:jira/SHOP-18")).toEqual(["epic"]);
    expect(of("jira:jira/SHOP-21")).toEqual(["story", "bug"]);
    // Azure DevOps' Basic process has no Features: an Issue goes under an Epic.
    expect(of("ado:azureDevOps/1230", { hasFeatures: () => false })).toEqual(["epic"]);
  });

  it("knows what can go under an item, one level down", () => {
    const of = (id: string, options?: HierarchyOptions) => allowedChildKinds(item(id), options);
    expect(of("ado:azureDevOps/101")).toEqual(["feature"]);
    expect(of("ado:azureDevOps/140")).toEqual(["story", "bug"]);
    expect(of("ado:azureDevOps/1230")).toEqual(["task", "bug"]);
    expect(of("jira:jira/SHOP-1")).toEqual(["story", "bug"]);
    expect(of("jira:jira/SHOP-21")).toEqual([]);
    expect(of("ado:azureDevOps/101", { hasFeatures: () => false })).toEqual(["story", "bug"]);
  });

  it("asks for the Feature level with the item's connection: two of a tool can each have a project of one key (PLAN.md M40)", () => {
    // Phoenix in the organization "client" runs the Basic process, without Features; the other one's has them.
    const options: HierarchyOptions = { hasFeatures: (of) => of.connection !== "client" };
    const story = item("ado:azureDevOps/1230");
    const epic = item("ado:azureDevOps/101");
    const inClient = <T extends WorkItem>(one: T): T => ({ ...one, source: { ...one.source, connection: "client" } });
    expect(allowedParentKinds({ ...story, source: { ...story.source, connection: "azureDevOps" } }, options)).toEqual(["feature"]);
    expect(allowedParentKinds(inClient(story), options)).toEqual(["epic"]);
    expect(allowedChildKinds(inClient(epic), options)).toEqual(["story", "bug"]);
    expect(allowedChildKinds(epic, options)).toEqual(["feature"]);
    // The question names the project and its tool as well.
    const asked: unknown[] = [];
    allowedParentKinds(inClient(story), { hasFeatures: (of) => (asked.push(of), true) });
    expect(asked).toEqual([{ system: "azure-devops", project: story.source.project, connection: "client" }]);
  });

  it("says in plain words where an item can go", () => {
    expect(describeAllowedParents(item("ado:azureDevOps/1230"))).toBe("A User Story can only go under a Feature");
    expect(describeAllowedParents(item("ado:azureDevOps/101"))).toBe("An Epic stays at the top level");
    expect(describeAllowedParents(item("jira:jira/SHOP-21"))).toBe("A Task can only go under a Story or Bug");
  });

  it("allows a move one level up, within one tool and project", () => {
    expect(checkMove(tree, "jira:jira/SHOP-27", "jira:jira/SHOP-1")).toEqual({ ok: true, parentId: "jira:jira/SHOP-1" });
    expect(checkMove(tree, "ado:azureDevOps/1224", "ado:azureDevOps/140")).toEqual({ ok: true, parentId: "ado:azureDevOps/140" });
  });

  it("removes the parent on null, or on the item's own group", () => {
    expect(checkMove(tree, "jira:jira/SHOP-14", null)).toEqual({ ok: true, parentId: null });
    expect(checkMove(tree, "ado:azureDevOps/1230", "group:azure-devops:story")).toEqual({ ok: true, parentId: null });
  });

  it("refuses moves that the tools or their backlogs wouldn't take, and says why", () => {
    const reason = (id: string, target: string | null) => {
      const check = checkMove(tree, id, target);
      return check.ok ? "allowed" : check.reason;
    };
    expect(reason("ado:azureDevOps/101", "ado:azureDevOps/100")).toBe("An Epic stays at the top level");
    expect(reason("jira:jira/SHOP-14", "ado:azureDevOps/101")).toBe("A parent has to be in the same tool. SHOP-14 is in Jira, #101 in Azure DevOps.");
    expect(reason("jira:jira/SHOP-14", "jira:jira/SHOP-1")).toBe("SHOP-14 is already there.");
    // Two connections of a tool are two sites (PLAN.md M40): the same project key in each is two projects.
    const elsewhere = { ...item("jira:jira/SHOP-1"), id: "jira:work/SHOP-1", parentId: undefined, source: { ...item("jira:jira/SHOP-1").source, connection: "work" } };
    const two = checkMove(buildTree([...sampleItems, elsewhere]), "jira:jira/SHOP-14", "jira:work/SHOP-1");
    expect(two).toEqual({ ok: false, reason: "A parent has to be in the item's own connection of Jira. SHOP-14 and SHOP-1 are in two." });
    expect(reason("jira:jira/SHOP-18", "group:jira:bug")).toBe("SHOP-18 has no parent.");
    expect(reason("jira:jira/SHOP-14", "group:jira:bug")).toBe("Only Jira bugs without a parent go here.");
    expect(reason("ado:azureDevOps/1230", "ado:azureDevOps/101")).toBe("A User Story can only go under a Feature, not an Epic.");
    expect(reason("jira:jira/SHOP-21", "jira:jira/SHOP-21")).toBe("SHOP-21 can't go under itself or one of its own children.");
    expect(reason("jira:jira/SHOP-14", "jira:jira/missing")).toBe("That item isn't in this view any more.");

    const otherProject = buildTree(withChange("jira:jira/SHOP-26", { source: { ...item("jira:jira/SHOP-26").source, project: "OPS" } }));
    expect(checkMove(otherProject, "jira:jira/SHOP-14", "jira:jira/SHOP-26")).toEqual({ ok: false, reason: "SHOP-14 can only go under an item in its own project, SHOP." });
  });

  it("refuses a move under one of the item's own descendants", () => {
    // A task under the bug ado:azureDevOps/1215: the bug can't then go under that task.
    const withTask = buildTree(withChange("ado:azureDevOps/1207", { kind: "task", parentId: "ado:azureDevOps/1215", source: { ...item("ado:azureDevOps/1207").source, type: "Task" } }));
    expect(checkMove(withTask, "ado:azureDevOps/1215", "ado:azureDevOps/1207")).toEqual({ ok: false, reason: "#1215 can't go under itself or one of its own children." });
  });

  const allowedParents = (within: WorkTree, id: string) => [...within.items.keys()].filter((parent) => checkMove(within, id, parent).ok);

  it("refuses a draft item as a parent, and doesn't offer one", () => {
    // A draft epic, beside SHOP-1, that SHOP-27 could otherwise go under.
    const epic = { ...item("jira:jira/SHOP-1"), id: "new:dft_1", title: "Saved cards", source: { ...item("jira:jira/SHOP-1").source, externalId: "new:dft_1" } };
    const withDraft = buildTree([...sampleItems, epic]);
    expect(checkMove(withDraft, "jira:jira/SHOP-27", "new:dft_1")).toEqual({ ok: false, reason: '"Saved cards" is a draft item. It can be a parent once its draft is applied.' });
    expect(allowedParents(withDraft, "jira:jira/SHOP-27")).toEqual(["jira:jira/SHOP-1"]);
  });

  it("offers only the parents a move would be allowed to", () => {
    expect(allowedParents(tree, "jira:jira/SHOP-27")).toEqual(["jira:jira/SHOP-1"]);
    // Its only Feature is already its parent.
    expect(allowedParents(tree, "ado:azureDevOps/1230")).toEqual([]);
    const stories = sampleItems.filter((i) => i.source.system === "azure-devops" && i.kind === "story").map((i) => i.id);
    expect(new Set(allowedParents(tree, "ado:azureDevOps/1216"))).toEqual(new Set(stories));
  });
});

describe("a third tool's groups (PLAN.md M34)", () => {
  it("reads a group's tool from its id, any of the three, and nothing from another name", () => {
    expect(parseGroupId("group:github:bug")).toEqual({ system: "github", kind: "bug" });
    expect(parseGroupId("group:azure-devops:story")).toEqual({ system: "azure-devops", kind: "story" });
    expect(parseGroupId("group:gitlab:bug")).toBeUndefined();
  });

  it("lists every tool's groups, the tools in their order", () => {
    const tools = TREE_GROUP_IDS.map((id) => parseGroupId(id)!.system);
    expect(tools.filter((tool, i) => tool !== tools[i - 1])).toEqual(["jira", "azure-devops", "github"]);
  });
});

describe("each tool's own rule for a parent (PARENT_RULES)", () => {
  /** A GitHub issue, in a Project, of a kind, under a parent or under none. */
  const issue = (number: number, change: { kind?: Kind; type?: string; parentId?: string; project?: string } = {}): WorkItem => ({
    ...item("jira:jira/SHOP-21"),
    id: `gh:acme/shop#${number}`,
    title: `Issue ${number}`,
    kind: change.kind ?? "task",
    parentId: change.parentId,
    source: { system: "github", project: change.project ?? "acme/1", externalId: `acme/shop#${number}`, url: "", type: change.type ?? "Issue", state: "Todo", revision: "1" },
  });
  const reason = (within: WorkTree, id: string, target: string | null) => {
    const check = checkMove(within, id, target);
    return check.ok ? "allowed" : check.reason;
  };

  it("has a rule for every tool: levels for Jira and Azure DevOps, any item under any other for GitHub", () => {
    expect(Object.fromEntries(sourceSchema.options.map((tool) => [tool, PARENT_RULES[tool].kinds]))).toEqual({ jira: "levels", "azure-devops": "levels", github: "any" });
    expect(Object.fromEntries(sourceSchema.options.map((tool) => [tool, toolHasFeatures(tool)]))).toEqual({ jira: false, "azure-devops": true, github: true });
  });

  it("lets a GitHub issue of any kind sit under any other, an epic too", () => {
    const epic = issue(1, { kind: "epic", type: "Epic" });
    for (const kind of ["epic", "feature", "story", "bug", "task"] as const) {
      expect(allowedParentKinds(issue(2, { kind }))).toEqual(["epic", "feature", "story", "bug", "task"]);
      expect(allowedChildKinds(issue(2, { kind }))).toEqual(["epic", "feature", "story", "bug", "task"]);
      // Whether the Project has a type for features makes no difference: these aren't levels.
      expect(allowedChildKinds(issue(2, { kind }), { hasFeatures: () => false })).toEqual(["epic", "feature", "story", "bug", "task"]);
    }
    expect(describeAllowedParents(issue(2))).toBe("An Issue can go under any other item");
    const flat = buildTree([epic, issue(2), issue(3), issue(4, { kind: "bug", type: "Bug" })]);
    // An issue without a type under another one, which the levels refuse for a task under a task.
    expect(checkMove(flat, "gh:acme/shop#3", "gh:acme/shop#2")).toEqual({ ok: true, parentId: "gh:acme/shop#2" });
    expect(reason(flat, "gh:acme/shop#1", "gh:acme/shop#4")).toBe("allowed");
    expect(reason(flat, "gh:acme/shop#2", "gh:acme/shop#1")).toBe("allowed");
  });

  it("keeps a Jira or an Azure DevOps item to its levels beside it", () => {
    const mixed = buildTree([...sampleItems, issue(2), issue(3)]);
    expect(reason(mixed, "ado:azureDevOps/1230", "ado:azureDevOps/101")).toBe("A User Story can only go under a Feature, not an Epic.");
    expect(reason(mixed, "gh:acme/shop#3", "gh:acme/shop#2")).toBe("allowed");
    expect(reason(mixed, "gh:acme/shop#3", "jira:jira/SHOP-1")).toBe("A parent has to be in the same tool. acme/shop#3 is in GitHub, SHOP-1 in Jira.");
  });

  it("takes a GitHub parent from another Project, and a loop from nowhere", () => {
    const two = buildTree([issue(2), issue(3, { project: "acme/2", parentId: "gh:acme/shop#2" }), issue(4, { project: "acme/2" })]);
    expect(reason(two, "gh:acme/shop#2", "gh:acme/shop#4")).toBe("allowed");
    expect(reason(two, "gh:acme/shop#2", "gh:acme/shop#3")).toBe("acme/shop#2 can't go under itself or one of its own children.");
  });

  it("refuses a 101st issue under one, in words", () => {
    const full = buildTree([issue(1), ...Array.from({ length: 100 }, (_, i) => issue(i + 10, { parentId: "gh:acme/shop#1" })), issue(2), issue(3)]);
    expect(reason(full, "gh:acme/shop#2", "gh:acme/shop#1")).toBe("acme/shop#1 has 100 items under it, the most GitHub takes under one. Take one out first, or pick another parent.");
    expect(reason(full, "gh:acme/shop#2", "gh:acme/shop#3")).toBe("allowed");
  });

  it("refuses a ninth level under the top issue, counting what the moved issue brings along", () => {
    // 1 at the top, then 2 to 9 each under the one before: eight levels under the top.
    const chain = Array.from({ length: 9 }, (_, i) => issue(i + 1, i === 0 ? {} : { parentId: `gh:acme/shop#${i}` }));
    const deep = buildTree([...chain, issue(20), issue(21, { parentId: "gh:acme/shop#20" })]);
    expect(reason(deep, "gh:acme/shop#21", "gh:acme/shop#8")).toBe("allowed");
    expect(reason(deep, "gh:acme/shop#21", "gh:acme/shop#9")).toBe("That would put an item 9 levels under the top one, and GitHub takes 8. Pick a parent higher up.");
    // 20 brings 21 along, a level deeper.
    expect(reason(deep, "gh:acme/shop#20", "gh:acme/shop#7")).toBe("allowed");
    expect(reason(deep, "gh:acme/shop#20", "gh:acme/shop#8")).toBe("That would put an item 9 levels under the top one, and GitHub takes 8. Pick a parent higher up.");
  });
});
