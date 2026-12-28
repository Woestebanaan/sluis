/**
 * The ids sluis gives what it reads from a tool, and the connection in them (PLAN.md M40, "In the
 * ids"). An id starts with its tool (`jira:`, `ado:`, `gh:`). Where the tool's own ids are one
 * site's (a Jira key, an Azure DevOps number: each tool's description says so), the connection's
 * name comes next: `jira:work/SHOP-14`, `ado:client-acme/1207`. That holds for an item, a sprint,
 * a board and a tool's own field alike. GitHub's are whole already (`gh:acme/shop#12` is one
 * issue whoever reads it) and say no connection.
 *
 * The short form from before (`jira:SHOP-14`) is read for good: an id in a memory, a
 * conversation or a saved address still finds its item. It means the tool's connection in use,
 * or the one under the tool's own name when nothing says which are in use.
 *
 * Pure: every function takes what it needs.
 */
import { SOURCE_PREFIX, SOURCE_SLOT, systemOfItemId, type Source } from "./schemas";
import { TOOLS } from "./tools";

/** A connection as an id needs it: its name and the tool it's of. */
export interface IdConnection {
  name: string;
  tool: Source;
}

/**
 * What a connection's name looks like inside an id: it starts with a lower-case letter, as every
 * connection's name does (connection-settings.ts). A Jira key starts with a capital and an Azure
 * DevOps number with a digit, so `jira:SHOP-14/10001`, a comment's id from before, isn't read as
 * an item of a connection named SHOP-14.
 */
const NAME_IN_ID = /^[a-z][A-Za-z0-9-]*$/;

/** The id of a tool's thing in a connection, by the tool's own id for it: an item, a sprint, a board, a field. */
export function toolId(tool: Source, connection: string, own: string): string {
  const { prefix, ofConnection } = TOOLS[tool].id;
  return ofConnection ? `${prefix}:${connection}/${own}` : `${prefix}:${own}`;
}

export interface IdParts {
  tool: Source;
  /** The connection the id says. Undefined for a tool whose ids say none, and for the short form from before. */
  connection: string | undefined;
  /** The tool's own id: "SHOP-14", "1207", "acme/shop#12". */
  own: string;
}

/** An id taken apart. Undefined for what is no tool's id: an address, a draft's new item, a group. */
export function idParts(id: string): IdParts | undefined {
  const tool = systemOfItemId(id);
  if (tool === undefined) return undefined;
  const rest = id.slice(SOURCE_PREFIX[tool].length + 1);
  if (!TOOLS[tool].id.ofConnection) return { tool, connection: undefined, own: rest };
  const slash = rest.indexOf("/");
  if (slash > 0 && NAME_IN_ID.test(rest.slice(0, slash))) return { tool, connection: rest.slice(0, slash), own: rest.slice(slash + 1) };
  return { tool, connection: undefined, own: rest };
}

/** The connection a tool's ids are written with: the first of the tool's among these, else the one under the tool's own name. */
const connectionFor = (tool: Source, connections: readonly IdConnection[]): string => connectionsFor(tool, connections)[0] ?? SOURCE_SLOT[tool];

/** The connections of what's read, in the order given and each once: what a short id is written out with (idNow, typedItemId). */
export function idConnectionsOf(read: readonly { source: Source; connection: string }[]): IdConnection[] {
  const seen = new Map<string, IdConnection>();
  for (const one of read) if (!seen.has(one.connection)) seen.set(one.connection, { name: one.connection, tool: one.source });
  return [...seen.values()];
}

/**
 * An id as it's written now: the short form from before gets its connection, and anything else
 * stays as it is. `connections` are the ones in use; without them the short form is taken as the
 * connection under the tool's own name, which is what it was when it was written.
 */
export function idNow(id: string, connections: readonly IdConnection[] = []): string {
  const parts = idParts(id);
  if (!parts || parts.connection !== undefined || !TOOLS[parts.tool].id.ofConnection) return id;
  return toolId(parts.tool, connectionFor(parts.tool, connections), parts.own);
}

/** A tool's connections among these, in their order (byConnectionOrder); the one under its own name alone while it has none. */
const connectionsFor = (tool: Source, connections: readonly IdConnection[]): string[] => {
  const names = connections.filter((one) => one.tool === tool).map((one) => one.name);
  return names.length > 0 ? [...new Set(names)].sort((a, b) => byConnectionOrder(tool, a, b)) : [SOURCE_SLOT[tool]];
};

/**
 * Every id a short one may mean: one for each of its tool's connections, the first first, since
 * two sites each have a SHOP-14. An id that says its connection, or needs none, is the one.
 */
export function idsNow(id: string, connections: readonly IdConnection[] = []): string[] {
  const parts = idParts(id);
  if (!parts || parts.connection !== undefined || !TOOLS[parts.tool].id.ofConnection) return [id];
  return connectionsFor(parts.tool, connections).map((connection) => toolId(parts.tool, connection, parts.own));
}

/** An item's id as an example, of the connection under its tool's own name: `jira:jira/SHOP-14`. No item is meant by it. */
export const exampleItemId = (tool: Source): string => toolId(tool, SOURCE_SLOT[tool], TOOLS[tool].id.example);
const EXAMPLE_IDS = (Object.keys(TOOLS) as Source[]).map(exampleItemId);
/** What ids look like, for a text that says so: "jira:jira/SHOP-14, ado:azureDevOps/1207, gh:acme/shop#12", and the same ending in "or". */
export const ITEM_ID_EXAMPLES = EXAMPLE_IDS.join(", ");
export const ITEM_ID_EXAMPLES_OR = `${EXAMPLE_IDS.slice(0, -1).join(", ")} or ${EXAMPLE_IDS.at(-1) ?? ""}`;

/** The tool's own id in an item's id: "SHOP-14" from "jira:work/SHOP-14", "1207" from "ado:azureDevOps/1207". For a draft's new item, what follows `new:`. */
export function externalIdOf(itemId: string): string {
  return idParts(itemId)?.own ?? itemId.slice(itemId.indexOf(":") + 1);
}

/** The connection an id says, when it says one. */
export const connectionOfId = (id: string): string | undefined => idParts(id)?.connection;

/**
 * Whether two ids are of two connections of one tool: two sites, and a tool's own link, parent
 * or order doesn't go from one to the other (PLAN.md M40). Never so for ids that say no
 * connection, as GitHub's: its issues are the same whichever connection reads them.
 */
export function acrossConnections(a: string, b: string): boolean {
  const [one, other] = [connectionOfId(a), connectionOfId(b)];
  return systemOfItemId(a) === systemOfItemId(b) && one !== undefined && other !== undefined && one !== other;
}

/** The connection an item is of: the one it was stored under, else its id's where the id says one. */
export const connectionOfItem = (item: { id: string; source: { connection?: string | undefined } }): string | undefined => item.source.connection ?? connectionOfId(item.id);

/**
 * A tool's connections in order, as the settings list them: the one under the tool's own name
 * first, then by name. Below zero when `a` comes first. The first that holds an item two of them
 * read keeps it (PLAN.md M40, choice 5).
 */
export function byConnectionOrder(tool: Source, a: string, b: string): number {
  return Number(b === SOURCE_SLOT[tool]) - Number(a === SOURCE_SLOT[tool]) || a.localeCompare(b);
}

/**
 * The project an item or a new item's target is of, among those read: its connection's, where
 * it says one, else the first of its tool with that key.
 */
export function projectIn<Project extends { source: Source; connection: string; key: string }>(
  projects: readonly Project[],
  of: { system: Source; project: string; connection?: string | undefined },
): Project | undefined {
  const keyed = projects.filter((project) => project.source === of.system && project.key === of.project);
  return keyed.find((project) => project.connection === of.connection) ?? (of.connection === undefined ? [...keyed].sort((a, b) => byConnectionOrder(of.system, a.connection, b.connection))[0] : undefined);
}

/** The same for an item, by the connection it's of. */
export const projectOfItem = <Project extends { source: Source; connection: string; key: string }>(
  projects: readonly Project[],
  item: { id: string; source: { system: Source; project: string; connection?: string | undefined } },
): Project | undefined => projectIn(projects, { system: item.source.system, project: item.source.project, connection: connectionOfItem(item) });

/**
 * An item's id from what I typed as its tool writes it: "SHOP-14" or "shop-14", "#1207" or
 * "1207", "acme/shop#12". Undefined for a text that is no tool's id. Each tool says what its own
 * looks like (tools/), and no two take the same text. The id is of the tool's connection in use.
 */
export function typedItemId(text: string, connections: readonly IdConnection[] = []): string | undefined {
  return typedItemIds(text, connections)[0];
}

/** The same in every connection of its tool, the first first: what I typed is found whichever site it's on. None for a text that is no tool's id. */
export function typedItemIds(text: string, connections: readonly IdConnection[] = []): string[] {
  for (const [name, tool] of Object.entries(TOOLS)) {
    const own = tool.id.typed(text);
    if (own !== undefined) return [...new Set(connectionsFor(name as Source, connections).map((connection) => toolId(name as Source, connection, own)))];
  }
  return [];
}
