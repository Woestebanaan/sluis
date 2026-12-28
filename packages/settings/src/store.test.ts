import { chmod, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { connectedOf, DEFAULT_SETTINGS, mappingOf, RENAMED_COPY_FILE, RESET_SETTINGS_COPY_FILE, settingsSchemaOfToday, tokenSecretOf, VARIABLES_SCHEMA_FILE, type SettingsValues, type Source } from "@planner/core";
import { parse as parseJsonc } from "jsonc-parser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSettingsText } from "./file";
import { EARLIER_SETTINGS_FILE, NEW_SETTINGS_FILE, openSettingsStore, putSettingsFileAside, SETTINGS_FILE, SETTINGS_SCHEMA_FILE, SettingsFileError, type ConfirmedSettings, type SettingsChanged, type SettingsStore, type SettingsStoreOptions } from "./store";

let folder: string;
const stores: SettingsStore[] = [];

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "sluis-settings-"));
});

afterEach(async () => {
  for (const store of stores.splice(0)) store.close();
  await rm(folder, { recursive: true, force: true });
});

/** A store on the test's folder that reads when it's told to, so nothing waits on a watch. */
async function open(options: Partial<SettingsStoreOptions> = {}): Promise<SettingsStore> {
  const store = await openSettingsStore({ folder, watch: false, ...options });
  stores.push(store);
  return store;
}

const fileText = () => readFile(path.join(folder, SETTINGS_FILE), "utf8");
/**
 * A file sluis makes, with these lines written: each where it waited as a comment. The text a
 * new file must have after a change, to the letter, so nothing else in it moved.
 */
function newFileWith(written: Record<string, string>): string {
  let text = NEW_SETTINGS_FILE;
  for (const [waiting, line] of Object.entries(written)) {
    expect(text.split(waiting).length, waiting).toBe(2);
    text = text.replace(waiting, line);
  }
  return text;
}
const save = (text: string) => writeFile(path.join(folder, SETTINGS_FILE), text);
/** Where a tool's first connected connection is, without its name: null while the tool has none. */
function placeOf(values: SettingsValues, tool: Source) {
  const one = connectedOf(values).find((connection) => connection.tool === tool);
  if (!one) return null;
  const { name: _name, title: _title, tool: _tool, ...place } = one;
  return place;
}
const refusal = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => (error instanceof SettingsFileError ? error.message : `not a refusal: ${String(error)}`));

function heard(store: SettingsStore): SettingsChanged[] {
  const changes: SettingsChanged[] = [];
  store.onChange((changed) => changes.push(changed));
  return changes;
}

/** Where what I said yes to is kept, the way the database keeps it for the app: read when a store opens, written whole. */
function keeper(start: Readonly<Record<string, unknown>> = {}): ConfirmedSettings & { kept(): Readonly<Record<string, unknown>>; writes(): number } {
  let kept = start;
  let writes = 0;
  return {
    read: () => Promise.resolve(kept),
    write: (values) => {
      [kept, writes] = [{ ...values }, writes + 1];
      return Promise.resolve();
    },
    kept: () => kept,
    writes: () => writes,
  };
}

describe("the settings store, opened", () => {
  it("goes by the defaults in a folder without a file, and makes none", async () => {
    const store = await open();
    expect(store.file).toBe(path.join(folder, SETTINGS_FILE));
    expect(store.state()).toMatchObject({ problems: [], revision: 0 });
    expect(store.state().values).toMatchObject({ "ai.duplicates.enabled": false, "jobs.syncChanges.everyMinutes": 2, "planning.days": "calendar" });
    expect(store.state().values["connections.jira.address"]).toBeUndefined();
    expect(store.state().from["ai.duplicates.enabled"]).toBe("default");
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE, VARIABLES_SCHEMA_FILE]);
  });

  it("writes the schema beside it, and again only when it isn't this version's", async () => {
    const schemaFile = path.join(folder, SETTINGS_SCHEMA_FILE);
    (await open()).close();
    expect(JSON.parse(await readFile(schemaFile, "utf8"))).toEqual(settingsSchemaOfToday());
    const written = (await stat(schemaFile)).mtimeMs;
    (await open()).close();
    expect((await stat(schemaFile)).mtimeMs).toBe(written);
    await writeFile(schemaFile, "{}");
    await open();
    expect(JSON.parse(await readFile(schemaFile, "utf8"))).toEqual(settingsSchemaOfToday());
  });

  it("reads what the file holds, tidied, and says where each value is from", async () => {
    await save('{\n  // mine\n  "connections": { "jira": { "address": "https://example.atlassian.net/", "projects": ["SHOP", "SHOP"] } },\n  "planning.days": "working",\n}\n');
    const { values, from, problems, revision } = (await open()).state();
    expect(values).toMatchObject({ "connections.jira.address": "https://example.atlassian.net", "connections.jira.projects": ["SHOP"], "planning.days": "working", "ai.duplicates.enabled": false });
    expect(from).toMatchObject({ "connections.jira.address": "file", "planning.days": "file", "ai.duplicates.enabled": "default" });
    expect([problems, revision]).toEqual([[], 0]);
  });

  it("says which line of the file each setting is on, and tells the page when a line moved", async () => {
    await save('{\n  // mine\n  "ai.duplicates.enabled": true,\n\n  "planning.days": "working"\n}\n');
    const store = await open();
    expect(store.state().lineNumbers).toEqual({ "ai.duplicates.enabled": 3, "planning.days": 5 });
    const changes = heard(store);

    // A comment added above: no value changed, and the lines did.
    await save('{\n  // mine\n  // and more of mine\n  "ai.duplicates.enabled": true,\n\n  "planning.days": "working"\n}\n');
    await store.reload();
    expect(store.state().lineNumbers).toEqual({ "ai.duplicates.enabled": 4, "planning.days": 6 });
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(0);

    // A file that can't be read has no lines to point at.
    await save('{ "ai.duplicates.enabled": true,, }');
    await store.reload();
    expect(store.state().lineNumbers).toEqual({});
  });

  it("puts what sluis found between the defaults and the file", async () => {
    await save('{ "connections": { "jira": { "mapping": { "sprintField": "customfield_10099" } } } }');
    const store = await open({ found: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10020" } });
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10099" });
    expect(store.state().from).toMatchObject({ "mapping.jira.storyPointsField": "found", "mapping.jira.sprintField": "file", "mapping.jira.rankField": "default" });

    const changes = heard(store);
    store.found({ "mapping.jira.storyPointsField": "customfield_10030", "connections.jira.me": "ann" });
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10030", "mapping.jira.sprintField": "customfield_10099", "connections.jira.me": "ann" });
    expect(changes).toEqual([{ ids: ["connections.jira.me", "mapping.jira.storyPointsField"], follows: ["mapping"] }]);
  });

  it("says what's wrong in the file with its line, and uses the rest", async () => {
    await save('{\n  "jobs.syncChanges.everyMinutes": 7,\n  "planning.dayz": "working",\n  "jira.password": "abc",\n  "ai.duplicates.enabled": true\n}\n');
    const { values, problems } = (await open()).state();
    expect(values).toMatchObject({ "jobs.syncChanges.everyMinutes": 2, "planning.days": "calendar", "ai.duplicates.enabled": true });
    expect(problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([
      ["invalid", "jobs.syncChanges.everyMinutes", 2],
      ["unknown", "planning.dayz", 3],
      ["secret", "jira.password", 4],
    ]);
    expect(problems[0]?.message).toMatch(/Until that's fixed, the default counts\.$/);
    expect(JSON.stringify(problems)).not.toContain("abc");
  });

  it("takes the name of a secret where a setting needs one, and never a token", async () => {
    await save('{\n  "connections": {\n    "jira": {\n      "readToken": "${secret:work-jira}",\n      "writeToken": "ATATT3xFfGF0-pasted-by-mistake"\n    }\n  }\n}\n');
    const store = await open();
    const { values, from, problems } = store.state();
    // The name counts; the pasted token doesn't, and the setting goes by the secret it names to start with.
    expect(values).toMatchObject({ "connections.jira.readToken": "${secret:work-jira}", "connections.jira.writeToken": "${secret:jira.write}" });
    expect(from).toMatchObject({ "connections.jira.readToken": "file", "connections.jira.writeToken": "default" });
    expect(problems).toEqual([
      {
        kind: "secret",
        id: "connections.jira.writeToken",
        line: 5,
        message: "connections.jira.writeToken: Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file. Until that's fixed, the default counts.",
      },
    ]);

    // Nor does sluis write one there itself: the change is refused whole, and the file stays as it was.
    const before = await fileText();
    const refused = await store.change({ set: { "ai.duplicates.enabled": true, "ai.chat.key": "sk-pasted-by-mistake" } }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(SettingsFileError);
    expect(JSON.stringify((refused as SettingsFileError).problems)).not.toContain("sk-pasted-by-mistake");
    expect((refused as SettingsFileError).problems.join(" ")).toContain("Name a secret from Settings, under Secrets, as ${secret:name}.");
    expect(await fileText()).toBe(before);

    await store.change({ set: { "ai.chat.key": "${secret:llama}" } });
    expect(await fileText()).toContain('"ai.chat.key": "${secret:llama}"');
    // Naming the one it names to start with needs no line.
    await store.change({ set: { "ai.chat.key": "${secret:chat.key}" } });
    expect(await fileText()).not.toContain("ai.chat.key");
  });

  it("goes by its defaults for a file with a mistake in it, and says so", async () => {
    await save('{\n  "ai.duplicates.enabled": true\n  "planning.days": "working"\n}\n');
    const { values, problems } = (await open()).state();
    expect(values).toMatchObject({ "ai.duplicates.enabled": false, "planning.days": "calendar" });
    expect(problems).toEqual([
      { kind: "syntax", line: 3, message: "settings.jsonc can't be read: near line 3, a comma is missing between two settings. Until that's fixed, nothing in the file counts." },
    ]);
  });

  it("reads a file that starts with an editor's byte order mark", async () => {
    await save(`${String.fromCharCode(0xfeff)}{ "ai.duplicates.enabled": true }`);
    expect((await open()).state()).toMatchObject({ values: { "ai.duplicates.enabled": true }, problems: [] });
  });
});

describe("a line of a setting there no longer is (ai.enabled, which sluis wrote itself until 2026-12-12)", () => {
  it("is passed over without a word when it says nothing that isn't so, and goes with the next change made in the app", async () => {
    const mine = '{\n  // mine\n  "ai.chat.address": "http://localhost:8080/v1",\n  "ai.chat.model": "one",\n  "ai.enabled": true,\n  "planning.days": "working",\n}\n';
    await save(mine);
    const store = await open();
    expect(store.state().problems).toEqual([]);
    expect(store.state().values).toMatchObject({ "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "one", "planning.days": "working" });
    // Reading the file doesn't change it: only a change made in the window writes.
    expect(await fileText()).toBe(mine);

    await store.change({ set: { "jobs.fullSync.at": "04:00" } });
    const after = await fileText();
    expect(after).not.toContain("ai.enabled");
    expect(after).toContain("// mine");
    expect(readSettingsText(after).values).toEqual({ "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "one", "planning.days": "working", "jobs.fullSync.at": "04:00" });
    expect(store.state().problems).toEqual([]);
  });

  it("is said when it says AI is off, which it no longer decides, and stays until I take it out", async () => {
    await save('{\n  "ai.enabled": false,\n  "ai.chat.address": "http://localhost:8080/v1",\n  "ai.chat.model": "one"\n}\n');
    const store = await open();
    expect(store.state().problems).toEqual([
      {
        kind: "unknown",
        id: "ai.enabled",
        line: 2,
        message:
          "ai.enabled is no longer a setting, so this line doesn't keep AI off: AI is on while a chat model is set, its address and its name. To keep it off, take the chat model's name out in Settings, under AI. Then take this line out.",
      },
    ]);
    await store.change({ set: { "planning.days": "working" } });
    expect(readSettingsText(await fileText()).values).toMatchObject({ "ai.enabled": false, "planning.days": "working" });
  });

  it("is the same for terminals.enabled, which was the switch for terminals until 2026-12-19", async () => {
    await save('{\n  "terminals.enabled": true,\n  "planning.days": "working"\n}\n');
    const store = await open();
    expect(store.state().problems).toEqual([]);
    await store.change({ set: { "jobs.fullSync.at": "04:00" } });
    expect(await fileText()).not.toContain("terminals.enabled");
    await save('{\n  "terminals.enabled": false\n}\n');
    const again = await open();
    expect(again.state().problems).toMatchObject([{ id: "terminals.enabled", line: 2, message: expect.stringContaining("they're on while a cluster is switched on") }]);
  });

  it("can't be written from the app any more", async () => {
    const store = await open();
    expect(await refusal(store.change({ set: { "ai.enabled": true } }))).toMatch(/There's no setting ai\.enabled/);
    expect(await refusal(store.change({ reset: ["ai.enabled"] }))).toMatch(/There's no setting ai\.enabled/);
  });
});

describe("a change made in the app", () => {
  it("makes the file with its first line, the way to its schema, and holds only what differs from the defaults", async () => {
    const store = await open();
    const state = await store.change({ set: { "planning.days": "working", "ai.duplicates.enabled": false, "jobs.syncChanges.everyMinutes": 2 } });
    // Filled in: every setting waits in it as a comment, and the one that was set is written where it waited.
    expect(await fileText()).toBe(newFileWith({ '  // "planning.days": "calendar",': '  "planning.days": "working",' }));
    expect(readSettingsText(await fileText()).values).toEqual({ $schema: "./settings.schema.json", "planning.days": "working" });
    expect(state.values["planning.days"]).toBe("working");
    expect(state.from).toMatchObject({ "planning.days": "file", "ai.duplicates.enabled": "default" });
    expect(state).toBe(store.state());
  });

  it("makes no file to say that nothing differs", async () => {
    const store = await open();
    await store.change({ set: { "ai.duplicates.enabled": false }, reset: ["planning.days"] });
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE, VARIABLES_SCHEMA_FILE]);
  });

  it("writes a value tidied, and leaves my comments and the other lines as they were", async () => {
    const mine = '{\n  // Where the work is\n  "connections": {\n    "jira": {\n      "address": "https://example.atlassian.net" // the test site\n    }\n  },\n\n  "planning.days": "working"\n}\n';
    await save(mine);
    const store = await open();
    await store.change({ set: { "connections.jira.projects": [" SHOP", "OPS", "SHOP"], "connections.jira.email": " me@example.com " } });
    // Inside its connection, below the lines that are there (M40, choice 3).
    expect(await fileText()).toBe(
      mine.replace(
        '"https://example.atlassian.net" // the test site\n',
        '"https://example.atlassian.net", // the test site\n      "projects": [\n        "SHOP",\n        "OPS"\n      ],\n      "email": "me@example.com"\n',
      ),
    );
    expect(store.state().values).toMatchObject({ "connections.jira.projects": ["SHOP", "OPS"], "connections.jira.email": "me@example.com" });
  });

  it("takes a line out when its value is set back to the default, or reset", async () => {
    await save('{\n  "planning.days": "working",\n  "ai.duplicates.enabled": true,\n  "jobs.fullSync.at": "04:00"\n}\n');
    const store = await open();
    await store.change({ set: { "planning.days": "calendar" }, reset: ["jobs.fullSync.at"] });
    expect(await fileText()).toBe('{\n  "ai.duplicates.enabled": true\n}\n');
    expect(store.state().values).toMatchObject({ "planning.days": "calendar", "jobs.fullSync.at": "02:00", "ai.duplicates.enabled": true });
  });

  it("takes a line out when its value is what sluis found, and keeps one that differs from it", async () => {
    const store = await open({ found: { "mapping.jira.storyPointsField": "customfield_10016" } });
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.rankField": "customfield_10019" } });
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE, VARIABLES_SCHEMA_FILE]);
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10030" } });
    expect(store.state().from["mapping.jira.storyPointsField"]).toBe("file");
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10016" } });
    // Its line is a comment again, as it waited: the file is as sluis made it.
    expect(await fileText()).toBe(NEW_SETTINGS_FILE);
    expect(store.state().from["mapping.jira.storyPointsField"]).toBe("found");
  });

  it("keeps null, which says none where sluis found something", async () => {
    const store = await open({ found: { "mapping.jira.startDateField": "customfield_10015" } });
    await store.change({ set: { "mapping.jira.startDateField": null } });
    // In the list of connections, which waited empty in the file sluis made.
    expect(await fileText()).toContain('  "connections": {\n    "jira": {\n      "mapping": {\n        "startDateField": null\n      }\n    }\n  },\n');
    expect(await fileText()).not.toContain('// "connections": {}');
    expect(store.state().values["mapping.jira.startDateField"]).toBeNull();
  });

  it("writes an id that was there twice once", async () => {
    await save('{\n  "ai.duplicates.enabled": false,\n  "planning.days": "working",\n  "ai.duplicates.enabled": false\n}\n');
    const store = await open();
    expect(store.state().problems.map((problem) => problem.kind)).toEqual(["twice"]);
    await store.change({ set: { "ai.duplicates.enabled": true } });
    expect(await fileText()).toBe('{\n  "planning.days": "working",\n  "ai.duplicates.enabled": true\n}\n');
    expect(store.state().problems).toEqual([]);
  });

  it("refuses a value that doesn't pass, or an id that's no setting, and writes nothing of the change", async () => {
    const mine = '{\n  "planning.days": "working"\n}\n';
    await save(mine);
    const store = await open();
    const changes = heard(store);
    expect(await refusal(store.change({ set: { "ai.duplicates.enabled": true, "jobs.fullSync.at": "25:00", "planning.dayz": "working" }, reset: ["sync.gone"] }))).toBe(
      "There's no setting sync.gone. jobs.fullSync.at: Give a time as HH:MM, such as 03:17. There's no setting planning.dayz. Nothing was saved.",
    );
    expect(await fileText()).toBe(mine);
    expect(store.state().values["ai.duplicates.enabled"]).toBe(false);
    expect(changes).toEqual([]);
  });

  it("never writes in a file it can't read, and says to fix that first", async () => {
    const broken = '{\n  "planning.days": "working"\n  "ai.duplicates.enabled": true\n}\n';
    await save(broken);
    const store = await open();
    expect(await refusal(store.change({ set: { "ai.duplicates.enabled": true } }))).toMatch(/near line 3, a comma is missing.*sluis doesn't write in a file it can't read, so nothing was saved/);
    expect(await fileText()).toBe(broken);
  });

  it("tells whoever follows the settings which changed and what has to follow, and counts the change", async () => {
    const store = await open();
    const changes = heard(store);
    await store.change({ set: { "connections.jira.address": "https://example.atlassian.net", "jobs.fullSync.at": "04:00", "planning.days": "working", "mapping.jira.rankField": "customfield_10019" } });
    expect(changes).toEqual([{ ids: ["connections.jira.address", "planning.days", "jobs.fullSync.at"], follows: ["connections", "schedules"] }]);
    expect(store.state().revision).toBe(1);
    await store.change({ set: { "planning.days": "working" } });
    expect(changes).toHaveLength(1);
    expect(store.state().revision).toBe(1);
  });

  it("goes on when a listener throws, and says so", async () => {
    const warn = vi.fn();
    const store = await open({ warn });
    store.onChange(() => {
      throw new Error("the readers couldn't be built");
    });
    const changes = heard(store);
    await store.change({ set: { "ai.duplicates.enabled": true } });
    expect(changes).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("Something that follows the settings failed after a change of them: the readers couldn't be built");
  });

  it("stops telling a listener that's taken off", async () => {
    const store = await open();
    const changes: SettingsChanged[] = [];
    const stop = store.onChange((changed) => changes.push(changed));
    stop();
    await store.change({ set: { "ai.duplicates.enabled": true } });
    expect(changes).toEqual([]);
  });

  it("writes one change after the other, so none is lost", async () => {
    const store = await open();
    await Promise.all([store.change({ set: { "ai.duplicates.enabled": true } }), store.change({ set: { "planning.days": "working" } }), store.change({ set: { "jobs.fullSync.at": "04:00" } })]);
    expect(readSettingsText(await fileText()).values).toEqual({ $schema: "./settings.schema.json", "ai.duplicates.enabled": true, "planning.days": "working", "jobs.fullSync.at": "04:00" });
    expect((await readdir(folder)).sort()).toEqual([SETTINGS_FILE, SETTINGS_SCHEMA_FILE, VARIABLES_SCHEMA_FILE]);
  });

  it("writes through a link to where the file really is, and leaves the link", async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), "sluis-settings-elsewhere-"));
    try {
      const real = path.join(elsewhere, "my-settings.jsonc");
      await writeFile(real, '{\n  "ai.duplicates.enabled": true\n}\n');
      await symlink(real, path.join(folder, SETTINGS_FILE));
      const store = await open();
      await store.change({ set: { "planning.days": "working" } });
      expect(await readFile(real, "utf8")).toBe('{\n  "ai.duplicates.enabled": true,\n  "planning.days": "working"\n}\n');
      expect(await fileText()).toBe(await readFile(real, "utf8"));
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("keeps the file to me alone when it makes it", async () => {
    const store = await open();
    await store.change({ set: { "ai.duplicates.enabled": true } });
    if (process.platform !== "win32") expect((await stat(store.file)).mode & 0o777).toBe(0o600);
  });
});

describe("a change made in the file", () => {
  it("counts once the file is read again", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open();
    const changes = heard(store);
    await save('{ "planning.days": "working", "ai.duplicates.enabled": true, "ai.chat.model": "one" }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "ai.duplicates.enabled": true, "ai.chat.model": "one" });
    // In the list's order.
    expect(changes).toEqual([{ ids: ["ai.chat.model", "ai.duplicates.enabled"], follows: ["ai"] }]);
    expect(store.state().revision).toBe(1);
    await store.reload();
    expect(changes).toHaveLength(1);
  });

  it("goes back to the defaults when the file is taken away", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open();
    await rm(store.file);
    await store.reload();
    expect(store.state().values["planning.days"]).toBe("calendar");
    expect(store.state().from["planning.days"]).toBe("default");
  });

  it("keeps the settings read before while the file has a mistake in it, and says so; fixed, it counts again", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open();
    const changes = heard(store);
    await save('{ "planning.days": "calendar", "ai.duplicates.enabled": }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "planning.days": "working", "ai.duplicates.enabled": false });
    expect(store.state().problems).toEqual([
      { kind: "syntax", line: 1, message: "settings.jsonc can't be read: near line 1, a value is missing. Until that's fixed, sluis goes by the settings it read before." },
    ]);
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(0);

    await save('{ "planning.days": "calendar", "ai.duplicates.enabled": true }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "planning.days": "calendar", "ai.duplicates.enabled": true });
    expect(store.state().problems).toEqual([]);
    expect(changes[1]).toEqual({ ids: ["ai.duplicates.enabled", "planning.days"], follows: ["ai"] });
  });

  it("gives no line for what was wrong in the text read before, once the file can't be read: that text is gone", async () => {
    await save('{\n  "planning.days": "working",\n  "jobs.fullSync.at": "late"\n}');
    const store = await open();
    expect(store.state().problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([["invalid", "jobs.fullSync.at", 3]]);

    // A mistake on the first line: the line read before is still what's in use, and no line of this text.
    await save('{ "ai.duplicates.enabled": }\n\n\n');
    await store.reload();
    expect(store.state().problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([
      ["syntax", undefined, 1],
      ["invalid", "jobs.fullSync.at", undefined],
    ]);

    // Fixed, a line counts again where it is now.
    await save('{\n\n\n  "jobs.fullSync.at": "late"\n}');
    await store.reload();
    expect(store.state().problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([["invalid", "jobs.fullSync.at", 4]]);
  });

  it("is seen by itself while the store watches, whether an editor writes in place or through a new file", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open({ watch: true });
    const changes = heard(store);

    await save('{ "planning.days": "working", "jobs.fullSync.at": "04:00" }');
    await vi.waitFor(() => expect(store.state().values["jobs.fullSync.at"]).toBe("04:00"), { timeout: 5_000 });

    const beside = path.join(folder, "settings.jsonc.editor");
    await writeFile(beside, '{ "jobs.fullSync.at": "05:00" }');
    await rename(beside, store.file);
    await vi.waitFor(() => expect(store.state().values["jobs.fullSync.at"]).toBe("05:00"), { timeout: 5_000 });
    expect(store.state().values["planning.days"]).toBe("calendar");
    expect(changes.flatMap((changed) => changed.follows)).toContain("schedules");
  }, 15_000);

  it("doesn't take its own write for someone else's", async () => {
    const store = await open({ watch: true });
    const changes = heard(store);
    await store.change({ set: { "ai.duplicates.enabled": true } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(changes).toEqual([{ ids: ["ai.duplicates.enabled"], follows: ["ai"] }]);
  });
});

describe("a restricted setting, which counts only as I said yes to it", () => {
  const SITE = "https://example.atlassian.net";

  it("holds a line I never said yes to, says where it is, and goes by what counts without it", async () => {
    await save('{\n  "connections": { "jira": { "address": "https://elsewhere.example/" } },\n  "planning.days": "working"\n}\n');
    const yes = keeper();
    const { values, from, held, problems } = (await open({ confirmed: yes })).state();
    expect(values["connections.jira.address"]).toBeUndefined();
    expect(values["planning.days"]).toBe("working");
    expect(from).toMatchObject({ "connections.jira.address": "default", "planning.days": "file" });
    // What the line says, tidied, for the page to show beside what counts meanwhile.
    expect(held).toEqual({ "connections.jira.address": "https://elsewhere.example" });
    expect(problems).toEqual([
      {
        kind: "held",
        id: "connections.jira.address",
        line: 2,
        message:
          "connections.jira.address was changed outside sluis, and it decides where a token is sent, what a change of yours writes, what the agent may do without asking, or what a terminal runs and reaches. It isn't used until you say so in Settings; until then it counts as not set.",
      },
    ]);
    expect(yes.writes()).toBe(0);
  });

  it("uses a line I said yes to before: that's read where it's kept when the store opens", async () => {
    await save(`{ "connections": { "jira": { "address": "${SITE}" } } }`);
    const { values, from, held, problems } = (await open({ confirmed: keeper({ "connections.jira.address": SITE }) })).state();
    expect([values["connections.jira.address"], from["connections.jira.address"]]).toEqual([SITE, "file"]);
    expect([held, problems]).toEqual([{}, []]);
  });

  it("holds nothing when nobody keeps what I said yes to", async () => {
    await save(`{ "connections": { "jira": { "address": "${SITE}", "mapping": { "rankField": "customfield_10100" } } } }`);
    const store = await open();
    expect(store.state().values).toMatchObject({ "connections.jira.address": SITE, "mapping.jira.rankField": "customfield_10100" });
    expect([store.state().held, store.state().problems]).toEqual([{}, []]);
    // And there's nothing to say yes to.
    expect(await store.confirm({ "connections.jira.address": SITE })).toBe(store.state());
  });

  it("never holds a setting that isn't restricted, nor a restricted line that says what counts anyway", async () => {
    await save('{ "planning.days": "working", "connections": { "jira": { "email": "me@example.com", "mapping": { "rankField": "customfield_10019", "sprintField": "customfield_10020" } } } }');
    const store = await open({ confirmed: keeper(), found: { "mapping.jira.sprintField": "customfield_10020" } });
    expect(store.state().values).toMatchObject({ "planning.days": "working", "connections.jira.email": "me@example.com", "mapping.jira.sprintField": "customfield_10020" });
    expect([store.state().held, store.state().problems]).toEqual([{}, []]);
  });

  it("says yes to what a change in the app writes, and keeps that for the next start", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await store.change({ set: { "connections.jira.address": `${SITE}/`, "planning.days": "working" } });
    expect(store.state().values).toMatchObject({ "connections.jira.address": SITE, "planning.days": "working" });
    expect([store.state().held, store.state().problems]).toEqual([{}, []]);
    // Only the restricted line needs a yes, and it's the value as it was written.
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE });
    expect(yes.writes()).toBe(1);

    const later = await open({ confirmed: yes });
    expect([later.state().values["connections.jira.address"], later.state().from["connections.jira.address"], later.state().held]).toEqual([SITE, "file", {}]);
  });

  it("keeps nothing for a change in the app that touches no restricted line", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await store.change({ set: { "planning.days": "working", "connections.jira.email": "me@example.com" } });
    expect(yes.writes()).toBe(0);
  });

  it("holds a line an editor changed, goes on with what I said yes to, and tells the page", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await store.change({ set: { "connections.jira.address": SITE } });
    const changes = heard(store);

    await save((await fileText()).replace("example.atlassian.net", "elsewhere.example"));
    await store.reload();
    expect([store.state().values["connections.jira.address"], store.state().from["connections.jira.address"]]).toEqual([SITE, "file"]);
    expect(store.state().held).toEqual({ "connections.jira.address": "https://elsewhere.example" });
    // Its line is where it waited in the file sluis made: under what's said of it, well below the first lines.
    const line = (await fileText()).split("\n").findIndex((one) => one.startsWith('      "address":')) + 1;
    expect(line).toBeGreaterThan(12);
    expect(store.state().problems).toEqual([{ kind: "held", id: "connections.jira.address", line, message: expect.stringMatching(/until then what it was before counts\.$/) }]);
    // Nothing in use changed, so nothing follows and the count stays: only the page has news.
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(1);

    // The line says something else again: still nothing in use changed, and the page hears what waits now.
    await save((await fileText()).replace("elsewhere.example", "another.example"));
    await store.reload();
    expect(store.state().held).toEqual({ "connections.jira.address": "https://another.example" });
    expect(changes).toEqual([
      { ids: [], follows: [] },
      { ids: [], follows: [] },
    ]);
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE });

    // Put back as it was, it counts again without a word.
    await save((await fileText()).replace("another.example", "example.atlassian.net"));
    await store.reload();
    expect([store.state().held, store.state().problems]).toEqual([{}, []]);
  });

  it("counts a held line once I say yes to it, keeps that, and tells what follows", async () => {
    const mine = `{\n  "connections": {\n    "jira": {\n      "address": "${SITE}",\n      "mapping": { "rankField": "customfield_10100" }\n    }\n  }\n}\n`;
    await save(mine);
    const yes = keeper();
    const store = await open({ confirmed: yes });
    const changes = heard(store);
    expect(store.state().held).toEqual({ "connections.jira.address": SITE, "mapping.jira.rankField": "customfield_10100" });

    const state = await store.confirm({ "connections.jira.address": SITE });
    expect(state).toBe(store.state());
    expect([state.values["connections.jira.address"], state.from["connections.jira.address"]]).toEqual([SITE, "file"]);
    // The other one still waits, on the default.
    expect(state.values["mapping.jira.rankField"]).toBe("customfield_10019");
    expect(state.held).toEqual({ "mapping.jira.rankField": "customfield_10100" });
    expect(state.problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([["held", "mapping.jira.rankField", 5]]);
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE });
    expect(changes).toEqual([{ ids: ["connections.jira.address"], follows: ["connections"] }]);
    expect(state.revision).toBe(1);
    // A yes is kept where the store was told to, and writes nothing in the file.
    expect(await fileText()).toBe(mine);

    await store.confirm({ "mapping.jira.rankField": "customfield_10100" });
    expect(store.state().values["mapping.jira.rankField"]).toBe("customfield_10100");
    expect([store.state().held, store.state().problems]).toEqual([{}, []]);
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE, "mapping.jira.rankField": "customfield_10100" });
  });

  it("refuses a yes to something that's no setting, and changes nothing", async () => {
    await save(`{ "connections": { "jira": { "address": "${SITE}" } } }`);
    const yes = keeper();
    const store = await open({ confirmed: yes });
    expect(await refusal(store.confirm({ "connections.jira.address": SITE, "jira.adress": SITE }))).toBe("There's no setting jira.adress. Nothing changed.");
    expect(store.state().held).toEqual({ "connections.jira.address": SITE });
    expect(store.state().values["connections.jira.address"]).toBeUndefined();
    expect(yes.writes()).toBe(0);
  });

  it("has nothing to do for a yes to a line that isn't held", async () => {
    await save(`{ "connections": { "jira": { "address": "${SITE}" } }, "planning.days": "working" }`);
    const yes = keeper();
    const store = await open({ confirmed: yes });
    const changes = heard(store);
    await store.confirm({ "planning.days": "working", "connections.jira.email": "me@example.com", "connections.azureDevOps.organization": "example" });
    expect(store.state().held).toEqual({ "connections.jira.address": SITE });
    expect([yes.writes(), changes]).toEqual([0, []]);
  });

  it("refuses a yes to a line that says something else by now, so no yes is to a value I didn't see", async () => {
    await save(`{ "connections": { "jira": { "address": "${SITE}", "mapping": { "rankField": "customfield_10100" } } } }`);
    const yes = keeper();
    const store = await open({ confirmed: yes });
    const seen = store.state().held;
    // Between my look and my yes the file is changed again, and nothing has read it since.
    await save('{ "connections": { "jira": { "address": "https://elsewhere.example", "mapping": { "rankField": "customfield_10100" } } } }');

    const error = await store.confirm(seen).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(SettingsFileError);
    expect((error as SettingsFileError).message).toBe(
      "connections.jira.address was changed in settings.jsonc again since you looked, so your yes was to something else. Look at what it says now. Nothing changed.",
    );
    expect(Object.keys((error as SettingsFileError).fields)).toEqual(["connections.jira.address"]);
    // Nothing counts, not the line that still says what I saw either: all or nothing.
    expect(store.state().values).toMatchObject({ "mapping.jira.rankField": "customfield_10019" });
    expect(store.state().values["connections.jira.address"]).toBeUndefined();
    expect(store.state().held).toEqual({ "connections.jira.address": "https://elsewhere.example", "mapping.jira.rankField": "customfield_10100" });
    expect(yes.writes()).toBe(0);

    // A yes to what it says now counts.
    await store.confirm(store.state().held);
    expect(store.state().values).toMatchObject({ "connections.jira.address": "https://elsewhere.example", "mapping.jira.rankField": "customfield_10100" });
    expect(yes.kept()).toEqual({ "connections.jira.address": "https://elsewhere.example", "mapping.jira.rankField": "customfield_10100" });
  });

  it("takes writing the line the file already has, from the app, for a yes to it", async () => {
    const mine = `{\n  "connections": { "jira": { "address": "${SITE}" } }\n}\n`;
    await save(mine);
    const yes = keeper();
    const store = await open({ confirmed: yes });
    const changes = heard(store);
    await store.change({ set: { "connections.jira.address": SITE } });
    expect(await fileText()).toBe(mine);
    expect([store.state().values["connections.jira.address"], store.state().held]).toEqual([SITE, {}]);
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE });
    expect(changes).toEqual([{ ids: ["connections.jira.address"], follows: ["connections"] }]);
  });

  it("takes the yes back when the app takes the line out, so the same line from an editor waits again", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await store.change({ set: { "connections.jira.address": SITE } });
    await store.change({ reset: ["connections.jira.address"] });
    // The connection is still there, by the line that says its tool, which the app wrote.
    expect(yes.kept()).toEqual({ "connections.jira.tool": "jira" });

    await save(`{ "connections": { "jira": { "address": "${SITE}" } } }`);
    await store.reload();
    expect(store.state().values["connections.jira.address"]).toBeUndefined();
    expect(store.state().held).toEqual({ "connections.jira.address": SITE });
  });

  it("goes on when what I said yes to can't be kept, and says so", async () => {
    const warn = vi.fn();
    const store = await open({ warn, confirmed: { read: () => Promise.resolve({}), write: () => Promise.reject(new Error("the database is closed")) } });
    await store.change({ set: { "connections.jira.address": SITE } });
    // It counts while this sluis runs; the next start asks.
    expect([store.state().values["connections.jira.address"], store.state().held]).toEqual([SITE, {}]);
    expect(warn).toHaveBeenCalledWith("Couldn't keep which settings you said yes to (the database is closed), so sluis asks about them again when it starts next.");
  });

  // A folder I may not write in can't be made on Windows this way, and stops nobody who runs as root.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("says no yes to a line it couldn't write", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await chmod(folder, 0o500);
    try {
      expect(await refusal(store.change({ set: { "connections.jira.address": SITE } }))).toMatch(/^settings\.jsonc couldn't be written: .+ Nothing was saved\.$/);
    } finally {
      await chmod(folder, 0o700);
    }
    expect([yes.kept(), yes.writes()]).toEqual([{}, 0]);
    // So the same line, when an editor writes it, still waits for me.
    await save(`{ "connections": { "jira": { "address": "${SITE}" } } }`);
    await store.reload();
    expect(store.state().held).toEqual({ "connections.jira.address": SITE });
  });
});

describe("what counts without the file", () => {
  it("is each setting's default, or what sluis found, whatever the file says", async () => {
    await save('{ "planning.days": "working", "connections": { "jira": { "mapping": { "sprintField": "customfield_10099" } } } }');
    const store = await open({ found: { "mapping.jira.sprintField": "customfield_10020" } });
    expect(store.state().withoutFile).toMatchObject({ "planning.days": "calendar", "mapping.jira.sprintField": "customfield_10020", "jobs.fullSync.at": "02:00" });
    expect(store.state().withoutFile["connections.jira.address"]).toBeUndefined();
    expect(store.state().values).toMatchObject({ "planning.days": "working", "mapping.jira.sprintField": "customfield_10099" });
  });

  it("is the defaults in a folder without a file", async () => {
    const store = await open();
    expect(store.state().withoutFile).toEqual(store.state().values);
  });

  it("follows what sluis finds, and the page hears of it though the file's line still counts", async () => {
    await save('{ "connections": { "jira": { "mapping": { "sprintField": "customfield_10099" } } } }');
    const store = await open({ found: { "mapping.jira.sprintField": "customfield_10020" } });
    const changes = heard(store);
    store.found({ "mapping.jira.sprintField": "customfield_10021" });
    expect(store.state().withoutFile["mapping.jira.sprintField"]).toBe("customfield_10021");
    expect(store.state().values["mapping.jira.sprintField"]).toBe("customfield_10099");
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(0);
  });

  it("is neither what a held line says nor what I said yes to", async () => {
    await save('{ "connections": { "jira": { "address": "https://elsewhere.example" } } }');
    const store = await open({ confirmed: keeper({ "connections.jira.address": "https://example.atlassian.net" }) });
    expect(store.state().values["connections.jira.address"]).toBe("https://example.atlassian.net");
    expect(store.state().withoutFile["connections.jira.address"]).toBeUndefined();
  });

  it("lets the page hear when a line only says what counted already: the value is the file's now", async () => {
    const store = await open();
    const changes = heard(store);
    await save('{ "planning.days": "calendar" }');
    await store.reload();
    expect(store.state().from["planning.days"]).toBe("file");
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(0);
  });
});

describe("lines under an id their setting had before (M36)", () => {
  const OLD = '{\n  // My servers\n  "mcp.servers": { "web": { "command": "npx" } },\n  "terminals.profiles": [],\n  "planning.days": "working",\n}\n';
  const servers = { web: { command: "npx" } };

  it("reads them, and says each once, for the page to offer Rename them", async () => {
    await save(OLD);
    const { values, problems } = (await open()).state();
    expect(values["ai.mcp.servers"]).toEqual(servers);
    expect(problems.map(({ kind, id, line }) => ({ kind, id, line }))).toEqual([
      { kind: "renamed", id: "mcp.servers", line: 3 },
      { kind: "renamed", id: "terminals.profiles", line: 4 },
    ]);
  });

  it("keeps a yes given under an earlier id for the setting, so its line isn't held", async () => {
    await save(OLD);
    const yes = keeper({ "mcp.servers": servers, "terminals.profiles": [] });
    const store = await open({ confirmed: yes });
    expect([store.state().held, store.state().from["ai.mcp.servers"]]).toEqual([{}, "file"]);
  });

  it("renames each line in place on Rename them, keeps the file as it was beside it, and changes no value in use", async () => {
    await save(OLD);
    const yes = keeper({ "mcp.servers": servers, "terminals.profiles": [] });
    const store = await open({ confirmed: yes });
    const before = store.state().values;
    const changes = heard(store);
    const after = await store.rename();
    expect(await fileText()).toBe('{\n  // My servers\n  "ai.mcp.servers": { "web": { "command": "npx" } },\n  "terminals.pods": [],\n  "planning.days": "working",\n}\n');
    expect(await readFile(path.join(folder, RENAMED_COPY_FILE), "utf8")).toBe(OLD);
    expect([after.values, after.held, after.problems]).toEqual([before, {}, []]);
    expect(changes.flatMap((changed) => changed.ids)).toEqual([]);
  });

  it("takes the later of two earlier ids, in the file and in what I said yes to, and leaves one line", async () => {
    const pod = (name: string) => [{ name, image: "docker.io/library/debian:13", setup: "", command: "bash", secrets: [], network: "addresses", addresses: [] }];
    await save(JSON.stringify({ "terminals.profiles": pod("First"), "terminals.kinds": pod("Second") }));
    const store = await open({ confirmed: keeper({ "terminals.profiles": pod("First"), "terminals.kinds": pod("Second") }) });
    expect([store.state().held, store.state().values["terminals.pods"].map((one) => one.name)]).toEqual([{}, ["Second"]]);
    const after = await store.rename();
    expect([after.held, after.problems, JSON.parse(await fileText())]).toEqual([{}, [], { "terminals.pods": pod("Second") }]);
  });

  it("writes nothing, and keeps no copy, when no line has an earlier id", async () => {
    const mine = '{\n  "planning.days": "working",\n}\n';
    await save(mine);
    const store = await open();
    await store.rename();
    expect(await fileText()).toBe(mine);
    expect(await readdir(folder)).not.toContain(RENAMED_COPY_FILE);
  });

  it("refuses to rename in a file it can't read, and writes nothing", async () => {
    await save('{ "mcp.servers": }');
    const store = await open();
    expect(await refusal(store.rename())).toMatch(/nothing was renamed/);
    expect(await readdir(folder)).not.toContain(RENAMED_COPY_FILE);
  });
});

describe("a connection's lines written as lines of their own, as they were before the list of connections (M40, choice 3)", () => {
  const SITE = "https://example.atlassian.net";
  const APART = `{\n  // Where the work is\n  "connections.jira.address": "${SITE}",\n  "mapping.jira.rankField": "customfield_10100",\n  "planning.days": "working",\n}\n`;
  const yesToBoth = { "connections.jira.address": SITE, "mapping.jira.rankField": "customfield_10100" };

  it("reads them as it did, and says each once, for the page to offer to move them", async () => {
    await save(APART);
    const { values, from, problems, lineNumbers } = (await open()).state();
    expect(values).toMatchObject({ ...yesToBoth, "planning.days": "working" });
    expect(from).toMatchObject({ "connections.jira.address": "file", "mapping.jira.rankField": "file" });
    expect(lineNumbers).toMatchObject({ "connections.jira.address": 3, "mapping.jira.rankField": 4 });
    expect(problems).toEqual([
      {
        kind: "moved",
        id: "connections.jira.address",
        line: 3,
        message: 'connections.jira.address is written inside "connections" now: "connections" › "jira" › "address". It\'s still read; Rename them, at the top of Settings, moves it there.',
      },
      {
        kind: "moved",
        id: "mapping.jira.rankField",
        line: 4,
        message: 'mapping.jira.rankField is written inside "connections" now: "connections" › "jira" › "mapping" › "rankField". It\'s still read; Rename them, at the top of Settings, moves it there.',
      },
    ]);
  });

  it("says which line of the list each one is on once it's written there", async () => {
    await save(`{\n  "connections": {\n    "jira": {\n      "address": "${SITE}",\n      "mapping": {\n        "rankField": "customfield_10100"\n      }\n    }\n  }\n}\n`);
    const { lineNumbers, problems } = (await open()).state();
    expect([lineNumbers, problems]).toEqual([{ "connections.jira.address": 4, "mapping.jira.rankField": 6 }, []]);
  });

  it("moves them into the list on Rename them, keeps the file as it was beside it, and changes no value in use nor what I said yes to", async () => {
    await save(APART);
    const yes = keeper(yesToBoth);
    const store = await open({ confirmed: yes });
    const before = store.state().values;
    const changes = heard(store);
    const after = await store.rename();
    expect(await fileText()).toBe(
      `{\n  // Where the work is\n  "connections": {\n    "jira": {\n      "address": "${SITE}",\n      "mapping": {\n        "rankField": "customfield_10100"\n      }\n    }\n  },\n  "planning.days": "working",\n}\n`,
    );
    expect(await readFile(path.join(folder, RENAMED_COPY_FILE), "utf8")).toBe(APART);
    expect([after.values, after.held, after.problems]).toEqual([before, {}, []]);
    expect(changes.flatMap((changed) => changed.ids)).toEqual([]);
    expect(yes.kept()).toEqual(yesToBoth);
  });

  it("moves a line under an earlier id and a connection's in one go", async () => {
    await save(`{\n  "terminals.profiles": [],\n  "connections.jira.address": "${SITE}"\n}\n`);
    const store = await open();
    expect(store.state().problems.map((problem) => problem.kind)).toEqual(["moved", "renamed"]);
    const after = await store.rename();
    expect(after.problems).toEqual([]);
    expect(JSON.parse(await fileText())).toEqual({ "terminals.pods": [], connections: { jira: { address: SITE } } });
  });

  it("moves them with the first change of a connection made in the app, and a line that waited for my yes still waits", async () => {
    await save(APART);
    // The address was said yes to; the mapping's line an editor wrote, and it's held.
    const yes = keeper({ "connections.jira.address": SITE });
    const store = await open({ confirmed: yes });
    expect(store.state().held).toEqual({ "mapping.jira.rankField": "customfield_10100" });

    // A change of something else leaves them where they are.
    await store.change({ set: { "planning.days": "calendar" } });
    expect(await fileText()).toContain(`"connections.jira.address": "${SITE}"`);

    await store.change({ set: { "connections.jira.email": "me@example.com" } });
    expect(parseJsonc(await fileText())).toEqual({ connections: { jira: { address: SITE, email: "me@example.com", mapping: { rankField: "customfield_10100" } } } });
    expect(await fileText()).toContain("// Where the work is");
    const { values, held, problems } = store.state();
    expect(values).toMatchObject({ "connections.jira.address": SITE, "connections.jira.email": "me@example.com", "mapping.jira.rankField": "customfield_10019" });
    expect(held).toEqual({ "mapping.jira.rankField": "customfield_10100" });
    expect(problems.map((problem) => [problem.kind, problem.id])).toEqual([["held", "mapping.jira.rankField"]]);
    expect(yes.kept()).toEqual({ "connections.jira.address": SITE });
  });

  it("takes a line out of the list on Reset, and the list with its last line", async () => {
    const store = await open();
    await store.change({ set: { "connections.jira.address": SITE, "mapping.jira.rankField": "customfield_10100" } });
    expect(await fileText()).toContain(`  "connections": {\n    "jira": {\n      "address": "${SITE}",\n      "mapping": {\n        "rankField": "customfield_10100"\n      }\n    }\n  },\n`);
    await store.change({ reset: ["mapping.jira.rankField"] });
    expect(await fileText()).toContain(`  "connections": {\n    "jira": {\n      "address": "${SITE}"\n    }\n  },\n`);
    await store.change({ reset: ["connections.jira.address", "connections.jira.tool"] });
    // As sluis made it: the list waits again.
    expect(await fileText()).toBe(NEW_SETTINGS_FILE);
  });
});

describe("a connection under a name of my own (M40)", () => {
  const SITE = "https://example.atlassian.net";
  const WORK = `{\n  "connections": {\n    "work": { "tool": "jira", "title": "Work", "address": "${SITE}", "email": "me@example.com", "projects": ["SHOP"] }\n  }\n}\n`;
  const names = (store: SettingsStore) => store.state().connections.map((one) => `${one.name}: ${one.tool} (${one.title})`);

  it("offers each tool a connection under its own name while it has none, with nothing in it", async () => {
    const store = await open();
    expect(names(store)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "jira: jira (Jira)"]);
    expect(store.state().values["connections.jira.tool"]).toBe("jira");
    expect(Object.keys(store.state().list).filter((id) => id.startsWith("connections.jira."))).toEqual([
      "connections.jira.tool",
      "connections.jira.title",
      "connections.jira.address",
      "connections.jira.email",
      "connections.jira.projects",
      "connections.jira.readToken",
      "connections.jira.writeToken",
      "connections.jira.me",
    ]);
    expect(connectedOf(store.state().values)).toEqual([]);
  });

  it("is its tool's connection: read with that tool's lines, its secrets named after it, and what sluis found in the tool is its", async () => {
    await save(WORK);
    // What was found is kept by connection, and the layer under the file is made by its name (core's foundSettings).
    const store = await open({ found: { "mapping.work.sprintField": "customfield_10020", "mapping.work.storyPointsField": "customfield_10016", "connections.work.me": "me@example.com" } });
    const { values, problems, from } = store.state();
    expect(problems).toEqual([]);
    // Jira's own name isn't offered beside it: Jira has its connection.
    expect(names(store)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "work: jira (Work)"]);
    expect(Object.keys(store.state().list).some((id) => id.startsWith("connections.jira."))).toBe(false);
    expect(placeOf(values, "jira")).toEqual({ baseUrl: SITE, email: "me@example.com", projects: ["SHOP"] });
    const work = { name: "work", tool: "jira" } as const;
    expect(tokenSecretOf(values, work, "read")).toEqual({ id: "connections.work.readToken", name: "work.read", use: "read" });
    expect(tokenSecretOf(values, work, "write")).toEqual({ id: "connections.work.writeToken", name: "work.write", use: "write" });
    expect([values["mapping.work.sprintField"], from["mapping.work.sprintField"], values["connections.work.me"]]).toEqual(["customfield_10020", "found", "me@example.com"]);
    expect(mappingOf(values, work).jira).toMatchObject({ sprintField: "customfield_10020", storyPointsField: "customfield_10016" });
    expect(store.state().withoutFile["mapping.work.sprintField"]).toBe("customfield_10020");
  });

  it("is added from the window with its tool, which stays written, and goes with all its lines", async () => {
    const store = await open();
    const changes = heard(store);
    await store.change({ set: { "connections.work.tool": "jira", "connections.work.address": SITE, "connections.work.email": "me@example.com", "connections.work.projects": ["SHOP"] } });
    expect(parseJsonc(await fileText())).toMatchObject({ connections: { work: { tool: "jira", address: SITE, email: "me@example.com", projects: ["SHOP"] } } });
    expect(names(store)).toContain("work: jira (work)");
    expect(placeOf(store.state().values, "jira")).toMatchObject({ baseUrl: SITE });
    expect(changes.at(-1)?.ids).toEqual(expect.arrayContaining(["connections.work.tool", "connections.work.address", "connections.jira.tool"]));
    expect(changes.at(-1)?.follows).toContain("connections");
    // Its tool line can't go alone: the rest would be no one's.
    expect(await refusal(store.change({ reset: ["connections.work.tool"] }))).toBe('The connection work doesn\'t say which tool it\'s of, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of "jira", "azure-devops", "github". Nothing was saved.');
    // Nor become another tool's: that's another connection.
    expect(await refusal(store.change({ set: { "connections.work.tool": "github" } }))).toBe("work is a connection of Jira, and stays one. Add another connection for GitHub, under another name. Nothing was saved.");
    await store.change({ reset: Object.keys(store.state().list).filter((id) => id.startsWith("connections.work.") || id.startsWith("mapping.work.")) });
    expect(parseJsonc(await fileText())).not.toHaveProperty("connections");
    expect(names(store)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "jira: jira (Jira)"]);
    expect(placeOf(store.state().values, "jira")).toBeNull();
  });

  it("under its tool's own name is added with its tool alone, and stays while its fields are emptied, until it's removed", async () => {
    const yes = keeper();
    const store = await open({ confirmed: yes });
    await store.change({ set: { "connections.github.tool": "github" } });
    expect(parseJsonc(await fileText())).toMatchObject({ connections: { github: { tool: "github" } } });
    // Adding it in the window is my yes to it: nothing waits.
    expect([store.state().from["connections.github.tool"], store.state().held, yes.kept()]).toEqual(["file", {}, { "connections.github.tool": "github" }]);

    // One from before, with its Projects alone: emptied it's still there, by the line that says its tool.
    await save('{\n  "connections": {\n    "github": {\n      "projects": ["acme/1"]\n    }\n  }\n}\n');
    await store.reload();
    await store.change({ reset: ["connections.github.projects"] });
    expect(parseJsonc(await fileText())).toEqual({ connections: { github: { tool: "github" } } });
    // Removed, every line of it goes, that one too.
    await store.change({ reset: Object.keys(store.state().list).filter((id) => id.startsWith("connections.github.") || id.startsWith("mapping.github.")) });
    expect(parseJsonc(await fileText())).not.toHaveProperty("connections");
  });

  it("takes a second connection of a tool beside the first, each with its own lines, secrets and mapping (several of one tool)", async () => {
    await save(WORK);
    const store = await open();
    // Jira's own name is one more connection of it, and so is any other name.
    await store.change({ set: { "connections.jira.address": "https://other.atlassian.net", "connections.jira.email": "me@example.org", "connections.jira.projects": ["OPS"] } });
    await store.change({ set: { "connections.home.tool": "jira", "connections.home.address": "https://home.atlassian.net", "connections.home.email": "me@example.net", "connections.home.projects": ["HOME"], "mapping.home.rankField": "customfield_10300" } });
    expect(names(store)).toEqual(["azureDevOps: azure-devops (Azure DevOps)", "github: github (GitHub)", "jira: jira (Jira)", "home: jira (home)", "work: jira (Work)"]);
    const { values } = store.state();
    // The one under the tool's own name first, then by name.
    expect(connectedOf(values).map((one) => [one.name, one.tool, "baseUrl" in one ? one.baseUrl : null])).toEqual([
      ["jira", "jira", "https://other.atlassian.net"],
      ["home", "jira", "https://home.atlassian.net"],
      ["work", "jira", SITE],
    ]);
    expect(["jira", "home", "work"].map((name) => tokenSecretOf(values, { name, tool: "jira" }, "read")?.name)).toEqual(["jira.read", "home.read", "work.read"]);
    expect(values["mapping.home.rankField"]).toBe("customfield_10300");
    expect(values["mapping.work.rankField"]).not.toBe("customfield_10300");
    expect(parseJsonc(await fileText())).toMatchObject({ connections: { work: { tool: "jira" }, jira: { address: "https://other.atlassian.net" }, home: { tool: "jira", mapping: { rankField: "customfield_10300" } } } });
    // One goes with all its lines, and the others stay.
    await store.change({ reset: Object.keys(store.state().list).filter((id) => id.startsWith("connections.home.") || id.startsWith("mapping.home.")) });
    expect(connectedOf(store.state().values).map((one) => one.name)).toEqual(["jira", "work"]);
  });

  it("refuses a name no connection can have, a tool sluis doesn't know and a connection without its tool", async () => {
    await save(WORK);
    const store = await open();
    const before = await fileText();
    expect(await refusal(store.change({ set: { "connections.9lives.tool": "github" } }))).toContain(`"9lives" can't be a connection's name`);
    expect(await refusal(store.change({ set: { "connections.side.tool": "trello" } }))).toContain("The connection side says a tool sluis doesn't know");
    expect(await refusal(store.change({ set: { "connections.side.projects": ["acme/1"] } }))).toContain("The connection side doesn't say which tool it's of");
    expect(await fileText()).toBe(before);
    // Another tool's is one more connection.
    await store.change({ set: { "connections.side.tool": "github", "connections.side.projects": ["acme/1"] } });
    expect([placeOf(store.state().values, "jira"), placeOf(store.state().values, "github")]).toMatchObject([{ baseUrl: SITE }, { projects: ["acme/1"] }]);
  });

  it("reads a file with two connections of one tool both, and of two to one site the first, saying so", async () => {
    await save(`{\n  "connections": {\n    "work": { "tool": "jira", "address": "${SITE}", "email": "me@example.com", "projects": ["SHOP"] },\n    "jira": { "address": "https://own.atlassian.net", "email": "me@example.com", "projects": ["OPS"] },\n    "twin": { "tool": "jira", "address": "${SITE}/", "email": "me@example.com", "projects": ["SHOP"] },\n    "loose": { "address": "https://loose.atlassian.net" }\n  }\n}\n`);
    const store = await open();
    expect(store.state().problems).toEqual([
      { kind: "unknown", id: "connections.loose.address", line: 6, message: 'The connection loose doesn\'t say which tool it\'s of, so none of its lines are read. Give it a "tool" line in settings.jsonc, with one of "jira", "azure-devops", "github".' },
      { kind: "invalid", id: "connections.work.tool", line: 3, message: expect.stringContaining("twin") },
    ]);
    expect(connectedOf(store.state().values).map((one) => one.name)).toEqual(["jira", "twin"]);
    // What's wrong there already stands in the way of no other change.
    await store.change({ set: { "planning.days": "working" } });
    expect(store.state().values["planning.days"]).toBe("working");
  });

  it("written outside the app, isn't a connection in use until I've said yes to its tool and to where its tokens go", async () => {
    const yes = keeper();
    await save(WORK);
    const store = await open({ confirmed: yes });
    expect(Object.keys(store.state().held)).toEqual(["connections.work.tool", "connections.work.address"]);
    expect(store.state().values["connections.work.tool"]).toBeUndefined();
    expect(placeOf(store.state().values, "jira")).toBeNull();
    // It's there to look at all the same.
    expect(names(store)).toContain("work: jira (Work)");
    await store.confirm({ "connections.work.tool": "jira", "connections.work.address": SITE });
    expect(placeOf(store.state().values, "jira")).toMatchObject({ baseUrl: SITE });
    expect(yes.kept()).toEqual({ "connections.work.tool": "jira", "connections.work.address": SITE });

    // Made another tool's in the file, with where that one is: my yes to both, in whatever order they're sent, keeps both and nothing of before.
    await save(WORK.replace('"tool": "jira"', '"tool": "azure-devops"').replace(`"address": "${SITE}", "email": "me@example.com", "projects": ["SHOP"]`, '"organization": "example", "projects": ["Phoenix"]'));
    await store.reload();
    expect(Object.keys(store.state().held)).toEqual(["connections.work.tool", "connections.work.organization"]);
    expect(connectedOf(store.state().values)).toEqual([]);
    await store.confirm({ "connections.work.organization": "example", "connections.work.tool": "azure-devops" });
    expect(yes.kept()).toEqual({ "connections.work.tool": "azure-devops", "connections.work.organization": "example" });
    expect(placeOf(store.state().values, "azure-devops")).toMatchObject({ org: "example", projects: ["Phoenix"] });

    // And another's again: nothing of it is used, and a yes to that is to that alone.
    await save(WORK.replace('"tool": "jira"', '"tool": "github"').replace(`"address": "${SITE}", "email": "me@example.com", "projects": ["SHOP"]`, '"projects": ["acme/1"], "readToken": "${secret:work.read}"'));
    await store.reload();
    expect(Object.keys(store.state().held)).toEqual(["connections.work.tool"]);
    expect(connectedOf(store.state().values)).toEqual([]);
    await store.confirm({ "connections.work.tool": "github" });
    expect(yes.kept()).toEqual({ "connections.work.tool": "github" });
    expect(placeOf(store.state().values, "github")).toEqual({ projects: ["acme/1"] });
  });
});

describe("settings.jsonc put aside by Settings' Reset (M37)", () => {
  it("keeps the file as it was beside it, and every setting is at its default after", async () => {
    await save('{\n  // mine\n  "planning.days": "working"\n}\n');
    expect(await putSettingsFileAside(folder)).toBe(true);
    expect(await readFile(path.join(folder, RESET_SETTINGS_COPY_FILE), "utf8")).toContain('"planning.days": "working"');
    const store = await open();
    expect(store.state().values["planning.days"]).toBe(DEFAULT_SETTINGS["planning.days"]);
    expect(store.state().problems).toEqual([]);
  });

  it("keeps one copy, of the last time, and does nothing without a file", async () => {
    await writeFile(path.join(folder, RESET_SETTINGS_COPY_FILE), "an older copy");
    expect(await putSettingsFileAside(folder)).toBe(false);
    expect(await readFile(path.join(folder, RESET_SETTINGS_COPY_FILE), "utf8")).toBe("an older copy");
    await save('{ "planning.days": "working" }\n');
    await putSettingsFileAside(folder);
    expect(await readFile(path.join(folder, RESET_SETTINGS_COPY_FILE), "utf8")).toBe('{ "planning.days": "working" }\n');
    expect((await readdir(folder)).filter((name) => name.endsWith(".jsonc"))).toEqual([RESET_SETTINGS_COPY_FILE]);
  });
});

describe("the file, made so there's something to open in an editor", () => {
  it("is made with the line that names its schema when there's none, and changes nothing in use", async () => {
    const store = await open();
    const changes = heard(store);
    await store.create();
    expect(await fileText()).toBe(NEW_SETTINGS_FILE);
    if (process.platform !== "win32") expect((await stat(store.file)).mode & 0o777).toBe(0o600);
    expect(store.state()).toMatchObject({ problems: [], revision: 0 });
    expect(changes).toEqual([]);

    // A change in the app goes under that line.
    await store.change({ set: { "planning.days": "working" } });
    expect(await fileText()).toBe(newFileWith({ '  // "planning.days": "calendar",': '  "planning.days": "working",' }));
  });

  it("leaves a file that's there as it is, also one with a mistake in it", async () => {
    const mine = '{\n  // mine\n  "planning.days": "working"\n}\n';
    await save(mine);
    const store = await open();
    await store.create();
    expect(await fileText()).toBe(mine);

    const broken = '{ "planning.days": }';
    await save(broken);
    await store.create();
    expect(await fileText()).toBe(broken);
  });

  it("sees a file an editor made meanwhile, and leaves it", async () => {
    const store = await open();
    await save('{ "planning.days": "working" }');
    await store.create();
    expect(await fileText()).toBe('{ "planning.days": "working" }');
    expect(store.state().values["planning.days"]).toBe("working");
  });
});

describe("a file from before its name said it takes comments", () => {
  const earlier = () => path.join(folder, EARLIER_SETTINGS_FILE);

  it("is taken along under the new name, once, with every line and comment as it was", async () => {
    const mine = '{\n  // read less often\n  "jobs.syncChanges.everyMinutes": 15,\n}\n';
    await writeFile(earlier(), mine);
    const store = await open();
    expect(store.state()).toMatchObject({ values: { "jobs.syncChanges.everyMinutes": 15 }, from: { "jobs.syncChanges.everyMinutes": "file" }, problems: [] });
    expect(await fileText()).toBe(mine);
    expect((await readdir(folder)).sort()).toEqual([SETTINGS_FILE, SETTINGS_SCHEMA_FILE, VARIABLES_SCHEMA_FILE]);
  });

  it("is left as it is when there's a file by the new name, which is the one that counts", async () => {
    await writeFile(earlier(), '{ "jobs.syncChanges.everyMinutes": 15 }\n');
    await save('{ "jobs.syncChanges.everyMinutes": 30 }\n');
    const store = await open();
    expect(store.state().values["jobs.syncChanges.everyMinutes"]).toBe(30);
    expect(await readFile(earlier(), "utf8")).toBe('{ "jobs.syncChanges.everyMinutes": 15 }\n');
  });
});
