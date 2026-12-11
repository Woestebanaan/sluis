/**
 * `pnpm sync:check`: tries every read the sync depends on, with the connections, the read tokens
 * and the mapping saved on the settings page, and prints what works, what doesn't and what to do
 * about it. It also prints the values the mapping takes on this site. Reads only: from the
 * tools, and the settings from the data folder (data-folder.ts; stop sluis first).
 *
 * A tool doesn't need its part of the mapping yet: without one this looks with the example's
 * values and still finds the right ones. The worker does the same by itself before a tool's
 * first read (apps/worker/src/live.ts).
 */
import { fileURLToPath } from "node:url";
import { createReaders, loadMapping, missingParts, type Readers, type ToolReader } from "@planner/connectors";
import { NO_MAPPING, SETTINGS_MAPPING } from "@planner/core";
import { readToolAccess, safeErrorText } from "@planner/db";
import { openDataFolder } from "./data-folder";

const SYSTEM_NAMES: Record<ToolReader["system"], string> = { jira: "Jira", "azure-devops": "Azure DevOps" };

async function main(): Promise<boolean> {
  const { db, keys, values, close } = await openDataFolder();
  let connected: Readers;
  try {
    const access = await readToolAccess(db, keys, values, "read");
    const missing = missingParts(access);
    if (missing.length > 0) {
      console.log(`The mapping has no part for ${missing.map((part) => (part === "jira" ? "Jira" : "Azure DevOps")).join(" and ")} yet, so this looks with the example's values. It prints the right ones below.\n`);
    }
    const example = loadMapping(fileURLToPath(new URL("../../../../config/mapping.example.yaml", import.meta.url)));
    const mapping = access.mapping ?? NO_MAPPING;
    connected = createReaders(
      { ...access, mapping: { ...mapping, ...(missing.includes("jira") ? { jira: example.jira } : {}), ...(missing.includes("azureDevOps") ? { azureDevOps: example.azureDevOps } : {}) } },
      process.env,
    );
    for (const problem of connected.problems) console.error(problem);
    if (connected.problems.length > 0) console.error();
  } finally {
    await close();
  }
  const { readers, mode } = connected;
  if (mode === "fixtures") console.log("CONNECTORS_MODE is fixtures, so this checks the recorded fixtures, not your tools.\n");
  if (readers.length === 0) return false;

  let allOk = true;
  const hints: string[] = [];
  for (const reader of readers) {
    console.log(`${SYSTEM_NAMES[reader.system]}:`);
    const { checks, mappingHints } = await reader.discover();
    for (const check of checks) {
      const failed = !check.ok && check.needed !== false;
      console.log(`  ${check.ok ? "ok  " : failed ? "FAIL" : "warn"} ${check.label}: ${check.detail}`);
      if (failed) allOk = false;
    }
    console.log();
    hints.push(...mappingHints);
  }

  if (hints.length > 0) {
    console.log(`For the mapping, on ${SETTINGS_MAPPING}. The worker fills these in by itself at a tool's first read; the boards are yours to pick there:\n`);
    console.log(hints.map((line) => `  ${line}`).join("\n"));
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
