import { mcpToolsOf, taskFile, type TerminalProfile } from "@planner/core";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { sampleItems } from "@planner/core/sample";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { readTerminalSecrets, saveNamedSecret } from "./settings";
import { seedSampleData } from "./seed";
import { changeTerminal, deleteTerminal, insertTerminal, listTerminals, readTaskSource, readTerminal, readTerminalManifest, readTerminalTask, terminalsIn, terminalView, type NewTerminal } from "./terminals";
import { createTestDb } from "./test-support";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});

afterEach(async () => {
  await close();
});

const SHELL: TerminalProfile = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [{ as: "TOKEN", secret: "my.token" }], network: "addresses", addresses: [] };
const fresh = (id: string, more: Partial<NewTerminal> = {}): NewTerminal => ({
  id,
  profile: SHELL,
  secrets: SHELL.secrets,
  mcp: {},
  context: "sluis-minikube",
  server: "https://192.0.2.2:8443",
  namespace: "sluis",
  folders: [],
  keepSeconds: 86_400,
  startedAt: new Date("2026-12-13T10:00:00Z"),
  ...more,
});

describe("the terminals I started", () => {
  it("are written down as starting, listed newest first, and read one at a time", async () => {
    const first = await insertTerminal(db, fresh("aaaa"));
    expect(first).toMatchObject({ id: "aaaa", state: "starting", stage: "waiting", hasTask: false, ranTooLong: false, stopped: false, keepSeconds: 86_400 });
    await insertTerminal(db, fresh("bbbb", { startedAt: new Date("2026-12-13T11:00:00Z"), item: { id: "jira:jira/SHOP-14", displayId: "SHOP-14", title: "Checkout fails", system: "jira", type: "Bug", kind: "bug" }, task: "# The task", taskCut: ["A comment is left out."] }));

    expect((await listTerminals(db)).map((terminal) => terminal.id)).toEqual(["bbbb", "aaaa"]);
    const second = await readTerminal(db, "bbbb");
    expect(second?.item?.displayId).toBe("SHOP-14");
    expect(second?.hasTask).toBe(true);
    expect(await readTerminal(db, "none")).toBeNull();
  });

  it("keep the task's file and what went in apart from the list", async () => {
    await insertTerminal(db, fresh("aaaa", { task: "# The task: SHOP-14", taskCut: ["The description's last 12 characters are left out."], manifest: [["shop/a.txt", 3, 1_765_000_000]], folders: [{ name: "shop", path: "/Users/me/shop", files: 1, bytes: 3 }] }));
    await insertTerminal(db, fresh("bbbb"));
    expect(await readTerminalTask(db, "aaaa")).toEqual({ text: "# The task: SHOP-14", cut: ["The description's last 12 characters are left out."] });
    expect(await readTerminalTask(db, "bbbb")).toBeNull();
    expect(await readTerminalTask(db, "none")).toBeNull();
    expect(await readTerminalManifest(db, "aaaa")).toEqual([["shop/a.txt", 3, 1_765_000_000]]);
    expect(await readTerminalManifest(db, "bbbb")).toEqual([]);
    const [listed] = (await listTerminals(db)).filter((terminal) => terminal.id === "aaaa");
    expect(listed).not.toHaveProperty("manifest");
    expect(listed).not.toHaveProperty("task");
    expect(listed?.folders).toEqual([{ name: "shop", path: "/Users/me/shop", files: 1, bytes: 3 }]);
  });

  it("follow a terminal through its life, and say nothing about one that was removed", async () => {
    await insertTerminal(db, fresh("aaaa"));
    expect(await changeTerminal(db, "aaaa", { stage: "fetching", pod: "sluis-aaaa-x7k2p" })).toMatchObject({ state: "starting", stage: "fetching", pod: "sluis-aaaa-x7k2p" });
    expect(await changeTerminal(db, "aaaa", { state: "running", stage: null })).toMatchObject({ state: "running" });
    expect(await readTerminal(db, "aaaa")).not.toHaveProperty("stage");
    const ended = await changeTerminal(db, "aaaa", { state: "ended", endedAt: new Date("2026-12-13T12:00:00Z"), exitCode: 0, rangAt: new Date("2026-12-13T12:00:00Z") });
    expect(ended).toMatchObject({ state: "ended", exitCode: 0 });
    // Nothing to change changes nothing.
    expect(await changeTerminal(db, "aaaa", {})).toMatchObject({ state: "ended" });

    expect((await terminalsIn(db, ["starting", "running"])).map((terminal) => terminal.id)).toEqual([]);
    expect((await terminalsIn(db, ["ended"])).map((terminal) => terminal.id)).toEqual(["aaaa"]);
    expect(await terminalsIn(db, [])).toEqual([]);

    expect(await deleteTerminal(db, "aaaa")).toBe(true);
    expect(await deleteTerminal(db, "aaaa")).toBe(false);
    expect(await changeTerminal(db, "aaaa", { state: "gone" })).toBeNull();
  });

  it("show as the page lists them: the kind as it was, the secrets by name, and whether it wants me", async () => {
    const started = await insertTerminal(db, fresh("aaaa"));
    expect(terminalView(started)).toEqual({
      id: "aaaa",
      kind: "Shell",
      image: "docker.io/library/debian:13",
      command: "bash",
      network: "addresses",
      addresses: [],
      context: "sluis-minikube",
      namespace: "sluis",
      secrets: [{ as: "TOKEN", secret: "my.token" }],
      mcp: {},
      // Kept before config files, the kind as it was then has none.
      configFiles: [],
      folders: [],
      hasTask: false,
      state: "starting",
      stage: "waiting",
      startedAt: "2026-12-13T10:00:00.000Z",
      wantsMe: false,
    });
    // The cluster's address is sluis's to hold a context to, and not the page's.
    expect(JSON.stringify(terminalView(started))).not.toContain("192.0.2.2");

    const rang = await changeTerminal(db, "aaaa", { state: "running", stage: null, rangAt: new Date("2026-12-13T10:05:00Z") });
    expect(rang && terminalView(rang).wantsMe).toBe(true);
    const seen = await changeTerminal(db, "aaaa", { seenAt: new Date("2026-12-13T10:06:00Z") });
    expect(seen && terminalView(seen).wantsMe).toBe(false);
    const again = await changeTerminal(db, "aaaa", { rangAt: new Date("2026-12-13T10:07:00Z") });
    expect(again && terminalView(again).wantsMe).toBe(true);

    const ended = await changeTerminal(db, "aaaa", { state: "ended", endedAt: new Date("2026-12-13T12:00:00Z"), exitCode: 2, stopped: true, networkHeld: false });
    expect(ended && terminalView(ended)).toMatchObject({ state: "ended", exitCode: 2, stopped: true, endedAt: "2026-12-13T12:00:00.000Z", removedAfter: "2026-12-14T12:00:00.000Z", networkHeld: false });
    // One that's gone wants nobody.
    const gone = await changeTerminal(db, "aaaa", { state: "gone", goneAt: new Date("2026-12-14T12:01:00Z") });
    expect(gone && terminalView(gone)).toMatchObject({ state: "gone", goneAt: "2026-12-14T12:01:00.000Z", wantsMe: false });
  });
});

describe("the secrets I added to a terminal", () => {
  const keys = { settings: Buffer.alloc(32, 1), write: Buffer.alloc(32, 2) };
  const now = new Date("2026-12-13T10:00:00Z");

  it("are opened by name, each with the key of the use it was saved for", async () => {
    await saveNamedSecret(db, keys, { name: "claude-code", use: "read", value: "value-for-reading" }, now);
    await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "value-for-changing" }, now);
    const opened = await readTerminalSecrets(db, keys, ["claude-code", "jira.write", "claude-code"]);
    expect(Object.fromEntries(opened.values)).toEqual({ "claude-code": "value-for-reading", "jira.write": "value-for-changing" });
    expect(opened.problems).toEqual([]);
    expect(await readTerminalSecrets(db, keys, [])).toEqual({ values: new Map(), problems: [] });
  });

  it("say what's wrong with one that can't be opened, and give no value for it", async () => {
    await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "value-for-changing" }, now);
    await saveNamedSecret(db, keys, { name: "claude-code", use: "read", value: "value-for-reading" }, now);
    // The jobs' side has no key for a secret that changes: it can't open one for a terminal either.
    const jobs = await readTerminalSecrets(db, { settings: keys.settings }, ["jira.write", "not-saved"]);
    expect(jobs.values.size).toBe(0);
    expect(jobs.problems).toEqual(["The secret jira.write is saved, but this part of sluis has no key to open it.", "No secret is saved as not-saved. Save it in Settings, under Secrets, or leave it out of this start."]);
    // Another data folder's key opens nothing.
    const other = await readTerminalSecrets(db, { settings: Buffer.alloc(32, 9), write: keys.write }, ["claude-code"]);
    expect(other.values.size).toBe(0);
    expect(other.problems).toEqual(["The secret claude-code was sealed with another key than this data folder's, so it can't be opened. Save it again in Settings, under Secrets."]);
    expect(JSON.stringify(other)).not.toContain("value-for");
  });
});

describe("an item for its task's file", () => {
  it("comes with its parents up to the top, its children, its links and its discussion", async () => {
    await seedSampleData(db);
    // An item with a parent, and one with children: both from the sample data.
    const child = sampleItems.find((item) => item.parentId !== undefined);
    if (!child?.parentId) throw new Error("The sample data has no item with a parent.");
    const source = await readTaskSource(db, child.id);
    expect(source?.item.id).toBe(child.id);
    expect(source?.parents[0]?.id).toBe(child.parentId);
    // Up to the top: the last one has no parent.
    expect(source?.parents.at(-1)?.parentId).toBeUndefined();

    const parent = await readTaskSource(db, child.parentId);
    expect(parent?.linked.filter((other) => other.parentId === child.parentId).map((other) => other.id)).toContain(child.id);
    // And it's enough for the file.
    const file = taskFile(parent ?? (() => { throw new Error("no parent"); })(), { at: "2026-12-13T10:00:00.000Z" });
    expect(file.text).toContain("## Children");
    expect(file.text).toContain(child.title);

    expect(await readTaskSource(db, "jira:jira/NONE-1")).toBeNull();
  });
});

describe("migration 0033 (PLAN.md M31)", () => {
  it("turns a terminal's list of MCP servers into each with its tools: sluis's all eleven, as they were then, and none into none", async () => {
    await insertTerminal(db, fresh("with"));
    await insertTerminal(db, fresh("none"));
    // As 0032 left them.
    await db.execute(sql`UPDATE terminals SET mcp = '["sluis"]'::jsonb WHERE id = 'with'`);
    await db.execute(sql`UPDATE terminals SET mcp = '[]'::jsonb WHERE id = 'none'`);
    const file = readFileSync(new URL("../migrations/0033_terminal_mcp_tools.sql", import.meta.url), "utf8");
    for (const statement of file.split("--> statement-breakpoint")) await db.execute(sql.raw(statement));
    expect((await readTerminal(db, "with"))?.mcp).toEqual({ sluis: mcpToolsOf("sluis").map((tool) => tool.name) });
    expect((await readTerminal(db, "none"))?.mcp).toEqual({});
  });
});

describe("migration 0041 (PLAN.md M31, The network)", () => {
  it("turns a terminal's network None into an empty list, without the list its kind still had, and leaves the others", async () => {
    await insertTerminal(db, fresh("none"));
    await insertTerminal(db, { ...fresh("listed"), profile: { ...SHELL, addresses: ["192.0.2.1"] } });
    await insertTerminal(db, { ...fresh("open"), profile: { ...SHELL, network: "internet", addresses: ["192.0.2.1"] } });
    // As a sluis before it kept one.
    await db.execute(sql`UPDATE terminals SET profile = profile || '{"network":"none","addresses":["192.0.2.1"]}'::jsonb WHERE id = 'none'`);
    const file = readFileSync(new URL("../migrations/0041_network_none_is_an_empty_list.sql", import.meta.url), "utf8");
    await db.execute(sql.raw(file));
    const network = async (id: string) => {
      const { profile } = (await readTerminal(db, id))!;
      return [profile.name, profile.network, profile.addresses];
    };
    expect(await network("none")).toEqual(["Shell", "addresses", []]);
    expect(await network("listed")).toEqual(["Shell", "addresses", ["192.0.2.1"]]);
    expect(await network("open")).toEqual(["Shell", "internet", ["192.0.2.1"]]);
  });
});
