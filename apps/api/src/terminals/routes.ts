/**
 * The terminals' routes (PLAN.md M31), on the public port only, which answers the app's own
 * window and nothing else. This folder is the one place in sluis that uses the cluster's client
 * (`packages/clusters`; CLAUDE.md, hard rule 9, held by .dependency-cruiser.cjs): the agent, its
 * tools, the background jobs and the agent's port never reach it.
 *
 * So far, the settings page's part: GET /api/terminals/clusters lists the contexts of kubectl's
 * files and asks the enabled ones whether they answer; POST /api/terminals/clusters/look asks
 * one I'm about to enable, on my click on its switch; GET /api/terminals/namespace-file hands
 * out the file that makes a namespace ready. None of them changes a setting or a cluster, and
 * no answer holds a sign-in. While terminals are switched off, no cluster is asked anything.
 */
import path from "node:path";
import { enabledContextSchema, NAMESPACE_FILE_NAME, type ClusterLook, type ClustersView, type SettingsValues } from "@planner/core";
import { clustersOfKubectl, namespaceFile, pretendClusters, sameAddress, type Clusters } from "@planner/clusters";
import type { Hono } from "hono";
import { jsonBody } from "../input";
import { clustersView, lookAt } from "./clusters-view";

export interface TerminalRouteDeps {
  /** The settings in use. */
  values: () => SettingsValues;
  /** The app runs on sample data (CONNECTORS_MODE=fixtures): the clusters are pretend ones too, and no cluster is reached. */
  sampleData: boolean;
  /** The clusters, when they're neither kubectl's nor the pretend ones: a test's. */
  clusters?: Clusters;
}

const OFF = "Terminals are switched off. Switch them on in Settings, under Terminals.";

export function registerTerminalRoutes(app: Hono, deps: TerminalRouteDeps): void {
  const clusters = deps.clusters ?? (deps.sampleData ? pretendClusters() : clustersOfKubectl());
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
}
