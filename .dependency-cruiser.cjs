/**
 * Architecture rules from PLAN.md section 18 and the hard rules in CLAUDE.md.
 * They run as part of `pnpm lint`. Keep them passing and never loosen them.
 *
 * Paths are matched after resolving, so an import through a package name, a
 * relative path or a re-export all count. `type` imports count too.
 */

const AGENT = "^(apps/agent|packages/tools)/";

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "agent-no-connectors-or-db",
      comment:
        "Hard rule 3: agents draft and never change an item. apps/agent and packages/tools may not depend on packages/connectors or packages/db, directly or through anything else they import.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^packages/(connectors|db)/", reachable: true },
    },
    {
      name: "agent-no-connectors-or-db-by-name",
      comment:
        "Hard rule 3 again, for a package name that doesn't resolve because the agent doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^@planner/(connectors|db)($|/)" },
    },
    {
      name: "agent-no-settings-file",
      comment:
        "Hard rule 3 and PLAN.md milestone 28: the agent never reads or changes settings.jsonc. apps/agent and packages/tools may not depend on packages/settings, where the file's store is, directly or through anything else they import.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^packages/settings/", reachable: true },
    },
    {
      name: "agent-no-settings-file-by-name",
      comment:
        "The same, for a package name that doesn't resolve because the agent doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^@planner/settings($|/)" },
    },
    {
      name: "jobs-no-settings-store",
      comment:
        "Hard rule 1 and PLAN.md milestone 28: only a change I make in the app's own window writes settings.jsonc. The worker's jobs are handed the settings' values to read; they may not depend on packages/settings, where the store that writes the file is, directly or through anything else they import.",
      severity: "error",
      from: { path: "^apps/worker/" },
      to: { path: "^packages/settings/", reachable: true },
    },
    {
      name: "jobs-no-settings-store-by-name",
      comment: "The same, for a package name that doesn't resolve because the worker doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: "^apps/worker/" },
      to: { path: "^@planner/settings($|/)" },
    },
    {
      name: "agent-no-memories-file",
      comment:
        "Hard rules 3 and 8, and PLAN.md M30: memories.jsonc is in the data folder, which the agent never reads or writes. apps/agent and packages/tools may not depend on packages/memories, where the file's store is, directly or through anything else they import: they read the memories from the api's internal port, and propose a change there.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^packages/memories/", reachable: true },
    },
    {
      name: "agent-no-memories-file-by-name",
      comment: "The same, for a package name that doesn't resolve because the agent doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: AGENT },
      to: { path: "^@planner/memories($|/)" },
    },
    {
      name: "jobs-no-memories-file",
      comment:
        "PLAN.md M30: a memory changes at my click in the app's own window, or by the chat agent's proposal while I've switched asking off. The worker's jobs have no use for the memories and may not depend on packages/memories, directly or through anything else they import.",
      severity: "error",
      from: { path: "^apps/worker/" },
      to: { path: "^packages/memories/", reachable: true },
    },
    {
      name: "jobs-no-memories-file-by-name",
      comment: "The same, for a package name that doesn't resolve because the worker doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: "^apps/worker/" },
      to: { path: "^@planner/memories($|/)" },
    },
    {
      name: "internal-port-no-memories-store",
      comment:
        "Hard rule 8 and PLAN.md M30: the agent's port is handed the memories to read and to propose a change to (core's MemoriesAccess), never the store, so nothing the agent calls can open, make or remove memories.jsonc or learn where it is. apps/api/src/internal.ts may not reach packages/memories or the public port's memory routes.",
      severity: "error",
      from: { path: "^apps/api/src/internal\\.ts$" },
      to: { path: "^(packages/memories/|apps/api/src/memories-routes\\.ts$)", reachable: true },
    },
    {
      name: "agent-jobs-and-agents-port-no-skills-folder",
      comment:
        "Hard rule 8 and PLAN.md M29: the skills folder is in the data folder, and only the api reads and writes it. apps/agent and packages/tools ask the api's internal port for a skill by its name, and propose a change there; the worker's jobs have no use for one. That port (apps/api/src/internal.ts) is handed what it may do with the skills (core's SkillsAccess), never the store, so nothing the agent calls can learn where the folder is, take a skill away or open one. None of them may reach packages/skills or the public port's skill routes, directly or through anything else they import.",
      severity: "error",
      from: { path: "^(apps/agent|packages/tools|apps/worker)/|^apps/api/src/internal\\.ts$" },
      to: { path: "^(packages/skills/|apps/api/src/skills-routes\\.ts$)", reachable: true },
    },
    {
      name: "agent-and-jobs-no-skills-folder-by-name",
      comment: "The same, for a package name that doesn't resolve because its importer doesn't declare it. Fails closed.",
      severity: "error",
      from: { path: "^(apps/agent|packages/tools|apps/worker)/|^apps/api/src/internal\\.ts$" },
      to: { path: "^@planner/skills($|/)" },
    },
    {
      name: "internal-port-no-settings-store",
      comment:
        "Hard rule 3 and PLAN.md milestone 28: the agent's port is handed the settings' values to read and never the store, so nothing the agent calls can change settings.jsonc or see its file. apps/api/src/internal.ts may not reach packages/settings, the settings routes or what follows a change of the settings.",
      severity: "error",
      from: { path: "^apps/api/src/internal\\.ts$" },
      to: { path: "^(packages/settings/|apps/api/src/(settings-routes|settings-follow|secrets-routes|variables-routes)\\.ts$)", reachable: true },
    },
    {
      name: "writers-only-from-apply-routes",
      comment:
        "Hard rule 2: only apps/api/src/apply/** may import packages/connectors/src/*/writer.ts. Each writer's own test sits next to it.",
      severity: "error",
      from: {
        pathNot: [
          "^apps/api/src/apply/",
          "^packages/connectors/src/[^/]+/writer\\.test\\.ts$",
        ],
      },
      to: { path: "^packages/connectors/src/[^/]+/writer\\.ts$" },
    },
    {
      name: "writers-only-from-apply-routes-by-name",
      comment:
        "Hard rule 2 again, for a writer path that doesn't resolve. Fails closed.",
      severity: "error",
      from: { pathNot: "^apps/api/src/apply/" },
      to: { path: "^@planner/connectors/.*writer" },
    },
    {
      name: "internal-port-no-apply",
      comment:
        "Hard rules 1 and 3: the agent's internal port reads and drafts. It may not import the apply path, where the writers are, directly or through anything else.",
      severity: "error",
      from: { path: "^apps/api/src/internal\\.ts$" },
      to: { path: "^(apps/api/src/apply/|packages/connectors/)", reachable: true },
    },
    {
      name: "jobs-no-writers",
      comment:
        "Hard rule 1: nothing writes in the background. The worker's jobs may not reach the apply path or a writer, directly or through anything else they import. In the desktop app they run in the same process as the apply routes, so this is what keeps the two apart there.",
      severity: "error",
      from: { path: "^apps/worker/" },
      to: { path: "^(apps/api/src/apply/|packages/connectors/src/[^/]+/writer\\.ts$)", reachable: true },
    },
    {
      name: "clusters-only-from-the-terminals-routes",
      comment:
        "Hard rule 9: the code that talks to a Kubernetes cluster lives in packages/clusters, and only apps/api/src/terminals/** may import it. Its own tests sit inside it.",
      severity: "error",
      from: { pathNot: ["^apps/api/src/terminals/", "^packages/clusters/"] },
      to: { path: "^packages/clusters/" },
    },
    {
      name: "clusters-only-from-the-terminals-routes-by-name",
      comment: "Hard rule 9 again, for a package name that doesn't resolve because its importer doesn't declare it. Fails closed.",
      severity: "error",
      from: { pathNot: ["^apps/api/src/terminals/", "^packages/clusters/"] },
      to: { path: "^@planner/clusters($|/)" },
    },
    {
      name: "agent-jobs-and-agents-port-no-terminals",
      comment:
        "Hard rules 8 and 9: an agent may propose a terminal; it starts none and types in none, and no job does either. A screen I allowed it to read is handed to the agent's port by the api as a function, never imported. apps/agent, packages/tools, apps/worker and the agent's port (apps/api/src/internal.ts) may not reach packages/clusters or the terminals' part of the api, directly or through anything else they import.",
      severity: "error",
      from: { path: "^(apps/agent|packages/tools|apps/worker)/|^apps/api/src/internal\\.ts$" },
      to: { path: "^(packages/clusters/|apps/api/src/terminals/)", reachable: true },
    },
    {
      name: "mcp-servers-only-from-the-apis-own-part",
      comment:
        "Hard rules 3 and 8 (PLAN.md milestone 32): the code that starts an MCP server I added, or talks to one, lives in packages/mcp-servers, and only apps/api/src/mcp-servers/** may import it. Its own tests sit inside it.",
      severity: "error",
      from: { pathNot: ["^apps/api/src/mcp-servers/", "^packages/mcp-servers/"] },
      to: { path: "^packages/mcp-servers/" },
    },
    {
      name: "mcp-servers-only-from-the-apis-own-part-by-name",
      comment: "The same, for a package name that doesn't resolve because its importer doesn't declare it. Fails closed.",
      severity: "error",
      from: { pathNot: ["^apps/api/src/mcp-servers/", "^packages/mcp-servers/"] },
      to: { path: "^@planner/mcp-servers($|/)" },
    },
    {
      name: "agent-jobs-and-agents-port-no-mcp-servers",
      comment:
        "Hard rules 3 and 8: an agent calls a tool of an MCP server only by asking the api, which decides at each call whether I switched that tool on, and no job calls one at all. apps/agent, packages/tools, apps/worker and the agent's port (apps/api/src/internal.ts, which is handed the two things it may do) may not reach packages/mcp-servers or that part of the api, directly or through anything else they import.",
      severity: "error",
      from: { path: "^(apps/agent|packages/tools|apps/worker)/|^apps/api/src/internal\\.ts$" },
      to: { path: "^(packages/mcp-servers/|apps/api/src/mcp-servers/)", reachable: true },
    },
    {
      name: "desktop-apply-only-where-the-app-is-built",
      comment:
        "Hard rule 2 in the desktop app (PLAN.md milestone 26): it gets its writers from the api's apply path, like the api itself, and only desktop.ts may import that path: the file that puts the public port together behind this run's key. No other file of apps/desktop can build a writer or an applier, and none may import a writer itself (writers-only-from-apply-routes).",
      severity: "error",
      from: { path: "^apps/desktop/", pathNot: "^apps/desktop/src/desktop\\.ts$" },
      to: { path: "^apps/api/src/apply/" },
    },
    {
      name: "desktop-no-agent-code",
      comment:
        "Hard rule 3 on the desktop: the agent is a second process that gets the internal token and nothing else. apps/desktop starts it and never imports it or its tools, so the agent's code never runs in the process that holds the database and the settings' key.",
      severity: "error",
      from: { path: "^apps/desktop/" },
      to: { path: "^(apps/agent|packages/tools)/", reachable: true },
    },
    {
      name: "desktop-is-a-leaf",
      comment:
        "Nothing imports apps/desktop: the api, the worker and the agent stay as they are, without the database in a folder or anything else of the desktop app.",
      severity: "error",
      from: { pathNot: "^apps/desktop/" },
      to: { path: "^apps/desktop/" },
    },
    {
      name: "web-no-server-code",
      comment:
        "The browser gets packages/core and nothing else of ours: no database, no connectors, no agent tools, and so no way to reach a writer.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^(apps/(?!web/)|packages/(?!core/)|@planner/(?!core($|/)))" },
    },
    {
      name: "website-shows-the-app-only",
      comment:
        "The product page (PLAN.md section 15) is a public page of its own: of ours it gets the start page's island and the icon, and nothing that knows an item, a setting or a token.",
      severity: "error",
      from: { path: "^apps/website/" },
      to: { path: "^(apps/(?!website/)|packages/|@planner/)", pathNot: "^apps/web/src/lib/island-background\\.ts$" },
    },
    {
      name: "website-is-a-leaf",
      comment: "Nothing imports the product page.",
      severity: "error",
      from: { pathNot: "^apps/website/" },
      to: { path: "^apps/website/" },
    },
    {
      name: "core-no-node-builtins",
      comment: "packages/core is pure TypeScript: no I/O, no clock, no env.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "core-no-io-libraries",
      comment:
        "packages/core may use zod, and vitest in its tests. Nothing else from npm, so no I/O library can get in.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: {
        dependencyTypesNot: ["local", "core"],
        pathNot: "node_modules/(zod|vitest)/",
      },
    },
    {
      name: "core-no-other-workspace-packages",
      comment: "Everything depends on packages/core, and it depends on nothing of ours.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { path: "^(apps/|packages/(?!core/)|@planner/)" },
    },
    {
      name: "no-unresolvable",
      comment:
        "An import that can't be resolved can't be checked by the rules above, so it isn't allowed either.",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // Build output and the migrations. `target` is Rust's, for the desktop app's shell: it holds a copy of dist.
    exclude: { path: "(^|/)(dist|migrations)/|^apps/desktop/shell/src-tauri/target/" },
    tsPreCompilationDeps: true,
    // The base settings, plus the web app's import alias.
    tsConfig: { fileName: "tsconfig.depcruise.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      mainFields: ["module", "main", "types"],
      extensions: [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"],
    },
  },
};
