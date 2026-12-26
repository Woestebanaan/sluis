/**
 * Records real responses from Jira and Azure DevOps, scrubs them, and writes them as
 * fixture files. Reads only, and only a small sample. The CLI is record-fixtures.ts.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import type { ToolField } from "@planner/core";
import { join } from "node:path";
import { createAdoReader } from "./azure-devops/reader";
import { mappingSection, placeOf, type LiveConfig, type ReadyConnection } from "./config";
import { createRecordingFetch, type Exchange, type FixtureFile } from "./fixtures";
import type { FetchLike } from "./http";
import { createJiraReader } from "./jira/reader";
import type { OwnFields } from "./own-fields";
import type { ToolReader } from "./reader";
import { createScrubber, type ScrubOptions } from "./scrub";

/** Small on purpose: this is about the shape of the responses, not the amount of data. */
const SAMPLE_SIZE = 40;
const JIRA_ALIASES = ["SHOP", "PAY", "OPS", "CORE", "WEB", "APP"];
const ADO_ALIASES = ["Phoenix", "Apollo", "Hermes", "Atlas", "Orion", "Vega"];

const RECORDING_NOTE =
  "Recorded from a real site with `pnpm fixtures:record` and scrubbed: names, emails, titles, descriptions and tags are placeholders.";

/**
 * A stand-in for each real name. One that's also a real name would look like a leak
 * to the scrubber's check, so those are passed over.
 */
function aliasesFor(realNames: readonly string[], pool: readonly string[], fallback: string): { from: string; to: string }[] {
  const free = pool.filter((name) => !realNames.includes(name));
  return realNames.map((from, index) => ({ from, to: free[index] ?? `${fallback}${index + 1}` }));
}

/** Each project's own fields as the recording's catalog read found them, for its item reads (PLAN.md M35). */
function catalogFields(): { found: Map<string, readonly ToolField[]>; ownFields: OwnFields } {
  const found = new Map<string, readonly ToolField[]>();
  return { found, ownFields: async (project) => found.get(project) ?? [] };
}

/** Reads a little of everything a reader depends on: the catalog first, so the items come with their own fields' values. */
async function exercise(reader: ToolReader, found: Map<string, readonly ToolField[]>): Promise<void> {
  const catalog = await reader.readCatalog();
  for (const error of catalog.errors) console.warn(`  Warning: ${error}`);
  for (const read of catalog.fields) found.set(read.project, read.fields);

  for (const project of reader.projects) {
    let firstId: string | undefined;
    // Stopping after one page is why this stays small; the sample size limits the page.
    for await (const page of reader.readItems(project, null)) {
      firstId = page.items[0]?.workItem.source.externalId;
      break;
    }
    for await (const page of reader.readItems(project, new Date(Date.now() - 30 * 24 * 3_600_000))) {
      firstId ??= page.items[0]?.workItem.source.externalId;
      break;
    }
    if (firstId) await reader.readItem(firstId);
  }
}

function writeRecording(dir: string, file: string, recording: FixtureFile, options: ScrubOptions): boolean {
  const scrubber = createScrubber(options);
  const scrubbed = scrubber.scrub(recording.exchanges);
  const text = `${JSON.stringify({ ...recording, exchanges: scrubbed }, null, 2)}\n`;
  const leaks = scrubber.findLeaks(text);
  if (leaks.length > 0) {
    console.error(`  Not writing ${file}: it would still contain ${leaks.join(", ")}. This is a bug in the scrubber; nothing was saved.`);
    return false;
  }
  const path = join(dir, file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, text);
  console.log(`  Wrote ${path} (${recording.exchanges.length} responses).`);
  return true;
}

export async function recordJira(connection: ReadyConnection<"jira">, mapping: LiveConfig["mapping"], realFetch: FetchLike, dir: string): Promise<boolean> {
  const config = placeOf(connection);
  const log: Exchange[] = [];
  const own = catalogFields();
  const reader = createJiraReader({
    ownFields: own.ownFields,
    ...config,
    mapping: mappingSection(mapping, "jira"),
    boards: mapping.jiraBoards,
    pageSize: SAMPLE_SIZE,
    fetch: createRecordingFetch(realFetch, config.baseUrl, log),
  });
  await exercise(reader, own.found);

  const replacements = aliasesFor(config.projects, JIRA_ALIASES, "PROJ");
  return writeRecording(
    dir,
    "jira.json",
    {
      note: RECORDING_NOTE,
      // Only this tool's settings: the other tool's names aren't known to this file's leak check.
      config: {
        projects: replacements.map((r) => r.to),
        boards: mapping.jiraBoards,
        mapping: { jira: mappingSection(mapping, "jira"), jiraBoards: mapping.jiraBoards },
      },
      exchanges: log,
    },
    {
      secrets: [{ label: "Jira's read token", value: config.token }],
      replacements: [...replacements, { from: config.email, to: "person0@example.com" }],
    },
  );
}

export async function recordAdo(connection: ReadyConnection<"azure-devops">, mapping: LiveConfig["mapping"], realFetch: FetchLike, dir: string): Promise<boolean> {
  const { token: pat, ...place } = placeOf(connection);
  const config = { ...place, pat };
  const log: Exchange[] = [];
  const adoMapping = mappingSection(mapping, "azureDevOps");
  const baseUrl = `https://dev.azure.com/${encodeURIComponent(config.org)}`;
  const own = catalogFields();
  const reader = createAdoReader({
    ownFields: own.ownFields,
    ...config,
    mapping: adoMapping,
    queryLimit: SAMPLE_SIZE,
    fetch: createRecordingFetch(realFetch, baseUrl, log),
  });
  await exercise(reader, own.found);

  const projects = aliasesFor(config.projects, ADO_ALIASES, "Project");
  const teamNames = [...new Set(adoMapping.boards.map((board) => board.team))];
  const teams = teamNames.map((from, index) => ({ from, to: `Team ${index + 1}` }));
  return writeRecording(
    dir,
    "azure-devops.json",
    {
      note: RECORDING_NOTE,
      config: {
        projects: projects.map((r) => r.to),
        // The scrubber only touches the exchanges, so the mapping's own names are replaced here.
        mapping: {
          jiraBoards: [],
          azureDevOps: {
            ...adoMapping,
            boards: adoMapping.boards.map((board) => ({
              project: projects.find((p) => p.from === board.project)?.to ?? board.project,
              team: teams.find((t) => t.from === board.team)?.to ?? board.team,
              backlog: board.backlog,
            })),
          },
        },
      },
      exchanges: log,
    },
    {
      secrets: [{ label: "Azure DevOps's read token", value: config.pat }],
      replacements: [...projects, ...teams, { from: config.org, to: "example" }],
    },
  );
}
