import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

/**
 * Which version of sluis, for Settings' About: the release (the root package.json's version,
 * which each release bumps), the commit (git says, as the app is built from the repository) and
 * when it was built.
 */
const VERSION = (JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../package.json"), "utf8")) as { version?: string }).version ?? "";
function commitOf(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: import.meta.dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}
const ABOUT = { version: VERSION, commit: commitOf(), builtAt: new Date().toISOString() };

/**
 * A stream the backend's end broke is ended for the page too. Left alone the proxy keeps the
 * page's half open, so /api/events and a terminal's stream stay silent after the backend
 * restarts under watch, where the app's own window, which has no proxy, hears the break and
 * asks again.
 */
const endWithTheBackend: NonNullable<ProxyOptions["configure"]> = (proxy) => {
  proxy.on("proxyRes", (fromBackend, _request, toPage) => {
    fromBackend.on("close", () => {
      if (!fromBackend.complete && !toPage.writableEnded) toPage.destroy();
    });
  });
};

/**
 * Where /api and /agent go. `pnpm dev` (scripts/dev.mjs): to the desktop app's backend, which
 * answers only what carries its run's key, so the proxy adds it as the app's window carries it, in
 * the cookie key.ts names. Playwright (playwright.config.ts): to an api and an agent of its own,
 * the agent with its token, which it wants on every request (apps/agent/src/auth.ts, the header
 * AGENT_TOKEN_HEADER in @planner/core).
 */
function proxyTargets() {
  const backend = process.env.SLUIS_BACKEND;
  if (backend) {
    if (!process.env.SLUIS_KEY) throw new Error("SLUIS_BACKEND needs SLUIS_KEY, the key of the backend's run. Start both with pnpm dev.");
    const toBackend = { target: backend, changeOrigin: true, headers: { cookie: `sluis_key=${process.env.SLUIS_KEY}` }, configure: endWithTheBackend };
    return { "/api": toBackend, "/agent": toBackend };
  }
  const agentToken = process.env.AGENT_INTERNAL_TOKEN;
  return {
    "/api": { target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:8780", changeOrigin: true },
    "/agent": { target: process.env.AGENT_PROXY_TARGET ?? "http://127.0.0.1:8790", changeOrigin: true, ...(agentToken ? { headers: { "x-agent-token": agentToken } } : {}) },
  };
}

export default defineConfig(() => {
  const proxy = proxyTargets();
  return {
    plugins: [
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      react(),
      tailwindcss(),
    ],
    define: { __SLUIS_ABOUT__: JSON.stringify(ABOUT) },
    resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
    server: { proxy },
    preview: { proxy },
    test: { include: ["src/**/*.test.{ts,tsx}"] },
  };
});
