/** settings.jsonc's lines inside the list of connections (PLAN.md M40, choice 3): read, written, taken out and moved there. */
import { SETTINGS_FILE_SHAPE } from "@planner/core";
import { describe, expect, it } from "vitest";
import { changeSettingsText, nestSettingLines, readSettingsText, type FilledIn } from "./file";

const read = (text: string) => readSettingsText(text, undefined, SETTINGS_FILE_SHAPE);
const change = (text: string, changes: Parameters<typeof changeSettingsText>[1], filledIn?: FilledIn) => changeSettingsText(text, changes, filledIn, SETTINGS_FILE_SHAPE);

const LIST = `{
  "ai.chat.model": "qwen",
  "connections": {
    // Work
    "jira": {
      "address": "https://acme.atlassian.net",
      "projects": ["SHOP", "OPS"], // both teams
      "mapping": {
        "storyPointsField": "customfield_10016"
      }
    },
    "github": { "projects": ["acme/1"] }
  }
}
`;

describe("reading the list of connections", () => {
  it("reads each line inside under its id, with the line it's on", () => {
    const text = read(LIST);
    expect(text.readable).toBe(true);
    expect(text.problems).toEqual([]);
    expect(text.values).toEqual({
      "ai.chat.model": "qwen",
      "connections.jira.address": "https://acme.atlassian.net",
      "connections.jira.projects": ["SHOP", "OPS"],
      "mapping.jira.storyPointsField": "customfield_10016",
      "connections.github.projects": ["acme/1"],
    });
    expect(text.lineOf("connections.jira.address")).toBe(6);
    expect(text.lineOf("mapping.jira.storyPointsField")).toBe(9);
    expect(text.lineOf("connections.github.projects")).toBe(12);
    expect(text.apart).toEqual([]);
  });

  it("still reads a connection's line written as a line of its own, and says which those are", () => {
    const text = read(`{ "connections.jira.address": "https://a.example", "mapping.jira.boards": [12], "ai.chat.model": "qwen" }`);
    expect(text.values).toEqual({ "connections.jira.address": "https://a.example", "mapping.jira.boards": [12], "ai.chat.model": "qwen" });
    expect(text.apart).toEqual(["connections.jira.address", "mapping.jira.boards"]);
    expect(text.problems).toEqual([]);
  });

  it("says a line that's written both ways is there twice, and takes the last", () => {
    const text = read(`{\n  "connections": { "jira": { "address": "https://inside.example" } },\n  "connections.jira.address": "https://apart.example"\n}`);
    expect(text.values["connections.jira.address"]).toBe("https://apart.example");
    expect(text.problems).toEqual([{ kind: "twice", id: "connections.jira.address", line: 2, message: "connections.jira.address is in the file twice. The last one counts; take the other out." }]);
  });

  it("passes over a place that should hold lines and doesn't, and says where", () => {
    const text = read(`{\n  "connections": {\n    "jira": "https://a.example",\n    "github": { "mapping": [] }\n  }\n}`);
    expect(text.values).toEqual({});
    expect(text.problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([
      ["invalid", "connections.jira", 3],
      ["invalid", "connections.github.mapping", 4],
    ]);
    expect(text.problems[0]?.message).toBe('"connections" › "jira" has to hold its lines between { and }, each with its name. As it\'s written it\'s passed over.');
    expect(read(`{ "connections": [] }`).problems.map((problem) => problem.id)).toEqual(["connections"]);
  });

  it("gives a key inside that's no line's place an id no setting has, so it's said like any other", () => {
    expect(Object.keys(read(`{ "connections": { "a.b": { "address": "x" }, "jira": { "mapping": { "kinds": { "Story": "story" } } } } }`).values)).toEqual(["connections.a.b", "mapping.jira.kinds"]);
  });

  it("reads nothing inside without being told the file has such lines, as variables.jsonc hasn't", () => {
    expect(readSettingsText(`{ "connections": { "jira": { "address": "x" } } }`).values).toEqual({ connections: { jira: { address: "x" } } });
  });
});

describe("changing a line inside the list", () => {
  it("replaces a value where it is, and leaves every other line and comment", () => {
    expect(change(LIST, { set: { "connections.jira.address": "https://new.example" } })).toBe(LIST.replace("https://acme.atlassian.net", "https://new.example"));
    expect(change(LIST, { set: { "mapping.jira.storyPointsField": "customfield_1" } })).toBe(LIST.replace("customfield_10016", "customfield_1"));
  });

  it("adds a line to the connection it's of, a mapping to a connection that has none, and a connection to the list", () => {
    const email = read(change(LIST, { set: { "connections.jira.email": "you@example.com" } }));
    expect(email.values["connections.jira.email"]).toBe("you@example.com");
    expect(email.lineOf("connections.jira.email")).toBeGreaterThan(email.lineOf("connections.jira.address") ?? 0);
    expect(email.lineOf("connections.jira.email")).toBeLessThan(email.lineOf("connections.github.projects") ?? 0);

    const kinds = change(LIST, { set: { "mapping.github.kinds": { Incident: "bug" } } });
    expect(read(kinds).values["mapping.github.kinds"]).toEqual({ Incident: "bug" });
    expect(kinds).toContain("// both teams");

    const added = read(change(LIST, { set: { "connections.azureDevOps.organization": "acme" } }));
    expect(added.problems).toEqual([]);
    expect(added.values).toEqual({ ...read(LIST).values, "connections.azureDevOps.organization": "acme" });
  });

  it("writes over something that holds no lines where a connection or its mapping should be", () => {
    const wrong = `{\n  "connections": {\n    "jira": "https://a.example",\n    "github": { "mapping": [] }\n  }\n}\n`;
    expect(read(change(wrong, { set: { "connections.jira.address": "https://a.example" } })).values).toEqual({ "connections.jira.address": "https://a.example" });
    const mapped = read(change(wrong, { set: { "mapping.github.kinds": { Incident: "bug" } } }));
    expect(mapped.values).toEqual({ "mapping.github.kinds": { Incident: "bug" } });
    expect(mapped.problems.map((problem) => problem.id)).toEqual(["connections.jira"]);
    expect(read(change(`{ "connections": [] }`, { set: { "connections.jira.address": "https://a.example" } })).values).toEqual({ "connections.jira.address": "https://a.example" });
  });

  it("makes the list in a file that has none, below the lines of its section or at the end", () => {
    const made = change(`{\n  "ai.chat.model": "qwen"\n}\n`, { set: { "connections.jira.address": "https://a.example", "mapping.jira.boards": [12] } });
    expect(made).toBe(`{\n  "ai.chat.model": "qwen",\n  "connections": {\n    "jira": {\n      "address": "https://a.example",\n      "mapping": {\n        "boards": [\n          12\n        ]\n      }\n    }\n  }\n}\n`);
  });

  it("takes a line out, and with the last one its mapping, its connection and the list", () => {
    const without = change(LIST, { remove: ["mapping.jira.storyPointsField"] });
    expect(read(without).values).toEqual({ ...read(LIST).values, "mapping.jira.storyPointsField": undefined });
    expect(without).not.toContain("mapping");
    expect(without).toContain("// both teams");

    const none = change(LIST, { remove: ["connections.jira.address", "connections.jira.projects", "mapping.jira.storyPointsField", "connections.github.projects"] });
    expect(read(none).values).toEqual({ "ai.chat.model": "qwen" });
    expect(none).not.toContain("connections");
    expect(read(none).problems).toEqual([]);
  });

  it("puts the list back to waiting in a filled-in file, and writes it where it waited", () => {
    const filledIn: FilledIn = { mark: "Every setting is listed here.", waiting: (id) => ({ connections: ['  // "connections": {},'] })[id] };
    const empty = `// Every setting is listed here.\n{\n  // Connections\n  // "connections": {},\n\n  // The model\n  // "ai.chat.model": "",\n}\n`;
    const set = change(empty, { set: { "connections.jira.address": "https://a.example" } }, filledIn);
    expect(set).toBe(`// Every setting is listed here.\n{\n  // Connections\n  "connections": {\n    "jira": {\n      "address": "https://a.example"\n    }\n  },\n\n  // The model\n  // "ai.chat.model": "",\n}\n`);
    expect(change(set, { remove: ["connections.jira.address"] }, filledIn)).toBe(empty);
  });
});

describe("moving the lines written apart into the list", () => {
  const APART = `{
  // Where Jira is
  "connections.jira.address": "https://a.example", // the site
  "connections.jira.projects": ["SHOP"],
  "mapping.jira.boards": [12],
  "ai.chat.model": "qwen"
}
`;

  it("writes each inside, with its value, where the lines were, and leaves the rest", () => {
    const moved = nestSettingLines(APART, SETTINGS_FILE_SHAPE);
    const text = read(moved);
    expect(text.problems).toEqual([]);
    expect(text.apart).toEqual([]);
    expect(text.values).toEqual(read(APART).values);
    expect(moved).toContain("// Where Jira is");
    expect(text.lineOf("connections.jira.address")).toBeLessThan(text.lineOf("ai.chat.model") ?? 0);
    expect(nestSettingLines(moved, SETTINGS_FILE_SHAPE)).toBe(moved);
  });

  it("keeps the one that counted of a line written both ways", () => {
    const both = `{\n  "connections": { "jira": { "address": "https://inside.example", "email": "a@example.com" } },\n  "connections.jira.address": "https://apart.example"\n}\n`;
    expect(read(nestSettingLines(both, SETTINGS_FILE_SHAPE)).values).toEqual({ "connections.jira.address": "https://apart.example", "connections.jira.email": "a@example.com" });
    const first = `{\n  "connections.jira.address": "https://apart.example",\n  "connections": { "jira": { "address": "https://inside.example" } }\n}\n`;
    const moved = read(nestSettingLines(first, SETTINGS_FILE_SHAPE));
    expect(moved.values).toEqual({ "connections.jira.address": "https://inside.example" });
    expect(moved.problems).toEqual([]);
  });

  it("happens by itself with the first line of a connection that's set, so the file is never half one way", () => {
    const changed = read(change(APART, { set: { "connections.jira.email": "you@example.com" } }));
    expect(changed.apart).toEqual([]);
    expect(changed.values).toEqual({ ...read(APART).values, "connections.jira.email": "you@example.com" });
    // A change of another setting leaves them as they are.
    expect(read(change(APART, { set: { "ai.chat.model": "other" } })).apart).toEqual(["connections.jira.address", "connections.jira.projects", "mapping.jira.boards"]);
  });
});
