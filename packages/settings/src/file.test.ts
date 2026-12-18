import { describe, expect, it } from "vitest";
import { changeSettingsText, readSettingsText, renameSettingLines } from "./file";

const FILE = `{
  "$schema": "./settings.schema.json",

  // Where the work is
  "connections.jira.address": "https://example.atlassian.net", // the test site
  "connections.jira.projects": ["SHOP", "OPS"],

  /* The VPN is slow */
  "jobs.syncChanges.everyMinutes": 5,
}
`;

describe("reading settings.jsonc", () => {
  it("takes comments and a comma after the last line", () => {
    const read = readSettingsText(FILE);
    expect(read.readable).toBe(true);
    expect(read.problems).toEqual([]);
    expect({ ...read.values }).toEqual({
      $schema: "./settings.schema.json",
      "connections.jira.address": "https://example.atlassian.net",
      "connections.jira.projects": ["SHOP", "OPS"],
      "jobs.syncChanges.everyMinutes": 5,
    });
  });

  it("knows the line each id is on", () => {
    const { lineOf } = readSettingsText(FILE);
    expect([lineOf("$schema"), lineOf("connections.jira.address"), lineOf("jobs.syncChanges.everyMinutes"), lineOf("connections.jira.email")]).toEqual([2, 5, 9, undefined]);
  });

  it("reads an empty file, or one with only a comment, as one that sets nothing", () => {
    for (const text of ["", "  \n", "// nothing yet\n", "{}", "{\n}\n"]) {
      const read = readSettingsText(text);
      expect([read.readable, { ...read.values }, read.problems], JSON.stringify(text)).toEqual([true, {}, []]);
    }
  });

  it("reads nothing of a file with a mistake in it, and says near which line", () => {
    const read = readSettingsText('{\n  "ai.enabled": true\n  "planning.days": "working"\n}\n');
    expect(read.readable).toBe(false);
    expect(read.values).toEqual({});
    expect(read.problems).toEqual([{ kind: "syntax", line: 3, message: "settings.jsonc can't be read: near line 3, a comma is missing between two settings." }]);
  });

  it("says each kind of mistake in words", () => {
    const said = (text: string) => readSettingsText(text).problems[0]?.message;
    expect(said('{ "ai.enabled": }')).toMatch(/near line 1, a value is missing\.$/);
    expect(said('{\n  "ai.enabled" true\n}')).toMatch(/near line 2, the colon between an id and its value is missing\.$/);
    expect(said('{\n  "ai.enabled": true\n')).toMatch(/the closing } is missing\.$/);
    expect(said("{\n  ai.enabled: true\n}")).toMatch(/near line 2, /);
    expect(said('{ "connections.jira.address": "https://example }')).toMatch(/a text isn't closed with a double quote\.$/);
    expect(said("{} []")).toMatch(/there's something after the closing }\.$/);
  });

  it("wants one object", () => {
    for (const text of ['["ai.enabled"]', "true", '"ai.enabled"']) {
      expect(readSettingsText(text).problems, text).toEqual([{ kind: "syntax", line: 1, message: "settings.jsonc can't be read: it has to be one object, its settings between { and }." }]);
    }
  });

  it("goes by the last of an id that's there twice, and says so at the first", () => {
    const read = readSettingsText('{\n  "ai.enabled": false,\n  "planning.days": "working",\n  "ai.enabled": true\n}');
    expect(read.readable).toBe(true);
    expect(read.values["ai.enabled"]).toBe(true);
    expect(read.lineOf("ai.enabled")).toBe(4);
    expect(read.problems).toEqual([{ kind: "twice", id: "ai.enabled", line: 2, message: "ai.enabled is in the file twice. The last one counts; take the other out." }]);
  });

  it("takes a line named like something every object has as a line like any other", () => {
    const { values } = readSettingsText('{ "__proto__": { "polluted": true }, "constructor": 1 }');
    expect(Object.keys(values)).toEqual(["__proto__", "constructor"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("changing a line of settings.jsonc", () => {
  it("replaces a value where it is, and leaves every other line as it was", () => {
    expect(changeSettingsText(FILE, { set: { "jobs.syncChanges.everyMinutes": 10 } })).toBe(FILE.replace('"jobs.syncChanges.everyMinutes": 5,', '"jobs.syncChanges.everyMinutes": 10,'));
    expect(changeSettingsText(FILE, { set: { "connections.jira.address": "https://other.atlassian.net" } })).toBe(FILE.replace("https://example.atlassian.net", "https://other.atlassian.net"));
  });

  it("puts a new line below the last of its part, else of its section (M36)", () => {
    const text = '{\n  "ai.chat.model": "qwen",\n  "ai.mcp.servers": {},\n  "ai.chat.effort": "low",\n  "planning.days": "working",\n}\n';
    // Beside the MCP servers' line, not below the chat model's that came after it.
    expect(changeSettingsText(text, { set: { "ai.mcp.tools": {} } })).toBe('{\n  "ai.chat.model": "qwen",\n  "ai.mcp.servers": {},\n  "ai.mcp.tools": {},\n  "ai.chat.effort": "low",\n  "planning.days": "working",\n}\n');
    // No line of its part yet: below the last of AI's.
    expect(changeSettingsText(text, { set: { "ai.skills.enabled": false } })).toBe('{\n  "ai.chat.model": "qwen",\n  "ai.mcp.servers": {},\n  "ai.chat.effort": "low",\n  "ai.skills.enabled": false,\n  "planning.days": "working",\n}\n');
    // A setting of a section outside its parts: below the section's last.
    expect(changeSettingsText(text, { set: { "planning.other": 1 } })).toContain('"planning.days": "working",\n  "planning.other": 1');
  });

  it("puts a new line below the last of its area, and the comment on the line above stays there", () => {
    expect(changeSettingsText(FILE, { set: { "connections.jira.email": "me@example.com" } })).toBe(
      FILE.replace('  "connections.jira.projects": ["SHOP", "OPS"],\n', '  "connections.jira.projects": ["SHOP", "OPS"],\n  "connections.jira.email": "me@example.com",\n'),
    );
    const below = changeSettingsText('{\n  "connections.jira.address": "https://example.atlassian.net", // the test site\n  "ai.enabled": true\n}\n', { set: { "connections.jira.email": "me@example.com" } });
    expect(below).toBe('{\n  "connections.jira.address": "https://example.atlassian.net", // the test site\n  "connections.jira.email": "me@example.com",\n  "ai.enabled": true\n}\n');
  });

  it("puts a line of a new area at the end", () => {
    expect(changeSettingsText(FILE, { set: { "ai.enabled": true } })).toBe(FILE.replace('"jobs.syncChanges.everyMinutes": 5,\n', '"jobs.syncChanges.everyMinutes": 5,\n  "ai.enabled": true,\n'));
  });

  it("gives the last line its comma when another comes after it, and keeps that line's comment", () => {
    const text = '{\n  "ai.enabled": true // for now\n}\n';
    expect(changeSettingsText(text, { set: { "planning.days": "working" } })).toBe('{\n  "ai.enabled": true, // for now\n  "planning.days": "working"\n}\n');
  });

  it("writes a list or an object over lines of its own, indented like the file", () => {
    const text = '{\n\t"ai.enabled": true\n}\n';
    expect(changeSettingsText(text, { set: { "mapping.jira.kinds": { Initiative: "epic" }, "mapping.jira.boards": [12] } })).toBe(
      '{\n\t"ai.enabled": true,\n\t"mapping.jira.kinds": {\n\t\t"Initiative": "epic"\n\t},\n\t"mapping.jira.boards": [\n\t\t12\n\t]\n}\n',
    );
  });

  it("keeps a file's own line ends", () => {
    const text = '{\r\n  "ai.enabled": true\r\n}\r\n';
    expect(changeSettingsText(text, { set: { "planning.days": "working" } })).toBe('{\r\n  "ai.enabled": true,\r\n  "planning.days": "working"\r\n}\r\n');
    expect(changeSettingsText(text, { remove: ["ai.enabled"] })).toBe("{\r\n}\r\n");
  });

  it("takes a line out whole, with the comment that ends it, and leaves the comments around it", () => {
    expect(changeSettingsText(FILE, { remove: ["connections.jira.address"] })).toBe(FILE.replace('  "connections.jira.address": "https://example.atlassian.net", // the test site\n', ""));
    expect(changeSettingsText(FILE, { remove: ["jobs.syncChanges.everyMinutes"] })).toBe(FILE.replace('  "jobs.syncChanges.everyMinutes": 5,\n', ""));
  });

  it("takes the comma off the line above when the last line goes, and not that line's comment", () => {
    const text = '{\n  "ai.enabled": true, // for now\n  "planning.days": "working"\n}\n';
    expect(changeSettingsText(text, { remove: ["planning.days"] })).toBe('{\n  "ai.enabled": true // for now\n}\n');
  });

  it("takes out every line of an id that's there twice", () => {
    const text = '{\n  "ai.enabled": false,\n  "planning.days": "working",\n  "ai.enabled": true\n}\n';
    expect(changeSettingsText(text, { remove: ["ai.enabled"] })).toBe('{\n  "planning.days": "working"\n}\n');
  });

  it("writes an id that's there twice once", () => {
    const text = '{\n  "ai.enabled": false,\n  "planning.days": "working",\n  "ai.enabled": false\n}\n';
    expect(changeSettingsText(text, { set: { "ai.enabled": true } })).toBe('{\n  "planning.days": "working",\n  "ai.enabled": true\n}\n');
  });

  it("changes nothing for an id that isn't there", () => {
    expect(changeSettingsText(FILE, { remove: ["ai.enabled"] })).toBe(FILE);
    expect(changeSettingsText("", { remove: ["ai.enabled"] })).toBe("");
  });

  it("starts an object in a file that has none", () => {
    expect(readSettingsText(changeSettingsText("", { set: { "ai.enabled": true } })).values).toEqual({ "ai.enabled": true });
    expect(changeSettingsText("{}", { set: { "ai.enabled": true } })).toBe('{\n  "ai.enabled": true\n}');
  });

  it("still gets it right in a file that isn't a setting per line", () => {
    const oneLine = '{ "ai.enabled": true, "planning.days": "working" }';
    expect({ ...readSettingsText(changeSettingsText(oneLine, { set: { "ai.chat.model": "one" } })).values }).toEqual({ "ai.enabled": true, "ai.chat.model": "one", "planning.days": "working" });
    expect({ ...readSettingsText(changeSettingsText(oneLine, { remove: ["planning.days"] })).values }).toEqual({ "ai.enabled": true });
    expect({ ...readSettingsText(changeSettingsText(oneLine, { remove: ["ai.enabled"] })).values }).toEqual({ "planning.days": "working" });
  });

  it("leaves a text that reads the same after every change it makes", () => {
    let text = FILE;
    text = changeSettingsText(text, { set: { "connections.jira.email": "me@example.com", "ai.enabled": true, "mapping.jira.kinds": { Initiative: "epic" } }, remove: ["connections.jira.projects"] });
    text = changeSettingsText(text, { remove: ["jobs.syncChanges.everyMinutes", "ai.enabled"] });
    const read = readSettingsText(text);
    expect(read.problems).toEqual([]);
    expect({ ...read.values }).toEqual({
      $schema: "./settings.schema.json",
      "connections.jira.address": "https://example.atlassian.net",
      "connections.jira.email": "me@example.com",
      "mapping.jira.kinds": { Initiative: "epic" },
    });
    expect(text).toContain("// Where the work is");
    expect(text).toContain("// the test site");
    expect(text).toContain("/* The VPN is slow */");
  });
});

describe("giving lines their ids of today (M36)", () => {
  const RENAMES = { "mcp.servers": "ai.mcp.servers", "mcp.tools": "ai.mcp.tools", "sync.full.at": "jobs.fullSync.at" };

  it("renames a line in place, with its value, its comment and its place, and leaves every other line as it was", () => {
    const text = '{\n  // My servers\n  "mcp.servers": {\n    "web": { "command": "npx" }\n  }, // two\n  "planning.days": "working",\n  /* nightly */ "sync.full.at": "03:00"\n}\n';
    expect(renameSettingLines(text, RENAMES)).toBe('{\n  // My servers\n  "ai.mcp.servers": {\n    "web": { "command": "npx" }\n  }, // two\n  "planning.days": "working",\n  /* nightly */ "jobs.fullSync.at": "03:00"\n}\n');
  });

  it("takes out a line whose id of today is in the file too, since that one counts", () => {
    const text = '{\n  "mcp.tools": { "web": [] },\n  "ai.mcp.tools": { "web": ["open"] },\n  "planning.days": "working"\n}\n';
    expect(renameSettingLines(text, RENAMES)).toBe('{\n  "ai.mcp.tools": { "web": ["open"] },\n  "planning.days": "working"\n}\n');
  });

  it("renames a line that waits as a comment too, and changes nothing in a file without earlier ids", () => {
    const text = '{\n  // When the full sync runs.\n  // "sync.full.at": "02:00",\n  "planning.days": "working",\n}\n';
    expect(renameSettingLines(text, RENAMES)).toBe(text.replace('// "sync.full.at"', '// "jobs.fullSync.at"'));
    expect(renameSettingLines(FILE, RENAMES)).toBe(FILE);
  });
});

describe("a setting's line that waits as a comment, as in a file sluis made", () => {
  /** A small filled-in file: every setting's line a comment under what's said of it, and the schema's the one line written. */
  const FILLED = `// The settings.
{
  "$schema": "./settings.schema.json",

  // Planning days
  // Which days count.
  // "planning.days": "calendar",

  // The fields a finish date is read from
  // "mapping.azureDevOps.endDateFields": [
  //   "Microsoft.VSTS.Scheduling.TargetDate",
  //   "Microsoft.VSTS.Scheduling.DueDate"
  // ],

  // Where the chat model is. For example:
  // "ai.chat.address": "http://localhost:8080/v1",
}
`;
  const WAITING: Record<string, string[]> = {
    "planning.days": ['  // "planning.days": "calendar",'],
    "mapping.azureDevOps.endDateFields": ['  // "mapping.azureDevOps.endDateFields": [', '  //   "Microsoft.VSTS.Scheduling.TargetDate",', '  //   "Microsoft.VSTS.Scheduling.DueDate"', "  // ],"],
    "ai.chat.address": ['  // "ai.chat.address": "http://localhost:8080/v1",'],
  };
  const waiting = { mark: "// The settings.", waiting: (id: string) => WAITING[id] };

  it("sets nothing while every line waits", () => {
    expect({ ...readSettingsText(FILLED).values }).toEqual({ $schema: "./settings.schema.json" });
    expect(readSettingsText(FILLED).problems).toEqual([]);
  });

  it("writes a setting where its line waited, under what's said of it, and moves nothing else", () => {
    const set = changeSettingsText(FILLED, { set: { "planning.days": "working" } }, waiting);
    expect(set).toBe(FILLED.replace('  // "planning.days": "calendar",', '  "planning.days": "working",'));
    expect({ ...readSettingsText(set).values }).toEqual({ $schema: "./settings.schema.json", "planning.days": "working" });
    // An address has "//" of its own, and is still the one line.
    expect(changeSettingsText(FILLED, { set: { "ai.chat.address": "https://llm.example.com/v1" } }, waiting)).toBe(
      FILLED.replace('  // "ai.chat.address": "http://localhost:8080/v1",', '  "ai.chat.address": "https://llm.example.com/v1",'),
    );
  });

  it("takes a waiting line that's written over several lines as one", () => {
    const set = changeSettingsText(FILLED, { set: { "mapping.azureDevOps.endDateFields": ["Custom.Finish"] } }, waiting);
    expect(set).toBe(FILLED.replace((WAITING["mapping.azureDevOps.endDateFields"] ?? []).join("\n"), '  "mapping.azureDevOps.endDateFields": [\n    "Custom.Finish"\n  ],'));
    expect(readSettingsText(set).values["mapping.azureDevOps.endDateFields"]).toEqual(["Custom.Finish"]);
  });

  it("puts a line back as it waited when it's taken out, so the file is as it was", () => {
    for (const [id, value] of [
      ["planning.days", "working"],
      ["mapping.azureDevOps.endDateFields", ["Custom.Finish", "Custom.Due"]],
      ["ai.chat.address", "https://llm.example.com/v1"],
    ] as const) {
      const set = changeSettingsText(FILLED, { set: { [id]: value } }, waiting);
      expect(set, id).not.toBe(FILLED);
      expect(changeSettingsText(set, { remove: [id] }, waiting), id).toBe(FILLED);
    }
    // All three, set and taken out together.
    const all = changeSettingsText(FILLED, { set: { "planning.days": "working", "ai.chat.address": "https://llm.example.com/v1", "mapping.azureDevOps.endDateFields": [] } }, waiting);
    expect(Object.keys(readSettingsText(all).values)).toEqual(["$schema", "planning.days", "mapping.azureDevOps.endDateFields", "ai.chat.address"]);
    expect(changeSettingsText(all, { remove: ["ai.chat.address", "planning.days", "mapping.azureDevOps.endDateFields"] }, waiting)).toBe(FILLED);
  });

  it("changes a value in place once its line is written, as in any file", () => {
    const set = changeSettingsText(FILLED, { set: { "planning.days": "working" } }, waiting);
    expect(changeSettingsText(set, { set: { "planning.days": "calendar" } }, waiting)).toBe(FILLED.replace('  // "planning.days": "calendar",', '  "planning.days": "calendar",'));
  });

  it("puts a setting that has no line waiting below the last of its area, as in any file", () => {
    const set = changeSettingsText(FILLED, { set: { "planning.days": "working", "planning.weeks": 2 } }, waiting);
    expect(set).toBe(FILLED.replace('  // "planning.days": "calendar",', '  "planning.days": "working",\n  "planning.weeks": 2,'));
    // Taken out, it has nothing to go back to: its line goes whole.
    expect(changeSettingsText(set, { remove: ["planning.weeks"] }, waiting)).toBe(FILLED.replace('  // "planning.days": "calendar",', '  "planning.days": "working",'));
  });

  it("gives the line above the comma it needs, when that one had none", () => {
    const bare = FILLED.replace('"./settings.schema.json",', '"./settings.schema.json"');
    const set = changeSettingsText(bare, { set: { "planning.days": "working" } }, waiting);
    expect(set).toBe(FILLED.replace('  // "planning.days": "calendar",', '  "planning.days": "working",'));
    expect(readSettingsText(set).problems).toEqual([]);
  });

  it("goes by a line I commented out myself, in a file that isn't filled in", () => {
    const mine = '{\n  "connections.jira.email": "me@example.com",\n  // "planning.days": "working",\n  "ai.enabled": true\n}\n';
    const set = changeSettingsText(mine, { set: { "planning.days": "calendar" } }, waiting);
    expect(set).toBe('{\n  "connections.jira.email": "me@example.com",\n  "planning.days": "calendar",\n  "ai.enabled": true\n}\n');
  });

  it("isn't taken in by a comment that only mentions the id, or by one that's half a line", () => {
    const text = '{\n  // planning.days is the one to change\n  // "planning.days" and "ai.enabled" go together\n  // "planning.days": \n  "ai.enabled": true\n}\n';
    expect(changeSettingsText(text, { set: { "planning.days": "working" } }, waiting)).toBe(text.replace('  "ai.enabled": true\n', '  "ai.enabled": true,\n  "planning.days": "working"\n'));
  });

  it("fills nothing in: a file that holds only what was changed loses a line whole, as before", () => {
    const sparse = '{\n  // Mine\n  "planning.days": "working",\n  "ai.enabled": true\n}\n';
    expect(changeSettingsText(sparse, { remove: ["planning.days"] }, waiting)).toBe('{\n  // Mine\n  "ai.enabled": true\n}\n');
    // Nor without a way to know what a line waits as.
    const set = changeSettingsText(FILLED, { set: { "planning.days": "working" } });
    expect(changeSettingsText(set, { remove: ["planning.days"] })).toBe(FILLED.replace('  // "planning.days": "calendar",\n', ""));
  });

  it("puts no second waiting line where one is there already", () => {
    // (Known as a filled-in file by its first line alone here: no other line waits.)
    const twice = FILLED.replace('  // "planning.days": "calendar",', '  // "planning.days": "calendar",\n  "planning.days": "working",');
    expect(changeSettingsText(twice, { remove: ["planning.days"] }, waiting)).toBe(FILLED);
  });

  it("keeps a file's own line ends", () => {
    const windows = FILLED.replaceAll("\n", "\r\n");
    const set = changeSettingsText(windows, { set: { "mapping.azureDevOps.endDateFields": ["Custom.Finish"] } }, waiting);
    expect(set).toBe(windows.replace((WAITING["mapping.azureDevOps.endDateFields"] ?? []).join("\r\n"), '  "mapping.azureDevOps.endDateFields": [\r\n    "Custom.Finish"\r\n  ],'));
    expect(changeSettingsText(set, { remove: ["mapping.azureDevOps.endDateFields"] }, waiting)).toBe(windows);
  });
});
