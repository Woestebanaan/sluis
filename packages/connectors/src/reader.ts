/** What the worker needs from a tool. Each tool's reader implements this, and only reads. */
import { z } from "zod";
import { normalizeSprintState, type AdoFound, type GithubFound, type ItemPage, type JiraFound, type PersonSighting, type Source, type SprintState, type SyncedItem, type ToolCatalog } from "@planner/core";

interface CheckLine {
  label: string;
  ok: boolean;
  /** What was found, or what went wrong and what to do about it. */
  detail: string;
  /** False for a read nothing in the mapping depends on: when it fails, it's a warning, not a failed check. */
  needed?: false;
  /** True for a check of the mapping's own values, not of what can be read: the reader was built with them. */
  ofMapping?: true;
}

/** What a tool offers for the mapping, without when it was looked in: the caller knows the time. */
export type FoundInJira = Omit<JiraFound, "at" | "problems">;
export type FoundInAdo = Omit<AdoFound, "at" | "problems">;
type FoundInGithub = Omit<GithubFound, "at" | "problems">;

export interface Discovery {
  checks: CheckLine[];
  /** What was found, as lines in mapping.yaml's shape with comments, for `pnpm sync:check` to print. */
  mappingHints: string[];
  /** The same as values, for the settings page to offer and for a first mapping (core's mapping.ts). */
  found: { jira?: FoundInJira; azureDevOps?: FoundInAdo; github?: FoundInGithub };
}

export interface ToolReader {
  readonly system: Source;
  readonly projects: readonly string[];
  /**
   * Days a finished item keeps being read (SYNC_DONE_DAYS). Undefined: every finished item. A
   * full sync forgets finished items it no longer reads, rather than calling them removed.
   */
  readonly doneDays?: number;
  /** Pages of items changed since `since`, or every item when it's null. */
  readItems(project: string, since: Date | null): AsyncIterable<ItemPage>;
  /** One item by its external id, or null when the tool no longer has it. */
  readItem(externalId: string): Promise<SyncedItem | null>;
  /** Types, workflow states, boards and sprints. */
  readCatalog(): Promise<ToolCatalog>;
  /** Items per type name, counted by the tool. */
  countByType(project: string): Promise<Record<string, number>>;
  /**
   * Tries every read this reader depends on, and finds the values the mapping needs. With
   * `mappingOnly`, leaves out each project's own fields (PLAN.md M35), which the mapping doesn't
   * use and the full sync reads anyway.
   */
  discover(options?: { mappingOnly?: boolean }): Promise<Discovery>;
  /**
   * Whose token this reader reads with, as the person the sync stores for them, so the app knows
   * who "me" is without being told (docs/notes/who-am-i.md). Undefined when the tool doesn't say:
   * the token is nobody's own, or nothing in these projects is theirs yet. Never throws: not
   * knowing is no reason to fail a sync.
   */
  whoAmI(): Promise<PersonSighting | undefined>;
}

/** The message of anything thrown. Connector errors are already written for people. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * A reader's error for a response that doesn't match its schema. Field paths only: the values
 * are customer data and this ends up in logs.
 */
export function plainMappingError(tool: string, error: unknown): string {
  if (error instanceof z.ZodError) {
    const where = error.issues.slice(0, 3).map((issue) => issue.path.join(".")).join(", ");
    return `${tool} response doesn't match what we expect, at: ${where}.`;
  }
  return errorText(error);
}

/**
 * Collects the lines of `discover`: each check runs one read and says how it went. A failed
 * check that passes `unneeded` isn't an error, and the text says what goes missing without it.
 */
export function checkList() {
  const checks: CheckLine[] = [];
  const check = async <T>(label: string, run: () => Promise<T>, describe: (value: T) => string, unneeded?: string): Promise<T | undefined> => {
    try {
      const value = await run();
      checks.push({ label, ok: true, detail: describe(value) });
      return value;
    } catch (error) {
      checks.push(unneeded ? { label, ok: false, needed: false, detail: `${errorText(error)} ${unneeded}` } : { label, ok: false, detail: errorText(error) });
      return undefined;
    }
  };
  return { checks, check };
}

/** A sprint's state in the one set both tools share, ready to spread into a sighting. */
export function sprintStateOf(state: string | null | undefined): { state?: SprintState } {
  const normalized = normalizeSprintState(state);
  return normalized ? { state: normalized } : {};
}
