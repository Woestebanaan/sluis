/**
 * sluis for development (PLAN.md section 17), with its own data folder: `.sluis-dev` in the
 * repository, unless SLUIS_DATA_DIR says otherwise. Never `pnpm desktop`'s folder by default, so
 * sample data and a real project don't meet.
 *
 * `pnpm dev` (no arguments): the desktop app's backend runs under watch, as the one process the
 * app ships (the api, the jobs and the agent's port on PGlite in that folder, the agent beside
 * it), and Vite serves the page in front of it with hot reload. The backend answers only what
 * carries the key of its run (apps/desktop/src/key.ts). This makes the key, hands it to the
 * backend (SLUIS_KEY, so a restart under watch keeps it) and to Vite, whose proxy adds it to /api
 * and /agent as the app's window carries it in its cookie.
 *
 * `pnpm sync:check`, `pnpm sync:verify`, `pnpm fixtures:record` and `pnpm eval:duplicates`
 * (`run <package> <script> [arguments]`): that package's script on the same folder. They open it
 * themselves, so `pnpm dev` has to be stopped first; they say so if it isn't.
 *
 * The repository's .env is read first (node --env-file-if-exists), so what it says reaches all of
 * them: CONNECTORS_MODE, the ports, the folder.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";

const folder = process.env.SLUIS_DATA_DIR?.trim() ? path.resolve(process.env.SLUIS_DATA_DIR.trim()) : path.resolve(import.meta.dirname, "..", ".sluis-dev");

const children = [];
let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
}

/** One package's script, in a pnpm of its own; when one ends, the others are stopped too. */
function run(filter, script, args, env) {
  // pnpm is a .cmd on Windows, which only a shell starts.
  const child = spawn("pnpm", ["--filter", filter, script, ...args], { stdio: "inherit", env: { ...process.env, SLUIS_DATA_DIR: folder, ...env }, shell: process.platform === "win32" });
  child.on("exit", (code) => stopAll(code ?? 0));
  children.push(child);
}

const [command, filter, script, ...args] = process.argv.slice(2);
if (command === "run" && filter && script) {
  run(filter, script, args, {});
} else if (command === undefined) {
  const key = randomBytes(32).toString("base64url");
  const backend = `http://127.0.0.1:${process.env.PORT || 8780}`;
  run("@planner/desktop", "dev", [], { SLUIS_KEY: key });
  run("@planner/web", "dev", [], { SLUIS_BACKEND: backend, SLUIS_KEY: key });
  process.stdout.write(`\nsluis for development: open the address Vite prints below. The backend at ${backend} answers only Vite's proxy. Its data: ${folder}\n\n`);
} else {
  process.stderr.write("Usage: node scripts/dev.mjs, or node scripts/dev.mjs run <package> <script> [arguments]. The root package.json's scripts call it.\n");
  process.exitCode = 2;
}
process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
