/** What the edit forms need to know: which values a tool accepts, and what changed. */
import { connectionOfId, connectionOfItem, connectionTitleOf, hasTokenSetting, idNow, projectIn, SOURCE_LABELS, sprintIsFor, TOOLS, systemOfItemId, typedItemId, type HierarchyOptions, type IdConnection, type Meta, type Source, type WorkflowState } from "@planner/core";

/**
 * The item id as typed: "SHOP-14", "#1207", "1207", or already an id ("jira:work/SHOP-14", or the
 * short "jira:SHOP-14" of before). Null when it can't be one. `connections` are the ones read
 * (idConnectionsOf): a tool's own id is written with its tool's.
 */
export function parseItemRef(text: string, connections: readonly IdConnection[] = []): string | null {
  const value = text.trim();
  if (/^\S+$/.test(value) && systemOfItemId(value)) return idNow(value, connections);
  // An id as its tool writes it: each tool says what its own looks like (core's tools/).
  return typedItemId(value, connections) ?? null;
}

/** Where an item is: its tool and project, and its connection where that's known (PLAN.md M40). */
export interface ProjectOf {
  system: Source;
  project: string;
  connection?: string | undefined;
}

/**
 * Whether the app can change an item: the api holds a writer for the connection it's of. Where
 * a tool's ids are no site's (a GitHub issue is the same whoever's token changes it), any of the
 * tool's connections that has one will do, as the applier has it.
 */
export function canWrite(meta: Meta | undefined, item: { id: string; source: ProjectOf }): boolean {
  if (!meta) return false;
  const { system } = item.source;
  const connection = TOOLS[system].id.ofConnection ? (connectionOfItem(item) ?? projectIn(meta.projects, item.source)?.connection) : undefined;
  return meta.connections.some((one) => one.tool === system && one.writable && (connection === undefined || one.name === connection));
}

/**
 * Why an item can't be changed from here. A tool with no setting for a write token can't be
 * given one: changing its items isn't built yet (none now; GitHub until its writer, PLAN.md M34).
 * Where its tool has several connections, the one it's of is named: another's write token
 * changes nothing of it (PLAN.md M40).
 */
export const NOT_WRITABLE = (meta: Meta | undefined, item: { id: string; source: ProjectOf }) => {
  const { system } = item.source;
  const tool = SOURCE_LABELS[system];
  if (!hasTokenSetting(system, "write")) return `The app can't change ${tool} items yet: they're read here, and changing them from the app isn't built.`;
  const title = TOOLS[system].id.ofConnection ? connectionTitleOf(meta?.connections ?? [], item) : undefined;
  return title === undefined
    ? `The app can't change ${tool} items yet: it has no write token for ${tool}. Add one in Settings, under Connections.`
    : `The app can't change the ${tool} items of ${title} yet: it has no write token for that connection. Add one in Settings, under Connections.`;
};

/** A type's states in the project an item is in: its connection's, where two of a tool each have one of that key. */
export function statesOf(meta: Meta | undefined, of: ProjectOf, type: string): WorkflowState[] {
  return typesOf(meta, of).find((t) => t.name === type)?.states ?? [];
}

export function typesOf(meta: Meta | undefined, of: ProjectOf) {
  return projectIn(meta?.projects ?? [], of)?.types ?? [];
}

/** Which projects have a Feature level, from the types the sync found, for where an item can sit. */
export function hierarchyOptions(meta: Meta | undefined): HierarchyOptions {
  return { hasFeatures: (system, project) => typesOf(meta, { system, project }).some((type) => type.kind === "feature") };
}

/** The connection a project's items are of, where the tool's ids are one site's: said, or the one that reads a project of that key. */
const siteOf = (meta: Meta | undefined, of: ProjectOf): string | undefined =>
  TOOLS[of.system].id.ofConnection ? (of.connection ?? projectIn(meta?.projects ?? [], of)?.connection) : undefined;

/**
 * People the sync has seen in this tool: only they can be assigned there. Where the tool has
 * several connections, those the item's own knows by an account (PLAN.md M40): another site's
 * people aren't this one's. A person from before the connections were kept is offered anyway.
 */
export function assignablePeople(meta: Meta | undefined, of: ProjectOf) {
  const several = (meta?.connections ?? []).filter((one) => one.tool === of.system).length > 1;
  const site = several ? siteOf(meta, of) : undefined;
  return (meta?.people ?? []).filter((person) => person.tools.includes(of.system) && (site === undefined || !person.connections?.length || person.connections.includes(site)));
}

/** Sprints that belong to this tool, to the item's connection of it, and for Azure DevOps to this project, newest first. */
export function sprintsFor(meta: Meta | undefined, of: ProjectOf) {
  const order = { active: 0, future: 1, closed: 2 } as const;
  const site = siteOf(meta, of);
  return (meta?.sprints ?? [])
    .filter((sprint) => sprintIsFor(sprint, of.system, of.project) && (site === undefined || (connectionOfId(sprint.id) ?? site) === site))
    .sort((a, b) => (order[a.state ?? "future"] ?? 1) - (order[b.state ?? "future"] ?? 1) || a.name.localeCompare(b.name));
}
