/**
 * Loads the prototype's sample data into a database of its own: Playwright's api
 * (apps/api/src/e2e-server.ts) and the agent's evals (evals/agent), each on an in-memory PGlite.
 *
 * Hard rule 4 keeps snapshot tables for the worker's sync jobs. This is the one exception, for
 * sample data only: nothing runs it on a data folder, and it only ever replaces rows with the
 * sample's own ids. Running it twice is safe.
 */
import { normalizeRelation, pairScope, SOURCE_SLOT, type BoardConfig, type Kind, type NativeBoard, type TypeSnapshot, type WorkflowState } from "@planner/core";
import { sampleAttachments, sampleComments, sampleConfig, sampleDuplicates, samplePeople, samplePlacements, sampleRelations, sampleItems, sampleSprints } from "@planner/core/sample";
import { and, eq, inArray, or } from "drizzle-orm";
import type { Db } from "./client";
import { linkRowId, relationToRow, itemToRow } from "./mapping";
import { boards, duplicateCandidates, localLinks, people, personAccounts, placements, relations, workItemAttachments, workItemComments, workItemTypes, workItems, workItemVersions } from "./schema";
import { upsertSprints } from "./sync";
import { rebuildTags } from "./tags";

/**
 * A small workflow behind the sample boards, so moving and editing cards works on
 * sample data with the pretend tool (CONNECTORS_MODE=fixtures). Jira's columns hold
 * one status each, named like the column; Azure DevOps' columns stand for a state.
 */
const SAMPLE_ADO_STATES: Record<string, string> = { New: "New", Approved: "Approved", Dev: "Active", "Code review": "Active", Closed: "Closed" };
const SAMPLE_ADO_TYPES = ["User Story", "Bug"];

function sampleBoardConfig(board: NativeBoard): BoardConfig {
  switch (board.system) {
    case "jira":
      return {
        tool: "jira",
        type: "scrum",
        projects: ["SHOP"],
        columns: board.columns.map((column) => ({ ...column, statusIds: [`status:${column.name}`] })),
        url: "https://example.atlassian.net/secure/RapidBoard.jspa?rapidView=42&projectKey=SHOP",
      };
    case "azure-devops":
      return {
        tool: "azure-devops",
        project: "Phoenix",
        team: "Phoenix Team",
        backlog: "Stories",
        columns: board.columns.map((column) => {
          const state = SAMPLE_ADO_STATES[column.name];
          return { ...column, stateMappings: state ? Object.fromEntries(SAMPLE_ADO_TYPES.map((type) => [type, state])) : {}, isSplit: false };
        }),
        fields: { column: "System.BoardColumn", done: "System.BoardColumnDone" },
        // As Board settings, Tag colors would give them (PLAN.md M17).
        tagColors: [
          { tag: "payments", background: "#fbfd52", text: "#000000" },
          { tag: "tech debt", background: "#e0e0e0", text: "#3a3a3a" },
        ],
        url: "https://dev.azure.com/example/Phoenix/_boards/board/t/Phoenix%20Team/Stories",
      };
    case "github":
      // The sample data keeps its two tools (PLAN.md M34).
      throw new Error("The sample data has no GitHub board.");
  }
}

const JIRA_STATES: WorkflowState[] = [
  { name: "To Do", category: "todo" },
  { name: "In Progress", category: "in_progress" },
  { name: "In Review", category: "in_progress" },
  { name: "Done", category: "done" },
];
const ADO_STATES: WorkflowState[] = [
  { name: "New", category: "todo" },
  { name: "Approved", category: "todo" },
  { name: "Active", category: "in_progress" },
  { name: "Closed", category: "done" },
  { name: "Removed", category: "removed" },
];

/** The sample projects' types and workflow states, as sync.full would store them. */
const sampleTypes: TypeSnapshot[] = [
  ...(["Epic", "Story", "Task", "Bug"] as const).map((name) => ({
    source: "jira" as const,
    project: "SHOP",
    name,
    kind: (name.toLowerCase() as Kind),
    states: JIRA_STATES,
  })),
  // Task has no column on the sample board (SAMPLE_ADO_TYPES), as on a Stories board: a task is on no board.
  ...([["Epic", "epic"], ["Feature", "feature"], ["User Story", "story"], ["Bug", "bug"], ["Task", "task"]] as const).map(([name, kind]) => ({
    source: "azure-devops" as const,
    project: "Phoenix",
    name,
    kind,
    states: ADO_STATES,
  })),
];

export interface SeedCounts {
  items: number;
  relations: number;
  localLinks: number;
  placements: number;
  duplicateCandidates: number;
}

export async function seedSampleData(db: Db): Promise<SeedCounts> {
  const links = sampleRelations.map(normalizeRelation);
  const native = links.filter((r) => r.source.system !== "app");
  const local = links.filter((r) => r.source.system === "app");
  const candidates = sampleDuplicates;

  await db.transaction(async (tx) => {
    const itemIds = sampleItems.map((item) => item.id);
    const boardIds = sampleConfig.boards.map((b) => b.id);

    // Placements and versions go with their items and boards.
    await tx.delete(workItems).where(inArray(workItems.id, itemIds));
    await tx.delete(boards).where(inArray(boards.id, boardIds));
    await tx.delete(people).where(inArray(people.id, samplePeople.map((p) => p.id)));
    await tx.delete(relations).where(inArray(relations.id, native.map(linkRowId)));
    await tx.delete(localLinks).where(inArray(localLinks.id, local.map(linkRowId)));
    await tx.delete(duplicateCandidates).where(inArray(duplicateCandidates.pairId, candidates.map((c) => c.id)));

    // Accounts in both tools, so the sample people can be assigned anywhere.
    await tx.insert(people).values(samplePeople.map((p) => ({ id: p.id, name: p.name })));
    await tx.insert(personAccounts).values(
      samplePeople.flatMap((p) => [
        { personId: p.id, connection: SOURCE_SLOT.jira, source: "jira" as const, account: `sample-${p.id}` },
        { personId: p.id, connection: SOURCE_SLOT["azure-devops"], source: "azure-devops" as const, account: p.id },
      ]),
    );
    await tx
      .delete(workItemTypes)
      .where(or(and(eq(workItemTypes.source, "jira"), eq(workItemTypes.project, "SHOP")), and(eq(workItemTypes.source, "azure-devops"), eq(workItemTypes.project, "Phoenix"))));
    await tx.insert(workItemTypes).values(sampleTypes.map((type) => ({ ...type, connection: SOURCE_SLOT[type.source] })));
    // Sprints with dates, for the Planning view's bands and the item its sprint plans (PLAN.md M20).
    await upsertSprints(tx, sampleSprints);
    await tx.insert(workItems).values(sampleItems.map((item) => itemToRow(item, SOURCE_SLOT[item.source.system])));
    await tx.insert(workItemVersions).values(
      sampleItems.map((item) => ({
        itemId: item.id,
        revision: item.source.revision,
        data: item,
        validFrom: new Date(item.updatedAt),
        // As the first full sync of a new database stores them.
        syncedBy: "full" as const,
      })),
    );
    await tx.insert(boards).values(
      sampleConfig.boards.map((board) => ({
        id: board.id,
        source: board.system,
        connection: SOURCE_SLOT[board.system],
        name: board.name,
        config: sampleBoardConfig(board),
      })),
    );
    await tx.insert(placements).values(
      samplePlacements.map((p) => ({ itemId: p.itemId, boardId: p.boardId, column: p.column })),
    );
    await tx.insert(relations).values(native.map(relationToRow));
    await tx.insert(localLinks).values(local.map(relationToRow));
    // The items' discussions; deleting the items above took their old comments along.
    await tx.insert(workItemComments).values(
      sampleComments.map((comment) => ({
        id: comment.id,
        itemId: comment.itemId,
        authorId: comment.author?.id ?? null,
        authorName: comment.author?.name ?? null,
        body: comment.body,
        createdAt: new Date(comment.createdAt),
      })),
    );
    // And their files, which went the same way.
    await tx.insert(workItemAttachments).values(
      sampleAttachments.map((attachment) => ({
        id: attachment.id,
        itemId: attachment.itemId,
        name: attachment.name,
        size: attachment.size ?? null,
        mimeType: attachment.mimeType ?? null,
        url: attachment.url,
        authorId: attachment.author?.id ?? null,
        authorName: attachment.author?.name ?? null,
        createdAt: attachment.createdAt ? new Date(attachment.createdAt) : null,
      })),
    );
    await tx.insert(duplicateCandidates).values(
      candidates.map((c) => ({
        pairId: c.id,
        aId: c.a.id,
        bId: c.b.id,
        score: c.score,
        reason: c.reasons.join(" "),
        scope: pairScope(c.a, c.b),
        status: c.status === "confirmed" ? ("confirmed" as const) : ("candidate" as const),
        decision: c.status === "confirmed" ? ("same" as const) : null,
      })),
    );
  });
  // As the worker does after a sync: the tags in use, with their colors.
  await rebuildTags(db);

  return {
    items: sampleItems.length,
    relations: native.length,
    localLinks: local.length,
    placements: samplePlacements.length,
    duplicateCandidates: candidates.length,
  };
}
