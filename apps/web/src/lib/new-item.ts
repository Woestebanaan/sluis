/**
 * Where a new item goes. The New item dialog (components/new-item-dialog.tsx) asks only for a
 * title and a description, and drafts it in the tool, project and type used last, remembered in
 * this browser like Jira's Create dialog does; a remembered type the project doesn't have falls
 * back to the project's own default. The draft item's details change them (components/
 * item-fields.tsx), and that's what's remembered for the next one: a type keeps when the project
 * changes, if the new project has it too, and the fields that only meant something where the
 * item was go.
 *
 * The + on a graph card opens the dialog for an item under that card (childChoice): in the card's
 * tool and project, as a type that can sit under it.
 *
 * A project is of a connection (PLAN.md M40): where a tool has several, each project is offered
 * with what its connection is called (projectChoices), and the choice says which one it is.
 */
import { allowedChildKinds, allowedParentKinds, PARENT_RULES, projectIn, sourceSchema, type DraftTarget, type EditableFields, type Kind, type Meta, type Source, type WorkItem } from "@planner/core";
import { z } from "zod";
import { assignablePeople, hierarchyOptions, statesOf, typesOf, type ProjectOf } from "./editing";
import { remember, rememberedAs } from "./remembered";

export interface NewItemChoice {
  system: Source | "";
  /** The connection the project is of (PLAN.md M40): two of a tool can each have a project of one key. */
  connection?: string;
  project: string;
  type: string;
}

const KEY = "planner.newItem.last";
const choiceSchema = z.object({ system: sourceSchema, connection: z.string().optional(), project: z.string(), type: z.string() });

export const readLastChoice = (): Partial<NewItemChoice> | undefined => rememberedAs(KEY, choiceSchema);

/** After a draft item's tool, project or type is chosen: the next one starts from here. */
export function rememberChoice(choice: NewItemChoice | DraftTarget): void {
  if (choice.system && choice.project && choice.type) remember(KEY, JSON.stringify(choice));
}

/** Backlog levels in the order a new item is most often of: a story before a task, an epic last. */
const KIND_PREFERENCE: Kind[] = ["story", "task", "bug", "feature", "epic"];

/** A project's type to start with: the one asked for if it has it, else its most everyday one. */
export function typeFor(meta: Meta | undefined, of: ProjectOf, wanted?: string): string {
  const types = typesOf(meta, of);
  if (wanted && types.some((t) => t.name === wanted)) return wanted;
  const ranked = [...types].sort((a, b) => KIND_PREFERENCE.indexOf(a.kind) - KIND_PREFERENCE.indexOf(b.kind));
  return ranked[0]?.name ?? "";
}

/** A project and whose it is, said only where it's known. */
type Place = Pick<NewItemChoice, "connection" | "project">;
const place = (project: string, connection: string | undefined): Place => ({ ...(connection !== undefined ? { connection } : {}), project });

/** A tool's project to start with: the one asked for if the tool has it, else its first. */
function projectFor(meta: Meta | undefined, system: Source, wanted?: Place): Place {
  const projects = (meta?.projects ?? []).filter((p) => p.source === system);
  const found = (wanted ? projectIn(projects, { system, ...wanted }) : undefined) ?? projects[0];
  return found ? place(found.key, found.connection) : { project: "" };
}

/** A project to choose for a new item: its key, and whose it is where the tool has several connections. */
export interface ProjectChoice {
  /** What tells it from another connection's project of the same key. */
  value: string;
  label: string;
  connection: string;
  project: string;
}
const choiceValue = (connection: string | undefined, project: string) => `${connection ?? ""}/${project}`;

/** A tool's projects to choose from, each with its connection's title where the tool has more than one. */
export function projectChoices(meta: Meta | undefined, system: Source): ProjectChoice[] {
  const projects = (meta?.projects ?? []).filter((p) => p.source === system);
  const several = new Set(projects.map((p) => p.connection)).size > 1;
  const title = (name: string) => meta?.connections.find((one) => one.name === name)?.title ?? name;
  return projects.map((p) => ({ value: choiceValue(p.connection, p.key), label: several ? `${p.key} · ${title(p.connection)}` : p.key, connection: p.connection, project: p.key }));
}

/** Where an item is now, as one of those choices. */
export const projectChoiceOf = (meta: Meta | undefined, of: ProjectOf): string => choiceValue(of.connection ?? projectIn(meta?.projects ?? [], of)?.connection, of.project);

/** The tool, project and type the dialog opens with: the last ones used, as far as they still exist. */
export function startingChoice(meta: Meta | undefined, last: Partial<NewItemChoice> | undefined): NewItemChoice {
  const projects = meta?.projects ?? [];
  if (projects.length === 0) return { system: "", project: "", type: "" };
  const system = last?.system && projects.some((p) => p.source === last.system) ? last.system : projects[0]!.source;
  const to = projectFor(meta, system, last?.system === system && last.project !== undefined ? place(last.project, last.connection) : undefined);
  return { system, ...to, type: typeFor(meta, { system, ...to }, last?.type) };
}

/**
 * Where a new item under `parent` goes: the parent's tool and project, as the type used last if
 * it can sit under the parent, else the most everyday type that can. Undefined when nothing can
 * go under it, such as under a task, or when the sync hasn't found the project's types.
 */
export function childChoice(meta: Meta | undefined, parent: Pick<WorkItem, "kind" | "source">, last?: Partial<NewItemChoice>): NewItemChoice | undefined {
  const { system, project } = parent.source;
  const kinds = allowedChildKinds(parent, hierarchyOptions(meta));
  const types = typesOf(meta, parent.source).filter((type) => kinds.includes(type.kind));
  const wanted = last?.system === system ? types.find((type) => type.name === last.type) : undefined;
  const type = wanted ?? [...types].sort((a, b) => KIND_PREFERENCE.indexOf(a.kind) - KIND_PREFERENCE.indexOf(b.kind))[0];
  return type ? { system, ...place(project, parent.source.connection), type: type.name } : undefined;
}

/** A new item of `choice` as the hierarchy rules see it, or undefined when the project doesn't have that type. */
export function newItemSubject(meta: Meta | undefined, choice: NewItemChoice): Pick<WorkItem, "kind" | "source"> | undefined {
  if (!choice.system) return undefined;
  const { system } = choice;
  const kind = typesOf(meta, { ...choice, system }).find((type) => type.name === choice.type)?.kind;
  // The rules only read the tool, the project and the type.
  return kind ? { kind, source: { system, ...place(choice.project, choice.connection), type: choice.type } as WorkItem["source"] } : undefined;
}

/** Where a draft item goes when one of its tool, project or type changes: the others follow, as far as they can. */
export function targetWith(meta: Meta | undefined, from: DraftTarget, change: Partial<DraftTarget>): DraftTarget {
  const at = (system: Source, to: Place): DraftTarget => ({ system, ...to, type: typeFor(meta, { system, ...to }, from.type) });
  if (change.system && change.system !== from.system) return at(change.system, projectFor(meta, change.system));
  // Another project, or the project of that key in another connection.
  const elsewhere = change.connection !== undefined && change.connection !== from.connection;
  if (change.project && (change.project !== from.project || elsewhere)) {
    return at(from.system, place(change.project, change.connection ?? projectIn(meta?.projects ?? [], { system: from.system, project: change.project })?.connection));
  }
  return { ...from, ...(change.type ? { type: change.type } : {}) };
}

/**
 * A draft item's fields, kept where they still mean something after it moves to another tool,
 * project or type: a state the new type doesn't have, an iteration of another project, someone
 * the new tool doesn't know and a parent the tool wouldn't take for it there (another tool's,
 * another project's where the tool keeps a parent in one, or at a level the new type can't sit
 * under) go. `parentKind`: the kind of its parent, when it has one.
 */
export function fieldsForTarget<F extends EditableFields>(meta: Meta | undefined, fields: F, from: DraftTarget, to: DraftTarget, parentKind?: Kind): F {
  const kept: EditableFields = { ...fields };
  const sameProject = from.system === to.system && from.project === to.project && (from.connection === undefined || to.connection === undefined || from.connection === to.connection);
  if (kept.state !== undefined && !statesOf(meta, to, to.type).some((state) => state.name === kept.state)) delete kept.state;
  if (!sameProject) delete kept.sprintId;
  if (typeof kept.assigneeId === "string" && !assignablePeople(meta, to).some((person) => person.id === kept.assigneeId)) delete kept.assigneeId;
  if (kept.parentId) {
    const kind = typesOf(meta, to).find((type) => type.name === to.type)?.kind;
    const allowed = kind ? allowedParentKinds({ kind, source: to as WorkItem["source"] }, hierarchyOptions(meta)) : [];
    // A parent stays where the tool takes one from: the same project, or anywhere in the same tool.
    const reachable = PARENT_RULES[to.system].sameProject ? sameProject : from.system === to.system;
    if (!reachable || !parentKind || !allowed.includes(parentKind)) delete kept.parentId;
  }
  return kept as F;
}
