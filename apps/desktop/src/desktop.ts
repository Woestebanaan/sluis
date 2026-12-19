/**
 * The whole backend in one process (PLAN.md milestone 25, the desktop app): the api's public
 * routes, the agent's internal port, the worker's jobs and the web build, on a database in a
 * folder, with no server of any kind around it. Everything listens on 127.0.0.1, and
 * the app answers only what carries the key made at this start (key.ts).
 *
 * The parts are put together here: createPublicApp and createInternalApp
 * (apps/api), startWorker (apps/worker), pg-boss on the same PGlite as everything else. The
 * agent is a second process (agent-process.ts).
 *
 * It applies changes (milestone 26; CLAUDE.md, hard rules 1 and 2): the writers come from the
 * api's apply path and follow the settings page, and only the public port, behind this run's
 * key, has the applier. The write tokens' key goes to that port alone: the jobs and the
 * agent's port get the other one, so nothing in the background can open a write token. This is
 * the only file of apps/desktop that may import the apply path (.dependency-cruiser.cjs,
 * "desktop-apply-only-where-the-app-is-built"). On sample data (CONNECTORS_MODE=fixtures)
 * changes go to pretend tools in memory, as in local development.
 *
 * The settings are lines of settings.jsonc in the folder (milestone 28): the store that reads,
 * watches and writes it is opened here (packages/settings), and what follows a change of it is
 * put together here too (the api's settings-follow.ts). The public port alone gets the store to
 * change; the jobs and the agent's port get its values to read.
 *
 * Settings' Reset (milestone 26, "Reset") starts it again: the run that answers stops, its jobs
 * finished, and the next one clears what was picked before anything opens, then starts on the
 * same address with the same key, so the window carries on. Nothing in a reset reaches a tool.
 *
 * GET /api/version is the desktop app's own: the version that runs and the one that opened the
 * folder before this start, for the page's What's new (M27, step 9d). So is GET
 * /api/notifications, where the shell waits for the notifications the jobs found, to show them as
 * the system's own (notifications.ts; M27, step 8).
 *
 * A run stops in this order: no new change is taken and the changes under way finish (an apply
 * among them, writes.ts; M27, step 9c), the agent stops, the ports close, the jobs finish, and
 * the database closes. The same for quitting, a restart for an update, and a reset.
 */
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { AGENT_TOKEN_HEADER, PLANNER_EVENTS_CHANNEL, plannerEventSchema, SKILLS_FOLDER, type AppVersion, type ResetRequest } from "@planner/core";
import { confirmedSettings, resetData, safeErrorText, type Db } from "@planner/db";
import { openMemoriesStore } from "@planner/memories";
import { openSkillsStore } from "@planner/skills";
import { openSettingsStore, putSettingsFileAside } from "@planner/settings";
import { log, type Meter, type Tracer } from "@planner/telemetry";
import { Hono } from "hono";
import { fromPglite, PgBoss } from "pg-boss";
import { createPublicApp } from "../../api/src/app";
import { createApplier } from "../../api/src/apply/applier";
import { writersFromSettings } from "../../api/src/apply/writers";
import type { ApiEnv } from "../../api/src/env";
import { createEventHub } from "../../api/src/events";
import { settingsStateForAgent } from "../../api/src/agent-settings";
import { createInternalApp } from "../../api/src/internal";
import { jobsOn } from "../../api/src/jobs";
import { requireSameOrigin } from "../../api/src/origin";
import { followChatContext } from "../../api/src/chat-context";
import { followSettings } from "../../api/src/settings-follow";
import { createTerminals } from "../../api/src/terminals/life";
import { createTerminalReads } from "../../api/src/terminals/reads";
import { createMcpServers, mcpServersFolderOf } from "../../api/src/mcp-servers/servers";
import { agentMcp } from "../../api/src/terminals/mcp";
import { clustersFor } from "../../api/src/terminals/routes";
import { startWorker } from "../../worker/src/worker";
import { startAgent, type AgentProcess } from "./agent-process";
import { openFolderDatabase } from "./database";
import type { DesktopEnv } from "./env";
import { copiesBeside, emptyFolder, folderKeys, forgetKeys, lockFolder } from "./folder";
import { addressWithKey, makeKey, requireKey } from "./key";
import { moveMemoriesToFile } from "./memories-move";
import { createOutbox, notificationRoutes, type Outbox } from "./notifications";
import { openInSystem } from "./open-file";
import { PACKAGED, resources } from "./resources";
import { agentRoutes, requireOwnHost, webRoutes } from "./web";
import { trackWrites } from "./writes";

const HOST = "127.0.0.1";
/** Long enough for the jobs a sync starts (cards, drafts, tags) to have written what they write. */
const TIDY_AFTER_SYNC_MS = 5_000;
const TIDY_AFTER_START_MS = 15_000;
/** Long enough for the answer to a reset to reach the page: stopping closes every connection. */
const RESET_AFTER_MS = 250;
/**
 * How long a stop waits for the changes under way: an apply of many drafts talks to a tool for
 * each. The shell waits for all of a stop, this and the jobs' 30 s (apps/worker's stop) included
 * (STOP_TIMEOUT in apps/desktop/shell/src-tauri/src/main.rs).
 */
const CHANGES_DEADLINE_MS = 30_000;

export interface DesktopOptions extends DesktopEnv {
  // DesktopEnv's `key` is the one whoever starts sluis made (SLUIS_KEY). Without it, one is made here.
  /** How the readers run: CONNECTORS_MODE and SYNC_DONE_DAYS. Nothing else of the environment is used. */
  env: Record<string, string | undefined>;
  telemetry: { tracer: Tracer; meter: Meter };
  /** A reset that couldn't start sluis again: nothing answers any more. Without it, that's only logged. */
  onFailure?: (error: unknown) => void;
  /** How long the shell's question for notifications waits for one. The tests make it short. */
  notificationWaitMs?: number;
}

export interface RunningDesktop {
  /** Where the app is. It answers only what carries `key`. A reset keeps it. */
  readonly url: string;
  /** This process's key: the one that was given, or the one made at the start. A reset keeps it. */
  readonly key: string;
  /** The address that opens the app: `url` with the key, which the first answer trades for a cookie. */
  readonly openUrl: string;
  /** The agent's way in, the run's own: on another port after a reset when INTERNAL_PORT is 0. */
  readonly internalUrl: string;
  /** The database of the run that answers now. A reset closes it and opens it again. */
  readonly db: Db;
  /** Which run answers (GET /api/reset): a reset ends one and starts the next. */
  readonly run: string;
  /** Stops the agent, lets running jobs finish, closes the database and gives the folder back. Waits for a reset under way. */
  stop(): Promise<void>;
}

/** One run: from taking the folder to giving it back. */
interface Run {
  id: string;
  url: string;
  port: number;
  internalUrl: string;
  db: Db;
  /** The version that opened the folder before this process started it, for What's new. */
  lastOpenedBy: string | undefined;
  stop(): Promise<void>;
}

/** How a run starts: on this address with this key, after a reset the run before was asked for. */
interface RunStart {
  key: string;
  port: number;
  reset?: ResetRequest;
  /**
   * After a reset, the version the first run found had opened the folder before: by now the
   * folder says this one did, and What's new still goes by what came before this process.
   */
  lastOpenedBy?: string | undefined;
  /** What the page's Reset calls: ends this run and starts the next. False while one is under way. */
  onReset(request: ResetRequest): boolean;
  /** The notifications that wait for the shell, the process's: a reset keeps them and their numbers. */
  outbox: Outbox;
}

/** Listens on 127.0.0.1, or says plainly that the port is taken. Port 0 takes any free one. */
function listen(app: Hono, port: number, variable: string): Promise<{ server: ServerType; port: number }> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, port, hostname: HOST }, () => resolve({ server, port: (server.address() as AddressInfo).port }));
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "EADDRINUSE" ? new Error(`Port ${port} is already in use. Stop whatever is using it, or set ${variable} to another port.`, { cause: error }) : error);
    });
  });
}

const closeServer = (server: ServerType) =>
  new Promise<void>((resolve) => {
    // Event streams never end by themselves.
    if ("closeAllConnections" in server) server.closeAllConnections();
    server.close(() => resolve());
  });

export async function startDesktop(options: DesktopOptions): Promise<RunningDesktop> {
  const key = options.key ?? makeKey();
  let stopped = false;
  let resetting: Promise<void> | undefined;
  // Set before anything can ask for a reset: the first run's routes answer only once it's started.
  let run: Run | undefined;
  const outbox = createOutbox();

  const reset = (request: ResetRequest): boolean => {
    const before = run;
    if (!before || resetting || stopped) return false;
    resetting = (async () => {
      await new Promise((resolve) => setTimeout(resolve, RESET_AFTER_MS));
      log.info("Stopping for the reset: finishing running jobs, then closing the database.");
      await before.stop();
      if (stopped) return;
      run = await startRun(options, { key, port: before.port, reset: request, lastOpenedBy: before.lastOpenedBy, onReset: reset, outbox });
      log.info(`sluis started again after the reset, at ${run.url}.`);
    })()
      .catch((error: unknown) => {
        log.error(`The reset stopped sluis, and it couldn't start again: ${safeErrorText(error)} Start sluis again, then look whether what was picked is gone, and reset again if it isn't.`);
        options.onFailure?.(error);
      })
      .finally(() => {
        resetting = undefined;
      });
    return true;
  };

  const first = await startRun(options, { key, port: options.port, onReset: reset, outbox });
  run = first;
  const current = () => run ?? first;
  return {
    get url() {
      return current().url;
    },
    key,
    get openUrl() {
      return addressWithKey(current().url, key);
    },
    get internalUrl() {
      return current().internalUrl;
    },
    get db() {
      return current().db;
    },
    get run() {
      return current().id;
    },
    stop: async () => {
      stopped = true;
      await resetting;
      await current().stop();
    },
  };
}

/** Everything of one run, on the folder's database. A reset the run before was asked for is done first, while nothing else has the folder. */
async function startRun(options: DesktopOptions, start: RunStart): Promise<Run> {
  const { tracer, meter } = options.telemetry;
  // What was opened, to close again in reverse: at the end, or when starting fails halfway.
  const opened: (() => Promise<void> | void)[] = [];
  const closeAll = async () => {
    for (const close of opened.reverse()) {
      await Promise.resolve()
        .then(close)
        .catch((error: unknown) => log.warn(`While stopping: ${safeErrorText(error)}`));
    }
    opened.length = 0;
  };

  try {
    opened.push(lockFolder(options.folder));
    if (start.reset?.kind === "factory") {
      emptyFolder(options.folder);
      log.info(`Factory reset: ${options.folder} is as on the first start.`);
    }
    // A copy beside the folder first when this version is about to change the database, and no
    // database a newer sluis changed (M27, step 9a).
    const { database, lastOpenedBy: found } = await openFolderDatabase(options.folder, resources, {
      // The memories a database from 0.64 or before held go to memories.jsonc, before the migration that takes their table away.
      beforeMigrating: (old) => moveMemoriesToFile(old, options.folder),
    });
    opened.push(() => database.close());
    const lastOpenedBy = start.reset ? start.lastOpenedBy : found;
    if (!start.reset && found && found !== resources.version) log.info(`This is sluis ${resources.version}. The data folder was last opened by sluis ${found}.`);
    const { db, client } = database;
    // Which restricted lines of settings.jsonc I said yes to is the database's to keep.
    const confirmed = confirmedSettings(db);
    const warn = (message: string): void => log.warn(message);
    if (start.reset?.kind === "parts") {
      const { parts } = start.reset;
      // The database's parts, every secret with Secrets, and with settings.jsonc my yes to its lines:
      // should the file not go aside below, its restricted lines wait to be asked about.
      await resetData(db, parts, new Date());
      // Once the secrets they sealed are gone: folderKeys, below, makes new ones.
      if (parts.includes("secrets")) forgetKeys(options.folder);
      // I asked for this in the app's own window: the file goes aside, and every setting is at its default.
      if (parts.includes("settings")) {
        await putSettingsFileAside(options.folder).catch((error: unknown) => {
          log.warn(
            `The reset couldn't put settings.jsonc aside, so its lines stay. The ones that decide where a token is sent, what a change of yours writes, what the agent may do without asking, or what a terminal runs and reaches aren't used until you say so in Settings. ${safeErrorText(error)} Take the file away yourself: it's in ${options.folder}.`,
          );
        });
      }
      log.info(`Reset: ${parts.join(", ")}.`);
    }
    // settings.jsonc, followed from here on, and variables.jsonc beside it (M38).
    const store = await openSettingsStore({ folder: options.folder, confirmed, warn });
    opened.push(() => store.close());
    if (start.reset?.kind === "parts" && start.reset.parts.includes("variables")) {
      // I asked for this in the app's own window: my own variables go, and sluis's stay.
      await store.variables.clear().catch((error: unknown) => {
        log.warn(`The reset couldn't take variables.jsonc away, so the variables in it stay: ${safeErrorText(error)} Take the file away yourself: it's at ${store.variables.file}.`);
      });
    }
    // memories.jsonc, followed from here on: what the agent knows and the fields' memories (M30).
    const memories = await openMemoriesStore({ folder: options.folder, warn });
    opened.push(() => memories.close());
    if (start.reset?.kind === "parts" && start.reset.parts.includes("memories")) {
      // I asked for this in the app's own window: the file goes, and every memory is as sluis comes with it.
      await memories.clear().catch((error: unknown) => {
        log.warn(`The reset couldn't take memories.jsonc away, so the memories in it stay: ${safeErrorText(error)} Take the file away yourself: it's at ${memories.file}.`);
      });
    }
    // The skills: skills/ in the folder, read again at every ask (M29).
    const skills = openSkillsStore(path.join(options.folder, SKILLS_FOLDER));
    if (start.reset?.kind === "parts" && start.reset.parts.includes("skills")) {
      await skills.clear().catch((error: unknown) => {
        log.warn(`The reset couldn't take the skills folder away, so the skills in it stay: ${safeErrorText(error)} Take it away yourself: it's at ${skills.folder}.`);
      });
    }
    // Two keys. The public port's settings and apply routes get both. The jobs and the agent's
    // port get the first alone, so no job and no agent can open a write token.
    const keys = folderKeys(options.folder);
    const readKeys = { settings: keys.settings };

    const sampleData = options.env.CONNECTORS_MODE === "fixtures";
    if (sampleData && PACKAGED) throw new Error("CONNECTORS_MODE=fixtures only works from the repository: a built sluis doesn't carry the sample data. Leave it out.");
    const workerEnv = {
      CONNECTORS_MODE: options.env.CONNECTORS_MODE,
      SYNC_DONE_DAYS: options.env.SYNC_DONE_DAYS,
    };
    const values = () => store.state().values;

    // The job queue on the same database: pg-boss neither opens nor closes it.
    const boss = new PgBoss({ db: fromPglite(client), backend: "pglite", schema: "pgboss" });
    // The api's side of the queue is the worker's queue, which the worker starts and stops.
    const jobs = jobsOn(boss, { start: async () => {}, stop: async () => {} });

    // The applier keeps these writers, and the tools in them change with the settings: when I
    // change a connection or the mapping, in the window or in the file, when a secret one of them
    // names is saved, and when a job finds a tool's fields at its first look.
    const following = writersFromSettings({ db, keys, values, env: { CONNECTORS_MODE: options.env.CONNECTORS_MODE } });
    // What follows a change of the settings, from this moment: what was found in the tools before
    // this start is under the file's lines before anything reads a setting.
    // The MCP servers I added (PLAN.md M32): each started by its command in a folder of its own,
    // beside the data folder and never in it, or reached at its address, with only secrets saved
    // for reading. The public port alone adds one or switches a tool on (CLAUDE.md, hard rule 3).
    const mcpServers = createMcpServers({ db, keys: readKeys, values, store, folder: mcpServersFolderOf(options.folder), version: resources.version });
    opened.push(() => mcpServers.close());
    const settings = await followSettings({ db, store, writers: following.follow, jobs, timeZone: options.timeZone, mcpServers: (how) => mcpServers.follow(how) });
    opened.push(() => settings.stop());

    // The jobs read the settings and say when they found something in a tool. They change no setting.
    const worker = await startWorker({
      db,
      boss,
      keys: readKeys,
      settings: { values, revision: () => store.state().revision, refound: settings.refound },
      env: workerEnv,
      timeZone: options.timeZone,
      telemetry: options.telemetry,
      notifications: start.outbox,
    });
    opened.push(() => worker.stop());

    const events = createEventHub();
    await database.listen(PLANNER_EVENTS_CHANNEL, (payload) => {
      let json: unknown;
      try {
        json = JSON.parse(payload);
      } catch {
        json = undefined;
      }
      const event = plannerEventSchema.safeParse(json);
      if (event.success) events.publish(event.data);
    });

    // Autovacuum's work, which PGlite leaves undone: a little after each sync that changed
    // something, and once now for whatever an earlier run left. Never two at a time.
    let tidying: ReturnType<typeof setTimeout> | undefined;
    const tidySoon = (delayMs: number) => {
      clearTimeout(tidying);
      tidying = setTimeout(() => {
        database.tidy().then(
          (ms) => log.info(`Tidied the database in ${ms} ms.`, { "sluis.tidy.ms": ms }),
          (error: unknown) => log.warn(`Couldn't tidy the database: ${safeErrorText(error)}`),
        );
      }, delayMs);
      tidying.unref();
    };
    opened.push(() => clearTimeout(tidying));
    events.subscribe((event) => {
      if (event.type === "sync.finished" && event.changed) tidySoon(TIDY_AFTER_SYNC_MS);
    });
    tidySoon(TIDY_AFTER_START_MS);

    await following.follow();
    const applier = createApplier({ db, writers: following.writers, tracer });

    const apiEnv: ApiEnv = { timeZone: options.timeZone };
    const agentToken = randomBytes(32).toString("hex");
    const { key } = start;
    const runId = randomBytes(8).toString("hex");
    let port = start.port;
    let agent: AgentProcess | undefined;

    // The changes under way on both ports, so a stop lets them finish (writes.ts).
    const writes = trackWrites();
    // The terminals I started (PLAN.md M31): on the public port alone, behind this run's key. It
    // has the key that opens a secret saved for changing, since adding one to a terminal is my
    // own act there (CLAUDE.md, hard rules 1 and 9); the jobs and the agent's port get neither.
    const clusters = clustersFor(sampleData);
    // Never into a container: this folder, and the copies of it kept beside it (CLAUDE.md, rules 8 and 9).
    const guarded = () => [{ path: options.folder, what: "sluis's data folder" }, ...copiesBeside(options.folder).map((copy) => ({ path: copy, what: "a copy sluis keeps of its data folder" }))];
    // sluis's MCP server in a terminal is the agent's endpoint, with the agent's token, which reads and drafts (CLAUDE.md, rule 3).
    const mcp = options.agent ? agentMcp({ url: () => agent?.url, headers: { [AGENT_TOKEN_HEADER]: agentToken } }) : undefined;
    // How much the chat model's context holds, for a kind that names it: its server is asked before a start (M38).
    const chatContext = await followChatContext({ db, keys: readKeys, store });
    opened.push(() => chatContext.stop());
    const terminals = createTerminals({ db, clusters, values, valuesFor: chatContext.valuesFor, keys, events, underWay: writes.track, guarded, notifications: jobs, ...(mcp ? { mcp } : {}), servers: mcpServers });
    // Lets go of their streams; stops none of them. After the changes under way are done.
    opened.push(() => terminals.close());
    // A screen the agent asks to read waits for my Allow this once in this window (PLAN.md M33; CLAUDE.md, rules 7 and 8):
    // the agent's port gets the asking and the waiting as functions, the public port the answering.
    const terminalReads = createTerminalReads({ life: terminals, values, changed: () => events.publish({ type: "terminals.changed" }) });
    opened.push(() => terminalReads.close());
    const app = new Hono();
    app.use("*", requireOwnHost(() => port, options.hosts));
    // Before anything else answers: any program on this machine can call the port, and only this app's window has the key.
    app.use("*", requireKey(key));
    // The cookie that carries the key goes along from this app's own page only, and so does this check.
    app.use("*", requireSameOrigin());
    app.use("*", writes.middleware);
    agentRoutes(app, options.agent ? { url: () => agent?.url, headers: { [AGENT_TOKEN_HEADER]: agentToken } } : undefined);
    app.route(
      "/",
      createPublicApp({
        db,
        env: apiEnv,
        events,
        sync: jobs,
        scans: jobs,
        jobs,
        notifications: jobs,
        applier,
        settings: {
          keys,
          sampleData,
          // The only place the store is handed to change: the app's own window, behind this run's key.
          store,
          // An answer waits for the writers, so a change I make right after goes where the settings say.
          followed: settings.followed,
          lookAtChat: chatContext.look,
          changed: settings.changed,
          open: openInSystem,
        },
        memories: { memories, open: openInSystem },
        skills: { skills, open: openInSystem },
        reset: { run: runId, request: start.onReset },
        terminals: { clusters, life: terminals, reads: terminalReads },
        mcpServers,
        tracer,
        meter,
      }),
    );
    // The desktop app's alone: for What's new (M27, step 9d).
    app.get("/api/version", (c) => c.json({ version: resources.version, ...(lastOpenedBy ? { lastOpenedBy } : {}) } satisfies AppVersion));
    // The desktop app's alone too: what its shell shows (M27, step 8).
    notificationRoutes(app, start.outbox, options.notificationWaitMs);
    app.all("/api/*", (c) => c.json({ error: "There's no such route in the api." }, 404));
    webRoutes(app, options.webRoot);

    // Mounted whole, so its own answers for a wrong path and an error stay as they are. The
    // request goes on as it came: Hono's copy of it fails on @hono/node-server's (TypeError:
    // Illegal invocation), and at "/" there's nothing to take off its path.
    const internalApp = new Hono();
    internalApp.use("*", writes.middleware);
    internalApp.mount("/", createInternalApp({ db, token: agentToken, keys: readKeys, values, settingsState: () => settingsStateForAgent(store.state()), sampleData, memories, skills, notifications: jobs, scans: jobs, mcp: mcpServers, terminalReads, tracer, meter }).fetch, { replaceRequest: false });
    const internal = await listen(internalApp, options.internalPort, "INTERNAL_PORT");
    opened.push(() => closeServer(internal.server));
    const internalUrl = `http://${HOST}:${internal.port}`;

    const site = await listen(app, start.port, "PORT");
    opened.push(() => closeServer(site.server));
    port = site.port;
    const url = `http://${HOST}:${port}`;
    // What became of the terminals while sluis wasn't running: a look at their clusters, which starts and stops nothing.
    void terminals.resume().catch((error: unknown) => log.warn(`The terminals' clusters couldn't be looked at: ${safeErrorText(error)}`));

    if (options.agent) {
      agent = startAgent({
        ...options.agent,
        internalUrl,
        token: agentToken,
        appUrl: url,
        env: options.env,
        onExit: (code) => log.error(`The agent's process ended${code === null ? "" : ` with code ${code}`}, so the chat doesn't answer. Its last lines above say why; start sluis again to bring it back.`),
      });
      const running = agent;
      opened.push(() => running.stop());
    }
    // Last in, so first when stopping: no new change is taken, and those under way finish.
    opened.push(async () => {
      const cut = await writes.finish(CHANGES_DEADLINE_MS);
      if (cut > 0) {
        log.warn(
          `${cut === 1 ? "A change was" : `${cut} changes were`} still under way after ${CHANGES_DEADLINE_MS / 1000} s, and sluis stopped anyway. ` +
            "Its draft may still say it's waiting while the tool has it: look in the tool before you apply it again.",
        );
      }
    });

    return { id: runId, url, port, internalUrl, db, lastOpenedBy, stop: closeAll };
  } catch (error) {
    await closeAll();
    throw error;
  }
}
