/**
 * The terminals' routes for the settings page (routes.ts; PLAN.md M31), on the pretend cluster:
 * which contexts are listed and what each row says, that only an enabled context's cluster is
 * asked anything and none while terminals are off, the look before a context is enabled, and
 * the namespace's file.
 */
import { clustersViewSchema, DEFAULT_SETTINGS, type SettingsValues } from "@planner/core";
import { KubeconfigError, pretendClusters, type Clusters } from "@planner/clusters";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { registerTerminalRoutes } from "./routes";

const ADDRESS = "https://pretend.example.com:6443";
const READY = { name: "sluis-pretend", server: ADDRESS };

function appWith(settings: Partial<SettingsValues>, clusters?: Clusters) {
  const app = new Hono();
  registerTerminalRoutes(app, { values: () => ({ ...DEFAULT_SETTINGS, ...settings }), sampleData: true, ...(clusters ? { clusters } : {}) });
  const view = async () => clustersViewSchema.parse(await (await app.request("/api/terminals/clusters")).json());
  const look = (body: unknown) => app.request("/api/terminals/clusters/look", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { app, view, look };
}
const ON = { "terminals.enabled": true } as const;

/** Clusters that count how often one is asked, on top of the pretend ones. */
function counting(): { clusters: Clusters; asked: string[] } {
  const pretend = pretendClusters();
  const asked: string[] = [];
  return {
    asked,
    clusters: {
      read: pretend.read,
      on: (files, context) => {
        asked.push(context.name);
        return pretend.on(files, context);
      },
    },
  };
}

describe("GET /api/terminals/clusters", () => {
  it("lists the contexts of kubectl's files, each with where it is and how it signs in", async () => {
    const view = await appWith(ON).view();
    expect(view.files).toEqual([{ path: "~/.kube/config" }]);
    expect(view).toMatchObject({ namespace: "sluis", namespaceFile: "sluis-namespace.yaml" });
    expect(view.contexts.map((row) => row.name)).toEqual(["sluis-pretend", "pretend", "work"]);
    expect(view.contexts[0]).toEqual({
      name: "sluis-pretend",
      cluster: "pretend",
      user: "pretend",
      server: ADDRESS,
      namespace: "sluis",
      file: "~/.kube/config",
      signIn: ["token"],
      tokenRunsOut: "2027-06-01T00:00:00.000Z",
      enabled: false,
      moved: false,
    });
  });

  it("names the program a context signs in through, which sluis doesn't run", async () => {
    const work = (await appWith(ON).view()).contexts.find((row) => row.name === "work");
    expect(work).toMatchObject({ signIn: ["program"], cant: "It signs in through a program, aws, which sluis doesn't run yet.", enabled: false });
  });

  it("asks only an enabled context's cluster whether it answers and is made ready", async () => {
    const { clusters, asked } = counting();
    const view = await appWith({ ...ON, "terminals.contexts": [READY] }, clusters).view();
    expect(asked).toEqual(["sluis-pretend"]);
    expect(view.contexts.map((row) => [row.name, row.enabled, row.state])).toEqual([["sluis-pretend", true, "ready"], ["pretend", false, undefined], ["work", false, undefined]]);
  });

  it("asks no cluster anything while terminals are switched off", async () => {
    const { clusters, asked } = counting();
    const view = await appWith({ "terminals.contexts": [READY] }, clusters).view();
    expect(asked).toEqual([]);
    expect(view.contexts[0]).toMatchObject({ enabled: true, moved: false });
    expect(view.contexts[0]?.state).toBeUndefined();
  });

  it("doesn't use a context whose address is no longer the one I enabled", async () => {
    const { clusters, asked } = counting();
    const view = await appWith({ ...ON, "terminals.contexts": [{ name: "sluis-pretend", server: "https://elsewhere.example.com" }] }, clusters).view();
    expect(asked).toEqual([]);
    expect(view.contexts[0]).toMatchObject({ enabled: true, moved: true, server: ADDRESS });
    expect(view.contexts[0]?.state).toBeUndefined();
  });

  it("keeps a context I enabled that kubectl's file no longer has, so it can be switched off", async () => {
    const view = await appWith({ ...ON, "terminals.contexts": [{ name: "old", server: "https://old.example.com" }] }).view();
    expect(view.contexts.at(-1)).toMatchObject({ name: "old", server: "https://old.example.com", enabled: true, cant: "kubectl's file no longer has this context." });
  });

  it("says what kubectl's file said when a context can't be read for a look", async () => {
    const pretend = pretendClusters();
    const clusters: Clusters = {
      read: pretend.read,
      on: () => ({ ...pretend.on([], READY), look: async () => Promise.reject(new KubeconfigError("sluis can't use the context sluis-pretend: the file kubectl's file names for its client key couldn't be read.")) }),
    };
    const view = await appWith({ ...ON, "terminals.contexts": [READY] }, clusters).view();
    expect(view.contexts[0]).toMatchObject({ state: "silent", said: "sluis can't use the context sluis-pretend: the file kubectl's file names for its client key couldn't be read." });
  });

  it("writes the files as the variable KUBECONFIG does on this system", async () => {
    expect((await appWith({ ...ON, "terminals.kubeconfig": ["~/.kube/config", "~/.kube/homelab.yaml"] }).view()).separator).toBe(process.platform === "win32" ? ";" : ":");
  });
});

describe("POST /api/terminals/clusters/look, on my click on a context's switch", () => {
  it("says a namespace is made ready, or that it isn't", async () => {
    const { look } = appWith(ON);
    expect(await (await look(READY)).json()).toEqual({ state: "ready" });
    expect(await (await look({ name: "pretend", server: ADDRESS })).json()).toEqual({ state: "notReady" });
  });

  it("looks at no cluster while terminals are switched off", async () => {
    const { clusters, asked } = counting();
    const answer = await appWith({}, clusters).look(READY);
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "Terminals are switched off. Switch them on in Settings, under Terminals." });
    expect(asked).toEqual([]);
  });

  it("refuses a context kubectl's file doesn't have, one sluis can't use, and one at another address than the list showed", async () => {
    const { clusters, asked } = counting();
    const { look } = appWith(ON, clusters);
    expect((await look({ name: "nowhere", server: ADDRESS })).status).toBe(404);
    const work = await look({ name: "work", server: "https://k8s.work.example.com" });
    expect(work.status).toBe(409);
    expect(await work.json()).toEqual({ error: "sluis can't use the context work: It signs in through a program, which sluis doesn't run yet." });
    expect((await look({ name: "sluis-pretend", server: "https://elsewhere.example.com" })).status).toBe(409);
    expect((await look({ name: "sluis-pretend" })).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe("GET /api/terminals/namespace-file", () => {
  it("hands out the file as a download, also while terminals are off", async () => {
    const answer = await appWith({}).app.request("/api/terminals/namespace-file");
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-disposition")).toBe('attachment; filename="sluis-namespace.yaml"');
    expect(answer.headers.get("content-type")).toBe("application/yaml; charset=utf-8");
    const text = await answer.text();
    expect(text).toContain("kind: Namespace");
    expect(text).toContain("name: sluis-nothing-by-itself");
  });
});
