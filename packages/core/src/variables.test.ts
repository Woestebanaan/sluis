import { describe, expect, it } from "vitest";
import { checkSetting, resolveSettings } from "./settings-layers";
import { SETTINGS } from "./settings-list";
import { TERMINAL_PROFILE_TEMPLATES, type TerminalProfile } from "./terminals";
import {
  asWritten,
  brokenVariableReference,
  chatVariables,
  fillVariables,
  machineVariables,
  NEW_VARIABLES_FILE,
  readVariables,
  SYSTEM_VARIABLES,
  variableNameProblem,
  variablesJsonSchema,
  variablesNamedIn,
  variableUsers,
  variablesView,
  type MachineFacts,
} from "./variables";

const FACTS: MachineFacts = { address: "192.0.2.10", clusterAddress: "192.0.2.1", name: "planner", user: "sanne", home: "/Users/sanne", system: "macos" };
const CHAT = { address: "http://localhost:9931/v1", model: "qwen4-35b" };
const system = { ...machineVariables(FACTS), ...chatVariables(CHAT, FACTS) };
const shell: TerminalProfile = { name: "Shell", image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] };

describe("naming a variable", () => {
  it("finds every one a value names, anywhere in it, and fills in the ones there are", () => {
    const value = { url: "http://${variable:host}:1/${variable:path}", list: ["${variable:host}", 3, null], on: true };
    expect(variablesNamedIn(value)).toEqual(["host", "path"]);
    expect(fillVariables(value, { host: "a.example" })).toEqual({ url: "http://a.example:1/${variable:path}", list: ["a.example", 3, null], on: true });
  });

  it("fills a value in once, so one that looks like a reference is left as it is", () => {
    expect(fillVariables("${variable:a}", { a: "${variable:b}", b: "no" })).toBe("${variable:b}");
    // Nothing of an object's own is a variable.
    expect(fillVariables("${variable:constructor}", {})).toBe("${variable:constructor}");
  });

  it("writes a value as JSON has it in a config file that's JSON, and as it is in any other", () => {
    const home = { home: "C:\\Users\\sanne" };
    const json = fillVariables({ path: "~/a.json", text: '{ "at": "${variable:home}" }' }, home);
    expect(JSON.parse(json.text)).toEqual({ at: "C:\\Users\\sanne" });
    expect(fillVariables({ path: "~/a.conf", text: "at=${variable:home}" }, home).text).toBe("at=C:\\Users\\sanne");
  });

  it("writes the chat model's context as a number in a config file that's JSON, where it has the quotes to itself", () => {
    const values = { "sluis.chatContext": "131072", mine: "5" };
    const filled = (text: string, path = "~/a.json") => fillVariables({ path, text }, values).text;
    const text = '{ "size": "${variable:sluis.chatContext}", "words": "at most ${variable:sluis.chatContext}", "said": "\\"${variable:sluis.chatContext}", "mine": "${variable:mine}", "${variable:sluis.chatContext}" : 1 }';
    expect(JSON.parse(filled(text))).toEqual({ size: 131_072, words: "at most 131072", said: '"131072', mine: "5", "131072": 1 });
    expect(filled('size = "${variable:sluis.chatContext}"', "~/a.toml")).toBe('size = "131072"');
    // Without a value it stays, as any other does.
    expect(fillVariables({ path: "~/a.json", text }, {}).text).toBe(text);
  });

  it("tells a mistyped reference from a shell's own", () => {
    expect(brokenVariableReference(["${variable:a b}"])).toBe(true);
    expect(brokenVariableReference("${variable:")).toBe(true);
    expect(brokenVariableReference("echo ${variable:-none} ${variable:ok}")).toBe(false);
  });

  it("puts the references back in a checked value, with what the check added", () => {
    expect(asWritten({ a: " ${variable:x} ", b: " y " }, { a: "1", b: "y", c: [] })).toEqual({ a: " ${variable:x} ", b: "y", c: [] });
    // A list the check made shorter has no place for each one.
    expect(asWritten(["${variable:x}", "1"], ["1"])).toEqual(["${variable:x}", "1"]);
  });
});

describe("sluis's own variables", () => {
  it("gives each one it lists a value, the chat model's with this machine as a container reaches it", () => {
    expect(Object.keys(system).sort()).toEqual(Object.keys(SYSTEM_VARIABLES).sort());
    expect(system).toMatchObject({ "sluis.chatAddress": "http://192.0.2.1:9931/v1", "sluis.chatServer": "192.0.2.1:9931", "sluis.chatModel": "qwen4-35b", "sluis.chatContext": "64000" });
    expect(chatVariables({ ...CHAT, context: 131_072 }, FACTS)["sluis.chatContext"]).toBe("131072");
    expect(chatVariables({ address: "http://[::1]:8080/v1" }, FACTS)["sluis.chatAddress"]).toBe("http://192.0.2.1:8080/v1");
    expect(chatVariables({ address: "https://models.example.com/v1" }, FACTS)).toEqual({ "sluis.chatAddress": "https://models.example.com/v1", "sluis.chatServer": "models.example.com:443" });
    expect(chatVariables({}, FACTS)).toEqual({});
  });

  it("keeps their names, and one that reads like a key's, from being mine", () => {
    expect(variableNameProblem("model.host")).toBeUndefined();
    expect(variableNameProblem("machine.mine")).toContain("sluis's own");
    expect(variableNameProblem("Sluis.x")).toContain("sluis's own");
    expect(variableNameProblem("work.token")).toContain("under Secrets");
    expect(variableNameProblem("two words")).toContain("letters, digits");
  });
});

describe("variables.jsonc", () => {
  it("is what docs/variables.schema.json shows, and a new one starts empty", async () => {
    await expect(`${JSON.stringify(variablesJsonSchema(), null, 2)}\n`).toMatchFileSnapshot("../../../docs/variables.schema.json");
    expect(NEW_VARIABLES_FILE).toContain("${variable:name}");
  });

  it("has its schema take and refuse the names the reading does", () => {
    const pattern = new RegExp((variablesJsonSchema().propertyNames as { pattern: string }).pattern);
    for (const name of ["$schema", "model.host", "a"]) expect(pattern.test(name), name).toBe(true);
    for (const name of ["machine.x", "sluis.x", "a b", ""]) expect(pattern.test(name), name).toBe(false);
  });

  it("uses the lines that pass and says what's wrong with the others, never their value", () => {
    const read = readVariables({ $schema: "./x", host: " a.example ", port: 9931, "api.token": "sk-123", list: ["x"], other: "${secret:jira.read}", empty: " " });
    expect(read.variables).toEqual({ host: "a.example", port: "9931" });
    expect(read.problems.map((problem) => problem.name)).toEqual(["api.token", "list", "other", "empty"]);
    expect(JSON.stringify(read.problems)).not.toContain("sk-123");
  });
});

describe("a setting that names a variable", () => {
  const mine = { host: "models.example.com" };
  const read = (file: Record<string, unknown>, more: { confirmed?: Record<string, unknown>; mine?: Record<string, string>; system?: Record<string, string> } = {}) =>
    resolveSettings(SETTINGS, { file, variables: { mine: more.mine ?? mine, system: more.system ?? system }, ...(more.confirmed ? { confirmed: more.confirmed } : {}) });

  it("is checked and used with the value in it, and kept as it's written", () => {
    const { values, written, problems } = read({ "ai.chat.address": "https://${variable:host}/v1", "ai.chat.model": "m" });
    expect(values["ai.chat.address"]).toBe("https://models.example.com/v1");
    expect(written).toEqual({ "ai.chat.address": "https://${variable:host}/v1" });
    expect(problems).toEqual([]);
  });

  it("isn't used while it's one text and the variable has no value", () => {
    const { values, problems } = read({ "ai.chat.model": "${variable:nope}" });
    expect(values["ai.chat.model"]).toBeUndefined();
    expect(problems).toMatchObject([{ kind: "invalid", id: "ai.chat.model" }]);
    expect(problems[0]?.message).toContain("There's no variable nope.");
  });

  it("keeps the other kinds of terminal in use when one names a variable without a value, in its network too", () => {
    const qwen = TERMINAL_PROFILE_TEMPLATES.at(-1)!;
    const { values, problems } = read({ "terminals.kinds": [shell, qwen] }, { system: machineVariables(FACTS) });
    expect(values["terminals.kinds"].map((kind) => kind.name)).toEqual(["Shell", "Qwen Code"]);
    expect(variablesNamedIn(values["terminals.kinds"][1])).toEqual(["sluis.chatAddress", "sluis.chatModel", "sluis.chatContext", "sluis.chatServer"]);
    expect(problems).toMatchObject([{ kind: "variable", id: "terminals.kinds" }]);
    expect(problems[0]?.message).toContain("choose a chat model in Settings, under AI");
  });

  it("reads a kind saved with the network None as one that lists nothing, its earlier list's variable too, and asks for no yes by that", () => {
    const file = { "terminals.kinds": [{ ...shell, network: "none", addresses: ["${variable:host}"], command: "ssh ${variable:host}" }] };
    // What I said yes to, as a sluis with None kept it: my own variables filled in.
    const confirmed = { "terminals.kinds": [{ ...shell, network: "none", addresses: ["models.example.com"], command: "ssh models.example.com" }] };
    const { values, written, held, problems } = read(file, { confirmed });
    expect(values["terminals.kinds"]).toEqual([{ ...shell, command: "ssh models.example.com" }]);
    // As the page has it to change: the list is empty there too, so a change of the kind doesn't bring it back.
    expect(written["terminals.kinds"]).toEqual([{ ...shell, command: "ssh ${variable:host}" }]);
    expect([held, problems]).toEqual([{}, []]);
  });

  it("never takes a secret's place", () => {
    expect(read({ "ai.chat.key": "${variable:host}" }).problems).toMatchObject([{ kind: "secret" }]);
    expect(checkSetting(SETTINGS, "ai.mcp.servers", { one: { command: "x", env: { API_KEY: "${variable:host}" } } }, { mine, system })).toHaveProperty("problem");
  });

  it("counts under my yes while my variable holds what it held then, and waits for another when it doesn't", () => {
    const file = { "ai.chat.address": "https://${variable:host}/v1" };
    const asks = read(file).asks["ai.chat.address"];
    expect(asks).toBe("https://models.example.com/v1");
    const confirmed = { "ai.chat.address": asks };
    expect(read(file, { confirmed }).held).toEqual({});
    const moved = read(file, { confirmed, mine: { host: "elsewhere.example" } });
    expect(moved.held).toEqual({ "ai.chat.address": "https://elsewhere.example/v1" });
    // What I said yes to still counts: the token goes where it went.
    expect(moved.values["ai.chat.address"]).toBe("https://models.example.com/v1");
  });

  it("follows the machine without another yes, and is asked about by sluis's names", () => {
    const file = { "terminals.kinds": [{ ...shell, command: "ping ${variable:machine.address}" }] };
    const confirmed = { "terminals.kinds": read(file).asks["terminals.kinds"] };
    expect(confirmed["terminals.kinds"]).toMatchObject([{ command: "ping ${variable:machine.address}" }]);
    const after = read(file, { confirmed, system: { ...system, "machine.address": "198.51.100.7" } });
    expect(after.held).toEqual({});
    expect(after.values["terminals.kinds"][0]?.command).toBe("ping 198.51.100.7");
  });

  it("waits for my yes also when a variable that had no value gets one outside the app", () => {
    const file = { "terminals.kinds": [{ ...shell, command: "run ${variable:later}" }] };
    const confirmed = { "terminals.kinds": read(file).asks["terminals.kinds"] };
    expect(read(file, { confirmed }).held).toEqual({});
    expect(read(file, { confirmed, mine: { later: "x" } }).held).toMatchObject({ "terminals.kinds": [{ command: "run x" }] });
  });
});

describe("the page's list", () => {
  it("has mine, the missing ones first, and then sluis's own, each with what names it", () => {
    const users = variableUsers({ "ai.chat.address": "https://${variable:host}/v1", "terminals.kinds": [{ ...shell, command: "${variable:gone} ${variable:machine.name}" }] }, (id) => `Title of ${id}`);
    const view = variablesView({ host: "a.example", spare: "x" }, system, users);
    expect(view.slice(0, 3)).toEqual([
      { name: "gone", value: null, system: false, usedBy: [{ id: "terminals.kinds", title: "Terminal: Shell" }] },
      { name: "host", value: "a.example", system: false, usedBy: [{ id: "ai.chat.address", title: "Title of ai.chat.address" }] },
      { name: "spare", value: "x", system: false, usedBy: [] },
    ]);
    expect(view.slice(3).map((variable) => variable.name)).toEqual(Object.keys(SYSTEM_VARIABLES));
    expect(view.find((variable) => variable.name === "machine.name")).toMatchObject({ value: "planner", system: true, usedBy: [{ id: "terminals.kinds" }] });
  });
});
