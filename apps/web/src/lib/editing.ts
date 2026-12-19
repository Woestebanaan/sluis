/** What the edit forms need to know: which values a tool accepts, and what changed. */
import { displayIdOf, hasTokenSetting, SOURCE_LABELS, SOURCE_PREFIX, SOURCE_SLOT, sprintIsFor, systemOfItemId, type HierarchyOptions, type Meta, type Source, type WorkflowState } from "@planner/core";

/** The item id as typed: "SHOP-14", "#1207", "1207", or already "jira:SHOP-14". Null when it can't be one. */
export function parseItemRef(text: string, system?: Source): string | null {
  const value = text.trim();
  if (/^\S+$/.test(value) && systemOfItemId(value)) return value;
  // An id as its tool writes it, unless the place it's typed in is another tool's.
  const typed = (tool: Source, externalId: string) => (system === undefined || system === tool ? `${SOURCE_PREFIX[tool]}:${externalId}` : null);
  if (/^#?\d+$/.test(value)) return typed("azure-devops", value.replace(/^#/, ""));
  if (/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(value)) return typed("jira", value.toUpperCase());
  return null;
}

/** "SHOP-14" or "#1207", for showing an item id in an input. */
export function itemRefText(itemId: string | undefined): string {
  return itemId ? displayIdOf(itemId) : "";
}

export function canWrite(meta: Meta | undefined, system: Source): boolean {
  return Boolean(meta?.writable[SOURCE_SLOT[system]]);
}

/** Why a tool's items can't be changed from here. A tool with no setting for a write token can't be given one: changing its items isn't built yet (GitHub, PLAN.md M34). */
export const NOT_WRITABLE = (system: Source) => {
  const tool = SOURCE_LABELS[system];
  return hasTokenSetting(system, "write")
    ? `The app can't change ${tool} items yet: it has no write token for ${tool}. Add one in Settings, under Connections.`
    : `The app can't change ${tool} items yet: they're read here, and changing them from the app isn't built.`;
};

export function statesOf(meta: Meta | undefined, system: Source, project: string, type: string): WorkflowState[] {
  return meta?.projects.find((p) => p.source === system && p.key === project)?.types.find((t) => t.name === type)?.states ?? [];
}

export function typesOf(meta: Meta | undefined, system: Source, project: string) {
  return meta?.projects.find((p) => p.source === system && p.key === project)?.types ?? [];
}

/** Which projects have a Feature level, from the types the sync found, for where an item can sit. */
export function hierarchyOptions(meta: Meta | undefined): HierarchyOptions {
  return { hasFeatures: (system, project) => typesOf(meta, system, project).some((type) => type.kind === "feature") };
}

/** People the sync has seen in this tool: only they can be assigned there. */
export function assignablePeople(meta: Meta | undefined, system: Source) {
  return (meta?.people ?? []).filter((person) => person.tools.includes(system));
}

/** Sprints that belong to this tool, and for Azure DevOps to this project, newest first. */
export function sprintsFor(meta: Meta | undefined, system: Source, project: string) {
  const order = { active: 0, future: 1, closed: 2 } as const;
  return (meta?.sprints ?? [])
    .filter((sprint) => sprintIsFor(sprint, system, project))
    .sort((a, b) => (order[a.state ?? "future"] ?? 1) - (order[b.state ?? "future"] ?? 1) || a.name.localeCompare(b.name));
}
