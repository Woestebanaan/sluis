import { mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { SETTINGS, settingsJsonSchema } from "@planner/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSettingsStore, SETTINGS_FILE, SETTINGS_SCHEMA_FILE, SettingsFileError, type SettingsChanged, type SettingsStore, type SettingsStoreOptions } from "./store";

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
const save = (text: string) => writeFile(path.join(folder, SETTINGS_FILE), text);
const refusal = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => (error instanceof SettingsFileError ? error.message : `not a refusal: ${String(error)}`));

function heard(store: SettingsStore): SettingsChanged[] {
  const changes: SettingsChanged[] = [];
  store.onChange((changed) => changes.push(changed));
  return changes;
}

describe("the settings store, opened", () => {
  it("goes by the defaults in a folder without a file, and makes none", async () => {
    const store = await open();
    expect(store.file).toBe(path.join(folder, SETTINGS_FILE));
    expect(store.state()).toMatchObject({ problems: [], revision: 0 });
    expect(store.state().values).toMatchObject({ "ai.enabled": false, "sync.changes.everyMinutes": 2, "planning.days": "calendar" });
    expect(store.state().values["jira.address"]).toBeUndefined();
    expect(store.state().from["ai.enabled"]).toBe("default");
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE]);
  });

  it("writes the schema beside it, and again only when it isn't this version's", async () => {
    const schemaFile = path.join(folder, SETTINGS_SCHEMA_FILE);
    (await open()).close();
    expect(JSON.parse(await readFile(schemaFile, "utf8"))).toEqual(settingsJsonSchema(SETTINGS));
    const written = (await stat(schemaFile)).mtimeMs;
    (await open()).close();
    expect((await stat(schemaFile)).mtimeMs).toBe(written);
    await writeFile(schemaFile, "{}");
    await open();
    expect(JSON.parse(await readFile(schemaFile, "utf8"))).toEqual(settingsJsonSchema(SETTINGS));
  });

  it("reads what the file holds, tidied, and says where each value is from", async () => {
    await save('{\n  // mine\n  "jira.address": "https://example.atlassian.net/",\n  "jira.projects": ["SHOP", "SHOP"],\n  "planning.days": "working",\n}\n');
    const { values, from, problems, revision } = (await open()).state();
    expect(values).toMatchObject({ "jira.address": "https://example.atlassian.net", "jira.projects": ["SHOP"], "planning.days": "working", "ai.enabled": false });
    expect(from).toMatchObject({ "jira.address": "file", "planning.days": "file", "ai.enabled": "default" });
    expect([problems, revision]).toEqual([[], 0]);
  });

  it("puts what sluis found between the defaults and the file", async () => {
    await save('{ "mapping.jira.sprintField": "customfield_10099" }');
    const store = await open({ found: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10020" } });
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10099" });
    expect(store.state().from).toMatchObject({ "mapping.jira.storyPointsField": "found", "mapping.jira.sprintField": "file", "mapping.jira.rankField": "default" });

    const changes = heard(store);
    store.found({ "mapping.jira.storyPointsField": "customfield_10030", "jira.me": "ann" });
    expect(store.state().values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10030", "mapping.jira.sprintField": "customfield_10099", "jira.me": "ann" });
    expect(changes).toEqual([{ ids: ["jira.me", "mapping.jira.storyPointsField"], follows: ["mapping"] }]);
  });

  it("says what's wrong in the file with its line, and uses the rest", async () => {
    await save('{\n  "sync.changes.everyMinutes": 7,\n  "planning.dayz": "working",\n  "jira.password": "abc",\n  "ai.enabled": true\n}\n');
    const { values, problems } = (await open()).state();
    expect(values).toMatchObject({ "sync.changes.everyMinutes": 2, "planning.days": "calendar", "ai.enabled": true });
    expect(problems.map((problem) => [problem.kind, problem.id, problem.line])).toEqual([
      ["invalid", "sync.changes.everyMinutes", 2],
      ["unknown", "planning.dayz", 3],
      ["secret", "jira.password", 4],
    ]);
    expect(problems[0]?.message).toMatch(/Until that's fixed, the default counts\.$/);
    expect(JSON.stringify(problems)).not.toContain("abc");
  });

  it("takes the name of a secret where a setting needs one, and never a token", async () => {
    await save('{\n  "jira.readToken": "${secret:work-jira}",\n  "jira.writeToken": "ATATT3xFfGF0-pasted-by-mistake"\n}\n');
    const store = await open();
    const { values, from, problems } = store.state();
    // The name counts; the pasted token doesn't, and the setting goes by the secret it names to start with.
    expect(values).toMatchObject({ "jira.readToken": "${secret:work-jira}", "jira.writeToken": "${secret:jira.write}" });
    expect(from).toMatchObject({ "jira.readToken": "file", "jira.writeToken": "default" });
    expect(problems).toEqual([
      {
        kind: "secret",
        id: "jira.writeToken",
        line: 3,
        message: "jira.writeToken: Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file. Until that's fixed, the default counts.",
      },
    ]);

    // Nor does sluis write one there itself: the change is refused whole, and the file stays as it was.
    const before = await fileText();
    const refused = await store.change({ set: { "ai.enabled": true, "ai.chat.key": "sk-pasted-by-mistake" } }).catch((error: unknown) => error);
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
    await save('{\n  "ai.enabled": true\n  "planning.days": "working"\n}\n');
    const { values, problems } = (await open()).state();
    expect(values).toMatchObject({ "ai.enabled": false, "planning.days": "calendar" });
    expect(problems).toEqual([
      { kind: "syntax", line: 3, message: "settings.json can't be read: near line 3, a comma is missing between two settings. Until that's fixed, nothing in the file counts." },
    ]);
  });

  it("reads a file that starts with an editor's byte order mark", async () => {
    await save(`${String.fromCharCode(0xfeff)}{ "ai.enabled": true }`);
    expect((await open()).state()).toMatchObject({ values: { "ai.enabled": true }, problems: [] });
  });
});

describe("a change made in the app", () => {
  it("makes the file with its first line, the way to its schema, and holds only what differs from the defaults", async () => {
    const store = await open();
    const state = await store.change({ set: { "planning.days": "working", "ai.enabled": false, "sync.changes.everyMinutes": 2 } });
    expect(await fileText()).toBe('{\n  "$schema": "./settings.schema.json",\n  "planning.days": "working"\n}\n');
    expect(state.values["planning.days"]).toBe("working");
    expect(state.from).toMatchObject({ "planning.days": "file", "ai.enabled": "default" });
    expect(state).toBe(store.state());
  });

  it("makes no file to say that nothing differs", async () => {
    const store = await open();
    await store.change({ set: { "ai.enabled": false }, reset: ["planning.days"] });
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE]);
  });

  it("writes a value tidied, and leaves my comments and the other lines as they were", async () => {
    const mine = '{\n  // Where the work is\n  "jira.address": "https://example.atlassian.net", // the test site\n\n  "planning.days": "working"\n}\n';
    await save(mine);
    const store = await open();
    await store.change({ set: { "jira.projects": [" SHOP", "OPS", "SHOP"], "jira.email": " me@example.com " } });
    expect(await fileText()).toBe(
      mine.replace(
        '"https://example.atlassian.net", // the test site\n',
        '"https://example.atlassian.net", // the test site\n  "jira.projects": [\n    "SHOP",\n    "OPS"\n  ],\n  "jira.email": "me@example.com",\n',
      ),
    );
    expect(store.state().values).toMatchObject({ "jira.projects": ["SHOP", "OPS"], "jira.email": "me@example.com" });
  });

  it("takes a line out when its value is set back to the default, or reset", async () => {
    await save('{\n  "planning.days": "working",\n  "ai.enabled": true,\n  "sync.full.at": "04:00"\n}\n');
    const store = await open();
    await store.change({ set: { "planning.days": "calendar" }, reset: ["sync.full.at"] });
    expect(await fileText()).toBe('{\n  "ai.enabled": true\n}\n');
    expect(store.state().values).toMatchObject({ "planning.days": "calendar", "sync.full.at": "02:00", "ai.enabled": true });
  });

  it("takes a line out when its value is what sluis found, and keeps one that differs from it", async () => {
    const store = await open({ found: { "mapping.jira.storyPointsField": "customfield_10016" } });
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.rankField": "customfield_10019" } });
    expect(await readdir(folder)).toEqual([SETTINGS_SCHEMA_FILE]);
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10030" } });
    expect(store.state().from["mapping.jira.storyPointsField"]).toBe("file");
    await store.change({ set: { "mapping.jira.storyPointsField": "customfield_10016" } });
    expect(await fileText()).toBe('{\n  "$schema": "./settings.schema.json"\n}\n');
    expect(store.state().from["mapping.jira.storyPointsField"]).toBe("found");
  });

  it("keeps null, which says none where sluis found something", async () => {
    const store = await open({ found: { "mapping.jira.startDateField": "customfield_10015" } });
    await store.change({ set: { "mapping.jira.startDateField": null } });
    expect(await fileText()).toContain('"mapping.jira.startDateField": null');
    expect(store.state().values["mapping.jira.startDateField"]).toBeNull();
  });

  it("writes an id that was there twice once", async () => {
    await save('{\n  "ai.enabled": false,\n  "planning.days": "working",\n  "ai.enabled": false\n}\n');
    const store = await open();
    expect(store.state().problems.map((problem) => problem.kind)).toEqual(["twice"]);
    await store.change({ set: { "ai.enabled": true } });
    expect(await fileText()).toBe('{\n  "planning.days": "working",\n  "ai.enabled": true\n}\n');
    expect(store.state().problems).toEqual([]);
  });

  it("refuses a value that doesn't pass, or an id that's no setting, and writes nothing of the change", async () => {
    const mine = '{\n  "planning.days": "working"\n}\n';
    await save(mine);
    const store = await open();
    const changes = heard(store);
    expect(await refusal(store.change({ set: { "ai.enabled": true, "sync.full.at": "25:00", "planning.dayz": "working" }, reset: ["sync.gone"] }))).toBe(
      "There's no setting sync.gone. sync.full.at: Give a time as HH:MM, such as 03:17. There's no setting planning.dayz. Nothing was saved.",
    );
    expect(await fileText()).toBe(mine);
    expect(store.state().values["ai.enabled"]).toBe(false);
    expect(changes).toEqual([]);
  });

  it("never writes in a file it can't read, and says to fix that first", async () => {
    const broken = '{\n  "planning.days": "working"\n  "ai.enabled": true\n}\n';
    await save(broken);
    const store = await open();
    expect(await refusal(store.change({ set: { "ai.enabled": true } }))).toMatch(/near line 3, a comma is missing.*sluis doesn't write in a file it can't read, so nothing was saved/);
    expect(await fileText()).toBe(broken);
  });

  it("tells whoever follows the settings which changed and what has to follow, and counts the change", async () => {
    const store = await open();
    const changes = heard(store);
    await store.change({ set: { "jira.address": "https://example.atlassian.net", "sync.full.at": "04:00", "planning.days": "working", "mapping.jira.rankField": "customfield_10019" } });
    expect(changes).toEqual([{ ids: ["jira.address", "planning.days", "sync.full.at"], follows: ["connections", "schedules"] }]);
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
    await store.change({ set: { "ai.enabled": true } });
    expect(changes).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("Something that follows the settings failed after a change of them: the readers couldn't be built");
  });

  it("stops telling a listener that's taken off", async () => {
    const store = await open();
    const changes: SettingsChanged[] = [];
    const stop = store.onChange((changed) => changes.push(changed));
    stop();
    await store.change({ set: { "ai.enabled": true } });
    expect(changes).toEqual([]);
  });

  it("writes one change after the other, so none is lost", async () => {
    const store = await open();
    await Promise.all([store.change({ set: { "ai.enabled": true } }), store.change({ set: { "planning.days": "working" } }), store.change({ set: { "sync.full.at": "04:00" } })]);
    expect(JSON.parse(await fileText())).toEqual({ $schema: "./settings.schema.json", "ai.enabled": true, "planning.days": "working", "sync.full.at": "04:00" });
    expect((await readdir(folder)).sort()).toEqual([SETTINGS_FILE, SETTINGS_SCHEMA_FILE]);
  });

  it("writes through a link to where the file really is, and leaves the link", async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), "sluis-settings-elsewhere-"));
    try {
      const real = path.join(elsewhere, "my-settings.json");
      await writeFile(real, '{\n  "ai.enabled": true\n}\n');
      await symlink(real, path.join(folder, SETTINGS_FILE));
      const store = await open();
      await store.change({ set: { "planning.days": "working" } });
      expect(await readFile(real, "utf8")).toBe('{\n  "ai.enabled": true,\n  "planning.days": "working"\n}\n');
      expect(await fileText()).toBe(await readFile(real, "utf8"));
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("keeps the file to me alone when it makes it", async () => {
    const store = await open();
    await store.change({ set: { "ai.enabled": true } });
    if (process.platform !== "win32") expect((await stat(store.file)).mode & 0o777).toBe(0o600);
  });
});

describe("a change made in the file", () => {
  it("counts once the file is read again", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open();
    const changes = heard(store);
    await save('{ "planning.days": "working", "ai.enabled": true, "ai.chat.model": "one" }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "ai.enabled": true, "ai.chat.model": "one" });
    expect(changes).toEqual([{ ids: ["ai.enabled", "ai.chat.model"], follows: ["ai"] }]);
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
    await save('{ "planning.days": "calendar", "ai.enabled": }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "planning.days": "working", "ai.enabled": false });
    expect(store.state().problems).toEqual([
      { kind: "syntax", line: 1, message: "settings.json can't be read: near line 1, a value is missing. Until that's fixed, sluis goes by the settings it read before." },
    ]);
    expect(changes).toEqual([{ ids: [], follows: [] }]);
    expect(store.state().revision).toBe(0);

    await save('{ "planning.days": "calendar", "ai.enabled": true }');
    await store.reload();
    expect(store.state().values).toMatchObject({ "planning.days": "calendar", "ai.enabled": true });
    expect(store.state().problems).toEqual([]);
    expect(changes[1]).toEqual({ ids: ["ai.enabled", "planning.days"], follows: ["ai"] });
  });

  it("is seen by itself while the store watches, whether an editor writes in place or through a new file", async () => {
    await save('{ "planning.days": "working" }');
    const store = await open({ watch: true });
    const changes = heard(store);

    await save('{ "planning.days": "working", "sync.full.at": "04:00" }');
    await vi.waitFor(() => expect(store.state().values["sync.full.at"]).toBe("04:00"), { timeout: 5_000 });

    const beside = path.join(folder, "settings.json.editor");
    await writeFile(beside, '{ "sync.full.at": "05:00" }');
    await rename(beside, store.file);
    await vi.waitFor(() => expect(store.state().values["sync.full.at"]).toBe("05:00"), { timeout: 5_000 });
    expect(store.state().values["planning.days"]).toBe("calendar");
    expect(changes.flatMap((changed) => changed.follows)).toContain("schedules");
  }, 15_000);

  it("doesn't take its own write for someone else's", async () => {
    const store = await open({ watch: true });
    const changes = heard(store);
    await store.change({ set: { "ai.enabled": true } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(changes).toEqual([{ ids: ["ai.enabled"], follows: ["ai"] }]);
  });
});
