/**
 * The graph view's tree: each tool's own hierarchy (Epic, Feature, Story, Task), the
 * way its backlog shows it, with Jira's and Azure DevOps' trees side by side.
 *
 * Items whose parent isn't in the view are the top of what's shown. Items that have no
 * parent at all and aren't epics go into a group per tool and kind ("Bugs without a
 * parent"), so they don't crowd the top level.
 *
 * Which parents an item may move under is each tool's own (PARENT_RULES): Jira's and Azure
 * DevOps' backlog levels, and GitHub's any issue under any other, within its limits. Everything
 * comes in as arguments, so this stays pure.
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

/** Every group there can be, in the graph's order: Jira's first, then by backlog level. */
export const TREE_GROUP_IDS: readonly string[] = [...sourceSchema.options].sort((a, b) => SOURCE_ORDER[a] - SOURCE_ORDER[b]).flatMap((system) =>
  (["epic", "feature", "story", "bug", "task"] as const).map((kind) => groupIdFor(system, kind)),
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
 * What a tool holds a parent to, in a table keyed by the tool so a new tool has to say its own.
 *
 * - `levels`: the kinds decide. A parent is one backlog level up (Epic, Feature, Story, Task), as
 *   Jira enforces and Azure DevOps' backlog expects. `features`: whether Feature usually sits
 *   between Epic and Story, until a project's own types say (HierarchyOptions); `bugUnderStory`:
 *   whether a bug may also sit under a story, as Azure DevOps' "bugs as tasks" has it.
 * - `any`: any item under any other, whatever their kinds, as GitHub's sub-issues are.
 *
 * `sameProject`: whether a parent has to be in the item's own project. `maxChildren` and
 * `maxLevelsBelow` are the tool's own limits, where it has them: GitHub takes 100 sub-issues
 * under one issue and eight levels of them under the top one (docs/notes/github-api.md).
 */
export type ParentRule = ({ kinds: "levels"; features: boolean; bugUnderStory: boolean } | { kinds: "any" }) & {
  sameProject: boolean;
  maxChildren?: number;
  maxLevelsBelow?: number;
};

export const PARENT_RULES: Record<Source, ParentRule> = {
  jira: { kinds: "levels", features: false, bugUnderStory: false, sameProject: true },
  "azure-devops": { kinds: "levels", features: true, bugUnderStory: true, sameProject: true },
  github: { kinds: "any", sameProject: false, maxChildren: 100, maxLevelsBelow: 8 },
};

/** Whether a tool's projects usually have a Feature level, for a project whose types aren't known yet. */
export function toolHasFeatures(system: Source): boolean {
  const rule = PARENT_RULES[system];
  switch (rule.kinds) {
    case "levels":
      return rule.features;
    case "any":
      return true;
  }
}

/** The kinds from the top of a backlog down. */
const KINDS_BY_LEVEL = ["epic", "feature", "story", "bug", "task"] as const satisfies readonly Kind[];

/**
 * The kinds an item may sit under. By levels, that's one backlog level up: bugs in Azure DevOps
 * can also go under a story ("bugs as tasks"); tasks go under a story or a bug; epics stay at the
 * top. Where any item goes under any other, it's every kind.
 */
export function allowedParentKinds(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): Kind[] {
  const rule = PARENT_RULES[item.source.system];
  switch (rule.kinds) {
    case "any":
      return [...KINDS_BY_LEVEL];
    case "levels": {
      const hasFeatures = (options.hasFeatures ?? toolHasFeatures)(item.source.system, item.source.project);
      const requirementParent: Kind = hasFeatures ? "feature" : "epic";
      switch (item.kind) {
        case "epic":
          return [];
        case "feature":
          return ["epic"];
        case "story":
          return [requirementParent];
        case "bug":
          return rule.bugUnderStory ? [requirementParent, "story"] : [requirementParent];
        case "task":
          return ["story", "bug"];
      }
    }
  }
}

/** The kinds that may sit under an item: the other side of allowedParentKinds. */
export function allowedChildKinds(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): Kind[] {
  const rule = PARENT_RULES[item.source.system];
  switch (rule.kinds) {
    case "any":
      return [...KINDS_BY_LEVEL];
    case "levels": {
      // A project without a Feature level has no Features to put under an Epic.
      const hasFeatures = (options.hasFeatures ?? toolHasFeatures)(item.source.system, item.source.project);
      return kindSchema.options.filter((kind) => (kind !== "feature" || hasFeatures) && allowedParentKinds({ kind, source: item.source }, options).includes(item.kind));
    }
  }
}

/** "a Feature", "an Epic". */
function withArticle(word: string): string {
  return `${/^[aeio]/i.test(word) ? "an" : "a"} ${word}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const listKinds = (kinds: Kind[]): string =>
  listWords(
    kinds.map((kind, i) => (i === 0 ? withArticle(KIND_LABELS[kind]) : KIND_LABELS[kind])),
    "or",
  );

/** "A User Story can only go under a Feature", "An Epic stays at the top level", "An Issue can go under any other item". */
export function describeAllowedParents(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): string {
  const subject = capitalize(withArticle(item.source.type));
  switch (PARENT_RULES[item.source.system].kinds) {
    case "any":
      return `${subject} can go under any other item`;
    case "levels": {
      const allowed = allowedParentKinds(item, options);
      return allowed.length === 0 ? `${subject} stays at the top level` : `${subject} can only go under ${listKinds(allowed)}`;
    }
  }
}

/** Whether an item can have a parent at all. By levels, epics can't. */
export function canHaveParent(item: Pick<WorkItem, "kind" | "source">, options: HierarchyOptions = {}): boolean {
  return allowedParentKinds(item, options).length > 0;
}

export type MoveCheck = { ok: true; parentId: string | null } | { ok: false; reason: string };

/** How many levels of items sit under one: 0 for an item without children. */
function levelsBelow(tree: WorkTree, id: string): number {
  let deepest = 0;
  const seen = new Set<string>();
  const stack: [string, number][] = [[id, 0]];
  while (stack.length > 0) {
    const [next, level] = stack.pop()!;
    if (seen.has(next)) continue;
    seen.add(next);
    deepest = Math.max(deepest, level);
    for (const child of tree.children.get(next) ?? []) stack.push([child, level + 1]);
  }
  return deepest;
}

/**
 * Can `id` go under `target`? Null, or the item's own "without a parent" group, removes
 * its parent. A parent has to be in the same tool, not the item itself or one of its
 * descendants, and what the tool's own rule takes (PARENT_RULES): its kinds, its project and
 * its limits. The limits count what the tree holds, which may be less than the tool has: a move
 * the tool refuses for more is said when the draft is applied. A draft item can't be a parent
 * until its draft is applied (draftItemProblem).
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
  const rule = PARENT_RULES[item.source.system];
  const tool = SOURCE_LABELS[item.source.system];
  if (rule.sameProject && parent.source.project !== item.source.project) {
    return { ok: false, reason: `${name} can only go under an item in its own project, ${item.source.project}.` };
  }
  const above = ancestorsOf(tree, parentId);
  if (parentId === id || above.includes(id)) {
    return { ok: false, reason: `${name} can't go under itself or one of its own children.` };
  }
  if (!allowedParentKinds(item, options).includes(parent.kind)) {
    return { ok: false, reason: `${describeAllowedParents(item, options)}, not ${withArticle(parent.source.type)}.` };
  }
  if (rule.maxChildren !== undefined && (tree.children.get(parentId)?.length ?? 0) >= rule.maxChildren) {
    return { ok: false, reason: `${displayId(parent)} has ${rule.maxChildren} items under it, the most ${tool} takes under one. Take one out first, or pick another parent.` };
  }
  // The parent's own level under the top, then the item's, then the deepest item under it.
  const deepest = above.filter((ancestor) => !isGroupId(ancestor)).length + 1 + levelsBelow(tree, id);
  if (rule.maxLevelsBelow !== undefined && deepest > rule.maxLevelsBelow) {
    return { ok: false, reason: `That would put an item ${deepest} levels under the top one, and ${tool} takes ${rule.maxLevelsBelow}. Pick a parent higher up.` };
  }
  return { ok: true, parentId };
}
