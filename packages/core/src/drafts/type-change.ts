/**
 * Changing an item's type (PLAN.md section 15, "Editing directly", and M19). Each type has its
 * own states, so a new type goes with a state of that type: the one the item has when the new
 * type has it too, or else one the details choose (stateForNewType) and I can change before
 * applying. What each tool allows is in docs/notes/ado-write-api.md and jira-write-api.md.
 */
import type { ItemStatus, WorkItem } from "../schemas";
import type { WorkflowState } from "../sync";

const STATE_WORD = { jira: "status", "azure-devops": "state" } as const;

const list = (values: readonly string[], most = 12) =>
  values.length > most ? `${values.slice(0, most).join(", ")} and ${values.length - most} more` : values.join(", ");

/**
 * The state an item takes with a new type: the one it has, when the new type has it too; else the
 * new type's first state in the same category, so work in progress stays in progress; else the new
 * type's first state. Undefined when the new type's states aren't known.
 */
export function stateForNewType(states: readonly WorkflowState[], current: { state: string; status: ItemStatus }): string | undefined {
  return (
    states.find((s) => s.name === current.state)?.name ??
    states.find((s) => s.name.toLowerCase() === current.state.toLowerCase())?.name ??
    states.find((s) => s.category === current.status)?.name ??
    states[0]?.name
  );
}

export interface TypeChangeFacts {
  /** The types in the item's project with their states. Empty when the sync hasn't read them. */
  types: readonly { name: string; states: readonly WorkflowState[] }[];
}

/**
 * What's wrong with changing an item to `type`, with `state` drafted beside it (or none). Null when
 * it can go to the tool. A state that isn't the new type's is the state check's to say.
 */
export function typeChangeProblem(item: WorkItem, type: string, state: string | undefined, facts: TypeChangeFacts): string | null {
  const { system, project } = item.source;
  if (type === item.source.type || facts.types.length === 0) return null;
  const known = facts.types.find((t) => t.name === type);
  if (!known) return `"${type}" isn't a type in ${project}. Use one of: ${list(facts.types.map((t) => t.name))}.`;
  if (known.states.length === 0) return null;
  const word = STATE_WORD[system];
  const has = (name: string) => known.states.some((s) => s.name === name);
  // Jira changes an issue's type only when the new type's workflow has the issue's status
  // (docs/notes/jira-write-api.md, "Changing the type"). Its Move in Jira does more.
  if (system === "jira" && !has(item.source.state)) {
    return `Jira changes an issue's type only when the new type's workflow has the issue's status, and ${type}'s has no ${item.source.state}. Apply a status that ${type} has too first (${list(known.states.map((s) => s.name))}), then change the type; or change it in Jira with Move.`;
  }
  if (state === undefined && !has(item.source.state)) {
    return `${item.source.state} isn't a ${word} of ${type} in ${project}, so changing the type needs a ${word} of ${type} too. Use one of: ${list(known.states.map((s) => s.name))}.`;
  }
  return null;
}
