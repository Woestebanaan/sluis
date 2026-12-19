/**
 * What the agent's port answers when the agent reads sluis's own settings (PLAN.md M33, "What it
 * would read"): the facts gathered here, the reading made by `agentSettingsReading` in core.
 *
 * The settings come as the api hands them to the agent's port, read-only: their values, where
 * each is from, what waits for my yes and what's wrong in the file. Never the store, which writes
 * settings.jsonc (dependency-cruiser's `internal-port-no-settings-store`). The rest is read from
 * the database: each project's last sync, the secrets by name and the day they run out (never a
 * value), the jobs' last runs, what was found of each cluster's network, each kind's last test
 * as kept (PLAN.md M33), and how the terminals on the list stand. Nothing of a terminal's screen or files, and nothing from a cluster: this
 * runs no check and reaches nothing outside (CLAUDE.md, hard rules 8 and 9).
 */
import {
  agentSettingsReading,
  JOB_KEYS,
  JOB_QUEUES,
  SETTINGS,
  secretsOfKinds,
  secretsUsed,
  secretsView,
  type AgentSettingsReading,
  type AgentSettingsSection,
  type SettingsValues,
  type VariableLayers,
} from "@planner/core";
import { listSecrets, listSyncStates, listTerminals, readClusterNetworks, readJobRuns, readKindTests, type Db } from "@planner/db";

/** What the agent's port is handed of the settings besides their values: read-only, never the store. */
export interface SettingsStateForAgent {
  from: Readonly<Record<string, "default" | "found" | "file">>;
  held: Readonly<Record<string, unknown>>;
  problems: readonly { id?: string | undefined; line?: number | undefined; message: string }[];
  /** What counts for each setting without its line: what a proposed reset goes back to. */
  withoutFile: Readonly<Record<string, unknown>>;
  /** The settings whose line names variables, as they're written, and the variables there are (M38). */
  written?: Readonly<Record<string, unknown>>;
  variables?: VariableLayers;
}

/** Of the store's state, what the agent's port is handed: no line numbers, no file's path, no revision. */
export const settingsStateForAgent = (state: SettingsStateForAgent): SettingsStateForAgent => ({ from: state.from, held: state.held, problems: state.problems, withoutFile: state.withoutFile, ...(state.written ? { written: state.written } : {}), ...(state.variables ? { variables: state.variables } : {}) });

export interface AgentSettingsDeps {
  db: Db;
  values: () => SettingsValues;
  /** Without it, every value counts as its default's and the file has nothing wrong. */
  state?: (() => SettingsStateForAgent) | undefined;
  sampleData?: boolean | undefined;
  now: () => Date;
}

export async function readAgentSettings(deps: AgentSettingsDeps, section?: AgentSettingsSection): Promise<AgentSettingsReading> {
  const { db } = deps;
  const values = deps.values();
  const state: SettingsStateForAgent = deps.state?.() ?? { from: {}, held: {}, problems: [], withoutFile: {} };
  const queues = JOB_KEYS.map((key) => JOB_QUEUES[key]);
  const [secrets, syncs, runs, networks, terminals, kindTests] = await Promise.all([listSecrets(db), listSyncStates(db), readJobRuns(db, queues), readClusterNetworks(db), listTerminals(db), readKindTests(db)]);
  return agentSettingsReading(
    {
      now: deps.now(),
      values,
      written: state.written,
      variables: state.variables,
      from: state.from,
      held: state.held,
      problems: state.problems,
      sampleData: deps.sampleData ?? false,
      secrets: secretsView(secrets, secretsUsed(SETTINGS, values), secretsOfKinds(values["terminals.kinds"])),
      syncs: syncs.map((sync) => ({ source: sync.source, project: sync.project, lastPollAt: sync.lastPollAt?.toISOString() ?? null, lastFullAt: sync.lastFullAt?.toISOString() ?? null, lastError: sync.lastError })),
      jobs: JOB_KEYS.map((key) => {
        const run = runs.get(JOB_QUEUES[key]);
        return { key, running: run?.running, last: run?.last };
      }),
      clusterNetworks: networks,
      kindTests,
      terminals: [...terminals]
        .sort((one, other) => other.startedAt.getTime() - one.startedAt.getTime())
        .map((terminal) => ({
          id: terminal.id,
          kind: terminal.profile.name,
          context: terminal.context,
          state: terminal.state,
          stage: terminal.stage,
          said: terminal.said,
          exitCode: terminal.exitCode,
          ranTooLong: terminal.ranTooLong || undefined,
          stopped: terminal.stopped || undefined,
          networkHeld: terminal.networkHeld,
          startedAt: terminal.startedAt.toISOString(),
          endedAt: terminal.endedAt?.toISOString(),
        })),
    },
    section,
  );
}
