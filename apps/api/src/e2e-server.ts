/**
 * The api for Playwright: the real routes on an in-memory database with the sample
 * data, so the tests need no data folder and no tokens. Never used by the app itself.
 *
 * "Sync now" and "Scan for duplicates" are faked, so the tests get them quick and scripted (the
 * real jobs do run on an in-process database: apps/desktop, PLAN.md milestone 25).
 * Everything they would change is done the way the worker does it: sync state (or the
 * item's pairs, as they are), then an event. Changes go to
 * pretend tools that start from the sample data, so nothing leaves the process.
 *
 * The settings page's jobs are faked the same way: Run now records a run in job_runs, as the
 * worker does, a moment later, and "Sync now" too.
 *
 * The settings are real: a settings.jsonc in a folder made for this process and removed with it,
 * read, watched and written by the settings store as in the desktop app, with what follows a
 * change (settings-follow.ts) going to the faked jobs.
 *
 * The MCP servers are real too (PLAN.md M32): a server a test adds is started by its command,
 * which the tests make packages/mcp-servers' scripted server, in a folder beside the settings'.
 *
 * The memories are real too: memories.jsonc in that folder, through the store the desktop app
 * uses. Opening it in an editor is pretended: the file is made, and its path only noted.
 *
 * Eleven routes exist only here, for the tests: one puts the sample data back, one changes
 * an item "in the tool", so the app's next change to it is a conflict, one stores such a change
 * the way a sync would (with the job that read it and who made it), one stores a verdict
 * the way the worker's duplicate judge would (for a pair the sample data lacks, too), one
 * stores a link this app keeps as an earlier "Same work" did, one takes a tool's write token
 * away until the next reset, one writes settings.jsonc the way an editor outside the app would,
 * one says what the file holds, two do the same for memories.jsonc, and one says which files
 * the app asked to have opened in an editor.
 */
import { serve } from "@hono/node-server";
import {
  AGENT_TOKEN_HEADER,
  DAY_MS,
  DUPLICATE_PAIR_SEPARATOR,
  JOB_QUEUES,
  jobCrons,
  midnightInTimeZone,
  dayInTimeZone,
  PLANNER_EVENTS_CHANNEL,
  plannerEventSchema,
  relationSchema,
  SETTINGS_FILE_SHAPE,
  settingsFileOf,
  SKILLS_FOLDER,
  SOURCE_SLOT,
  versionJobSchema,
  type ItemScan,
  type JobKey,
} from "@planner/core";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openMemoriesStore } from "@planner/memories";
import { openSettingsStore, readSettingsText } from "@planner/settings";
import { openSkillsStore } from "@planner/skills";
import { addLocalLink, confirmedSettings, duplicateCandidates, finishJobRun, forgetModelEfforts, noteJobRun, readItemCandidates, saveDetectedMe, saveMappingFound, saveNamedSecret, saveSyncState, seedSampleData, startJobRun, upsertSyncedItems, workItems, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { createPublicApp } from "./app";
import { createApplier, type Writers } from "./apply/applier";
import { createFakeWriters } from "./apply/writers";
import type { ApiEnv } from "./env";
import { createEventHub } from "./events";
import { createTerminals } from "./terminals/life";
import { createTerminalReads } from "./terminals/reads";
import { agentMcp } from "./terminals/mcp";
import { clustersFor } from "./terminals/routes";
import { settingsStateForAgent } from "./agent-settings";
import { createInternalApp } from "./internal";
import type { JobControl, NotificationQueue, ScanRequester, SyncRequester } from "./jobs";
import { createMcpServers, mcpServersFolderOf } from "./mcp-servers/servers";
import { followChatContext } from "./chat-context";
import { followSettings } from "./settings-follow";

const PORT = Number(process.env.PORT ?? 18080);
const INTERNAL_PORT = Number(process.env.INTERNAL_PORT ?? 18081);
/** The agent's token in the end-to-end tests. Not a secret: it only opens this in-memory api's agent port. */
const AGENT_TOKEN = process.env.AGENT_INTERNAL_TOKEN ?? "e2e-agent-token-not-a-secret";

/** The chat model the settings name here: the scripted one the Playwright config starts. */
const LLM_BASE_URL = process.env.E2E_LLM_BASE_URL ?? "http://127.0.0.1:18099/v1";
/** Keys for this process only, made as it starts: they seal the pretend tokens below in its in-memory database. */
const settingsKeys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };

const { db, listen } = await createTestDb();

// settings.jsonc, in a folder of this process's own: followed as the desktop app follows its
// data folder's, so a test can change it in the window or, like an editor, in the file.
const folder = mkdtempSync(path.join(tmpdir(), "sluis-e2e-"));
process.once("exit", () => rmSync(folder, { recursive: true, force: true }));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(0));
/** The machine sluis's own variables are read from: the same on every computer the tests run on. */
const pretendMachine = () => Promise.resolve({ address: "192.0.2.10", clusterAddress: "192.0.2.1", name: "planner", user: "sanne", home: "/Users/sanne", system: "macos" as const });
const store = await openSettingsStore({ folder, confirmed: confirmedSettings(db), machine: pretendMachine, warn: (message) => console.warn(message) });
// memories.jsonc beside it, followed the same way. No editor opens here: what the app asked to open is kept for a test to read.
const memories = await openMemoriesStore({ folder, warn: (message) => console.warn(message) });
// The skills folder beside them, as the desktop app has it.
const skills = openSkillsStore(path.join(folder, SKILLS_FOLDER));
const openedFiles: string[] = [];

/** The settings a test starts with, as the lines I'd have set in the window. */
const START_SETTINGS = {
  "connections.jira.address": "https://example.atlassian.net",
  "connections.jira.email": "sanne@example.com",
  "connections.jira.projects": ["SHOP"],
  "connections.azureDevOps.organization": "example",
  "connections.azureDevOps.projects": ["Phoenix"],
  // Who I am: Sanne, whose work Mine shows in the sample data. In Jira the read token's owner,
  // as the sync would have found; in Azure DevOps chosen in the settings.
  "connections.azureDevOps.me": "sanne@example.com",
  "ai.chat.address": LLM_BASE_URL,
  "ai.chat.model": "fake",
  "ai.duplicates.enabled": true,
};

/**
 * What the settings hold when a test starts: both tools connected, with tokens that open
 * nothing (changes go to the pretend tools either way), AI on with the scripted chat model, and
 * duplicate detection on, which the fixtures are small enough for. The file is written anew, the
 * way a change in the window writes it.
 */
async function prepareSettings(database: Db): Promise<void> {
  const now = new Date();
  // Inside the banner's 14 days, so the tests can see it.
  const soon = new Date(Date.now() + 10 * DAY_MS).toISOString().slice(0, 10);
  await saveNamedSecret(database, settingsKeys, { name: "jira.read", use: "read", value: "not-a-token", expiresAt: soon }, now);
  await saveNamedSecret(database, settingsKeys, { name: "jira.write", use: "write", value: "not-a-token" }, now);
  await saveNamedSecret(database, settingsKeys, { name: "azure-devops.read", use: "read", value: "not-a-token" }, now);
  await forgetModelEfforts(database, now);
  await saveDetectedMe(database, SOURCE_SLOT.jira, "sanne@example.com", now);
  await saveDetectedMe(database, SOURCE_SLOT["azure-devops"], null, now);
  // The mapping, as the worker leaves it after its first look in each tool: what the tools offer
  // to pick from, the first field of each kind in use, and no board switched on.
  await saveMappingFound(
    database,
    {
      jira: {
        tool: "jira",
        at: now.toISOString(),
        problems: [],
        storyPoints: [
          { id: "customfield_10016", name: "Story point estimate" },
          { id: "customfield_10028", name: "Story Points" },
        ],
        sprint: [{ id: "customfield_10020", name: "Sprint" }],
        rank: [{ id: "customfield_10019", name: "Rank" }],
        startDate: [{ id: "customfield_10015", name: "Start date" }],
        boards: [
          { id: 42, name: "SHOP board", type: "scrum", project: "SHOP" },
          { id: 43, name: "SHOP support", type: "kanban", project: "SHOP" },
        ],
      },
      azureDevOps: {
        tool: "azure-devops",
        at: now.toISOString(),
        problems: [],
        storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints"],
        boards: [
          { project: "Phoenix", team: "Phoenix Team", backlog: "Stories" },
          { project: "Phoenix", team: "Phoenix Team", backlog: "Epics" },
        ],
      },
    },
    now,
  );
}

/** Empties the database and loads the sample data with the extras the tests look for. */
async function prepare(database: Db): Promise<void> {
  preparing = true;
  await database.execute(
    sql.raw(
      "TRUNCATE work_items, work_item_versions, relations, local_links, people, sprints, boards, work_item_types, placements, draft_batches, drafts, applied_changes, duplicate_candidates, sync_state, chat_threads, mcp_calls, memory_changes, skill_changes, skill_loads, settings_proposals, cluster_networks, terminal_proposals, app_settings, app_secrets, job_runs CASCADE",
    ),
  );
  await seedSampleData(database);
  // No variable of mine, and every memory as sluis comes with it: no file, as in a new data folder.
  await store.variables.clear();
  await memories.clear();
  await skills.clear();
  openedFiles.length = 0;
  // The people are in the database by now, so "This is me" is someone the sync has seen.
  writeFileSync(store.file, "{}\n");
  await store.reload();
  await store.change({ set: START_SETTINGS });
  await settings.followed();
  // What the worker found comes after the connections, as it does when it looks in a tool: a
  // tool that gets an address loses what was found at its last one (settings-follow.ts).
  await prepareSettings(database);
  await settings.refound();
  await settings.followed();
  await database
    .update(workItems)
    .set({ description: "## Notes\n\nWrap the price in a <tag> first.\n\n<script>window.hacked = true</script>\n\n[A link](https://example.com/docs) and [a bad one](javascript:window.hacked=true)." })
    .where(eq(workItems.id, "jira:jira/SHOP-14"));
  const lastPollAt = new Date(Date.now() - 3 * 60_000);
  await saveSyncState(database, { source: "jira", connection: SOURCE_SLOT.jira }, "SHOP", { lastPollAt, lastError: null });
  await saveSyncState(database, { source: "azure-devops", connection: SOURCE_SLOT["azure-devops"] }, "Phoenix", { lastPollAt, lastError: null });
  // Runs as the worker records them: the last sync of changes, last night's full sync, this morning's check.
  const ran = async (queue: string, startedAt: Date, seconds: number, summary: string) => {
    const id = await startJobRun(database, queue, startedAt);
    await finishJobRun(database, id, { outcome: "succeeded", summary, now: new Date(startedAt.getTime() + seconds * 1000) });
  };
  await ran(JOB_QUEUES.poll, lastPollAt, 2, "Read 3, changed 1.");
  await ran(JOB_QUEUES.full, new Date(Date.now() - 9 * 60 * 60_000), 94, "Read 42, changed 2, removed 1.");
  await ran(JOB_QUEUES.placements, new Date(lastPollAt.getTime() + 2000), 1, "28 cards on 2 boards.");
  await ran(JOB_QUEUES.reconcile, new Date(lastPollAt.getTime() + 3000), 1, "Every open draft still fits.");
  preparing = false;
}

const events = createEventHub();
// What the agent's port announces reaches open pages the way it does in the desktop app: NOTIFY, then the hub.
await listen(PLANNER_EVENTS_CHANNEL, (payload) => {
  const event = plannerEventSchema.safeParse(JSON.parse(payload));
  if (event.success) events.publish(event.data);
});
const sync: SyncRequester = {
  requestSync: async () => {
    setTimeout(() => {
      void saveSyncState(db, { source: "jira", connection: SOURCE_SLOT.jira }, "SHOP", { lastPollAt: new Date() }).then(() => events.publish({ type: "sync.finished", changed: true }));
    }, 300);
    return "queued";
  },
};

// A scan as the worker runs it, on the pairs the item already has: they show first without a
// verdict (the search), then with the judge's (the e2e judge calls every one a duplicate). The
// tests check what the details show; the worker's own tests the search and the judge.
const scanStates = new Map<string, ItemScan>();
const SCAN_STEP_MS = 600;
const scans: ScanRequester = {
  requestScan: async (itemId) => {
    if (scanStates.get(itemId)?.state === "queued") return "already-queued";
    scanStates.set(itemId, { state: "queued" });
    setTimeout(() => {
      scanStates.set(itemId, { state: "running" });
      void (async () => {
        const undecided = (await readItemCandidates(db, itemId)).filter((row) => row.decision === null && row.status === "candidate").map((row) => row.pairId);
        if (undecided.length > 0) await db.update(duplicateCandidates).set({ verdict: null, confidence: null, reason: null }).where(inArray(duplicateCandidates.pairId, undecided));
        events.publish({ type: "duplicates.changed" });
        setTimeout(() => {
          void (async () => {
            if (undecided.length > 0) {
              await db.update(duplicateCandidates).set({ verdict: "duplicate", confidence: 0.9, reason: "Judged by the e2e api's judge." }).where(inArray(duplicateCandidates.pairId, undecided));
            }
            scanStates.set(itemId, { state: "done", finishedAt: new Date().toISOString(), found: undecided.length, judged: undecided.length });
            events.publish({ type: "duplicates.changed" });
          })();
        }, SCAN_STEP_MS);
      })();
    }, 200);
    return "queued";
  },
  scanStatus: async (itemId) => scanStates.get(itemId) ?? { state: "none" },
};

// The jobs on the settings page, as the worker would run them: queued, then a run in job_runs a moment later.
const TIME_ZONE = "Europe/Amsterdam";
const JOB_START_MS = 300;
/** Long enough for the settings page, which reads the jobs every second while one runs, to see it running. */
const JOB_RUN_MS = 2_500;
const waitingJobs = new Set<JobKey>();
/** When a failed run is tried again, by queue: what /__test/failed-full-sync left. */
const retries = new Map<string, Date>();
/**
 * The scan of every open item, as the worker's steps record it: one run that says how far it got,
 * an item a second, until Stop or the last item. The run's id, its timer, and how far it got.
 */
const SCAN_ALL_TOTAL = 21;
let scanningAll: { run: string; timer: ReturnType<typeof setInterval>; scanned: number } | undefined;
const endScanAll = async (summary: string) => {
  if (!scanningAll) return;
  clearInterval(scanningAll.timer);
  const { run } = scanningAll;
  scanningAll = undefined;
  await finishJobRun(db, run, { outcome: "succeeded", summary, now: new Date() });
};
const scanAll = async () => {
  const run = await startJobRun(db, JOB_QUEUES.scanAll, new Date());
  const progress = (scanned: number) => `${scanned} of ${SCAN_ALL_TOTAL} open items scanned.`;
  await noteJobRun(db, run, progress(0));
  scanningAll = {
    run,
    scanned: 0,
    timer: setInterval(() => {
      if (!scanningAll) return;
      scanningAll.scanned += 1;
      if (scanningAll.scanned >= SCAN_ALL_TOTAL) void endScanAll(`Scanned ${SCAN_ALL_TOTAL} open items. 13 open items have possible duplicates.`);
      else void noteJobRun(db, run, progress(scanningAll.scanned));
    }, 1_000),
  };
};
/** The embeddings model's name whose run of the embeddings job fails here, for the browser tests. */
const NOT_FOR_EMBEDDINGS = "listed-but-not-for-embeddings";
let schedulesTaken = 0;
/** While the settings are put back for a test: what follows that starts no job and counts no schedule. */
let preparing = false;
const jobs: JobControl = {
  runJob: async (key) => {
    if (preparing) return "queued";
    if (waitingJobs.has(key) || (key === "scanAll" && scanningAll)) return "already-queued";
    waitingJobs.add(key);
    if (key === "scanAll") {
      setTimeout(() => {
        waitingJobs.delete(key);
        void scanAll();
      }, JOB_START_MS);
      return "queued";
    }
    setTimeout(() => {
      waitingJobs.delete(key);
      void (async () => {
        const id = await startJobRun(db, JOB_QUEUES[key], new Date());
        setTimeout(() => {
          // A model its server lists but makes no embeddings with: the run fails as the worker's does, in its words.
          const embeddingsModel = store.state().values["ai.duplicates.embeddingsModel"];
          const end =
            key === "embeddings" && embeddingsModel === NOT_FOR_EMBEDDINGS
              ? { outcome: "failed" as const, problem: `The embeddings server at ${store.state().values["ai.duplicates.embeddingsAddress"] ?? "its address"} doesn't make embeddings with ${embeddingsModel}. llama.cpp makes them only with a model it starts with --embeddings: in Settings, under AI, pick one it starts that way, or start this one so.` }
              : { outcome: "succeeded" as const, summary: key === "poll" || key === "full" ? "Read 3, changed 0." : "Done." };
          void finishJobRun(db, id, { ...end, now: new Date() }).then(() => {
            if (key === "poll" || key === "full") events.publish({ type: "sync.finished", changed: false });
          });
        }, JOB_RUN_MS);
      })();
    }, JOB_START_MS);
    return "queued";
  },
  // The step it's on ends a moment later, as the worker's would.
  stopJob: async (key) => {
    if (waitingJobs.delete(key)) return "stopping";
    if (!scanningAll) return "not-running";
    const { scanned } = scanningAll;
    setTimeout(() => void endScanAll(`Stopped after ${scanned} of ${SCAN_ALL_TOTAL} open items. 13 open items have possible duplicates.`), 500);
    return "stopping";
  },
  schedule: async () => {
    if (!preparing) schedulesTaken += 1;
  },
  queued: async (queues) =>
    new Map(
      queues.map((queue) => {
        const retryAt = retries.get(queue);
        return [queue, { queued: [...waitingJobs].some((key) => JOB_QUEUES[key] === queue) ? 1 : 0, ...(retryAt ? { retryAt } : {}) }];
      }),
    ),
  // What pg-boss would work out from the crons: the next whole interval, or the next time of day in the zone.
  nextRuns: (schedules) => {
    const now = Date.now();
    const next = new Map<string, Date>();
    for (const { key, queue, cron } of jobCrons(schedules)) {
      if (!cron) continue;
      if (key === "poll") {
        const every = schedules.poll.everyMinutes * 60_000;
        next.set(queue, new Date(Math.floor(now / every) * every + every));
        continue;
      }
      const [hours = 0, minutes = 0] = (key === "full" ? schedules.full.at : schedules.notifyDaily.at).split(":").map(Number);
      const today = dayInTimeZone(new Date(now).toISOString(), TIME_ZONE) ?? new Date(now).toISOString().slice(0, 10);
      let at = Date.parse(midnightInTimeZone(today, TIME_ZONE)) + (hours * 60 + minutes) * 60_000;
      if (at <= now) at += 24 * 60 * 60_000;
      next.set(queue, new Date(at));
    }
    return next;
  },
};

// The agent's unseen-turn notice and Settings' test are queued and dropped: the desktop app's shell shows notifications, and there's none here (PLAN.md M27, step 8).
const notifications: NotificationQueue = { queueNotification: async () => "queued" };

const env: ApiEnv = { timeZone: TIME_ZONE };

// The MCP servers a test adds, each in a folder of its own beside this process's settings.jsonc (PLAN.md M32).
const mcpServers = createMcpServers({ db, keys: { settings: settingsKeys.settings }, values: () => store.state().values, store, folder: mcpServersFolderOf(folder) });
process.once("exit", () => rmSync(mcpServersFolderOf(folder), { recursive: true, force: true }));
// What follows a change of the settings, as in the desktop app: the faked jobs get the schedules and the reads.
const settings = await followSettings({ db, store, jobs, timeZone: TIME_ZONE, mcpServers: (how) => mcpServers.follow(how) });
await prepare(db);

// The applier reads this object on every change, so a reset can swap in fresh pretend tools.
const writers: Writers & ReturnType<typeof createFakeWriters> = createFakeWriters(db);
const applier = createApplier({ db, writers, log: () => {} });

// Terminals on the pretend cluster (PLAN.md M31): nothing is reached, and a start makes one in memory.
const clusters = clustersFor(true);
// sluis's MCP server in a terminal is the real agent the browser tests start, at E2E_AGENT_URL.
const agentUrl = process.env.E2E_AGENT_URL;
const mcp = agentUrl ? agentMcp({ url: () => agentUrl, headers: { [AGENT_TOKEN_HEADER]: AGENT_TOKEN } }) : undefined;
const chatContext = await followChatContext({ db, keys: settingsKeys, store });
const terminals = createTerminals({ db, clusters, values: () => store.state().values, valuesFor: chatContext.valuesFor, keys: settingsKeys, events, lookEveryMs: 150, ...(mcp ? { mcp } : {}), servers: mcpServers });
// A screen the agent asks to read waits for my click on the public port (PLAN.md M33): the two ports share the reads.
const terminalReads = createTerminalReads({ life: terminals, values: () => store.state().values, changed: () => events.publish({ type: "terminals.changed" }) });
/** Every terminal off the list and off the pretend cluster, whatever the settings say by now. */
async function removeTerminals(): Promise<void> {
  for (const terminal of await terminals.list()) await terminals.remove(terminal.id, { forget: true });
  const cluster = clusters.on([], { name: "sluis-pretend", server: "https://pretend.example.com:6443" });
  for (const name of await cluster.there()) await cluster.remove(name);
}

const app = new Hono();
app.post("/__test/reset", async (c) => {
  await removeTerminals();
  await prepare(db);
  scanStates.clear();
  waitingJobs.clear();
  retries.clear();
  if (scanningAll) clearInterval(scanningAll.timer);
  scanningAll = undefined;
  Object.assign(writers, createFakeWriters(db));
  return c.json({ ok: true });
});
app.post("/__test/change-outside", async (c) => {
  const { itemId, title, state } = (await c.req.json()) as { itemId: string; title?: string; state?: string };
  const tool = itemId.startsWith("jira:") ? writers.jira : writers.azureDevOps;
  const item = await tool.changeOutside(itemId, { ...(title !== undefined ? { title } : {}), ...(state !== undefined ? { state } : {}) });
  return item ? c.json({ revision: item.workItem.source.revision }) : c.json({ error: "No such item" }, 404);
});
app.post("/__test/synced-change", async (c) => {
  // A change someone made in the tool, stored as the sync that read it would: a new version, with the job and who.
  const body = (await c.req.json()) as { itemId: string; title?: string; state?: string; by?: string; job?: string; at?: string };
  const tool = body.itemId.startsWith("jira:") ? writers.jira : writers.azureDevOps;
  const item = await tool.changeOutside(body.itemId, { ...(body.title !== undefined ? { title: body.title } : {}), ...(body.state !== undefined ? { state: body.state } : {}) });
  if (!item) return c.json({ error: "No such item" }, 404);
  const at = body.at ?? new Date().toISOString();
  const changed = { ...item, workItem: { ...item.workItem, updatedAt: at }, ...(body.by ? { changedBy: { id: `${body.by.toLowerCase().replace(/\s+/g, ".")}@example.com`, name: body.by } } : {}) };
  await upsertSyncedItems(db, [changed], new Date(), versionJobSchema.parse(body.job ?? "poll"));
  events.publish({ type: "sync.finished", changed: true });
  return c.json({ revision: item.workItem.source.revision });
});
// A full sync that failed just now, and that pg-boss tries again in a few minutes.
app.post("/__test/failed-full-sync", async (c) => {
  const { problem } = (await c.req.json()) as { problem: string };
  const id = await startJobRun(db, JOB_QUEUES.full, new Date(Date.now() - 2_000));
  await finishJobRun(db, id, { outcome: "failed", problem, now: new Date() });
  retries.set(JOB_QUEUES.full, new Date(Date.now() + 5 * 60_000));
  return c.json({ ok: true });
});
app.get("/__test/schedules-taken", (c) => c.json({ count: schedulesTaken }));
app.post("/__test/settings-file", async (c) => {
  // settings.jsonc written as an editor outside the app would: the text as given, or these lines each where the file has it (a connection's
  // inside the list of connections), and the store reads it as it would any change of the file.
  const { text, lines = {} } = (await c.req.json()) as { text?: string; lines?: Record<string, unknown> };
  writeFileSync(store.file, text ?? `${JSON.stringify(settingsFileOf(lines), null, 2)}\n`);
  await store.reload();
  await settings.followed();
  return c.json({ ok: true });
});
app.get("/__test/settings-file", (c) => {
  let text = "";
  try {
    text = readFileSync(store.file, "utf8");
  } catch {
    // No file: nothing differs from the defaults.
  }
  // The text, and its lines as the store reads them, a connection's by its id though it's written in the list: the file has comments, so it isn't JSON to parse.
  return c.json({ text, lines: readSettingsText(text, undefined, SETTINGS_FILE_SHAPE).values });
});
app.post("/__test/memories-file", async (c) => {
  // memories.jsonc written as an editor outside the app would: the text as given, read as any change of the file.
  const { text } = (await c.req.json()) as { text: string };
  writeFileSync(memories.file, text);
  await memories.reload();
  return c.json({ ok: true });
});
app.get("/__test/memories-file", (c) => {
  let text: string | null = null;
  try {
    text = readFileSync(memories.file, "utf8");
  } catch {
    // No file: every memory is as sluis comes with it.
  }
  return c.json({ text });
});
app.post("/__test/skill-file", async (c) => {
  // A file of a skill put in its folder, as I'd copy one in: nothing tells the page.
  const { file, text } = (await c.req.json()) as { file: string; text: string };
  const at = path.join(skills.folder, file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
  return c.json({ ok: true });
});
app.get("/__test/skill-file", (c) => {
  let text: string | null = null;
  try {
    text = readFileSync(path.join(skills.folder, c.req.query("file") ?? ""), "utf8");
  } catch {
    // Not there.
  }
  return c.json({ text });
});
app.get("/__test/opened-files", (c) => c.json({ files: openedFiles }));
app.post("/__test/read-only", async (c) => {
  // A tool without a write token: the app can only draft its changes, as in production today.
  const { tool } = (await c.req.json()) as { tool: "jira" | "azure-devops" };
  Reflect.deleteProperty(writers, tool);
  return c.json({ ok: true });
});
app.post("/__test/verdict", async (c) => {
  // What the worker's judge would store for a pair, as a scan would have found it.
  const { pairId, verdict, confidence, reason } = (await c.req.json()) as { pairId: string; verdict: "duplicate" | "overlap" | "related" | "different"; confidence: number; reason: string };
  const [aId = pairId, bId = ""] = pairId.split(DUPLICATE_PAIR_SEPARATOR);
  await db
    .insert(duplicateCandidates)
    .values({ pairId, aId, bId, score: 0.8, verdict, confidence, reason })
    .onConflictDoUpdate({ target: duplicateCandidates.pairId, set: { verdict, confidence, reason } });
  return c.json({ ok: true });
});
app.post("/__test/local-link", async (c) => {
  // A link only this app keeps, such as "Same work" made between two items of one tool before it drafted the tool's own.
  const relation = relationSchema.parse(await c.req.json());
  return c.json(await addLocalLink(db, { ...relation, source: { system: "app", rawType: relation.type } }));
});
// The settings page saves for real, into this process's settings.jsonc and database. The pretend tools stay as they are.
app.route(
  "/",
  createPublicApp({
    db,
    env,
    events,
    sync,
    scans,
    jobs,
    notifications,
    applier,
    settings: { keys: settingsKeys, sampleData: true, store, followed: settings.followed, lookAtChat: chatContext.look, changed: settings.changed },
    // The file is real; the editor isn't: the path is noted for a test to read.
    memories: { memories, open: async (file) => void openedFiles.push(file) },
    skills: { skills, open: async (file) => void openedFiles.push(file) },
    terminals: { clusters, life: terminals, reads: terminalReads },
    mcpServers,
  }),
);

serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" }, () => {
  console.log(`e2e api on :${PORT}`);
});
// The agent's port, for the chat tests: reads and drafts only, as in the desktop app.
serve({ fetch: createInternalApp({ db, token: AGENT_TOKEN, keys: { settings: settingsKeys.settings! }, values: () => store.state().values, settingsState: () => settingsStateForAgent(store.state()), sampleData: true, memories, skills, notifications, scans, mcp: mcpServers, terminalReads, log: () => {} }).fetch, port: INTERNAL_PORT, hostname: "127.0.0.1" });
