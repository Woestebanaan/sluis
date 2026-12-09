/**
 * The key made at each start (PLAN.md milestone 25, docs/notes/desktop.md, "Who can reach it"):
 * what tells this app's own window from every other program on the machine. The app listens on
 * 127.0.0.1, which any program of any user here can call, so the api and the page answer only a
 * request that carries the key.
 *
 * Whoever starts sluis opens `<address>/?sluis_key=<key>` once. That sets a cookie no script can
 * read and goes on to the same address without the key; every later request carries the cookie.
 * The web build's own files (scripts, styles, icons) hold nothing of mine and stay open, so the
 * browser can fetch the ones it asks for without cookies, such as the manifest.
 *
 * The key lasts until sluis stops. It's never written to the log.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

/** The cookie's name, and the name of the address's parameter that sets it. */
export const KEY_NAME = "sluis_key";
const KEY_SHAPE = /^[A-Za-z0-9_-]{32,}$/;
/** The web build's files by their endings. Never the page, and never anything under /api or /agent. */
const OPEN_FILE = /\.(js|css|png|svg|webmanifest)$/;
const NEEDS_KEY = /^\/(api|agent)(\/|$)/;

const REFUSED = "sluis only answers its own window, and this request doesn't carry this run's key. Open sluis from its app, or with the address it gave when it started.";

/** A new key: 256 bits, in letters an address and a cookie take as they are. */
export function makeKey(): string {
  return randomBytes(32).toString("base64url");
}

/** A key someone else made (the shell, with SLUIS_KEY), refused when it's too short to be a secret. */
export function checkedKey(given: string): string {
  if (!KEY_SHAPE.test(given)) throw new Error("SLUIS_KEY must be at least 32 letters, digits, - or _. Leave it out and sluis makes its own at each start.");
  return given;
}

/** The address that opens sluis: `path` of the app with the key, which the first answer takes off again. */
export function addressWithKey(url: string, key: string, path = "/"): string {
  const address = new URL(path, url);
  address.searchParams.set(KEY_NAME, key);
  return address.toString();
}

/** The Cookie header a program that isn't a browser sends: the measuring scripts and the tests. */
export function keyCookie(key: string): string {
  return `${KEY_NAME}=${key}`;
}

const digest = (text: string) => createHash("sha256").update(text).digest();
/** Compared in the same time whatever the guess, and whatever its length. */
const same = (offered: string, key: string) => timingSafeEqual(digest(offered), digest(key));

function refuse(c: Context, pathname: string): Response {
  c.header("Cache-Control", "no-store");
  if (NEEDS_KEY.test(pathname) || (c.req.method !== "GET" && c.req.method !== "HEAD")) return c.json({ error: REFUSED }, 401);
  return c.html(`<!doctype html><meta charset="utf-8"><title>sluis</title><p style="font:16px system-ui;max-width:32em;margin:4em auto;padding:0 1em">${REFUSED}</p>`, 401);
}

/** Lets a request through when it carries this run's key, and trades the key in an address for the cookie. */
export function requireKey(key: string): MiddlewareHandler {
  return async (c, next) => {
    const carried = getCookie(c, KEY_NAME);
    if (carried !== undefined && same(carried, key)) return next();

    const url = new URL(c.req.url);
    const offered = url.searchParams.get(KEY_NAME);
    // Only a page's address is traded: an api route keeps its own parameters, whatever they're called.
    if (offered !== null && c.req.method === "GET" && !NEEDS_KEY.test(url.pathname)) {
      if (!same(offered, key)) return refuse(c, url.pathname);
      // Strict: no other site's page, link or form makes the browser send it. Not Secure: this is http on 127.0.0.1.
      setCookie(c, KEY_NAME, key, { httpOnly: true, sameSite: "Strict", path: "/" });
      url.searchParams.delete(KEY_NAME);
      c.header("Cache-Control", "no-store");
      c.header("Referrer-Policy", "no-referrer");
      return c.redirect(url.pathname + url.search, 303);
    }

    if ((c.req.method === "GET" || c.req.method === "HEAD") && !NEEDS_KEY.test(url.pathname) && OPEN_FILE.test(url.pathname)) return next();
    return refuse(c, url.pathname);
  };
}
