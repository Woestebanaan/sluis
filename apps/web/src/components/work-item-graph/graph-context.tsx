/** What the cards on the canvas need from the graph that isn't in their own data. */
import type { WorkItem } from "@planner/core";
import { createContext, useContext } from "react";

export interface WorkItemGraphContextValue {
  /** Opens an item's details. */
  onOpen: (id: string) => void;
  /** Whether a new item can go under this one: the + on its card shows only then. */
  canAddChild: (item: WorkItem) => boolean;
  /** Opens the New item dialog for an item under this one. */
  onAddChild: (item: WorkItem) => void;
}

export const WorkItemGraphContext = createContext<WorkItemGraphContextValue | null>(null);

export function useWorkItemGraph() {
  return useContext(WorkItemGraphContext);
}
