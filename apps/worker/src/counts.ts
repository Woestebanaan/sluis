/**
 * Items per project and type in the tools and in our database, side by side: the check in
 * milestone 2's "Done when", which `pnpm sync:verify` prints for the data folder
 * (apps/desktop/src/cli/verify.ts). Reads only.
 */
import type { ToolReader } from "@planner/connectors";
import { countItemsByType, type Db } from "@planner/db";

export interface CountRow {
  source: ToolReader["system"];
  project: string;
  type: string;
  tool: number;
  database: number;
}

/** One row per type seen on either side. */
export async function compareCounts(db: Db, readers: readonly ToolReader[]): Promise<CountRow[]> {
  const rows: CountRow[] = [];
  for (const reader of readers) {
    for (const project of reader.projects) {
      const [tool, database] = await Promise.all([reader.countByType(project), countItemsByType(db, reader.connection, project)]);
      for (const type of [...new Set([...Object.keys(tool), ...Object.keys(database)])].sort()) {
        rows.push({ source: reader.system, project, type, tool: tool[type] ?? 0, database: database[type] ?? 0 });
      }
    }
  }
  return rows;
}

/** Prints the rows side by side, and says whether every one matches. */
export function printCounts(rows: readonly CountRow[]): boolean {
  const wide = (pick: (row: CountRow) => string, header: string) => Math.max(header.length, ...rows.map((row) => pick(row).length));
  const projectWidth = wide((row) => `${row.source}/${row.project}`, "Project");
  const typeWidth = wide((row) => row.type, "Type");
  const line = (project: string, type: string, tool: string, database: string, note: string) =>
    `${project.padEnd(projectWidth)}  ${type.padEnd(typeWidth)}  ${tool.padStart(6)}  ${database.padStart(8)}  ${note}`.trimEnd();

  console.log(line("Project", "Type", "Tool", "Database", ""));
  for (const row of rows) {
    console.log(line(`${row.source}/${row.project}`, row.type, String(row.tool), String(row.database), row.tool === row.database ? "" : "DIFFERENT"));
  }

  const different = rows.filter((row) => row.tool !== row.database);
  if (rows.length === 0) {
    console.log("\nNothing to compare yet: neither side has items.");
    return false;
  }
  if (different.length > 0) {
    console.log(`\n${different.length} of ${rows.length} rows differ. If the items changed in the last few minutes, run this again after the next sync. Otherwise run the full sync (Settings, Background jobs, Run now) and look in sluis's log for items it couldn't read.`);
    return false;
  }
  console.log(`\nAll ${rows.length} rows match.`);
  return true;
}
