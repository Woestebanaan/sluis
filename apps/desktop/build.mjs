/**
 * `pnpm --filter @planner/desktop build`: sluis's backend as a folder that runs with Node alone,
 * outside the repository (PLAN.md milestone 25; docs/notes/desktop.md, "A real build"). What a
 * package for a Mac, Homebrew or Windows starts from: no TypeScript at run time, no workspace.
 *
 * In `dist/`:
 *   desktop.mjs    the api, the worker's jobs and what serves the pages, in one file
 *   agent.mjs      the agent, which desktop.mjs starts as a second process
 *   web/           the web app's build (apps/web/dist: build that first)
 *   migrations/    the database's migrations
 *   node_modules/  PGlite and its pgvector, which load their own files (WebAssembly, extensions)
 *                  from where they're installed and so stay as they are
 *   *.LEGAL.txt    the license notices of what's inside each file
 *
 * Start it with `node dist/desktop.mjs`. It needs Node 22.13 or newer and nothing else.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const out = path.join(here, "dist");
const require = createRequire(import.meta.url);

const webBuild = path.join(repo, "apps/web/dist");
if (!existsSync(path.join(webBuild, "index.html"))) {
  console.error("The web build isn't there yet. Make it first: pnpm --filter @planner/web build");
  process.exit(1);
}

/** Packages that find their own files beside themselves, so they're copied, not bundled. */
const AS_THEY_ARE = ["@electric-sql/pglite", "@electric-sql/pglite-pgvector"];

/**
 * Packages bundled from their ES module build, because the one their `main` names is a UMD file:
 * it asks for its own parts through a `require` it's handed, which esbuild can't follow, so the
 * bundle would ask for "./impl/format" beside itself at its start, where nothing is. Each is
 * found from the package of ours that uses it.
 */
const FROM_ES_MODULES = { "jsonc-parser": { usedBy: "packages/settings", build: "lib/esm/main.js" } };
const esModuleBuilds = Object.fromEntries(
  Object.entries(FROM_ES_MODULES).map(([name, { usedBy, build: file }]) => {
    const folder = path.dirname(createRequire(path.join(repo, usedBy, "package.json")).resolve(`${name}/package.json`));
    return [name, path.join(folder, file)];
  }),
);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/** One file with everything it imports inside, as an ES module for Node. */
const bundle = (entry, outfile) =>
  build({
    entryPoints: [entry],
    outfile: path.join(out, outfile),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    // Some packages inside are CommonJS and ask for Node's own modules with require.
    banner: { js: "import { createRequire as __sluisRequire } from 'node:module'; const require = __sluisRequire(import.meta.url);" },
    // resources.ts looks beside this file instead of in the repository.
    define: { __SLUIS_PACKAGED__: "true" },
    // pg-native is an optional C binding pg-boss's driver tries for and does without.
    external: [...AS_THEY_ARE, ...AS_THEY_ARE.map((name) => `${name}/*`), "pg-native"],
    alias: esModuleBuilds,
    legalComments: "external",
    logLevel: "warning",
  });

/**
 * A bundle is one file, so a require for a file beside the one that asks can't be answered: the
 * app would stop at its start with "Cannot find module". Said here instead, where it's built.
 */
function checkWhole(file) {
  const text = readFileSync(path.join(out, file), "utf8");
  const asked = [...new Set([...text.matchAll(/\brequire\d*\(\s*["'](\.{1,2}\/[^"']*)["']\s*\)/g)].map((match) => match[1]))];
  if (asked.length === 0) return;
  console.error(
    `${file} still asks for files beside itself, which aren't there once it's one file: ${asked.join(", ")}.\n` +
      "A package inside was bundled from a build esbuild can't follow (a UMD file). Name its ES module build in FROM_ES_MODULES, in apps/desktop/build.mjs.",
  );
  process.exit(1);
}

await bundle(path.join(here, "src/index.ts"), "desktop.mjs");
await bundle(path.join(repo, "apps/agent/src/index.ts"), "agent.mjs");
for (const file of ["desktop.mjs", "agent.mjs"]) checkWhole(file);

cpSync(webBuild, path.join(out, "web"), { recursive: true });
cpSync(path.join(repo, "packages/db/migrations"), path.join(out, "migrations"), { recursive: true });
for (const name of AS_THEY_ARE) {
  // The folder that holds the package's package.json, wherever pnpm keeps it.
  let folder = path.dirname(require.resolve(name));
  while (!existsSync(path.join(folder, "package.json")) || JSON.parse(readFileSync(path.join(folder, "package.json"), "utf8")).name !== name) folder = path.dirname(folder);
  cpSync(folder, path.join(out, "node_modules", name), { recursive: true, dereference: true, filter: (source) => !source.endsWith(".map") });
}

const { version } = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8"));
writeFileSync(path.join(out, "package.json"), `${JSON.stringify({ name: "sluis", version, private: true, type: "module" }, null, 2)}\n`);

const megabytes = (file) => `${(statSync(path.join(out, file)).size / 1_000_000).toFixed(1)} MB`;
console.log(`Built sluis ${version} in ${path.relative(repo, out)}: desktop.mjs ${megabytes("desktop.mjs")}, agent.mjs ${megabytes("agent.mjs")}. Start it with: node ${path.relative(repo, out)}/desktop.mjs`);
