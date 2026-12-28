/**
 * GET /api/meta's part of the database: the projects with their types and last syncs, the
 * boards, sprints and people. Drafts are checked against it too, and the agent reads it.
 */
import { personById, sourceSchema, type Meta, type Source } from "@planner/core";
import type { Db } from "./client";
import { boards, people, personAccounts, sprints, syncState, workItemTypes } from "./schema";

/** Everything GET /api/meta returns except what the settings say: the tools, the connections and their tokens. */
export async function readMeta(db: Db): Promise<Omit<Meta, "tools" | "connections" | "duplicates" | "ai" | "me">> {
  const [typeRows, stateRows, boardRows, sprintRows, peopleRows, accountRows] = await Promise.all([
    db.select().from(workItemTypes).orderBy(workItemTypes.source, workItemTypes.project, workItemTypes.name),
    db.select().from(syncState).orderBy(syncState.source, syncState.project),
    db.select().from(boards).orderBy(boards.source, boards.name),
    db.select().from(sprints).orderBy(sprints.source, sprints.name),
    db.select({ id: people.id, name: people.name }).from(people).orderBy(people.name),
    db.select({ personId: personAccounts.personId, source: personAccounts.source, connection: personAccounts.connection }).from(personAccounts).orderBy(personAccounts.connection),
  ]);
  const seenIn = new Map<string, Set<Source>>();
  const knownBy = new Map<string, string[]>();
  for (const row of accountRows) {
    seenIn.set(row.personId, (seenIn.get(row.personId) ?? new Set<Source>()).add(row.source));
    knownBy.set(row.personId, [...(knownBy.get(row.personId) ?? []), row.connection]);
  }

  const projects = new Map<string, Meta["projects"][number]>();
  const projectFor = (source: Source, connection: string, key: string) => {
    const id = `${connection}/${key}`;
    let project = projects.get(id);
    if (!project) {
      project = { source, connection, key, types: [], lastPollAt: null, lastFullAt: null, lastError: null };
      projects.set(id, project);
    }
    return project;
  };
  for (const row of stateRows) {
    const project = projectFor(row.source, row.connection, row.project);
    project.lastPollAt = row.lastPollAt?.toISOString() ?? null;
    project.lastFullAt = row.lastFullAt?.toISOString() ?? null;
    project.lastError = row.lastError;
  }
  for (const row of typeRows) {
    projectFor(row.source, row.connection, row.project).types.push({ name: row.name, kind: row.kind, states: row.states });
  }

  return {
    projects: [...projects.values()],
    boards: boardRows.map((row) => ({
      id: row.id,
      source: row.source,
      name: row.name,
      columns: row.config.columns.map((column) => ({ name: column.name, category: column.category })),
    })),
    sprints: sprintRows.map((row) => ({
      id: row.id,
      source: row.source,
      name: row.name,
      start: row.start?.toISOString() ?? null,
      end: row.end?.toISOString() ?? null,
      state: row.state,
    })),
    people: peopleRows.map((row) => ({
      ...personById(row.id, row.name),
      tools: sourceSchema.options.filter((tool) => seenIn.get(row.id)?.has(tool)),
      connections: knownBy.get(row.id) ?? [],
    })),
  };
}
