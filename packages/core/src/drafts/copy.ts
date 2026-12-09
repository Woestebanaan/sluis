/**
 * The words for one draft (PLAN.md section 11): one line that says what it changes, the
 * way the activity, the toasts and the agent's answers say it.
 */
import { dayText, END_DATE_LABELS } from "../dates";
import { displayId, PRIORITY_LABELS, SOURCE_LABELS } from "../board";
import type { Draft, DraftOp, DraftTarget, EditableFields, Person, Relation, Source, SprintRef, WorkItem } from "../schemas";
import { DUPLICATE_PAIR_SEPARATOR } from "../duplicates";

export interface CopyContext {
  /** Items the drafts refer to, for titles and URLs. */
  items: ReadonlyMap<string, WorkItem>;
  people?: ReadonlyMap<string, Person>;
  sprints?: ReadonlyMap<string, SprintRef>;
}

const NEW_ITEM_NAMES: Record<Source, string> = { jira: "issue", "azure-devops": "work item" };
const STATE_WORD: Record<Source, string> = { jira: "status", "azure-devops": "state" };
const LINK_WORD: Record<Source, string> = { jira: "a remote link", "azure-devops": "a hyperlink" };

const systemOfId = (id: string): Source | undefined =>
  id.startsWith("jira:") ? "jira" : id.startsWith("ado:") ? "azure-devops" : undefined;

/** "SHOP-14" or "#1207" from an item id. Anything else, such as a URL or a draft's temp id, as it is. */
function shortId(id: string): string {
  if (id.startsWith("jira:")) return id.slice("jira:".length);
  if (id.startsWith("ado:")) return `#${id.slice("ado:".length)}`;
  return id;
}

/** Writes one op as words. */
class Phrases {
  constructor(private readonly context: CopyContext) {}

  private personName(id: string): string {
    return this.context.people?.get(id)?.name ?? id;
  }

  private sprintName(id: string): string {
    return this.context.sprints?.get(id)?.name ?? id;
  }

  fields(fields: EditableFields, system: Source): string[] {
    const parts: string[] = [];
    if (fields.title !== undefined) parts.push(`change the title to ${fields.title}`);
    if (fields.description !== undefined) parts.push("rewrite the description");
    if (fields.type !== undefined) parts.push(`change the type to ${fields.type}`);
    if (fields.state !== undefined) parts.push(`set ${STATE_WORD[system]} to ${fields.state}`);
    if (fields.assigneeId === null) parts.push("unassign it");
    else if (fields.assigneeId !== undefined) parts.push(`assign to ${this.personName(fields.assigneeId)}`);
    if (fields.priority !== undefined) parts.push(`set priority to ${PRIORITY_LABELS[fields.priority]}`);
    if (fields.sprintId === null) parts.push("remove it from its sprint");
    else if (fields.sprintId !== undefined) parts.push(`move to sprint ${this.sprintName(fields.sprintId)}`);
    if (fields.labels !== undefined) {
      parts.push(fields.labels.length > 0 ? `set labels to ${fields.labels.join(", ")}` : "clear the labels");
    }
    if (fields.points === null) parts.push("clear the story points");
    else if (fields.points !== undefined) parts.push(`set story points to ${fields.points}`);
    if (fields.parentId === null) parts.push("remove the parent");
    else if (fields.parentId !== undefined) parts.push(`change the parent to ${shortId(fields.parentId)}`);
    const end = END_DATE_LABELS[system].toLowerCase();
    if (fields.startDate === null) parts.push("clear the start date");
    else if (fields.startDate !== undefined) parts.push(`set the start date to ${dayText(fields.startDate)}`);
    if (fields.endDate === null) parts.push(`clear the ${end}`);
    else if (fields.endDate !== undefined) parts.push(`set the ${end} to ${dayText(fields.endDate)}`);
    return parts;
  }

  /** "Jira SHOP-14" for an item in a tool; a URL as it is. */
  private linkTarget(to: string): string {
    const system = systemOfId(to);
    return system ? `${SOURCE_LABELS[system]} ${shortId(to)}` : to;
  }

  private withComment(text: string, relation: Relation): string {
    return relation.comment ? `${text} (${relation.comment})` : text;
  }

  addLink(relation: Relation, system: Source): string {
    const what = relation.type === "link" ? LINK_WORD[system] : `a "${relation.type}" link`;
    return this.withComment(`add ${what} to ${this.linkTarget(relation.to)}`, relation);
  }

  removeLink(relation: Relation, system: Source): string {
    const what = relation.type === "link" ? LINK_WORD[system].replace(/^a /, "the ") : `the "${relation.type}" link`;
    return `remove ${what} to ${this.linkTarget(relation.to)}`;
  }

  /** The text for an op on an existing item, after its id and title. */
  changeOnItem(op: DraftOp, system: Source): string {
    switch (op.kind) {
      case "update":
        return joinClauses(this.fields(op.fields, system));
      case "move":
        return `move to column ${op.column}`;
      case "rank":
        return op.beforeId
          ? `rank it before ${shortId(op.beforeId)}`
          : `rank it after ${shortId(op.afterId ?? "")}`;
      case "delete":
        return "delete it";
      case "add-link":
        return this.addLink(op.relation, system);
      case "remove-link":
        return this.removeLink(op.relation, system);
      case "add-comment":
        return `comment "${commentQuote(op.body)}"`;
      case "add-attachment":
        return `attach "${op.file.name}"`;
      case "create":
      case "local-link":
      case "duplicate-decision":
        throw new Error(`A ${op.kind} draft isn't a change to an item in a tool.`);
    }
  }
}

/** The start of a comment, on one line: enough to know which it is. */
function commentQuote(body: string): string {
  const line = body.replace(/\s+/g, " ").trim();
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

/** "a", "a and b", "a, b and c". */
function joinClauses(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "no changes";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** The item a draft is about, by its id. */
function itemOf({ op }: Draft): string {
  switch (op.kind) {
    case "create":
      return op.tempId;
    case "duplicate-decision":
      return op.pairId;
    case "add-link":
    case "remove-link":
    case "local-link":
      return op.relation.from;
    case "update":
    case "move":
    case "rank":
    case "delete":
    case "add-comment":
    case "add-attachment":
      return op.itemId;
  }
}

function newItemLine(op: Extract<DraftOp, { kind: "create" }>, target: DraftTarget, phrases: Phrases): string {
  const head = `New ${NEW_ITEM_NAMES[target.system]} in ${target.project}`;
  const { title, parentId, ...rest } = op.fields;
  const details = phrases.fields(rest, target.system);
  const parent = parentId ? `, parent ${shortId(parentId)}` : "";
  const files = op.attachments?.length ? [op.attachments.length === 1 ? `attach "${op.attachments[0]!.name}"` : `attach ${op.attachments.length} files`] : [];
  const more = details.length + files.length > 0 ? `; ${joinClauses([...details, ...files])}` : "";
  return `${head} (${target.type}): "${title}"${parent}${more}.`;
}

function itemName(id: string, context: CopyContext): string {
  const item = context.items.get(id);
  return item ? displayId(item) : shortId(id);
}

/** One draft in words. */
function describe(draft: Draft, context: CopyContext, phrases: Phrases): string {
  const { op } = draft;
  switch (op.kind) {
    case "create":
      return newItemLine(op, op.target, phrases);
    case "local-link": {
      const line = `${itemName(op.relation.from, context)} ${op.relation.type} ${itemName(op.relation.to, context)}`;
      const comment = op.relation.comment ? ` (${op.relation.comment})` : "";
      return `Link ${line}${comment}.`;
    }
    case "duplicate-decision": {
      const [a = op.pairId, b = ""] = op.pairId.split(DUPLICATE_PAIR_SEPARATOR);
      const verdict = op.decision === "same" ? "the same work" : "not the same work";
      return `Mark ${itemName(a, context)} and ${itemName(b, context)} as ${verdict}.`;
    }
    case "add-link":
    case "remove-link":
    case "update":
    case "move":
    case "rank":
    case "delete":
    case "add-comment":
    case "add-attachment": {
      const id = itemOf(draft);
      const item = context.items.get(id);
      const system = item?.source.system ?? systemOfId(id) ?? "jira";
      const title = item ? ` ${item.title}` : "";
      return `${itemName(id, context)}${title}: ${phrases.changeOnItem(op, system)}.`;
    }
  }
}

/** One draft as one line of plain text, for showing in a list. */
export function draftLine(draft: Draft, context: CopyContext): string {
  return describe(draft, context, new Phrases(context));
}
