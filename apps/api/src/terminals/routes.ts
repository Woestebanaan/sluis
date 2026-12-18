/**
 * The terminals' routes (PLAN.md M31), on the public port only, which answers the app's own
 * window and nothing else. This folder is the one place in sluis that uses the cluster's client
 * (`packages/clusters`; CLAUDE.md, hard rule 9, held by .dependency-cruiser.cjs): the agent, its
 * tools, the background jobs and the agent's port never reach it.
 *
 * The settings page's part: GET /api/terminals/clusters lists the contexts of kubectl's files
 * and asks the enabled ones whether they answer; POST /api/terminals/clusters/look asks one I'm
 * about to enable, on my click on its switch. The list carries the YAML that makes a namespace
 * ready, which the page writes into the kubectl to copy. Neither changes a setting or a cluster,
 * and no answer holds a sign-in. POST /api/terminals/clusters/network tests whether an enabled
 * one holds a terminal to its network, on my click: a small container there, removed again,
 * and what it found is kept for the list to carry. POST /api/terminals/kinds/test tests a kind on
 * an enabled one, on my click under the kind (PLAN.md M33): a small container with the kind's
 * network tries each address the kind needs, with no secret in it, and GET
 * /api/terminals/kinds/tests is each kind's last test on each cluster. While terminals are switched off, no cluster is asked anything but to remove
 * a terminal, on my click in Settings, where the section offers it for those still there.
 *
 * The terminals themselves (life.ts): GET /api/terminals lists them; POST /api/terminals starts
 * one, on my click in New terminal; POST /api/terminals/:id/stop ends its program; DELETE
 * /api/terminals/:id removes it (`?forget=true`: from the list alone); POST
 * /api/terminals/:id/seen says I looked; GET /api/terminals/:id/task is its task's file, and
 * GET /api/terminals/task?item= the one an item would give, to read before a start, and POST
 * /api/terminals/folder a folder of mine as it would be copied: both only read.
 *
 * What the agent proposed (its port keeps it; internal.ts): GET /api/terminals/proposals/:id is
 * one, for its card in the chat panel, and POST /api/terminals/proposals/:id/decline my Don't
 * start. My Start opens New terminal, and its start carries the proposal's id: the text that
 * goes in is read from where it's kept.
 *
 * A screen the agent asked to read (reads.ts; PLAN.md M33): GET /api/terminals/reads lists the
 * reads waiting and those answered lately, for their cards in the chat panel; POST
 * /api/terminals/reads/:id/allow is my Allow this once, which reads that screen with the
 * secrets' values blanked out and hands it to the waiting call; POST …/decline my Don't allow.
 *
 * Its files come home on my click (files.ts): GET /api/terminals/:id/files lists them, each
 * marked new, changed or as it went in; GET /api/terminals/:id/files/one?path= is one file's
 * bytes; GET /api/terminals/:id/files/archive?which=changed|ticked|all is a .tar sluis wrote of
 * what changed, of the files I ticked, or of all of /workspace with its .git. Each is streamed as
 * it comes, and held to 2 GB. The ticked files are posted first (POST …/files/ticked), since an
 * address holds only a few hundred paths, and the download names them by `list=`. Update originals writes the files I
 * ticked into the folders they were copied from (home.ts, CLAUDE.md, hard rule 9): POST
 * /api/terminals/:id/files/home/look says where each goes and what's there now, and POST
 * /api/terminals/:id/files/home writes them, on my yes, over a file of mine that changed since
 * the start only when I named it in `overwrite`.
 *
 * A terminal on the page is two things, both through this port and its checks, and no socket
 * of its own: GET /api/terminals/:id/stream sends the screen as it is and then what the
 * container writes, as events; POST /api/terminals/:id/input takes what's typed, and POST
 * /api/terminals/:id/size the window's size. A window says with POST
 * /api/terminals/:id/looking whether I'm looking at it, so a terminal that rings behind
 * another window still wants me. What a terminal shows is passed on and kept nowhere: not in
 * the log, and not in an answer's error.
 */
import { randomBytes } from "node:crypto";
import path from "node:path";
import { enabledContextSchema, homeLookRequestSchema, kindTestRequestSchema, type KindTest, type TerminalRead, homeRequestSchema, startFolderSchema, tickedRequestSchema, terminalStartSchema, type ClusterLook, type ClusterNetwork, type HomeLook, type HomeResult, type ClustersView, type SettingsValues, type TerminalsView } from "@planner/core";
import { clustersOfKubectl, pathInside, pretendClusters, sameAddress, type Clusters } from "@planner/clusters";
import { safeErrorText } from "@planner/db";
import { log } from "@planner/telemetry";
import type { Context, Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { jsonBody } from "../input";
import { clustersView, lookAt } from "./clusters-view";
import { TerminalRefusal, TERMINALS_OFF, type Terminals } from "./life";
import type { ReadRefused, TerminalReads } from "./reads";

export interface TerminalRouteDeps {
  /** The settings in use. */
  values: () => SettingsValues;
  /** The app runs on sample data (CONNECTORS_MODE=fixtures): the clusters are pretend ones too, and no cluster is reached. */
  sampleData: boolean;
  /** The clusters, when they're neither kubectl's nor the pretend ones: a test's, or the ones the terminals' life was made with. */
  clusters?: Clusters;
  /** The terminals themselves. Without it there are only the settings page's routes. */
  life?: Terminals;
  /** The reads of a screen the agent asked for (reads.ts). Without it, none is listed or answered. */
  reads?: TerminalReads;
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

/** How long a list of ticked files waits for its download, and how many wait at once. */
const TICKED_LIST_MS = 10 * 60_000;
const TICKED_LISTS = 50;

export function registerTerminalRoutes(app: Hono, deps: TerminalRouteDeps): void {
  const clusters = deps.clusters ?? clustersFor(deps.sampleData);
  const separator = path.delimiter === ";" ? ";" : ":";
  /** Ticked files kept for a download, by the word its address carries: each for a few minutes, and only so many at once. */
  const tickedLists = new Map<string, { terminal: string; paths: string[]; until: number }>();

  app.get("/api/terminals/clusters", async (c) => {
    const values = deps.values();
    const networks = await deps.life?.clusterNetworks();
    return c.json((await clustersView(clusters, { files: values["terminals.clusters.kubeconfig"], enabled: values["terminals.clusters.contexts"], separator, on: values["terminals.enabled"], ...(networks ? { networks } : {}) })) satisfies ClustersView);
  });

  // My click on a context's switch: is its cluster there, and was its namespace made ready? The page enables it only then.
  app.post("/api/terminals/clusters/look", async (c) => {
    const values = deps.values();
    if (!values["terminals.enabled"]) return c.json({ error: OFF }, 409);
    const context = await jsonBody(c, enabledContextSchema, "context");
    if ("response" in context) return context.response;
    const files = values["terminals.clusters.kubeconfig"];
    const row = (await clusters.read(files)).contexts.find((one) => one.name === context.value.name);
    if (!row) return c.json({ error: `kubectl's file has no context ${context.value.name}. Look at the list again: the file may have changed.` }, 404);
    if (row.cant) return c.json({ error: `sluis can't use the context ${row.name}: ${row.cant}` }, 409);
    if (!sameAddress(row.server, context.value.server)) return c.json({ error: `kubectl's file now has another address for ${row.name} than the list showed. Look at the list again.` }, 409);
    return c.json((await lookAt(clusters, files, context.value)) satisfies ClusterLook);
  });

  const { life } = deps;
  if (!life) return;

  /** Answers a refusal in its own words; anything else is the server's to log. */
  const refused = (c: Context, error: unknown): Response => {
    if (error instanceof TerminalRefusal) return c.json({ error: error.message }, error.status);
    throw error;
  };

  // My click: switching a context on, or Test again. The test container runs on that cluster, then goes.
  app.post("/api/terminals/clusters/network", async (c) => {
    const context = await jsonBody(c, enabledContextSchema, "context");
    if ("response" in context) return context.response;
    try {
      return c.json((await life.testNetwork(context.value)) satisfies ClusterNetwork);
    } catch (error) {
      return refused(c, error);
    }
  });

  // My click under a kind: its addresses tried from a test container on that cluster, which then goes (PLAN.md M33).
  app.post("/api/terminals/kinds/test", async (c) => {
    const body = await jsonBody(c, kindTestRequestSchema, "kind's test");
    if ("response" in body) return body.response;
    try {
      return c.json((await life.testKind(body.value.kind, body.value.context)) satisfies KindTest);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.get("/api/terminals/kinds/tests", async (c) => c.json({ tests: await life.kindTests() }));

  // A screen the agent asked to read: my Allow this once, or my Don't allow (PLAN.md M33). Each read asks again.
  const { reads } = deps;
  if (reads) {
    const readId = (c: Context) => z.string().min(1).max(60).safeParse(c.req.param("id")).data;
    const answered = (c: Context, result: TerminalRead | ReadRefused) => ("error" in result ? c.json({ error: result.error }, result.status) : c.json(result));
    app.get("/api/terminals/reads", (c) => c.json({ reads: reads.list() }));
    app.post("/api/terminals/reads/:id/allow", async (c) => {
      const id = readId(c);
      return id ? answered(c, await reads.allow(id)) : c.json({ error: "There's no such read of a terminal." }, 404);
    });
    app.post("/api/terminals/reads/:id/decline", (c) => {
      const id = readId(c);
      return id ? answered(c, reads.decline(id)) : c.json({ error: "There's no such read of a terminal." }, 404);
    });
  }

  /**
   * A download, streamed as `produce` writes it, a piece taken before the next is asked for. A
   * refusal before the first byte is answered with its words; one after it ends the download
   * short, which the browser says failed.
   */
  const download = async (c: Context, name: string, type: string, produce: (write: (piece: Buffer) => Promise<void>) => Promise<void>): Promise<Response> => {
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>(undefined, { highWaterMark: 4 }, { highWaterMark: 4 });
    const writer = writable.getWriter();
    let begun: () => void = () => undefined;
    const first = new Promise<void>((resolve) => (begun = resolve));
    const done = produce(async (piece) => {
      // A cluster sends an empty piece as a stream opens: the download hasn't begun with it.
      if (piece.length === 0) return;
      begun();
      await writer.ready;
      await writer.write(piece);
    }).then(
      async () => {
        begun();
        await writer.close();
      },
      async (error: unknown) => {
        await writer.abort(new Error("The download broke off.")).catch(() => undefined);
        throw error;
      },
    );
    const before = await Promise.race([first.then(() => undefined), done.then(() => undefined, (error: unknown) => ({ error }))]);
    if (before && "error" in before) return refused(c, before.error);
    done.catch((error: unknown) => {
      if (!(error instanceof TerminalRefusal)) log.error(`A terminal's download broke off: ${safeErrorText(error)}`);
    });
    const ascii = name.replace(/[^A-Za-z0-9._-]/g, "_");
    return new Response(readable, {
      headers: {
        "content-type": type,
        "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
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

  // A folder of mine as it would be copied, shown in New terminal before my Start: refused as a start would refuse it. Read only.
  app.post("/api/terminals/folder", async (c) => {
    const body = await jsonBody(c, startFolderSchema.pick({ path: true }), "folder");
    if ("response" in body) return body.response;
    try {
      return c.json(await life.folder(body.value.path));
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

  // A terminal the agent proposed, for its card in the chat panel, and my Don't start (PLAN.md M31). My Start is a start above, with the proposal's id.
  const proposalId = (c: Context) => {
    const id = c.req.param("id") ?? "";
    return /^tpr_[0-9a-f-]{36}$/.test(id) ? id : undefined;
  };
  const NO_PROPOSAL = "There's no proposed terminal with that id.";
  app.get("/api/terminals/proposals/:id", async (c) => {
    const id = proposalId(c);
    if (!id) return c.json({ error: NO_PROPOSAL }, 404);
    try {
      return c.json(await life.proposal(id));
    } catch (error) {
      return refused(c, error);
    }
  });
  app.post("/api/terminals/proposals/:id/decline", async (c) => {
    const id = proposalId(c);
    if (!id) return c.json({ error: NO_PROPOSAL }, 404);
    try {
      return c.json(await life.decline(id));
    } catch (error) {
      return refused(c, error);
    }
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

  app.get("/api/terminals/:id/files", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    try {
      return c.json(await life.files(id));
    } catch (error) {
      return refused(c, error);
    }
  });

  app.get("/api/terminals/:id/files/one", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    const path = pathInside(c.req.query("path") ?? "");
    if (!path) return c.json({ error: "Say which file, by its path under /workspace." }, 400);
    return download(c, path.split("/").at(-1) ?? "file", "application/octet-stream", (write) => life.fileOut(id, path, write));
  });

  app.get("/api/terminals/:id/files/archive", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    const asked = c.req.query("which");
    const which = asked === "all" ? "all" : asked === "ticked" ? "ticked" : "changed";
    const kept = which === "ticked" ? tickedLists.get(c.req.query("list") ?? "") : undefined;
    if (which === "ticked" && (!kept || kept.terminal !== id || kept.until < Date.now())) return c.json({ error: "That list of ticked files is gone. Click Download again." }, 410);
    const ticked = kept?.paths ?? [];
    const terminal = (await life.list()).find((one) => one.id === id);
    const named = (terminal?.item?.displayId ?? `terminal-${id}`).replace(/[^A-Za-z0-9._-]+/g, "-");
    return download(c, `${named}-${which}.tar`, "application/x-tar", (write) => life.archiveOut(id, which, write, ticked));
  });

  // The ticked files, kept for the download that follows: its address names them by a word.
  app.post("/api/terminals/:id/files/ticked", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    const body = await jsonBody(c, tickedRequestSchema, "list of files");
    if ("response" in body) return body.response;
    const now = Date.now();
    for (const [word, kept] of tickedLists) if (kept.until < now) tickedLists.delete(word);
    while (tickedLists.size >= TICKED_LISTS) tickedLists.delete(tickedLists.keys().next().value as string);
    const list = randomBytes(12).toString("base64url");
    tickedLists.set(list, { terminal: id, paths: body.value.paths, until: now + TICKED_LIST_MS });
    return c.json({ list });
  });

  // Update originals: what's in my folders for the ticked files, and then, on my yes, the write.
  app.post("/api/terminals/:id/files/home/look", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    const body = await jsonBody(c, homeLookRequestSchema, "list of files");
    if ("response" in body) return body.response;
    try {
      return c.json((await life.homeLook(id, body.value.paths)) satisfies HomeLook);
    } catch (error) {
      return refused(c, error);
    }
  });

  app.post("/api/terminals/:id/files/home", async (c) => {
    const id = idOf(c);
    if (!id) return c.json({ error: NO_SUCH }, 404);
    const body = await jsonBody(c, homeRequestSchema, "list of files");
    if ("response" in body) return body.response;
    try {
      return c.json((await life.home(id, body.value.paths, body.value.overwrite)) satisfies HomeResult);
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
