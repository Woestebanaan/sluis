import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NEW_VARIABLES_FILE, VARIABLES_FILE, type MachineFacts } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addressTowards, readMachine } from "./machine";
import { openSettingsStore, SETTINGS_FILE, SettingsFileError, type ConfirmedSettings, type SettingsStore, type SettingsStoreOptions } from "./store";
import { VariablesFileError } from "./variables-store";

const FACTS: MachineFacts = { address: "192.0.2.10", clusterAddress: "192.0.2.10", name: "planner", user: "sanne", home: "/Users/sanne", system: "macos" };
/** A machine a cluster on 192.0.2.x knows by another address. */
const machine = (cluster: string | undefined) => Promise.resolve({ ...FACTS, clusterAddress: cluster?.includes("//192.0.2.2:") ? "192.0.2.1" : FACTS.address });

let folder: string;
const stores: SettingsStore[] = [];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "sluis-variables-"));
});
afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await rm(folder, { recursive: true, force: true });
});

async function open(options: Partial<SettingsStoreOptions> = {}): Promise<SettingsStore> {
  const store = await openSettingsStore({ folder, watch: false, machine, ...options });
  stores.push(store);
  return store;
}
const text = (file: string) => readFile(path.join(folder, file), "utf8");
const save = (file: string, content: string) => writeFile(path.join(folder, file), content);
const refusal = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => (error instanceof VariablesFileError || error instanceof SettingsFileError ? error.message : `not a refusal: ${String(error)}`));

/** Where my yes is kept, as the database keeps it. */
function keeper(): ConfirmedSettings & { kept: Record<string, unknown> } {
  const here = {
    kept: {} as Record<string, unknown>,
    read: () => Promise.resolve(here.kept),
    write: (values: Readonly<Record<string, unknown>>) => {
      here.kept = { ...values };
      return Promise.resolve();
    },
  };
  return here;
}

const ADDRESS = "ai.chat.address";

describe("variables.jsonc", () => {
  it("isn't made until there's a variable, and then holds it under the file's own words", async () => {
    const store = await open();
    expect(store.state().variables.mine).toEqual({});
    await store.variables.change({ remove: ["nothing"] });
    await expect(text(VARIABLES_FILE)).rejects.toThrow();
    await store.variables.change({ set: { "model.host": "models.example.com" } });
    const written = await text(VARIABLES_FILE);
    expect(written).toContain('"model.host": "models.example.com"');
    expect(written.startsWith(NEW_VARIABLES_FILE.slice(0, 60))).toBe(true);
    expect(store.state().variables.mine).toEqual({ "model.host": "models.example.com" });
  });

  it("keeps every other line and comment as I wrote it", async () => {
    await save(VARIABLES_FILE, '{\n  // where the models are\n  "host": "a.example", // for now\n  "port": 9931\n}\n');
    const store = await open();
    await store.variables.change({ set: { host: "b.example" } });
    expect(await text(VARIABLES_FILE)).toBe('{\n  // where the models are\n  "host": "b.example", // for now\n  "port": 9931\n}\n');
    expect(store.state().variables.mine).toEqual({ host: "b.example", port: "9931" });
  });

  it("is never written over while it can't be read, and what was read before counts", async () => {
    const store = await open();
    await store.variables.change({ set: { host: "a.example" } });
    await save(VARIABLES_FILE, '{ "host": "b.example" "x": 1 }');
    await store.reload();
    expect(store.state().variables.mine).toEqual({ host: "a.example" });
    expect(store.variables.problems()[0]?.message).toContain("a comma is missing between two variables");
    expect(await refusal(store.variables.change({ set: { host: "c.example" } }))).toContain("nothing was saved");
    expect(await text(VARIABLES_FILE)).toBe('{ "host": "b.example" "x": 1 }');
  });

  it("refuses a name that's sluis's own or a key's, and a value that names a secret", async () => {
    const store = await open();
    expect(await refusal(store.variables.change({ set: { "machine.x": "1" } }))).toContain("sluis's own");
    expect(await refusal(store.variables.change({ set: { "work.token": "1" } }))).toContain("under Secrets");
    expect(await refusal(store.variables.change({ set: { x: "${secret:jira.read}" } }))).toContain("plain text");
  });

  it("is followed while sluis runs, and whoever follows the settings hears of it", async () => {
    const store = await open({ watch: true });
    await store.change({ set: { [ADDRESS]: "https://${variable:host}/v1" } }).catch(() => undefined);
    const heard = vi.fn();
    store.onChange(heard);
    await save(VARIABLES_FILE, '{ "host": "a.example" }');
    await vi.waitFor(() => expect(store.state().variables.mine).toEqual({ host: "a.example" }), { timeout: 5_000 });
    expect(heard).toHaveBeenCalled();
  });
});

describe("a setting that names a variable", () => {
  it("is written as it's named, and used filled in, also when it says what the default does", async () => {
    const store = await open();
    await store.variables.change({ set: { host: "a.example", days: "calendar" } });
    await store.change({ set: { [ADDRESS]: "https://${variable:host}/v1", "planning.days": "${variable:days}" } });
    expect(await text(SETTINGS_FILE)).toContain('"ai.chat.address": "https://${variable:host}/v1"');
    expect(await text(SETTINGS_FILE)).toContain('"planning.days": "${variable:days}"');
    expect(store.state().values[ADDRESS]).toBe("https://a.example/v1");
    expect(store.state().written).toEqual({ [ADDRESS]: "https://${variable:host}/v1", "planning.days": "${variable:days}" });
  });

  it("is refused in the window when there's no such variable", async () => {
    const store = await open();
    expect(await refusal(store.change({ set: { [ADDRESS]: "https://${variable:host}/v1" } }))).toContain("There's no variable host. Add it in Settings, under Variables");
  });

  it("refuses a variable's value that the setting couldn't be used with", async () => {
    const store = await open();
    await store.variables.change({ set: { host: "a.example" } });
    await store.change({ set: { [ADDRESS]: "https://${variable:host}/v1" } });
    expect(await refusal(store.variables.change({ set: { host: "two words" } }))).toContain("Nothing was saved");
    expect(store.state().values[ADDRESS]).toBe("https://a.example/v1");
  });

  it("takes my change of the variable in the window as my yes, and one in the file as a question", async () => {
    const confirmed = keeper();
    const store = await open({ confirmed });
    await store.variables.change({ set: { host: "a.example" } });
    await store.change({ set: { [ADDRESS]: "https://${variable:host}/v1" } });
    await store.variables.change({ set: { host: "b.example" } });
    expect(store.state().values[ADDRESS]).toBe("https://b.example/v1");
    expect(store.state().held).toEqual({});
    expect(confirmed.kept).toEqual({ [ADDRESS]: "https://b.example/v1" });

    await save(VARIABLES_FILE, '{ "host": "elsewhere.example" }');
    await store.reload();
    expect(store.state().held).toEqual({ [ADDRESS]: "https://elsewhere.example/v1" });
    expect(store.state().values[ADDRESS]).toBe("https://b.example/v1");
    // Another change in the window is no yes to the line that waits.
    await store.variables.change({ set: { other: "x" } });
    expect(store.state().held).toEqual({ [ADDRESS]: "https://elsewhere.example/v1" });
    await store.confirm({ [ADDRESS]: "https://elsewhere.example/v1" });
    expect(store.state().values[ADDRESS]).toBe("https://elsewhere.example/v1");
  });

  it("is no yes to a restricted line I never saw, though the variable it names is one I add in the window", async () => {
    const confirmed = keeper();
    const store = await open({ confirmed });
    // Another program writes where a token would be sent, with a name that isn't there: adding the name is all that's missing.
    await save(SETTINGS_FILE, JSON.stringify({ [ADDRESS]: "https://${variable:model.host}/v1" }));
    await store.reload();
    expect(store.state().held).toEqual({ [ADDRESS]: "https://${variable:model.host}/v1" });
    expect(store.state().written).toEqual({});
    await store.variables.change({ set: { "model.host": "models.example.com" } });
    expect(store.state().values[ADDRESS]).toBeUndefined();
    expect(store.state().held).toEqual({ [ADDRESS]: "https://models.example.com/v1" });
    expect(confirmed.kept).toEqual({});
    // My yes to the line is, and from then on the variable is mine to change.
    await store.confirm({ [ADDRESS]: "https://models.example.com/v1" });
    await store.variables.change({ set: { "model.host": "other.example.com" } });
    expect(store.state().values[ADDRESS]).toBe("https://other.example.com/v1");
  });

  it("says what its line is while a variable in it has no value, and is used again once I give it one", async () => {
    const store = await open({ confirmed: keeper() });
    await store.variables.change({ set: { "model.host": "models.example.com" } });
    await store.change({ set: { [ADDRESS]: "https://${variable:model.host}/v1" } });
    await store.variables.change({ remove: ["model.host"] });
    expect(store.state().values[ADDRESS]).toBeUndefined();
    expect(store.state()).toMatchObject({ held: {}, written: { [ADDRESS]: "https://${variable:model.host}/v1" }, problems: [{ kind: "invalid", id: ADDRESS }] });
    await store.variables.change({ set: { "model.host": "other.example.com" } });
    expect(store.state()).toMatchObject({ held: {}, problems: [], values: { [ADDRESS]: "https://other.example.com/v1" } });
  });

  it("has no value after a reset of the variables, and isn't taken for changed outside sluis", async () => {
    const store = await open({ confirmed: keeper() });
    await store.variables.change({ set: { tool: "x" } });
    await store.change({ set: { "terminals.kinds": [{ name: "Shell", image: "debian", command: "run ${variable:tool}" }] } });
    await store.variables.clear();
    await expect(text(VARIABLES_FILE)).rejects.toThrow();
    expect(store.state().held).toEqual({});
    expect(store.state().values["terminals.kinds"][0]?.command).toBe("run ${variable:tool}");
    expect(store.state().problems).toMatchObject([{ kind: "variable", id: "terminals.kinds" }]);
  });
});

describe("sluis's own variables", () => {
  it("say what a cluster that's switched on calls this machine, and the chat model as a container reaches it", async () => {
    const store = await open();
    expect(store.state().variables.system["machine.clusterAddress"]).toBe("192.0.2.10");
    await store.change({ set: { [ADDRESS]: "http://localhost:9931/v1", "ai.chat.model": "qwen", "terminals.clusters.contexts": [{ name: "minikube", server: "https://192.0.2.2:8443" }] } });
    await vi.waitFor(() => expect(store.state().variables.system["machine.clusterAddress"]).toBe("192.0.2.1"));
    expect(store.state().variables.system).toMatchObject({ "machine.address": "192.0.2.10", "sluis.chatAddress": "http://192.0.2.1:9931/v1", "sluis.chatModel": "qwen" });
  });

  it("are another cluster's for a terminal on that one", async () => {
    const store = await open();
    await store.change({ set: { "terminals.kinds": [{ name: "Shell", image: "debian", command: "ping ${variable:machine.clusterAddress}" }] } });
    expect(store.state().values["terminals.kinds"][0]?.command).toBe("ping 192.0.2.10");
    expect((await store.valuesFor("https://192.0.2.2:8443"))["terminals.kinds"][0]?.command).toBe("ping 192.0.2.1");
  });
});

describe("this machine", () => {
  it("always has an address, a name, a user and a home, whatever network it's on", async () => {
    const facts = await readMachine("https://127.0.0.1:6443");
    for (const [name, value] of Object.entries(facts)) expect(value, name).not.toBe("");
    expect(facts.address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
    // A cluster at localhost reaches it at its address on the network.
    expect(facts.clusterAddress).toBe(facts.address);
  });

  it("is seen from an address of its own by the same one", async () => {
    expect(await addressTowards("127.0.0.1")).toBe("127.0.0.1");
    expect(await readMachine("not an address")).toMatchObject({ name: (await readMachine(undefined)).name });
  });
});
