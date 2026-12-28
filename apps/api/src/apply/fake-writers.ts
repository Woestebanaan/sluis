/**
 * Pretend tools for CONNECTORS_MODE=fixtures, the tests and the desktop app on sample data:
 * changes go to an in-memory Jira and Azure DevOps and nothing leaves the process. In a file of
 * its own, which imports no writer.
 */
import { createFakeTool, type FakeTool } from "@planner/connectors";
import { SOURCE_SLOT } from "@planner/core";
import { readAllBoards, readItemAttachments, readItemComments, readStoredItem, readTypeInfo, type Db } from "@planner/db";

/** Pretend tools that start from what the database holds, each under its tool's own connection (PLAN.md M40). Nothing leaves the process. */
export function createFakeWriters(db: Db, now?: () => Date): { jira: FakeTool; azureDevOps: FakeTool } {
  const seed = (system: "jira" | "azure-devops") => ({
    load: async (itemId: string) => {
      const stored = await readStoredItem(db, itemId);
      if (!stored) return null;
      return { item: stored.item, relations: stored.relations, placements: stored.placements, comments: await readItemComments(db, itemId), attachments: await readItemAttachments(db, itemId) };
    },
    boards: () => readAllBoards(db),
    typeInfo: (project: string, type: string) => readTypeInfo(db, SOURCE_SLOT[system], project, type),
    ...(now ? { now } : {}),
  });
  return { [SOURCE_SLOT.jira]: createFakeTool("jira", seed("jira")), [SOURCE_SLOT["azure-devops"]]: createFakeTool("azure-devops", seed("azure-devops")) } as { jira: FakeTool; azureDevOps: FakeTool };
}
