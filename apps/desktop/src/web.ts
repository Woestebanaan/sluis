/**
 * The web server of the desktop app's one process (PLAN.md milestone 25): the web build's files,
 * the app's page for every other address, and /agent passed on to the agent's process, so the
 * window talks to one address.
 *
 * It also refuses a request that names another host. The app listens on 127.0.0.1 only, but a
 * page elsewhere can point a name of its own at 127.0.0.1 and read the answers (DNS rebinding);
 * it can't make the browser send this app's name.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono, MiddlewareHandler } from "hono";
import { proxy } from "hono/proxy";

const LOCAL_NAMES = ["127.0.0.1", "localhost"];

/** Only requests that name this app: 127.0.0.1 or localhost on its port, or a name I allowed (SLUIS_HOSTS). */
export function requireOwnHost(port: () => number, extraHosts: readonly string[]): MiddlewareHandler {
  return async (c, next) => {
    const host = (c.req.header("host") ?? "").toLowerCase();
    const name = host.replace(/:\d+$/, "");
    const own = LOCAL_NAMES.some((local) => host === `${local}:${port()}`);
    if (!own && !extraHosts.includes(host) && !extraHosts.includes(name)) {
      return c.json({ error: `This is sluis on this machine, and it only answers to 127.0.0.1:${port()}. Open http://127.0.0.1:${port()} instead.` }, 421);
    }
    return next();
  };
}

/** Where the agent's process is, and what the proxy adds so the agent knows the request is this app's. */
export interface AgentTarget {
  /** Undefined until the process is started. */
  url(): string | undefined;
  headers: Record<string, string>;
}

/** /agent goes to the agent's process, streams and all. Without one, the chat is told so. */
export function agentRoutes(app: Hono, agent: AgentTarget | undefined): void {
  app.all("/agent/*", async (c) => {
    if (!agent) return c.json({ error: "The agent isn't running here: sluis was started with SLUIS_AGENT=off. Start it without that to use the chat." }, 503);
    const base = agent.url();
    if (!base) return c.json({ error: "The agent is still starting. Try again in a moment." }, 503);
    const url = new URL(c.req.url);
    try {
      return await proxy(`${base}${url.pathname}${url.search}`, { raw: c.req.raw, headers: { ...c.req.header(), ...agent.headers } });
    } catch {
      return c.json({ error: "The agent doesn't answer. It may still be starting: try again in a moment, and look at this app's log if it stays this way." }, 502);
    }
  });
}

/** Files never answered with the page: a missing one is a 404, so an old service worker or icon isn't the app's HTML. */
const NEVER_THE_PAGE = /^\/(assets\/|sw\.js$|m\/[^/]+\.(png|webmanifest)$)|\.webmanifest$/;

/** The web build: hashed assets kept forever, everything else asked for again. */
export function webRoutes(app: Hono, webRoot: string): void {
  if (!existsSync(path.join(webRoot, "index.html"))) {
    app.get("*", (c) => c.text(`The web build isn't at ${webRoot}. Make it with: pnpm --filter @planner/web build\n`, 503));
    return;
  }
  const cached: MiddlewareHandler = async (c, next) => {
    await next();
    // A file that isn't there mustn't be remembered as missing for a year.
    c.header("Cache-Control", c.req.path.startsWith("/assets/") && c.res.status === 200 ? "public, max-age=31536000, immutable" : "no-cache");
  };
  app.use("*", cached);
  app.use("*", serveStatic({ root: webRoot }));
  app.get("*", async (c, next) => (NEVER_THE_PAGE.test(c.req.path) ? c.notFound() : next()));
  app.get("*", serveStatic({ root: webRoot, path: "index.html" }));
}
