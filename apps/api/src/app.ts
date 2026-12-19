/**
 * The public port's routes (PLAN.md section 9). The routes that change Jira or Azure
 * DevOps are in apply/, the only place allowed to import a writer; the rest read, or
 * queue a read (POST /api/sync, POST /api/items/:id/duplicates/scan).
 *
 * The drafts panel's routes, which change only this app's drafts, are in drafts-routes.ts, the
 * files I add before a draft sends them in attachment-routes.ts, the chat panel's stored
 * conversations in chat-routes.ts, and the settings page's background jobs (their schedules, Run now, and how each run went) in job-routes.ts,
 * settings.jsonc's lines in settings-routes.ts, its secrets by name in secrets-routes.ts, a notification to try in
 * notification-routes.ts, and its Reset, which only the desktop app hands in, in reset-routes.ts.
 */
import { aiSettingsOf, DEFAULT_SETTINGS, myIdsOf, tokenDatesOf, ACTIVITY_PAGE, boardPagesRequestSchema, boardRequestSchema, boardRevealRequestSchema, criticalPathRequestSchema, isTempId, listPagesRequestSchema, listRequestSchema, listRevealRequestSchema, querySchema, treeLevelRequestSchema, treeLevelsRequestSchema, treeLinksRequestSchema, treeRevealRequestSchema, treeSearchRequestSchema, viewSpecSchema, peopleWhoAreMe, SETTINGS_AI, aiOn, tokenExpiryOf, type Meta, type SettingEffect, type SettingsValues, type TagsInUse } from "@planner/core";
import {
  StaleRequestError,
  countView,
  decodeActivityCursor,
  readActivity,
  readBoard,
  readBoardPages,
  revealOnBoard,
  readList,
  readListPages,
  revealInList,
  readDraftItemDetail,
  readItemDetail,
  readItemScan,
  listSecrets,
  readMeta,
  readTags,
  readTreeLevel,
  readTreeLevels,
  readCriticalPath,
  readTreeLinks,
  resolveView,
  revealInTree,
  runQuery,
  safeErrorText,
  searchTreeItems,
  type Db,
} from "@planner/db";
import { memoriesInMemory } from "@planner/memories";
import { exceptionAttributes, log, traceRequests, type Meter, type Tracer } from "@planner/telemetry";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import type { Applier } from "./apply/applier";
import { registerApplyRoutes } from "./apply/routes";
import { registerAttachmentRoutes } from "./attachment-routes";
import { registerChatRoutes } from "./chat-routes";
import { registerMemoryRoutes, type MemoryRouteDeps } from "./memories-routes";
import { registerSkillRoutes, type SkillRouteDeps } from "./skills-routes";
import { registerDraftRoutes } from "./drafts-routes";
import type { ApiEnv } from "./env";
import type { EventHub } from "./events";
import { jsonBody, problemsOf } from "./input";
import { registerJobRoutes } from "./job-routes";
import { latestScan, SyncUnavailableError, type JobControl, type NotificationQueue, type ScanRequester, type SyncRequester } from "./jobs";
import { registerNotificationRoutes } from "./notification-routes";
import { requireSameOrigin } from "./origin";
import { registerResetRoutes, type ResetControl } from "./reset-routes";
import { registerMcpServerRoutes } from "./mcp-servers/routes";
import type { McpServers } from "./mcp-servers/servers";
import { registerSecretRoutes } from "./secrets-routes";
import { registerSettingsRoutes, type SettingsRouteDeps } from "./settings-routes";
import { registerTerminalRoutes, type TerminalRouteDeps } from "./terminals/routes";
import { registerVariablesRoutes, type VariablesRouteDeps } from "./variables-routes";

export interface AppDeps {
  db: Db;
  /** Traces and measures each request when OpenTelemetry is on. */
  tracer?: Tracer;
  meter?: Meter;
  env: ApiEnv;
  events: EventHub;
  sync: SyncRequester;
  /** Queues a scan of one item's duplicates. Without it, the route says the worker isn't there. */
  scans?: ScanRequester;
  /** The settings page's jobs: Run now, the schedules, and what waits. Without it, the page can't start one. */
  jobs?: JobControl;
  /** The worker's notify queue, for Settings, Notifications' test (M27, step 8). Without it there's no test. */
  notifications?: NotificationQueue;
  /** Applies drafts and direct edits. The only thing here that reaches a writer. */
  applier: Applier;
  /**
   * The settings page (PLAN.md milestone 28): settings.jsonc as its store has it, the keys secrets
   * are sealed with, and what follows a change (settings-follow.ts). Without it there are no
   * settings routes, no secret can be saved, and every setting is at its default.
   */
  settings?: Pick<SettingsRouteDeps, "keys" | "sampleData" | "followed" | "lookAtChat" | "open" | "send"> & { store: SettingsRouteDeps["store"] & VariablesRouteDeps["store"]; changed?: (what: readonly SettingEffect[]) => Promise<void> };
  /** The settings in use, when they aren't the store's: a test's. */
  values?: () => SettingsValues;
  /**
   * The memories (PLAN.md M30): memories.jsonc in the data folder as its store has it, and what
   * opens that file in an editor. Without it they're kept in memory, for a test, and are gone
   * with the process.
   */
  memories?: Pick<MemoryRouteDeps, "memories" | "open">;
  /** The skills (PLAN.md M29): skills/ in the data folder, and what opens it and a file of it. Without it there are no routes for them. */
  skills?: Pick<SkillRouteDeps, "skills" | "open">;
  /** Terminals (PLAN.md M31): the terminals themselves (terminals/life.ts), with the clusters they were made with. Without `life` there are only the settings page's routes for them. */
  terminals?: Pick<TerminalRouteDeps, "clusters" | "life" | "reads">;
  /** Settings › AI › MCP servers (PLAN.md M32): the servers I added (mcp-servers/servers.ts). Without it there are no routes for them. */
  mcpServers?: McpServers;
  /** Reset on the settings page: the desktop app's, which starts itself again to do it. Without it there's no reset route. */
  reset?: ResetControl;
  /** How often an idle event stream sends a comment, so proxies keep it open. */
  heartbeatMs?: number;
}

const activityParamsSchema = z.strictObject({
  /** The `next` of the page before. */
  before: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_PAGE.max).optional(),
  /** Only entries about items whose id starts with it or whose title has its words (the activity page's search). */
  search: z.string().max(200).optional(),
});

/** Why a duplicate scan is refused while duplicate detection is off. */
const DUPLICATES_OFF = `Duplicate detection is turned off. Turn it on in ${SETTINGS_AI}: it works best with a chat model and an embeddings model named there.`;

/** An idle event stream sends a comment this often, so a stream that's gone is noticed. */
const HEARTBEAT_MS = 30_000;

export function createPublicApp(deps: AppDeps): Hono {
  const app = new Hono();

  if (deps.tracer) app.use("*", traceRequests(deps.tracer, deps.meter));
  app.use("*", requireSameOrigin());

  /** The settings in use: settings.jsonc's values as its store has them now. */
  const values = deps.values ?? (() => deps.settings?.store.state().values ?? DEFAULT_SETTINGS);
  /** Whether duplicate detection is on in Settings. */
  const duplicatesOn = async () => values()["ai.duplicates.enabled"];

  app.get("/api/meta", async (c) => {
    const [stored, secrets] = await Promise.all([readMeta(deps.db), listSecrets(deps.db)]);
    const settings = values();
    const meta: Meta = {
      ...stored,
      tokenExpiry: tokenExpiryOf(tokenDatesOf(settings, secrets)),
      writable: deps.applier.writable(),
      duplicates: settings["ai.duplicates.enabled"],
      ai: aiOn(aiSettingsOf(settings)),
      me: peopleWhoAreMe(stored.people, myIdsOf(settings)),
    };
    return c.json(meta);
  });

  // The tags in use with their counts and colors, for the tag filter and the tag editor (PLAN.md M17).
  app.get("/api/tags", async (c) => c.json({ tags: await readTags(deps.db) } satisfies TagsInUse));

  /**
   * A POST that reads the database from a JSON body. A body that isn't valid, or that no longer
   * fits the view (a cursor from before it changed), is a 400 that says so.
   */
  const reads = <T extends z.ZodType>(path: string, schema: T, what: string, read: (value: z.output<T>) => Promise<unknown>) =>
    app.post(path, async (c) => {
      const body = await jsonBody(c, schema, what);
      if ("response" in body) return body.response;
      try {
        return c.json(await read(body.value));
      } catch (error) {
        if (error instanceof StaleRequestError) return c.json({ error: error.message }, 400);
        throw error;
      }
    });

  reads("/api/query", querySchema, "query", (query) => runQuery(deps.db, query));
  // How many items a view's filters find and how many there are in all: the browser's answer to
  // the agent's show_view (PLAN.md section 14), so the model can tell a view that came out wrong.
  reads("/api/count", querySchema, "query", (query) => countView(deps.db, query));
  reads("/api/views/resolve", viewSpecSchema, "view", (spec) => resolveView(deps.db, spec));

  // The board a cell at a time (PLAN.md milestone 11): the first look, then more cells and lanes.
  reads("/api/board", boardRequestSchema, "board", (request) => readBoard(deps.db, request));
  reads("/api/board/pages", boardPagesRequestSchema, "board pages", (request) => readBoardPages(deps.db, request));
  // Where the selected item's card is, for the board's "Go to the selected item".
  reads("/api/board/reveal", boardRevealRequestSchema, "board reveal", (request) => revealOnBoard(deps.db, request));

  // The list a page at a time (PLAN.md milestone 12): sorted and grouped in Postgres.
  reads("/api/list", listRequestSchema, "list", (request) => readList(deps.db, request));
  reads("/api/list/pages", listPagesRequestSchema, "list pages", (request) => readListPages(deps.db, request));
  // Where the selected item's row is, for the list's "Go to the selected item".
  reads("/api/list/reveal", listRevealRequestSchema, "list reveal", (request) => revealInList(deps.db, request));

  // The graph a level at a time (PLAN.md milestone 9): a page of one level, what to load to show
  // one item, and search, each with the view's filters and "Hide done".
  reads("/api/tree/level", treeLevelRequestSchema, "graph level", (request) => readTreeLevel(deps.db, request));
  reads("/api/tree/levels", treeLevelsRequestSchema, "graph levels", async (request) => ({ levels: await readTreeLevels(deps.db, request) }));
  reads("/api/tree/search", treeSearchRequestSchema, "search", (request) => searchTreeItems(deps.db, request));
  // The links between the cards on the canvas, for its dashed lines.
  reads("/api/tree/links", treeLinksRequestSchema, "list of cards", (request) => readTreeLinks(deps.db, request));
  // The Planning view (PLAN.md M20) reads its rows through the tree routes above, with `spans`. Its
  // critical path is over every planned item the filters match, so it's read here.
  reads("/api/plan/critical-path", criticalPathRequestSchema, "critical path", (request) => readCriticalPath(deps.db, request));

  app.post("/api/tree/reveal", async (c) => {
    const body = await jsonBody(c, treeRevealRequestSchema, "item to show");
    if ("response" in body) return body.response;
    const reveal = await revealInTree(deps.db, body.value);
    if (!reveal) return c.json({ error: `There's no synced item ${body.value.id} in the graph. It may be gone from its tool; check the id, or run a sync if it's new.` }, 404);
    return c.json(reveal);
  });

  // A draft item's tempId (new:1) gets the item its batch's drafts make, or once applied, the item it became.
  app.get("/api/items/:id", async (c) => {
    const id = c.req.param("id");
    if (isTempId(id)) {
      const detail = await readDraftItemDetail(deps.db, id);
      if (!detail) return c.json({ error: `No draft waits to create ${id}. It was discarded or rewound, or the id is wrong. The drafts' history says what became of it.` }, 404);
      return c.json(detail);
    }
    const detail = await readItemDetail(deps.db, id);
    if (!detail) return c.json({ error: `There's no synced item with the id ${id}. Check the id, or run a sync if it's new.` }, 404);
    return c.json(detail);
  });

  app.get("/api/activity", async (c) => {
    const params = activityParamsSchema.safeParse(c.req.query());
    if (!params.success) return c.json({ error: `That activity request isn't valid. ${problemsOf(params.error)}` }, 400);
    const { before: cursor, limit, search } = params.data;
    const before = cursor === undefined ? undefined : decodeActivityCursor(cursor);
    if (before === null) return c.json({ error: "That link to older activity doesn't work. Open the activity page again to start from the newest." }, 400);
    return c.json(await readActivity(deps.db, { ...(before ? { before } : {}), ...(limit ? { limit } : {}), ...(search?.trim() ? { search } : {}) }));
  });

  app.post("/api/sync", async (c) => {
    try {
      return c.json({ status: await deps.sync.requestSync() }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });

  // A scan of one item I suspect has a duplicate: the worker compares it with every open item and
  // the judge looks at the closest. It changes only this app's suggestions, never a tool.
  app.post("/api/items/:id/duplicates/scan", async (c) => {
    const id = c.req.param("id");
    if (!(await duplicatesOn())) return c.json({ error: DUPLICATES_OFF }, 409);
    if (isTempId(id)) return c.json({ error: "A draft item isn't in the tool yet, so there's nothing to compare it with. Save it first." }, 400);
    if (!deps.scans) return c.json({ error: "Scans need the worker's job queue, which this api isn't connected to." }, 503);
    try {
      return c.json({ status: await deps.scans.requestScan(id) }, 202);
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });

  // Its last scan, whichever it was: its own, or the scan of every open item's (latestScan).
  app.get("/api/items/:id/duplicates/scan", async (c) => {
    if (!(await duplicatesOn())) return c.json({ state: "none" });
    const id = c.req.param("id");
    const recorded = await readItemScan(deps.db, id);
    if (!deps.scans) return c.json(latestScan({ state: "none" }, recorded));
    try {
      return c.json(latestScan(await deps.scans.scanStatus(id), recorded));
    } catch (error) {
      if (error instanceof SyncUnavailableError) return c.json({ error: error.message }, 503);
      throw error;
    }
  });

  registerJobRoutes(app, { db: deps.db, jobs: deps.jobs, timeZone: deps.env.timeZone ?? "UTC", values });
  if (deps.settings) {
    const { keys, sampleData, store, followed, open, send } = deps.settings;
    registerSettingsRoutes(app, { db: deps.db, keys, sampleData, store, ...(followed ? { followed } : {}), ...(open ? { open } : {}), ...(send ? { send } : {}) });
    registerVariablesRoutes(app, { db: deps.db, keys, store, open, followed, lookAtChat: deps.settings.lookAtChat });
  }
  registerSecretRoutes(app, { db: deps.db, keys: deps.settings?.keys ?? {}, values, ...(deps.settings?.changed ? { changed: deps.settings.changed } : {}) });
  registerNotificationRoutes(app, { notifications: deps.notifications });
  registerResetRoutes(app, deps.reset);
  registerApplyRoutes(app, deps.applier);
  registerDraftRoutes(app, { db: deps.db });
  registerAttachmentRoutes(app, { db: deps.db });
  registerChatRoutes(app, { db: deps.db });
  registerMemoryRoutes(app, { db: deps.db, values, ...(deps.memories ?? { memories: memoriesInMemory() }) });
  if (deps.skills) registerSkillRoutes(app, { db: deps.db, values, ...deps.skills });
  registerTerminalRoutes(app, { values, sampleData: deps.settings?.sampleData ?? false, ...deps.terminals });
  if (deps.mcpServers) registerMcpServerRoutes(app, deps.mcpServers);

  app.get("/api/events", (c) =>
    streamSSE(c, async (stream) => {
      const unsubscribe = deps.events.subscribe((event) => {
        void stream.writeSSE({ event: "planner", data: JSON.stringify(event) });
      });
      await stream.writeSSE({ event: "ready", data: "{}" });
      const heartbeat = setInterval(() => void stream.write(": still here\n\n"), deps.heartbeatMs ?? HEARTBEAT_MS);
      await new Promise<void>((resolve) => stream.onAbort(resolve));
      clearInterval(heartbeat);
      unsubscribe();
    }),
  );

  app.notFound((c) => c.json({ error: `Nothing here: ${c.req.method} ${c.req.path}.` }, 404));

  app.onError((error, c) => {
    const message = safeErrorText(error);
    log.error(`${c.req.method} ${c.req.path} failed: ${message}`, exceptionAttributes(error, message));
    return c.json({ error: "Something went wrong on the server. Check the api's logs." }, 500);
  });

  return app;
}
