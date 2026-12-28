/**
 * `pnpm sync:check`: tries every read the sync depends on, with the connections, the read tokens
 * and the mapping saved on the settings page, and prints what works, what doesn't and what to do
 * about it. It also prints what each tool offers for the mapping, by the lines of the settings
 * page. Reads only: from the tools, and the settings from the data folder (data-folder.ts; stop
 * sluis first).
 *
 * A tool doesn't need its part of the mapping yet: without one this looks with stand-in values
 * and still finds the right ones. The worker does the same by itself before a tool's first read
 * (`findMapping` in packages/connectors).
 */
import { createReaders, missingMappings, withStandIns, type Discovery, type Readers } from "@planner/connectors";
import { listWords, SETTINGS_MAPPING, SOURCE_LABELS, SOURCE_SLOT, type MappingPart } from "@planner/core";
import { readToolAccess, safeErrorText } from "@planner/db";
import { openDataFolder } from "./data-folder";

type Found = Discovery["found"];

const NONE = "none found";
const fields = (found: readonly { id: string; name: string }[]) => found.map((field) => `${field.id} ("${field.name}")`).join(", ") || NONE;
const names = (found: readonly string[]) => found.join(", ") || NONE;
const boards = (title: string, found: readonly string[]) => (found.length > 0 ? [`${title}:`, ...found.map((board) => `  ${board}`)] : [`Boards: ${NONE}`]);

/** What a tool offers for its part of the mapping, a line for each line of the settings page. The first of a list is the likeliest. */
const FOUND_LINES: { [Part in MappingPart]: (found: NonNullable<Found[Part]>) => string[] } = {
  jira: (found) => [
    `Story points field: ${fields(found.storyPoints)}`,
    `Sprint field: ${fields(found.sprint)}`,
    `Rank field: ${fields(found.rank)}`,
    `Start date field: ${fields(found.startDate)}`,
    ...boards("Boards, by id", found.boards.map((board) => `${board.id}: "${board.name}" (${board.type}, ${board.project})`)),
  ],
  azureDevOps: (found) => [
    `Story points field: ${names(found.storyPoints)}`,
    ...boards("Boards, by project, team and backlog", found.boards.map((board) => [board.project, board.team, board.backlog].map((part) => JSON.stringify(part)).join(", "))),
  ],
  github: (found) => [`Status options: ${names(found.statuses)}`, `Issue types: ${names(found.types)}`],
};

/** What was found in a connection, under what it's called. */
function foundLines<Part extends MappingPart>(called: string, part: Part, found: Found): string[] {
  const offered = found[part];
  return offered ? [`${called}:`, ...FOUND_LINES[part](offered).map((line) => `  ${line}`)] : [];
}

async function main(): Promise<boolean> {
  const { db, keys, values, close } = await openDataFolder();
  let connected: Readers;
  /** What each connection is called, by its name: a reader on fixtures goes by its tool's. */
  const titles = new Map<string, string>();
  try {
    const access = await readToolAccess(db, keys, values, "read");
    for (const connection of access.connections) titles.set(connection.name, connection.title);
    const missing = missingMappings(access);
    if (missing.length > 0) {
      console.log(`The mapping has no part for ${listWords(missing.map((connection) => connection.title), "and")} yet, so this looks with stand-in values. It prints the right ones below.\n`);
    }
    connected = createReaders(withStandIns(access), process.env);
    for (const problem of connected.problems) console.error(problem);
    if (connected.problems.length > 0) console.error();
  } finally {
    await close();
  }
  const { readers, mode } = connected;
  if (mode === "fixtures") console.log("CONNECTORS_MODE is fixtures, so this checks the recorded fixtures, not your tools.\n");
  if (readers.length === 0) return false;

  let allOk = true;
  const offered: string[] = [];
  for (const reader of readers) {
    const called = titles.get(reader.connection) ?? SOURCE_LABELS[reader.system];
    console.log(`${called}:`);
    const { checks, found } = await reader.discover();
    for (const check of checks) {
      const failed = !check.ok && check.needed !== false;
      console.log(`  ${check.ok ? "ok  " : failed ? "FAIL" : "warn"} ${check.label}: ${check.detail}`);
      if (failed) allOk = false;
    }
    console.log();
    offered.push(...foundLines(called, SOURCE_SLOT[reader.system], found));
  }

  if (offered.length > 0) {
    console.log(`For the mapping, on ${SETTINGS_MAPPING}. The worker fills these in by itself at a connection's first read; the boards are yours to pick there:\n`);
    console.log(offered.map((line) => `  ${line}`).join("\n"));
    console.log();
  }
  console.log(allOk ? "Everything could be read. Next: start sluis, and run the full sync from Settings, Background jobs." : "Some reads failed. Fix them first; each line above says how.");
  return allOk;
}

main().then(
  (ok) => {
    if (!ok) process.exitCode = 1;
  },
  (error: unknown) => {
    console.error(safeErrorText(error));
    process.exitCode = 1;
  },
);
