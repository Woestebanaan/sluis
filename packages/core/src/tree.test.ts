import { describe, expect, it } from "vitest";
import { sampleItems } from "./sample";
import type { WorkItem } from "./schemas";
import {
  allowedChildKinds,
  allowedParentKinds,
  ancestorsOf,
  buildTree,
  checkMove,
  describeAllowedParents,
  isGroupId,
  parseGroupId,
  TREE_GROUP_IDS,
  withArticle,
  type HierarchyOptions,
  type WorkTree,
} from "./tree";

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
      "jira:SHOP-1",
      "jira:SHOP-26",
      "group:jira:bug",
      // Epics have no rank here, so priority and then the title decide.
      "ado:100",
      "ado:101",
      "group:azure-devops:story",
    ]);
  });

  it("follows each item's parent, in the tool's rank order", () => {
    expect(tree.children.get("ado:100")).toEqual(["ado:140"]);
    expect(new Set(tree.children.get("ado:140"))).toEqual(new Set(["ado:1189", "ado:1230", "ado:1231", "ado:1216"]));
    expect(tree.children.get("jira:SHOP-1")).toEqual(["jira:SHOP-9", "jira:SHOP-15", "jira:SHOP-21", "jira:SHOP-14", "jira:SHOP-23"]);
  });

  it("groups items without a parent per tool and kind, named after the tool's type", () => {
    expect(tree.children.get("group:jira:bug")).toEqual(["jira:SHOP-18", "jira:SHOP-25"]);
    expect(tree.groups.get("group:jira:bug")).toMatchObject({ system: "jira", kind: "bug", type: "Bug", title: "Bugs without a parent" });
    expect(tree.groups.get("group:azure-devops:story")?.title).toBe("User Stories without a parent");
  });

  it("puts an item whose parent isn't in the view at the top, not in a group", () => {
    const partial = buildTree(sampleItems.filter((i) => i.id !== "ado:140"));
    expect(partial.roots).toContain("ado:1230");
    expect(partial.parent.get("ado:1230")).toBeUndefined();
  });

  it("leaves removed items out", () => {
    const removed = buildTree(withChange("jira:SHOP-14", { status: "removed" }));
    expect(removed.items.has("jira:SHOP-14")).toBe(false);
    expect(removed.children.get("jira:SHOP-1")).not.toContain("jira:SHOP-14");
  });

  it("cuts a loop of parents instead of hiding the items in it", () => {
    const looped = buildTree(withChange("jira:SHOP-1", { parentId: "jira:SHOP-14" }));
    expect(looped.depth.has("jira:SHOP-1")).toBe(true);
    expect(looped.depth.has("jira:SHOP-14")).toBe(true);
    // Every item is still reached from the top.
    expect(new Set(itemsOnly([...looped.depth.keys()]))).toEqual(new Set(looped.items.keys()));
  });
});

describe("helpers", () => {
  it("lists the ancestors up to the top, including a group", () => {
    expect(ancestorsOf(tree, "ado:1230")).toEqual(["ado:140", "ado:100"]);
    expect(ancestorsOf(tree, "jira:SHOP-18")).toEqual(["group:jira:bug"]);
  });
});

describe("moving an item under another parent", () => {
  it("follows each tool's backlog levels", () => {
    const of = (id: string, options?: HierarchyOptions) => allowedParentKinds(item(id), options);
    expect(of("ado:101")).toEqual([]);
    expect(of("ado:140")).toEqual(["epic"]);
    expect(of("ado:1230")).toEqual(["feature"]);
    expect(of("ado:1216")).toEqual(["feature", "story"]);
    expect(of("jira:SHOP-14")).toEqual(["epic"]);
    expect(of("jira:SHOP-18")).toEqual(["epic"]);
    expect(of("jira:SHOP-21")).toEqual(["story", "bug"]);
    // Azure DevOps' Basic process has no Features: an Issue goes under an Epic.
    expect(of("ado:1230", { hasFeatures: () => false })).toEqual(["epic"]);
  });

  it("knows what can go under an item, one level down", () => {
    const of = (id: string, options?: HierarchyOptions) => allowedChildKinds(item(id), options);
    expect(of("ado:101")).toEqual(["feature"]);
    expect(of("ado:140")).toEqual(["story", "bug"]);
    expect(of("ado:1230")).toEqual(["task", "bug"]);
    expect(of("jira:SHOP-1")).toEqual(["story", "bug"]);
    expect(of("jira:SHOP-21")).toEqual([]);
    expect(of("ado:101", { hasFeatures: () => false })).toEqual(["story", "bug"]);
  });

  it("lets a GitHub issue go under any other, whatever its type, and says so", () => {
    const issue = (n: number, change: Partial<WorkItem> = {}): WorkItem => {
      const { parentId: _none, ...like } = item("ado:1207");
      return { ...like, id: `gh:acme/shop#${n}`, kind: "task", ...change, source: { ...like.source, system: "github", project: "acme/1", externalId: `acme/shop#${n}`, type: "Issue", ...change.source } };
    };
    for (const kind of ["epic", "feature", "story", "bug", "task"] as const) {
      expect(new Set(allowedParentKinds(issue(1, { kind })))).toEqual(new Set(["epic", "feature", "story", "bug", "task"]));
      // Whether the project has a type for features makes no difference: these aren't levels.
      expect(new Set(allowedChildKinds(issue(1, { kind }), { hasFeatures: () => false }))).toEqual(new Set(["epic", "feature", "story", "bug", "task"]));
    }
    expect(describeAllowedParents(issue(1))).toBe("An Issue can go under any other issue");

    // 3 is under 2, which is under 1.
    const issues = buildTree([issue(1), issue(2, { parentId: "gh:acme/shop#1" }), issue(3, { parentId: "gh:acme/shop#2" }), issue(4)]);
    expect(checkMove(issues, "gh:acme/shop#4", "gh:acme/shop#3")).toEqual({ ok: true, parentId: "gh:acme/shop#3" });
    expect(checkMove(issues, "gh:acme/shop#1", "gh:acme/shop#3")).toEqual({ ok: false, reason: "acme/shop#1 can't go under itself or one of its own children." });
  });

  it("says in plain words where an item can go", () => {
    expect(describeAllowedParents(item("ado:1230"))).toBe("A User Story can only go under a Feature");
    expect(describeAllowedParents(item("ado:101"))).toBe("An Epic stays at the top level");
    expect(describeAllowedParents(item("jira:SHOP-21"))).toBe("A Task can only go under a Story or Bug");
  });

  it("allows a move one level up, within one tool and project", () => {
    expect(checkMove(tree, "jira:SHOP-27", "jira:SHOP-1")).toEqual({ ok: true, parentId: "jira:SHOP-1" });
    expect(checkMove(tree, "ado:1224", "ado:140")).toEqual({ ok: true, parentId: "ado:140" });
  });

  it("removes the parent on null, or on the item's own group", () => {
    expect(checkMove(tree, "jira:SHOP-14", null)).toEqual({ ok: true, parentId: null });
    expect(checkMove(tree, "ado:1230", "group:azure-devops:story")).toEqual({ ok: true, parentId: null });
  });

  it("refuses moves that the tools or their backlogs wouldn't take, and says why", () => {
    const reason = (id: string, target: string | null) => {
      const check = checkMove(tree, id, target);
      return check.ok ? "allowed" : check.reason;
    };
    expect(reason("ado:101", "ado:100")).toBe("An Epic stays at the top level");
    expect(reason("jira:SHOP-14", "ado:101")).toBe("A parent has to be in the same tool. SHOP-14 is in Jira, #101 in Azure DevOps.");
    expect(reason("jira:SHOP-14", "jira:SHOP-1")).toBe("SHOP-14 is already there.");
    expect(reason("jira:SHOP-18", "group:jira:bug")).toBe("SHOP-18 has no parent.");
    expect(reason("jira:SHOP-14", "group:jira:bug")).toBe("Only Jira bugs without a parent go here.");
    expect(reason("ado:1230", "ado:101")).toBe("A User Story can only go under a Feature, not an Epic.");
    expect(reason("jira:SHOP-21", "jira:SHOP-21")).toBe("SHOP-21 can't go under itself or one of its own children.");
    expect(reason("jira:SHOP-14", "jira:missing")).toBe("That item isn't in this view any more.");

    const otherProject = buildTree(withChange("jira:SHOP-26", { source: { ...item("jira:SHOP-26").source, project: "OPS" } }));
    expect(checkMove(otherProject, "jira:SHOP-14", "jira:SHOP-26")).toEqual({ ok: false, reason: "SHOP-14 can only go under an item in its own project, SHOP." });
  });

  it("refuses a move under one of the item's own descendants", () => {
    // A task under the bug ado:1215: the bug can't then go under that task.
    const withTask = buildTree(withChange("ado:1207", { kind: "task", parentId: "ado:1215", source: { ...item("ado:1207").source, type: "Task" } }));
    expect(checkMove(withTask, "ado:1215", "ado:1207")).toEqual({ ok: false, reason: "#1215 can't go under itself or one of its own children." });
  });

  const allowedParents = (within: WorkTree, id: string) => [...within.items.keys()].filter((parent) => checkMove(within, id, parent).ok);

  it("refuses a draft item as a parent, and doesn't offer one", () => {
    // A draft epic, beside SHOP-1, that SHOP-27 could otherwise go under.
    const epic = { ...item("jira:SHOP-1"), id: "new:dft_1", title: "Saved cards", source: { ...item("jira:SHOP-1").source, externalId: "new:dft_1" } };
    const withDraft = buildTree([...sampleItems, epic]);
    expect(checkMove(withDraft, "jira:SHOP-27", "new:dft_1")).toEqual({ ok: false, reason: '"Saved cards" is a draft item. It can be a parent once its draft is applied.' });
    expect(allowedParents(withDraft, "jira:SHOP-27")).toEqual(["jira:SHOP-1"]);
  });

  it("offers only the parents a move would be allowed to", () => {
    expect(allowedParents(tree, "jira:SHOP-27")).toEqual(["jira:SHOP-1"]);
    // Its only Feature is already its parent.
    expect(allowedParents(tree, "ado:1230")).toEqual([]);
    const stories = sampleItems.filter((i) => i.source.system === "azure-devops" && i.kind === "story").map((i) => i.id);
    expect(new Set(allowedParents(tree, "ado:1216"))).toEqual(new Set(stories));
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
