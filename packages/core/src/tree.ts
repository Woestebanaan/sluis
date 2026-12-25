/**
 * The graph view's tree: each tool's own hierarchy (Epic, Feature, Story, Task), the
 * way its backlog shows it, with Jira's and Azure DevOps' trees side by side.
 *
 * Items whose parent isn't in the view are the top of what's shown. Items that have no
 * parent at all and aren't epics go into a group per tool and kind ("Bugs without a
 * parent"), so they don't crowd the top level.
 *
 * Which parents an item may move under follows each tool's backlog levels, and in GitHub, which
 * has none, it's any other issue. Everything comes in as arguments, so this stays pure.
 */
import { compareItems, displayId, KIND_LABELS, SOURCE_LABELS, SOURCE_ORDER } from "./board";
import { isTempId } from "./drafts/apply";
import { kindSchema, sourceSchema, type Kind, type Source, type WorkItem } from "./schemas";
import { listWords } from "./words";

/** A group of items without a parent, such as Jira's bugs without an epic. */
export interface TreeGroup {
  /** "group:jira:bug". */
  id: string;
  system: Source;
  kind: Kind;
  /** The tool's own type name when every item in the group shares one ("Issue"), else the kind ("Story"). */
  type: string;
  /** "Bugs without a parent". */
  title: string;
}

export interface WorkTree {
  /** Every item that isn't removed. */
  items: ReadonlyMap<string, WorkItem>;
  groups: ReadonlyMap<string, TreeGroup>;
  /** Parent in the tree: the item's own parent, or the group it sits in. */
  parent: ReadonlyMap<string, string>;
  /** Children in each tool's backlog order. */
  children: ReadonlyMap<string, readonly string[]>;
  /** Jira's top level first, then Azure DevOps'. Epics before groups. */
  roots: readonly string[];
  /** 0 for roots and groups, 1 for their children, and so on. */
  depth: ReadonlyMap<string, number>;
}

export const isGroupId = (id: string): boolean => id.startsWith("group:");

const groupIdFor = (system: Source, kind: Kind) => `group:${system}:${kind}`;

/**
 * Where an item sits in the graph, going by the item alone: under its parent, in its tool's group
 * for its kind when it has none and isn't an epic, or at the top (null). The stored tree
 * (migration 0009) also knows when a parent is gone; a draft's item is only known this way.
 */
export const treeParentOf = (item: Pick<WorkItem, "parentId" | "kind" | "source">): string | null =>
  item.parentId ?? (item.kind === "epic" ? null : groupIdFor(item.source.system, item.kind));

const PLURAL_KINDS: Record<Kind, string> = { epic: "Epics", feature: "Features", story: "Stories", task: "Tasks", bug: "Bugs" };

/** "Bugs", "User Stories", "Issues". */
function plural(type: string): string {
  return /[^aeiou]y$/i.test(type) ? `${type.slice(0, -1)}ies` : `${type}s`;
}

/** The group of one tool's items of one kind without a parent, named after their type when they share one. */
export function treeGroup(system: Source, kind: Kind, memberTypes: Iterable<string>): TreeGroup {
  const types = new Set(memberTypes);
  const type = types.size === 1 ? [...types][0]! : KIND_LABELS[kind];
  return { id: groupIdFor(system, kind), system, kind, type, title: `${types.size === 1 ? plural(type) : PLURAL_KINDS[kind]} without a parent` };
}

/** The kinds by backlog level, the highest first. */
const KINDS_BY_LEVEL = ["epic", "feature", "story", "bug", "task"] as const satisfies readonly Kind[];

/** Every group there can be, in the graph's order: Jira's first, then by backlog level. */
export const TREE_GROUP_IDS: readonly string[] = [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]).flatMap((system) =>
  KINDS_BY_LEVEL.map((kind) => groupIdFor(system, kind)),
);

/** "group:jira:bug" to its tool and kind. Undefined for anything else. */
export function parseGroupId(id: string): { system: Source; kind: Kind } | undefined {
  const [prefix, tool, kind] = id.split(":");
  const system = sourceSchema.safeParse(tool);
  if (prefix !== "group" || !system.success) return undefined;
  return kind && kind in PLURAL_KINDS ? { system: system.data, kind: kind as Kind } : undefined;
}

export function buildTree(items: readonly WorkItem[]): WorkTree {
  const live = items.filter((item) => item.status !== "removed").sort(compareItems);
  const byId = new Map(live.map((item) => [item.id, item]));

  const parentOf = new Map<string, string>();
  for (const item of live) {
    if (item.parentId && item.parentId !== item.id && byId.has(item.parentId)) parentOf.set(item.id, item.parentId);
  }
  // A loop of parents is bad data, but it mustn't hide its items or hang the page: cut it once.
  for (const id of [...parentOf.keys()]) {
    const seen = new Set([id]);
    let next = parentOf.get(id);
    while (next !== undefined && !seen.has(next)) {
      seen.add(next);
      next = parentOf.get(next);
    }
    if (next === id) parentOf.delete(id);
  }

  const parent = new Map<string, string>();
  const children = new Map<string, string[]>();
  const addChild = (parentId: string, childId: string) => {
    parent.set(childId, parentId);
    const siblings = children.get(parentId);
    if (siblings) siblings.push(childId);
    else children.set(parentId, [childId]);
  };

  const tops: string[] = [];
  const grouped = new Map<string, WorkItem[]>();
  for (const item of live) {
    const parentId = parentOf.get(item.id);
    if (parentId !== undefined) addChild(parentId, item.id);
    // An epic, or an item whose parent this view doesn't have: the top of what's shown.
    else if (item.kind === "epic" || item.parentId) tops.push(item.id);
    else {
      const groupId = groupIdFor(item.source.system, item.kind);
      grouped.set(groupId, [...(grouped.get(groupId) ?? []), item]);
      addChild(groupId, item.id);
    }
  }

  const groups = new Map<string, TreeGroup>();
  for (const [id, members] of grouped) {
    groups.set(id, treeGroup(members[0]!.source.system, members[0]!.kind, members.map((member) => member.source.type)));
  }

  // Each tool's own top level together, items before the groups.
  const roots = [
    ...tops.map((id) => ({ id, system: byId.get(id)!.source.system, group: 0 })),
    ...[...groups.values()].map((group) => ({ id: group.id, system: group.system, group: 1 })),
  ]
    .sort((a, b) => SOURCE_ORDER[a.system] - SOURCE_ORDER[b.system] || a.group - b.group)
    .map((root) => root.id);

  const depth = new Map<string, number>();
  const stack: [string, number][] = roots.map((id) => [id, 0]);
  while (stack.length > 0) {
    const [id, d] = stack.pop()!;
    if (depth.has(id)) continue;
    depth.set(id, d);
    for (const child of children.get(id) ?? []) stack.push([child, d + 1]);
  }

  return { items: byId, groups, parent, children, roots, depth };
}

/** Parent, grandparent, and so on up to the top. Includes the group for items without a parent. */
export function ancestorsOf(tree: WorkTree, id: string): string[] {
  const ancestors: string[] = [];
  let next = tree.parent.get(id);
  while (next !== undefined && !ancestors.includes(next)) {
    ancestors.push(next);
    next = tree.parent.get(next);
  }
  return ancestors;
}

// ---------------------------------------------------------------------------
// Moving an item under another parent
// ---------------------------------------------------------------------------

export interface HierarchyOptions {
  /**
   * Whether a project has a Feature level between Epic and Story. Azure DevOps' Agile,
   * Scrum and CMMI processes do and its Basic process doesn't; Jira usually doesn't.
   */
  hasFeatures?: (system: Source, project: string) => boolean;
}

/**
 * How a tool's items nest: by backlog levels, or any under any other. GitHub's issues have no
 * levels: any can be a sub-issue of any other, whatever its type, and most have no type.
 */
const NESTING: Record<Source, "levels" | "any"> = { jira: "levels", "azure-devops": "levels", github: "any" };

/**
 * Each tool's usual levels: whether Feature sits between Epic and Story, and whether a bug may
 * sit under a story. GitHub's say nothing about where an issue may go (NESTING).
 */
export const TOOL_HAS_FEATURES: Record<Source, boolean> = { jira: false, "azure-devops": true, github: true };
const BUG_UNDER_STORY: Record<Source, boolean> = { jira: false, "azure-devops": true, github: true };

const defaultHasFeatures = (system: Source) => TOOL_HAS_FEATURES[system];

/**
 * The kinds an item may sit under, one backlog level up. Bugs in Azure DevOps can also
 * go under a story ("bugs as tasks"); tasks go under a story or a bug. Epics stay at the top.
 * In GitHub every kind: only an issue itself and what's under it can't be its parent.
 */
export function allowedParentKinds(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): Kind[] {
  if (NESTING[item.source.system] === "any") return [...KINDS_BY_LEVEL];
  const hasFeatures = (options.hasFeatures ?? defaultHasFeatures)(item.source.system, item.source.project);
  const requirementParent: Kind = hasFeatures ? "feature" : "epic";
  switch (item.kind) {
    case "epic":
      return [];
    case "feature":
      return ["epic"];
    case "story":
      return [requirementParent];
    case "bug":
      return BUG_UNDER_STORY[item.source.system] ? [requirementParent, "story"] : [requirementParent];
    case "task":
      return ["story", "bug"];
  }
}

/** The kinds that may sit under an item, one backlog level down, and in GitHub every kind: the other side of allowedParentKinds. */
export function allowedChildKinds(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): Kind[] {
  if (NESTING[item.source.system] === "any") return [...KINDS_BY_LEVEL];
  // A project without a Feature level has no Features to put under an Epic.
  const hasFeatures = (options.hasFeatures ?? defaultHasFeatures)(item.source.system, item.source.project);
  return kindSchema.options.filter((kind) => (kind !== "feature" || hasFeatures) && allowedParentKinds({ kind, source: item.source }, options).includes(item.kind));
}

/** "a Feature", "an Epic". */
export function withArticle(word: string): string {
  return `${/^[aeio]/i.test(word) ? "an" : "a"} ${word}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const listKinds = (kinds: Kind[]): string =>
  listWords(
    kinds.map((kind, i) => (i === 0 ? withArticle(KIND_LABELS[kind]) : KIND_LABELS[kind])),
    "or",
  );

/** "A User Story can only go under a Feature", "An Epic stays at the top level", "An Issue can go under any other issue". */
export function describeAllowedParents(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): string {
  const allowed = allowedParentKinds(item, options);
  const subject = capitalize(withArticle(item.source.type));
  if (NESTING[item.source.system] === "any") return `${subject} can go under any other issue`;
  return allowed.length === 0 ? `${subject} stays at the top level` : `${subject} can only go under ${listKinds(allowed)}`;
}

/** Whether an item can have a parent at all. Epics can't, but in GitHub. */
export function canHaveParent(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): boolean {
  return allowedParentKinds(item, options).length > 0;
}

export type MoveCheck = { ok: true; parentId: string | null } | { ok: false; reason: string };

/**
 * Can `id` go under `target`? Null, or the item's own "without a parent" group, removes
 * its parent. A parent has to be in the same tool and project, one backlog level up where the
 * tool has levels, and not the item itself or one of its descendants. A draft item can't be one until its
 * draft is applied (draftItemProblem).
 */
export function checkMove(tree: WorkTree, id: string, target: string | null, options: HierarchyOptions = {}): MoveCheck {
  const item = tree.items.get(id);
  if (!item) return { ok: false, reason: "That item isn't in this view any more." };
  const name = displayId(item);
  if (!canHaveParent(item, options)) return { ok: false, reason: describeAllowedParents(item, options) };

  let parentId = target;
  if (parentId !== null && isGroupId(parentId)) {
    const group = tree.groups.get(parentId);
    if (!group || group.system !== item.source.system || group.kind !== item.kind) {
      return { ok: false, reason: `Only ${SOURCE_LABELS[group?.system ?? item.source.system]} ${group?.title.toLowerCase() ?? "items without a parent"} go here.` };
    }
    parentId = null;
  }

  const current = item.parentId ?? null;
  if (parentId === current) {
    return { ok: false, reason: parentId === null ? `${name} has no parent.` : `${name} is already there.` };
  }
  if (parentId === null) return { ok: true, parentId: null };

  const parent = tree.items.get(parentId);
  if (!parent) return { ok: false, reason: "That item isn't in this view any more." };
  if (isTempId(parentId)) return { ok: false, reason: `"${parent.title}" is a draft item. It can be a parent once its draft is applied.` };
  if (parent.source.system !== item.source.system) {
    return { ok: false, reason: `A parent has to be in the same tool. ${name} is in ${SOURCE_LABELS[item.source.system]}, ${displayId(parent)} in ${SOURCE_LABELS[parent.source.system]}.` };
  }
  if (parent.source.project !== item.source.project) {
    return { ok: false, reason: `${name} can only go under an item in its own project, ${item.source.project}.` };
  }
  if (parentId === id || ancestorsOf(tree, parentId).includes(id)) {
    return { ok: false, reason: `${name} can't go under itself or one of its own children.` };
  }
  if (!allowedParentKinds(item, options).includes(parent.kind)) {
    return { ok: false, reason: `${describeAllowedParents(item, options)}, not ${withArticle(parent.source.type)}.` };
  }
  return { ok: true, parentId };
}
