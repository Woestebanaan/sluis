/**
 * Refuses a change that another site started in my browser (cross-site request
 * forgery). The desktop app's window carries its key in a cookie, and a cookie can go along
 * on requests other sites make, so the key alone doesn't tell them apart.
 *
 * Browsers say where a request came from in Sec-Fetch-Site. Older ones only send
 * Origin, which then has to match the host. Requests without either don't come from
 * a browser page, so they can't be forged this way.
 */
import type { MiddlewareHandler } from "hono";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const REFUSED = "This change came from another site, so it was refused. Make it from the app itself.";

export function requireSameOrigin(): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHODS.has(c.req.method)) return next();

    const site = c.req.header("sec-fetch-site");
    if (site !== undefined) {
      // "none" is the address bar or a bookmark. "same-site" is another app on the same domain, which isn't us.
      if (site !== "same-origin" && site !== "none") return c.json({ error: REFUSED }, 403);
      return next();
    }

    const origin = c.req.header("origin");
    if (origin !== undefined) {
      const host = c.req.header("x-forwarded-host") ?? c.req.header("host");
      let originHost: string | undefined;
      try {
        originHost = origin === "null" ? undefined : new URL(origin).host;
      } catch {
        originHost = undefined;
      }
      if (!originHost || originHost !== host) return c.json({ error: REFUSED }, 403);
    }
    return next();
  };
}
