/**
 * Checks drafts before they're stored: ids exist, states are in the item's workflow,
 * links don't repeat existing ones (PLAN.md section 14, "Validation in
 * propose_changes"). The same checks run on drafts I make by hand.
 *
 * Messages say what's wrong and what to use instead, in words the agent can act on.
 * Nothing here reaches a tool: the facts are what the last sync stored.
 */
import { connectionOfId, ITEM_ID_EXAMPLES_OR, projectIn, projectOfItem } from "../ids";
import { TOOLS } from "../tools";
import { listUpTo, listWords } from "../words";
import { dayText, END_DATE_LABELS } from "../dates";
import { displayIdOf, SOURCE_LABELS, SPRINT_WORD, sprintIsFor, STATE_WORD, type Placement } from "../board";
import { DUPLICATE_PAIR_SEPARATOR } from "../duplicates";
import { systemOfItemId, type AttachmentFile, type DraftOp, type EditableFields, type Relation, type Source, type WorkItem } from "../schemas";
import type { BoardSnapshot, WorkflowState } from "../sync";
import { isTempId, opProblem, targetItemId } from "./apply";
import { draftItemProblem } from "./draft-item";
import { labelsProblems } from "../labels";
import { relationKey } from "./overlay";
import { typeChangeProblem } from "./type-change";

export interface DraftFacts {
  /** Items the drafts name, as stored, removed ones included. */
  items: ReadonlyMap<string, WorkItem>;
  /** Links touching those items, from the tools and this app's own. */
  relations: readonly Relation[];
  /** Synced projects, with their types and each type's workflow states. */
  /** The projects that are read, each of its connection (PLAN.md M40): two connections of a tool can each have one of a key. */
  projects: readonly { source: Source; connection: string; key: string; types: readonly { name: string; states: readonly WorkflowState[] }[] }[];
  boards: readonly BoardSnapshot[];
  /** Where the named items sit on the boards. */
  placements: readonly Placement[];
  /** People by id, with the tools they've been seen in. Only those tools can assign them. */
  people: ReadonlyMap<string, { name: string; tools: readonly Source[] }>;
  sprints: ReadonlyMap<string, { source: Source; name: string }>;
  /**
   * The parent of each item from the parents the drafts name up to the top, as the drafts that
   * already wait would leave it (null for none). Without it, a loop of parents isn't looked for.
   */
  parents?: ReadonlyMap<string, string | null>;
  /** The ids of the files stored here that the drafts attach. Without it, the files aren't checked. */
  files?: ReadonlySet<string>;
}

export interface DraftProblem {
  /** The draft's position in what was sent, from 0. */
  index: number;
  message: string;
}

class Checker {
  /** What the checked drafts themselves make of an item's parent: they're saved together. */
  private readonly drafted = new Map<string, string | null>();

  constructor(
    private readonly facts: DraftFacts,
    ops: readonly DraftOp[],
  ) {
    for (const op of ops) if (op.kind === "update" && op.fields.parentId !== undefined) this.drafted.set(op.itemId, op.fields.parentId);
  }

  /** Whether `id` is above `from`, so `from` can't be its parent. Bad data can hold a loop already: each item is passed once. */
  private isAbove(id: string, from: string): boolean {
    const passed = new Set<string>();
    let next: string | null | undefined = from;
    while (next && !passed.has(next)) {
      passed.add(next);
      next = this.drafted.has(next) ? this.drafted.get(next) : this.facts.parents?.get(next);
      if (next === id) return true;
    }
    return false;
  }

  /** Null when the id names an item that can be changed. A draft item can't be: it isn't in the tool yet. */
  item(id: string): string | null {
    if (isTempId(id)) return draftItemProblem(id);
    const item = this.facts.items.get(id);
    if (!item) return `There's no item ${id}. Search for it to find its id; ids look like ${ITEM_ID_EXAMPLES_OR}.`;
    if (item.status === "removed") return `${id} is gone from ${SOURCE_LABELS[item.source.system]}, so it can't be changed.`;
    return null;
  }

  /** A file a draft attaches has to be stored here: uploaded first, and not cleared away since. */
  private file(file: AttachmentFile): string[] {
    if (!this.facts.files || this.facts.files.has(file.id)) return [];
    return [`The file "${file.name}" isn't stored here any more. Add it again.`];
  }

  private states(target: { system: Source; connection?: string | undefined; project: string; type: string }): readonly WorkflowState[] | undefined {
    const states = projectIn(this.facts.projects, target)?.types.find((t) => t.name === target.type)?.states;
    return states && states.length > 0 ? states : undefined;
  }

  /** Problems with the values a draft sets on an item of this type. */
  fields(fields: EditableFields, target: { system: Source; connection?: string | undefined; project: string; type: string }, ownId?: string, current?: { startDate?: string | undefined; endDate?: string | undefined }): string[] {
    const problems: string[] = [];
    // The dates as they'd be once this is applied: what the draft sets, else what the item has.
    if (fields.startDate !== undefined || fields.endDate !== undefined) {
      const start = fields.startDate === undefined ? current?.startDate : (fields.startDate ?? undefined);
      const end = fields.endDate === undefined ? current?.endDate : (fields.endDate ?? undefined);
      if (start !== undefined && end !== undefined && start > end) {
        problems.push(`The start date (${dayText(start)}) would be after the ${END_DATE_LABELS[target.system].toLowerCase()} (${dayText(end)}). Change both in one draft, or move the other one first.`);
      }
    }
    const tool = SOURCE_LABELS[target.system];
    if (fields.state !== undefined) {
      const states = this.states(target);
      if (states && !states.some((s) => s.name === fields.state)) {
        problems.push(
          `"${fields.state}" isn't a ${STATE_WORD[target.system]} of ${target.type} in ${target.project}. Use one of: ${listUpTo(states.map((s) => s.name))}.`,
        );
      }
    }
    if (typeof fields.assigneeId === "string") {
      const person = this.facts.people.get(fields.assigneeId);
      if (!person) problems.push(`There's no person ${fields.assigneeId}. People are named by their id, usually an email address.`);
      else if (!person.tools.includes(target.system)) problems.push(`${person.name} hasn't been seen in ${tool}, so ${tool} can't assign them.`);
    }
    if (typeof fields.sprintId === "string") {
      const sprint = this.facts.sprints.get(fields.sprintId);
      if (!sprint) problems.push(`There's no sprint ${fields.sprintId}.`);
      else if (sprint.source !== target.system) problems.push(`The sprint ${sprint.name} is in ${SOURCE_LABELS[sprint.source]}, not ${tool}.`);
      else if (!sprintIsFor({ id: fields.sprintId, source: sprint.source }, target.system, target.project)) {
        problems.push(`The ${SPRINT_WORD[target.system]} ${sprint.name} belongs to another project than ${target.project}.`);
      } else if (target.connection !== undefined && (connectionOfId(fields.sprintId) ?? target.connection) !== target.connection) {
        // Two connections of a tool are two sites, each with sprints of its own (PLAN.md M40).
        problems.push(`The ${SPRINT_WORD[target.system]} ${sprint.name} is of another connection of ${tool} than the item, which can't be in it.`);
      }
    }
    if (fields.labels !== undefined) problems.push(...labelsProblems(target.system, fields.labels));
    // A draft item as the parent is opProblem's to say.
    if (typeof fields.parentId === "string" && !isTempId(fields.parentId)) {
      if (fields.parentId === ownId) problems.push("An item can't be its own parent.");
      else {
        const parent = this.item(fields.parentId);
        if (parent) problems.push(`The parent: ${parent}`);
        else if (ownId && this.isAbove(ownId, fields.parentId)) {
          problems.push(`${displayIdOf(fields.parentId)} is under this item already, or a draft that waits puts it there, so it can't be its parent.`);
        }
      }
    }
    return problems;
  }

  /**
   * Whether the link is there already. With `inTool`, only the tool's own copy counts: a link
   * this app keeps, such as one "Same work" made, can still be added to the tool.
   */
  private linkExists(relation: Relation, inTool?: Source): boolean {
    const key = relationKey(relation);
    return this.facts.relations.some((existing) => relationKey(existing) === key && (!inTool || existing.source.system === inTool));
  }

  /** Problems with one op, each said once. */
  check(op: DraftOp): string[] {
    return [...new Set(this.problems(op))];
  }

  private problems(op: DraftOp): string[] {
    const problems: string[] = [];
    const shape = opProblem(op);
    if (shape) problems.push(shape);

    switch (op.kind) {
      case "update": {
        const missing = this.item(op.itemId);
        if (missing) return [...problems, missing];
        if (Object.keys(op.fields).length === 0) return [...problems, "This draft changes nothing. Give at least one field to change."];
        const item = this.facts.items.get(op.itemId);
        if (!item) break;
        const { system, project } = item.source;
        if (op.fields.type !== undefined) {
          const types = projectOfItem(this.facts.projects, item)?.types ?? [];
          const problem = typeChangeProblem(item, op.fields.type, op.fields.state, { types });
          // A type that isn't one says so; its states would only add noise.
          if (problem && !types.some((t) => t.name === op.fields.type)) return [...problems, problem];
          if (problem) problems.push(problem);
        }
        problems.push(...this.fields(op.fields, { system, connection: connectionOfId(item.id), project, type: op.fields.type ?? item.source.type }, item.id, item));
        break;
      }
      case "move": {
        const missing = this.item(op.itemId);
        if (missing) return [...problems, missing];
        const item = this.facts.items.get(op.itemId);
        const board = this.facts.boards.find((b) => b.id === op.boardId);
        if (!board) {
          const known = this.facts.boards.filter((b) => !item || b.source === item.source.system).map((b) => `${b.id} (${b.name})`);
          problems.push(`There's no board ${op.boardId}.${known.length > 0 ? ` Boards: ${listUpTo(known)}.` : ""}`);
          break;
        }
        if (item && board.source !== item.source.system) {
          problems.push(`The board ${board.name} is in ${SOURCE_LABELS[board.source]}, but ${op.itemId} is in ${SOURCE_LABELS[item.source.system]}.`);
          break;
        }
        const columns = board.config.columns.map((c) => c.name);
        if (!columns.includes(op.column)) problems.push(`The board ${board.name} has no column "${op.column}". Its columns are: ${listUpTo(columns)}.`);
        if (item && !this.facts.placements.some((p) => p.itemId === item.id && p.boardId === board.id)) {
          problems.push(`${op.itemId} isn't on the board ${board.name}, so it can't be moved there. Change its ${STATE_WORD[item.source.system]} instead.`);
        }
        break;
      }
      case "rank":
        for (const id of [op.itemId, op.beforeId, op.afterId]) {
          const missing = id ? this.item(id) : null;
          if (missing) problems.push(missing);
        }
        break;
      case "create": {
        const { target } = op;
        const project = projectIn(this.facts.projects, target);
        const tool = SOURCE_LABELS[target.system];
        const keyed = this.facts.projects.filter((p) => p.source === target.system && p.key === target.project);
        if (target.connection === undefined && keyed.length > 1) {
          problems.push(`${listWords(keyed.map((p) => p.connection))} each have a ${tool} project "${target.project}". Say which connection the new item goes to, in its target.`);
        } else if (!project) {
          const known = this.facts.projects.filter((p) => p.source === target.system).map((p) => p.key);
          problems.push(`This app doesn't read a ${tool} project "${target.project}".${known.length > 0 ? ` Projects: ${listUpTo(known)}.` : ""}`);
        } else if (project.types.length > 0 && !project.types.some((t) => t.name === target.type)) {
          problems.push(`"${target.type}" isn't a type in ${target.project}. Use one of: ${listUpTo(project.types.map((t) => t.name))}.`);
        }
        problems.push(...this.fields(op.fields, target));
        for (const file of op.attachments ?? []) problems.push(...this.file(file));
        const names = (op.attachments ?? []).map((file) => file.id);
        if (new Set(names).size !== names.length) problems.push("The same file is attached twice. Take one out.");
        break;
      }
      case "delete":
      case "add-comment": {
        const missing = this.item(op.itemId);
        if (missing) problems.push(missing);
        break;
      }
      case "add-attachment": {
        const missing = this.item(op.itemId);
        if (missing) problems.push(missing);
        problems.push(...this.file(op.file));
        break;
      }
      case "add-link":
      case "local-link": {
        const { relation } = op;
        const fromMissing = this.item(relation.from);
        if (fromMissing) problems.push(fromMissing);
        if (relation.type === "link") {
          if (!/^https?:\/\//i.test(relation.to)) problems.push(`A web link needs an address that starts with https://, not "${relation.to}".`);
        } else {
          const toMissing = this.item(relation.to);
          if (toMissing) problems.push(toMissing);
          if (relation.from === relation.to) problems.push("An item can't link to itself.");
        }
        const system = systemOfItemId(relation.from);
        if (op.kind === "add-link" && relation.source.system !== "app" && system && !TOOLS[system].links.types.includes(relation.type)) {
          problems.push(`${SOURCE_LABELS[system]} has no "${relation.type}" link. Use one of: ${TOOLS[system].links.types.join(", ")}.`);
        }
        const inTool = op.kind === "add-link" && relation.source.system !== "app" ? relation.source.system : undefined;
        if (problems.length === 0 && this.linkExists(relation, inTool)) problems.push(`That link already exists: ${relation.from} ${relation.type} ${relation.to}.`);
        break;
      }
      case "remove-link":
        if (!this.linkExists(op.relation)) {
          problems.push(`There's no "${op.relation.type}" link between ${op.relation.from} and ${op.relation.to} to remove.`);
        }
        break;
      case "duplicate-decision": {
        const ids = op.pairId.split(DUPLICATE_PAIR_SEPARATOR);
        if (ids.length !== 2) problems.push(`"${op.pairId}" isn't a pair id. It's two item ids joined by ${DUPLICATE_PAIR_SEPARATOR}.`);
        for (const id of ids) {
          const missing = this.item(id);
          if (missing) problems.push(missing);
        }
        break;
      }
    }
    return problems;
  }
}

/**
 * Problems with drafts that would be made together, as one batch. None can name a draft
 * item, not even one made in the same batch. Empty when they're fine.
 */
export function checkDrafts(ops: readonly DraftOp[], facts: DraftFacts): DraftProblem[] {
  const checker = new Checker(facts, ops);
  return ops.flatMap((op, index) => checker.check(op).map((message) => ({ index, message })));
}

/** The revision a draft is based on: what its item looks like now, so a later change shows as a conflict. */
export function baseRevisionFor(op: DraftOp, facts: Pick<DraftFacts, "items">): string | undefined {
  const id = targetItemId(op);
  return id ? facts.items.get(id)?.source.revision : undefined;
}

/** The problems as one message, each prefixed with its draft's number when there are several. */
export function draftProblemText(problems: readonly DraftProblem[], count: number): string {
  return problems.map((p) => (count > 1 ? `Draft ${p.index + 1}: ${p.message}` : p.message)).join("\n");
}
