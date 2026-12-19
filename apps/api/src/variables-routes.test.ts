/**
 * The variables' routes (variables-routes.ts; PLAN.md M38) on a real settings store in a folder
 * of this test's own: what's listed, a change of one of mine and what follows it, what's
 * refused, and opening the file.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { settingsViewSchema, variablesViewSchema } from "@planner/core";
import { confirmedSettings, saveNamedSecret, type Db, type SettingsKeys } from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { openSettingsStore, type SettingsStore } from "@planner/settings";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { createApplier } from "./apply/applier";
import { createEventHub } from "./events";

const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
const machine = () => Promise.resolve({ address: "192.0.2.10", clusterAddress: "192.0.2.1", name: "planner", user: "sanne", home: "/Users/sanne", system: "macos" as const });

let db: Db;
let close: () => Promise<void>;
let folder: string;
let store: SettingsStore;
let followed: number;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-variables-routes-"));
  store = await openSettingsStore({ folder, watch: false, machine, confirmed: confirmedSettings(db) });
  followed = 0;
});
afterEach(async () => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

function app(open?: (file: string) => Promise<void>) {
  return createPublicApp({
    db,
    env: {},
    events: createEventHub(),
    sync: { requestSync: async () => "queued", stop: async () => {} },
    applier: createApplier({ db, writers: {}, log: () => {} }),
    settings: { keys, sampleData: false, store, followed: async () => void (followed += 1), ...(open ? { open } : {}) },
  });
}
const ask = (method: string, at: string, body?: unknown, target = app()) =>
  target.request(at, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const viewOf = async (response: Response) => variablesViewSchema.parse(await response.json());
const errorOf = async (response: Response) => ((await response.json()) as { error: string }).error;

describe("the variables' routes", () => {
  it("list sluis's own with what they are now, and no file is made for it", async () => {
    const view = await viewOf(await ask("GET", "/api/variables"));
    expect(view).toMatchObject({ file: path.join(folder, "variables.jsonc"), canOpen: false, problems: [] });
    expect(view.variables.every((variable) => variable.system && variable.description && variable.usedBy.length === 0)).toBe(true);
    expect(Object.fromEntries(view.variables.map(({ name, value }) => [name, value]))).toMatchObject({ "machine.clusterAddress": "192.0.2.1", "machine.address": "192.0.2.10", "machine.user": "sanne", "sluis.chatAddress": null });
    expect(existsSync(view.file)).toBe(false);
  });

  it("change one of mine: the setting that names it follows, keeps its name in the file, and it's listed with who uses it", async () => {
    const saved = await viewOf(await ask("PUT", "/api/variables/model.host", { value: " models.example.com " }));
    expect(saved.variables[0]).toEqual({ name: "model.host", value: "models.example.com", system: false, usedBy: [] });
    expect(followed).toBe(1);
    const settings = settingsViewSchema.parse(await (await ask("PATCH", "/api/settings", { set: { "ai.chat.address": "https://${variable:model.host}/v1" } })).json());
    expect(settings.values["ai.chat.address"]).toBe("https://models.example.com/v1");
    expect(settings.written).toEqual({ "ai.chat.address": "https://${variable:model.host}/v1" });

    const changed = await viewOf(await ask("PUT", "/api/variables/model.host", { value: "other.example.com" }));
    expect(changed.variables[0]).toMatchObject({ value: "other.example.com", usedBy: [{ id: "ai.chat.address", title: "Chat model: address" }] });
    const after = settingsViewSchema.parse(await (await ask("GET", "/api/settings")).json());
    expect(after).toMatchObject({ held: {}, problems: [], values: { "ai.chat.address": "https://other.example.com/v1" } });

    // Taken out while a setting names it: listed as missing, to add where it shows.
    expect((await viewOf(await ask("DELETE", "/api/variables/model.host"))).variables[0]).toMatchObject({ name: "model.host", value: null, system: false, usedBy: [{ id: "ai.chat.address" }] });
  });

  it("refuse sluis's own names, a value that names another, one a setting can't be used with, and a saved secret's", async () => {
    for (const [name, value] of [["machine.address", "192.0.2.3"], ["model.host", "${variable:machine.name}"], ["model.host", ""]] as const) {
      expect([name, (await ask("PUT", `/api/variables/${name}`, { value })).status]).toEqual([name, 409]);
    }
    await saveNamedSecret(db, keys, { name: "jira.read", value: "a-made-up-token", use: "read" }, new Date());
    const refused = await ask("PUT", "/api/variables/model.host", { value: "https://a-made-up-token@example.com" });
    expect(refused.status).toBe(400);
    const said = await errorOf(refused);
    expect(said).toContain("${secret:name}");
    expect(said).not.toContain("a-made-up-token");
    expect(existsSync(path.join(folder, "variables.jsonc"))).toBe(false);
    expect(followed).toBe(0);
  });

  it("open the file in this computer's editor, made first when there's none", async () => {
    expect((await ask("POST", "/api/variables/open")).status).toBe(404);
    const opened: string[] = [];
    const answer = await ask("POST", "/api/variables/open", undefined, app(async (file) => void opened.push(file)));
    expect(answer.status).toBe(200);
    expect(opened).toEqual([path.join(folder, "variables.jsonc")]);
    expect(readFileSync(opened[0]!, "utf8")).toContain("variables.schema.json");
  });
});
