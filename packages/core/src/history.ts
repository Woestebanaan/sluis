/** What changed between two stored versions of an item, in the words the interface uses. */
import { PRIORITY_LABELS } from "./board";
import { END_DATE_LABELS, START_DATE_LABEL } from "./dates";
import type { FieldChange } from "./views";
import type { WorkItem } from "./schemas";

const text = (value: string | number | undefined) => (value === undefined ? undefined : String(value));

export function itemChanges(before: WorkItem, after: WorkItem): FieldChange[] {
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
  return changes;
}
