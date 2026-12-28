/**
 * What changed between two stored versions of an item, in the words the interface uses: sluis's
 * twelve fields, and the tool's own (PLAN.md M35) by their names in the catalog, or by their key
 * when the catalog no longer has them (choice 5).
 */
import { PRIORITY_LABELS } from "./board";
import { END_DATE_LABELS, START_DATE_LABEL } from "./dates";
import type { FieldChange } from "./views";
import type { ToolFieldValue, WorkItem } from "./schemas";
import { toolFieldValueText } from "./tool-fields";

const text = (value: string | number | undefined) => (value === undefined ? undefined : String(value));

/** What a tool's own field is called and whether it holds long text, which shows as changed without its words, as the description does. */
export interface ToolFieldLabel {
  name: string;
  longText: boolean;
}

export function itemChanges(before: WorkItem, after: WorkItem, toolFields: ReadonlyMap<string, ToolFieldLabel> = new Map()): FieldChange[] {
  const fields: [label: string, from: string | undefined, to: string | undefined][] = [
    ["Title", before.title, after.title],
    ["Type", before.source.type, after.source.type],
    ["State", before.source.state, after.source.state],
    ["Assignee", before.assignee?.name, after.assignee?.name],
    ["Priority", before.priority && PRIORITY_LABELS[before.priority], after.priority && PRIORITY_LABELS[after.priority]],
    ["Sprint", before.sprint?.name, after.sprint?.name],
    ["Parent", before.parentId, after.parentId],
    ["Points", text(before.estimate?.points), text(after.estimate?.points)],
    ["Remaining hours", text(before.estimate?.remainingHours), text(after.estimate?.remainingHours)],
    [START_DATE_LABEL, before.startDate, after.startDate],
    [END_DATE_LABELS[after.source.system], before.endDate, after.endDate],
    ["Labels", before.labels.join(", ") || undefined, after.labels.join(", ") || undefined],
  ];
  const changes: FieldChange[] = fields
    .filter(([, from, to]) => from !== to)
    .map(([label, from, to]) => ({ label, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }));
  if ((before.description ?? "") !== (after.description ?? "")) changes.push({ label: "Description" });
  changes.push(...toolFieldChanges(before.fields, after.fields, toolFields));
  return changes;
}

/**
 * The tool's own fields that changed. A version stored before its project's fields were read has
 * none, which isn't a change: they were there, unread.
 */
function toolFieldChanges(before: WorkItem["fields"], after: WorkItem["fields"], labels: ReadonlyMap<string, ToolFieldLabel>): FieldChange[] {
  if (!before || !after) return [];
  const words = (value: ToolFieldValue | undefined) => (value === undefined ? undefined : toolFieldValueText(value) || undefined);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => {
    const label = labels.get(key);
    const [from, to] = [words(before[key]), words(after[key])];
    if (from === to) return [];
    if (label?.longText) return [{ label: label.name }];
    return [{ label: label?.name ?? key, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) }];
  });
}
