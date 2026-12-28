/**
 * What follows a change of the settings while sluis runs (PLAN.md milestone 28). The settings
 * store tells whoever listens which settings changed, in the window or in settings.jsonc itself,
 * and what has to follow (core's settings-list.ts, `follows`). This is the one listener that
 * acts on it, for the desktop app and for the browser tests' api alike:
 *
 * - "connections" and "mapping": the writers are built again, so a change I make next goes where
 *   the settings say; then a new connection is read (a sync of changes), or everything is read
 *   again with the new mapping (a full sync). A tool that got another address or organization
 *   first loses what was found in the old one: other field ids, other people.
 * - "schedules": the jobs on a clock get their new times.
 * - "mcp": an MCP server that was removed, or whose line changed, is stopped (PLAN.md M32); after
 *   a secret changed, so is every one that names a secret, to start with the new value.
 * - "ai": nothing is built here. The model clients are built again where they're used, by the
 *   settings' count (packages/db's fromSettings), and so are the readers. But a change of the
 *   embeddings model (its address, name or key), or duplicate detection turned on, is tried at
 *   once, while duplicate detection is on: the embeddings job runs, so the page says within
 *   seconds when the server won't make embeddings with that model (2026-12-12; until then a
 *   wrong name failed unseen after the next sync). The job skips what's unchanged.
 * - Every open window hears "settings.changed", whatever changed: also when it's only what's
 *   wrong in the file.
 *
 * A secret's change follows the same way (secrets-routes.ts hands in what the settings that
 * name it would have follow), and so does what the worker found in a tool, which is the layer
 * under the file (`refound`): that one starts no read, since the worker found it on its way to one.
 *
 * Nothing here changes Jira or Azure DevOps: what follows is building and reading (CLAUDE.md,
 * hard rule 1). One thing at a time, in the order the changes came.
 */
import { jobSchedulesOf, sameValue, sitesOf, type SettingEffect } from "@planner/core";
import { forgetFound, notifyEvent, readFoundSettings, safeErrorText, type Db } from "@planner/db";
import type { SettingsStore } from "@planner/settings";
import { log } from "@planner/telemetry";
import type { JobControl } from "./jobs";

export interface SettingsFollowDeps {
  db: Db;
  store: Pick<SettingsStore, "state" | "onChange" | "found">;
  /** Builds the writers again for what's connected now (apply/writers.ts). */
  writers?: () => Promise<void>;
  /** The job queue: a read after a new connection or mapping, and the schedules. */
  jobs?: Pick<JobControl, "runJob" | "schedule">;
  /** Stops the MCP servers that no longer run as their line says (mcp-servers/servers.ts). */
  mcpServers?: (how: { secretsChanged: boolean }) => Promise<void>;
  /** The time zone the schedules' times are in: this machine's. */
  timeZone: string;
  now?: () => Date;
}

export interface SettingsFollowing {
  /** After a secret changed: what the settings that name it would have follow. */
  changed(effects: readonly SettingEffect[]): Promise<void>;
  /** The worker found something in a tool and kept it in the database: the store reads it as the layer under the file. */
  refound(): Promise<void>;
  /** Waits until everything so far has followed. */
  followed(): Promise<void>;
  stop(): void;
}

/** The settings whose change is tried at once by a run of the embeddings job: the model it asks, and whether it runs at all. */
const forEmbeddings = (id: string): boolean => id.startsWith("ai.duplicates.embeddings") || id === "ai.duplicates.enabled";


export async function followSettings(deps: SettingsFollowDeps): Promise<SettingsFollowing> {
  const { db, store } = deps;
  const now = deps.now ?? (() => new Date());
  const warn = (what: string) => (error: unknown) => log.warn(`${what}: ${safeErrorText(error)}`);

  /** True while the store is handed what the worker found: what changes then starts no read. */
  let fromWorker = false;
  const refound = async (): Promise<void> => {
    const found = await readFoundSettings(db);
    fromWorker = true;
    try {
      store.found(found);
    } finally {
      fromWorker = false;
    }
  };

  const follow = async (effects: readonly SettingEffect[], options: { read: boolean; embeddings: boolean; secret?: boolean }): Promise<void> => {
    if (effects.includes("mcp")) await deps.mcpServers?.({ secretsChanged: options.secret === true }).catch(warn("Couldn't stop the MCP servers whose settings changed"));
    if (effects.includes("connections") || effects.includes("mapping")) await deps.writers?.().catch(warn("Couldn't build the writers for the new settings"));
    if (options.read) {
      // A changed mapping has everything read again with it; a new connection is read at once.
      if (effects.includes("mapping")) await deps.jobs?.runJob("full").catch(() => undefined);
      else if (effects.includes("connections")) await deps.jobs?.runJob("poll").catch(() => undefined);
      // Another embeddings model, or its key, is tried at once: the job's run says whether the server makes embeddings with it.
      if (options.embeddings && effects.includes("ai") && store.state().values["ai.duplicates.enabled"]) await deps.jobs?.runJob("embeddings").catch(() => undefined);
    }
    if (effects.includes("schedules")) {
      await deps.jobs?.schedule(jobSchedulesOf(store.state().values), deps.timeZone).catch(warn("The job queue didn't take the new times, so the jobs keep their old ones until sluis starts again"));
    }
  };

  let last: Promise<void> = Promise.resolve();
  const inTurn = (work: () => Promise<void>): Promise<void> => (last = last.then(work).catch(warn("Something that follows the settings failed")));

  // What was found in the tools before this start is the layer under the file from the first moment.
  await refound();

  /** Where each connection is, by its name, as last seen. */
  let sites = sitesOf(store.state().values);
  const stop = store.onChange(({ ids, follows }) => {
    const read = !fromWorker;
    // With another site in a connection's place, what was found in that connection was found elsewhere.
    const next = sitesOf(store.state().values);
    const moved = [...new Set([...Object.keys(sites), ...Object.keys(next)])].filter((name) => !sameValue(sites[name], next[name]));
    sites = next;
    void inTurn(async () => {
      for (const connection of moved) await forgetFound(db, connection, now());
      if (moved.length > 0) await refound();
      await follow(follows, { read, embeddings: ids.some(forEmbeddings) });
      await notifyEvent(db, { type: "settings.changed" }).catch(warn("Couldn't announce the new settings"));
    });
  });

  return {
    // A secret under AI is a model's key: the embeddings job tries it, and finds nothing to do when it's the chat model's.
    changed: (effects) => inTurn(() => follow(effects, { read: true, embeddings: true, secret: true })),
    refound: () => inTurn(refound),
    followed: async () => {
      // What follows can have something follow in its turn (a tool at another address is looked at anew): until nothing is left.
      for (let seen = last; ; seen = last) {
        await seen;
        if (seen === last) return;
      }
    },
    stop,
  };
}
