/** The sprint filter: every tool's sprints, of every connection, as one list. */
import { sprintGroup, type Meta, type SprintState } from "@planner/core";

export interface SprintOption {
  value: string;
  label: string;
  group: string;
}

const GROUPS: { state: SprintState | null; label: string }[] = [
  { state: "active", label: "Active" },
  { state: "future", label: "Future" },
  { state: "closed", label: "Closed" },
  { state: null, label: "Unknown" },
];

/**
 * What's running first, then what's next, then what's finished, newest first. Every
 * Azure DevOps project starts with the same sprint names, so a name that's taken
 * more than once says where it's from: its project, and its connection where its tool has
 * more than one (PLAN.md M40).
 */
export function sprintOptions(sprints: Meta["sprints"], connections: Meta["connections"] = []): SprintOption[] {
  const uses = new Map<string, number>();
  for (const sprint of sprints) uses.set(sprint.name, (uses.get(sprint.name) ?? 0) + 1);

  return GROUPS.flatMap(({ state, label }) =>
    sprints
      .filter((sprint) => sprint.state === state)
      .sort((a, b) => (state === "closed" ? (b.end ?? "").localeCompare(a.end ?? "") : (a.start ?? "").localeCompare(b.start ?? "")) || a.name.localeCompare(b.name))
      .map((sprint) => ({
        value: sprint.id,
        label: (uses.get(sprint.name) ?? 0) > 1 ? `${sprint.name} (${sprintGroup(sprint, connections).label})` : sprint.name,
        group: label,
      })),
  );
}
