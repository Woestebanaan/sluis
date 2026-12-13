/**
 * The terminals' routes (PLAN.md M31), on the public port only, which answers the app's own
 * window and nothing else. This folder is the one place in sluis that uses the cluster's client
 * (`packages/clusters`; CLAUDE.md, hard rule 9, held by .dependency-cruiser.cjs): the agent, its
 * tools, the background jobs and the agent's port never reach it.
 *
 * The settings page's part: GET /api/terminals/clusters lists the contexts of kubectl's files
 * and asks the enabled ones whether they answer; POST /api/terminals/clusters/look asks one I'm
 * about to enable, on my click on its switch; GET /api/terminals/namespace-file hands out the
 * file that makes a namespace ready. None of them changes a setting or a cluster, and no answer
 * holds a sign-in. While terminals are switched off, no cluster is asked anything.
 *
 * The terminals themselves (life.ts): GET /api/terminals lists them; POST /api/terminals starts
 * one, on my click in New terminal; POST /api/terminals/:id/stop ends its program; DELETE
 * /api/terminals/:id removes it (`?forget=true`: from the list alone); POST
 * /api/terminals/:id/seen says I looked; GET /api/terminals/:id/task is its task's file, and
 * GET /api/terminals/task?item= the one an item would give, to read before a start.
 *
 * A terminal on the page is two things, both through this port and its checks, and no socket
 * of its own: GET /api/terminals/:id/stream sends the screen as it is and then what the
 * container writes, as events; POST /api/terminals/:id/input takes what's typed, and POST
 * /api/terminals/:id/size the window's size. A window says with POST
 * /api/terminals/:id/looking whether I'm looking at it, so a terminal that rings behind
 * another window still wants me. What a terminal shows is passed on and kept nowhere: not in
 * the log, and not in an answer's error.
 */
import path from "node:path";
import { enabledContextSchema, NAMESPACE_FILE_NAME, terminalStartSchema, type ClusterLook, type ClustersView, type SettingsValues, type TerminalsView } from "@planner/core";
import { clustersOfKubectl, namespaceFile, pretendClusters, sameAddress, type Clusters } from "@planner/clusters";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { jsonBody } from "../input";
import { clustersView, lookAt } from "./clusters-view";
import { TerminalRefusal, TERMINALS_OFF, type Terminals } from "./life";

export interface TerminalRouteDeps {
  /** The settings in use. */
  values: () => SettingsValues;
  /** The app runs on sample data (CONNECTORS_MODE=fixtures): the clusters are pretend ones too, and no cluster is reached. */
  sampleData: boolean;
  /** The clusters, when they're neither kubectl's nor the pretend ones: a test's, or the ones the terminals' life was made with. */
  clusters?: Clusters;
  /** The terminals themselves. Without it there are only the settings page's routes. */
  life?: Terminals;
  /** How often an idle stream sends a comment, so a stream that's gone is noticed. */
  heartbeatMs?: number;
}

/** The clusters sluis uses: kubectl's own, or the pretend ones on sample data, where no cluster is reached. */
export const clustersFor = (sampleData: boolean): Clusters => (sampleData ? pretendClusters() : clustersOfKubectl());

const OFF = TERMINALS_OFF;
/** A terminal's id, as sluis makes them: nothing else is looked up. */
const ID = /^[a-z0-9]{6,24}$/;
/** The most that's typed in one go: a paste. More is sent in pieces by the page. */
const MOST_INPUT = 256 * 1024;
/** What a window may have waiting before sluis lets go of it: it reads again from the screen when it's back. */
const MOST_WAITING = 8 * 1024 * 1024;
/**
 * How often a terminal's stream says it's still there, as an event the page counts on: a stream
 * that goes silent for longer is one that broke without saying so (what's between the window and
 * sluis can keep its half open, as `pnpm dev`'s proxy does when sluis restarts), and the page
 * asks for it again. Sent to the page with the screen, so the two can't disagree.
 */
const HEARTBEAT_MS = 5_000;
const sizeSchema = z.strictObject({ columns: z.number().int().min(2).max(500), rows: z.number().int().min(1).max(300) });
/** A window's own name for itself: made up by the page, and only compared. */
const windowIdSchema = z.string().regex(/^[A-Za-z0-9-]{4,64}$/);
const lookingSchema = z.strictObject({ window: windowIdSchema, looking: z.boolean() });

export function registerTerminalRoutes(app: Hono, deps: TerminalRouteDeps): void {
  const clusters = deps.clusters ?? clustersFor(deps.sampleData);
  const separator = path.delimiter === ";" ? ";" : ":";

  app.get("/api/terminals/clusters", async (c) => {
    const values = deps.values();
    return c.json((await clustersView(clusters, { files: values["terminals.kubeconfig"], enabled: values["terminals.contexts"], separator, on: values["terminals.enabled"] })) satisfies ClustersView);
  });

  // My click on a context's switch: is its cluster there, and was its namespace made ready? The page enables it only then.
  app.post("/api/terminals/clusters/look", async (c) => {
    const values = deps.values();
    if (!values["terminals.enabled"]) return c.json({ error: OFF }, 409);
    const context = await jsonBody(c, enabledContextSchema, "context");
    if ("response" in context) return context.response;
    const files = values["terminals.kubeconfig"];
    const row = (await clusters.read(files)).contexts.find((one) => one.name === context.value.name);
    if (!row) return c.json({ error: `kubectl's file has no context ${context.value.name}. Look at the list again: the file may have changed.` }, 404);
    if (row.cant) return c.json({ error: `sluis can't use the context ${row.name}: ${row.cant}` }, 409);
    if (!sameAddress(row.server, context.value.server)) return c.json({ error: `kubectl's file now has another address for ${row.name} than the list showed. Look at the list again.` }, 409);
    return c.json((await lookAt(clusters, files, context.value)) satisfies ClusterLook);
  });

  app.get("/api/terminals/namespace-file", (c) =>
    c.body(namespaceFile(), 200, {
      "content-type": "application/yaml; charset=utf-8",
      "content-disposition": `attachment; filename="${NAMESPACE_FILE_NAME}"`,
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    }),
  );
  const { life } = deps;
  if (!life) return;

  /** Answers a refusal in its own words; anything else is the server's to log. */
  const refused = (c: Context, error: unknown): Response => {
    if (error instanceof TerminalRefusal) return c.json({ error: error.message }, error.status);
    throw error;
  };
  const idOf = (c: Context): string | undefined => {
    const id = c.req.param("id") ?? "";
    return ID.test(id) ? id : undefined;
  };
  const NO_SUCH = "There's no such terminal. It was removed, or the address is wrong.";

  app.get("/api/terminals", async (c) => c.json({ terminals: await life.list() } satisfies TerminalsView));

  // My click on Start in New terminal, with all of it chosen there (CLAUDE.md, hard rule 9).
  app.post("/api/terminals", async (c) => {
    const body = await jsonBody(c, terminalStartSchema, "start");
    if ("response" in body) return body.response;
    try {
      return c.json(await life.start(body.value), 201);
    } catch (error) {
      return refused(c, error);
    }
  });

  // What an item would give a terminal as its task, shown in New terminal before my Start. Read only.
  app.get("/api/terminals/task", async (c) => {
    const itemId = c.req.query("item") ?? "";
    const task = itemId.length > 0 && itemId.length <= 200 ? await life.taskOf(itemId) : null;
    return task ? c.json(task) : c.json({ error: `There's no synced item with the id ${itemId.slice(0, 200)}, so there's no task to show.` }, 404);
  });

  app.post("/api/terminals/:id/stop", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    try {
      return c.json(await life.stop(id));
    } catch (error) {
      return refused(c, error);
    }
  });

  app.delete("/api/terminals/:id", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    try {
      await life.remove(id, { forget: c.req.query("forget") === "true" });
      return c.json({ ok: true });
    } catch (error) {
      return refused(c, error);
    }
  });

  app.post("/api/terminals/:id/seen", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    try {
      await life.seen(id);
      return c.json({ ok: true });
    } catch (error) {
      return refused(c, error);
    }
  });

  app.get("/api/terminals/:id/task", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    try {
      const task = await life.task(id);
      return task ? c.json(task) : c.json({ error: "This terminal wasn't started on an item, so it has no task's file." }, 404);
    } catch (error) {
      return refused(c, error);
    }
  });

  // The screen as it is, and then what the container writes. Bytes travel as base64: an event is text.
  app.get("/api/terminals/:id/stream", (c) => {
    const id = idOf(c);
    const session = id ? life.session(id) : undefined;
    if (!session) return c.json({ error: "sluis has no hold on this terminal now: it hasn't come up yet, it's gone, or its cluster doesn't answer." }, 409);
    const windowId = windowIdSchema.safeParse(c.req.query("window"));
    const looking = c.req.query("looking") !== "false";
    const beatMs = deps.heartbeatMs ?? HEARTBEAT_MS;
    return streamSSE(c, async (stream) => {
      let waiting = 0;
      let done: () => void = () => undefined;
      const over = new Promise<void>((resolve) => {
        done = resolve;
      });
      const send = (event: string, data: string) => {
        waiting += data.length;
        // A window that doesn't keep up is let go of; it reads from the screen again when it's back.
        if (waiting > MOST_WAITING) return done();
        void stream.writeSSE({ event, data }).then(
          () => void (waiting -= data.length),
          () => done(),
        );
      };
      const unwatch = session.watch({
        ...(windowId.success ? { id: windowId.data } : {}),
        looking,
        screen: (drawn, size) => send("screen", JSON.stringify({ ...size, drawn: Buffer.from(drawn, "utf8").toString("base64"), beatMs })),
        data: (bytes) => send("data", bytes.toString("base64")),
        size: (size) => send("size", JSON.stringify(size)),
        over: () => {
          send("over", "{}");
          done();
        },
      });
      const heartbeat = setInterval(() => send("beat", "{}"), beatMs);
      stream.onAbort(done);
      await over;
      clearInterval(heartbeat);
      unwatch();
    });
  });

  // What's typed, as the bytes a terminal sends for it.
  app.post("/api/terminals/:id/input", async (c) => {
    const id = idOf(c);
    const session = id ? life.session(id) : undefined;
    if (!session) return c.json({ error: "This terminal takes no typing now: it hasn't come up yet, it's gone, or its cluster doesn't answer." }, 409);
    const typed = Buffer.from(await c.req.arrayBuffer());
    if (typed.length > MOST_INPUT) return c.json({ error: "That's more than a terminal takes at once. Paste it in parts." }, 413);
    try {
      if (typed.length > 0) await session.type(typed);
    } catch {
      return c.json({ error: "What you typed didn't reach the container: the connection to its cluster broke. sluis is taking hold of it again." }, 502);
    }
    return c.json({ ok: true });
  });

  // In front with the keyboard, or not: what tells a bell I saw from one I didn't.
  app.post("/api/terminals/:id/looking", async (c) => {
    const id = idOf(c);
    const body = await jsonBody(c, lookingSchema, "window");
    if ("response" in body) return body.response;
    const session = id ? life.session(id) : undefined;
    session?.looking(body.value.window, body.value.looking);
    if (id && body.value.looking) await life.seen(id).catch(() => undefined);
    return c.json({ ok: true });
  });

  app.post("/api/terminals/:id/size", async (c) => {
    const id = idOf(c);
    const session = id ? life.session(id) : undefined;
    if (!session) return c.json({ ok: true });
    const body = await jsonBody(c, sizeSchema, "size");
    if ("response" in body) return body.response;
    session.resize(body.value);
    return c.json({ ok: true });
  });
}
