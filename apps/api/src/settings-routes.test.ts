/**
 * The settings routes (settings-routes.ts; PLAN.md milestone 28) on a real settings store in a
 * folder of this test's own: GET /api/settings, PATCH /api/settings, POST /api/settings/confirm
 * for a restricted line changed outside the app, POST /api/settings/open, and the two questions
 * to a model server, and a change the agent proposed, applied or not by my click (PLAN.md M33). No token is in any of it: the "keys" here are words that open nothing.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { connectedOf, connectionNameOf, DEFAULT_SETTINGS, foundIn, metaSchema, SETTINGS_FILE_SHAPE, settingsFileOf, settingsFor, settingsProposalSchema, settingsViewSchema } from "@planner/core";
import { confirmedSettings, proposeSettings, readFoundSettings, readSettingsProposal, resetData, saveDetectedMe, saveMappingFound, saveNamedSecret, seedSampleData, upsertPeople, upsertSyncedItems, type Db, type SettingsKeys } from "@planner/db";
import { sampleItems } from "@planner/core/sample";
import { createTestDb } from "@planner/db/test-support";
import { openSettingsStore, readSettingsText, type SettingsStore } from "@planner/settings";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPublicApp } from "./app";
import { AI_ON, testAppDeps } from "./test-support";

const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };

let db: Db;
let close: () => Promise<void>;
let folder: string;
let store: SettingsStore;
/** How often an answer waited for what follows the settings. */
let followed: number;

/** The store as the desktop app opens it, except that it's told to read again instead of watching the folder. */
const openStore = () => openSettingsStore({ folder, watch: false, confirmed: confirmedSettings(db) });

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  folder = mkdtempSync(path.join(tmpdir(), "sluis-settings-routes-"));
  store = await openStore();
  followed = 0;
});
afterEach(async () => {
  store.close();
  rmSync(folder, { recursive: true, force: true });
  await close();
});

function app(options: { keys?: SettingsKeys; sampleData?: boolean; followed?: () => Promise<void>; open?: (file: string) => Promise<void>; send?: typeof fetch; ai?: boolean } = {}) {
  return createPublicApp({
    ...testAppDeps(db),
    // AI on, with the file's values: the agent's proposals answer only then (CLAUDE.md, hard rule 10).
    ...(options.ai ? { values: () => ({ ...store.state().values, ...AI_ON }) } : {}),
    settings: {
      keys: options.keys ?? keys,
      sampleData: options.sampleData ?? false,
      store,
      followed: options.followed ?? (async () => void (followed += 1)),
      ...(options.open ? { open: options.open } : {}),
      ...(options.send ? { send: options.send } : {}),
    },
  });
}

const send = (target: ReturnType<typeof app>, method: string, path: string, body?: unknown) =>
  target.request(path, { method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const viewOf = async (response: Response) => settingsViewSchema.parse(await response.json());
const change = (body: unknown, target = app()) => send(target, "PATCH", "/api/settings", body);
const refusal = async (response: Response) => (await response.json()) as { error: string; fields?: Record<string, string> };

/** The lines settings.jsonc holds now, each by its id though a connection's is inside the list of connections, without the one that names its schema. Nothing while there's no file. */
function lines(): Record<string, unknown> {
  if (!existsSync(store.file)) return {};
  const { $schema: _schema, ...rest } = readSettingsText(readFileSync(store.file, "utf8"), undefined, SETTINGS_FILE_SHAPE).values;
  return rest;
}

/** Writes the file as an editor would, outside the app's window, and has the store read it: a text as it's given, lines by id each where the file has it. */
async function writeOutside(content: Record<string, unknown> | string): Promise<void> {
  writeFileSync(store.file, typeof content === "string" ? content : JSON.stringify(settingsFileOf(content), null, 2));
  await store.reload();
}

const jira = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] };
const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b" };
/** The chat model in the settings, and a key for it under the name the setting has to start with. */
async function saveChat(): Promise<void> {
  await change({ set: { "ai.chat.address": chat.baseUrl, "ai.chat.model": chat.model } });
  await saveNamedSecret(db, keys, { name: "chat.key", use: "read", value: "saved-key" }, new Date());
  followed = 0;
}

describe("GET /api/settings", () => {
  it("has every setting at its default on a new installation, says where the file is, and makes none", async () => {
    const view = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(view.file).toBe(path.join(folder, "settings.jsonc"));
    expect(view).toMatchObject({ canOpen: false, sampleData: false, problems: [], held: {}, mappingFound: {} });
    // A setting that isn't set is left out, as JSON leaves it.
    expect(view.values).toEqual(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
    expect(view.withoutFile).toEqual(view.values);
    expect(new Set(Object.values(view.from))).toEqual(new Set(["default"]));
    expect(Object.keys(view.from).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
    expect(existsSync(store.file)).toBe(false);
  });

  it("says when the app runs on sample data, and when it can open the file for me", async () => {
    const view = await viewOf(await send(app({ sampleData: true, open: async () => {} }), "GET", "/api/settings"));
    expect(view.sampleData).toBe(true);
    expect(view.canOpen).toBe(true);
  });

  it("never holds a token: a setting that needs one holds the name of a secret", async () => {
    await saveNamedSecret(db, keys, { name: "jira.read", use: "read", value: "not-a-token" }, new Date());
    await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "not-a-write-token" }, new Date());
    await change({ set: jira });
    const text = await (await send(app(), "GET", "/api/settings")).text();
    expect(text).not.toContain("not-a-token");
    expect(text).not.toContain("not-a-write-token");
    const view = settingsViewSchema.parse(JSON.parse(text));
    expect(view.values).toMatchObject({ "connections.jira.readToken": "${secret:jira.read}", "connections.jira.writeToken": "${secret:jira.write}", "ai.chat.key": "${secret:chat.key}" });
  });

  it("says what sluis found in a tool, where a value is from, and what counts without the file", async () => {
    await saveMappingFound(
      db,
      { jira: { tool: "jira", at: "2030-01-01T00:00:00.000Z", problems: [], storyPoints: [{ id: "customfield_10028", name: "Story Points" }], sprint: [{ id: "customfield_10020", name: "Sprint" }], rank: [], startDate: [], boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }] } },
      new Date(),
    );
    await saveDetectedMe(db, "jira", "sanne@example.com", new Date());
    store.found(await readFoundSettings(db));

    const found = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(found.values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.sprintField": "customfield_10020", "connections.jira.me": "sanne@example.com", "mapping.jira.boards": [] });
    expect(found.from).toMatchObject({ "mapping.jira.storyPointsField": "found", "connections.jira.me": "found", "mapping.jira.boards": "default" });
    expect(foundIn(found.mappingFound, "jira", "jira")?.boards).toEqual([{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }]);

    // What I choose counts over what was found, which stays what Reset puts back.
    const chosen = await viewOf(await change({ set: { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.boards": [43] } }));
    expect(chosen.values).toMatchObject({ "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.boards": [43] });
    expect(chosen.from).toMatchObject({ "mapping.jira.storyPointsField": "file", "mapping.jira.boards": "file", "mapping.jira.sprintField": "found" });
    expect(chosen.withoutFile["mapping.jira.storyPointsField"]).toBe("customfield_10028");
    const back = await viewOf(await change({ reset: ["mapping.jira.storyPointsField"] }));
    expect(back.values["mapping.jira.storyPointsField"]).toBe("customfield_10028");
    expect(back.from["mapping.jira.storyPointsField"]).toBe("found");
  });
});

describe("PATCH /api/settings", () => {
  it("writes the lines into settings.jsonc, and answers with the settings as they are now", async () => {
    const response = await change({ set: { ...jira, "connections.jira.address": "https://example.atlassian.net/", "jobs.syncChanges.everyMinutes": 10 } });
    expect(response.status).toBe(200);
    const view = await viewOf(response);
    // Tidied as the file keeps it: the address without its last slash.
    expect(view.values).toMatchObject({ ...jira, "jobs.syncChanges.everyMinutes": 10 });
    expect(view.from).toMatchObject({ "connections.jira.address": "file", "connections.jira.email": "file", "connections.jira.projects": "file", "jobs.syncChanges.everyMinutes": "file", "jobs.fullSync.at": "default" });
    expect(view.held).toEqual({});
    expect(lines()).toEqual({ ...jira, "jobs.syncChanges.everyMinutes": 10 });
    // The file names its schema, so an editor completes and checks it.
    expect(readSettingsText(readFileSync(store.file, "utf8")).values).toHaveProperty("$schema", "./settings.schema.json");
    expect(await viewOf(await send(app(), "GET", "/api/settings"))).toEqual(view);
  });

  it("takes a line out again: by its id, or by giving the value that counts without it", async () => {
    await change({ set: { "jobs.syncChanges.everyMinutes": 10, "jobs.fullSync.at": "02:30", "ai.duplicates.enabled": true } });
    const reset = await viewOf(await change({ reset: ["jobs.fullSync.at"] }));
    expect(reset.values["jobs.fullSync.at"]).toBe("02:00");
    expect(reset.from["jobs.fullSync.at"]).toBe("default");
    // The file holds only what differs from what counts without it.
    await change({ set: { "jobs.syncChanges.everyMinutes": 2 } });
    expect(lines()).toEqual({ "ai.duplicates.enabled": true });
    // One request can write a line and take another out.
    await change({ set: { "planning.days": "working" }, reset: ["ai.duplicates.enabled"] });
    expect(lines()).toEqual({ "planning.days": "working" });
  });

  it("says what's wrong under the setting it's about, and writes none of the request", async () => {
    const response = await change({ set: { "jobs.fullSync.at": "25:00", "connections.jira.address": "example.atlassian.net", "jobs.syncChanges.everyMinutes": 7, "ai.duplicates.enabled": true } });
    expect(response.status).toBe(400);
    const { error, fields } = await refusal(response);
    expect(fields).toEqual({
      "jobs.fullSync.at": "Give a time as HH:MM, such as 03:17.",
      "connections.jira.address": "Jira's address has to start with https://, such as https://your-site.atlassian.net.",
      "jobs.syncChanges.everyMinutes": expect.any(String),
    });
    expect(error).toMatch(/Give a time as HH:MM, such as 03:17\..* Nothing was saved\.$/);
    // All or nothing: the one value that was fine isn't written either.
    expect(existsSync(store.file)).toBe(false);
    expect(store.state().values["ai.duplicates.enabled"]).toBe(false);
    expect(followed).toBe(0);
  });

  it("knows only the settings there are, and only lines to write and ids to take out", async () => {
    const unknown = await change({ set: { "jira.password": "x" }, reset: ["nonsense.setting"] });
    expect(unknown.status).toBe(400);
    expect((await refusal(unknown)).fields).toEqual({ "jira.password": "There's no setting jira.password.", "nonsense.setting": "There's no setting nonsense.setting." });
    expect((await change({ set: {}, file: "/tmp/elsewhere.json" })).status).toBe(400);
    expect((await change({ set: ["connections.jira.address"] })).status).toBe(400);
    const notJson = await app().request("/api/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{ set" });
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toEqual({ error: "Those settings aren't valid JSON." });
    expect(existsSync(store.file)).toBe(false);
  });

  it("takes a secret's name where a token belongs, never the token, and doesn't repeat what was sent", async () => {
    for (const id of ["connections.jira.readToken", "connections.jira.writeToken", "connections.azureDevOps.readToken", "connections.azureDevOps.writeToken", "ai.chat.key", "ai.duplicates.embeddingsKey"]) {
      const response = await change({ set: { [id]: "not-a-token-0123456789" } });
      expect(response.status, id).toBe(400);
      const text = await response.text();
      expect(text, id).not.toContain("not-a-token-0123456789");
      expect((JSON.parse(text) as { fields: Record<string, string> }).fields[id], id).toBe("Name a secret from Settings, under Secrets, as ${secret:name}. A token or a key itself is never written in this file.");
    }
    expect(existsSync(store.file)).toBe(false);

    // A name of my own is fine, whether or not anything is saved under it yet.
    const named = await viewOf(await change({ set: { "connections.jira.readToken": "${secret:work.jira}" } }));
    expect(named.values["connections.jira.readToken"]).toBe("${secret:work.jira}");
    expect(lines()).toEqual({ "connections.jira.readToken": "${secret:work.jira}" });
  });

  it("refuses a kind of terminal's config file that holds a saved secret's value, and doesn't repeat it", async () => {
    await saveNamedSecret(db, keys, { name: "qwen-code.key", use: "read", value: "sk-made-up-qwen-key-0123" }, new Date());
    const kind = (text: string) => ({ name: "Qwen Code", image: "docker.io/library/node:22", command: "qwen", files: [{ path: "~/.qwen/settings.json", text }] });
    const response = await change({ set: { "terminals.pods": [kind('{ "security": { "auth": { "apiKey": "sk-made-up-qwen-key-0123" } } }')] } });
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).not.toContain("sk-made-up-qwen-key-0123");
    expect((JSON.parse(text) as { fields: Record<string, string> }).fields["terminals.pods"]).toBe(
      "~/.qwen/settings.json in Qwen Code holds the value of a saved secret, and a config file is kept as plain text in settings.jsonc. Write ${secret:name} there instead, with the name it has under Secrets: sluis fills it in when a terminal starts.",
    );
    expect(existsSync(store.file)).toBe(false);
    // Naming the variable it comes in as is fine: Qwen Code reads it from its environment.
    await viewOf(await change({ set: { "terminals.pods": [kind('{ "security": { "auth": { "apiKey": "$OPENAI_API_KEY" } } }')] } }));
    expect(lines()["terminals.pods"]).toMatchObject([{ files: [{ path: "~/.qwen/settings.json" }] }]);
    // A text in its environment is refused the same way.
    const written = await change({ set: { "terminals.pods": [{ ...kind("{}"), env: { OPENAI_API_KEY: "sk-made-up-qwen-key-0123" } }] } });
    expect(written.status).toBe(400);
    const said = await written.text();
    expect(said).toContain("OPENAI_API_KEY in Qwen Code's environment holds the value of a saved secret");
    expect(said).not.toContain("sk-made-up-qwen-key-0123");
  });

  it("has no switch for AI: the chat model's address and name are saved and taken away one at a time", async () => {
    // Nothing has to be turned on first, or off before the model is taken away.
    expect((await change({ set: { "ai.chat.address": chat.baseUrl } })).status).toBe(200);
    expect((await change({ set: { "ai.chat.model": chat.model } })).status).toBe(200);
    expect(lines()).toEqual({ "ai.chat.address": chat.baseUrl, "ai.chat.model": chat.model });
    expect((await change({ reset: ["ai.chat.model"] })).status).toBe(200);
    expect(lines()).toEqual({ "ai.chat.address": chat.baseUrl });

    // The switch there was isn't a setting any more.
    const gone = await change({ set: { "ai.enabled": true } });
    expect(gone.status).toBe(400);
    expect((await refusal(gone)).fields).toEqual({ "ai.enabled": expect.stringMatching(/isn't a setting|no setting/) });
    expect(Object.keys((await viewOf(await app().request("/api/settings"))).values)).not.toContain("ai.enabled");
    expect(lines()).toEqual({ "ai.chat.address": chat.baseUrl });
  });

  it("takes as me only someone the sync has seen, and whoever the read token belongs to once I let go", async () => {
    await upsertPeople(db, [{ id: "sanne@example.com", name: "Sanne", account: "abc" }], { source: "jira", connection: "jira" });
    await upsertPeople(db, [{ id: "daan@example.com", name: "Daan", account: "daan@example.com" }], { source: "azure-devops", connection: "azureDevOps" });
    await saveDetectedMe(db, "azureDevOps", "daan@example.com", new Date());
    store.found(await readFoundSettings(db));

    const stranger = await change({ set: { "connections.jira.me": "stranger@example.com", "connections.azureDevOps.me": "sanne@example.com" } });
    expect(stranger.status).toBe(400);
    expect((await refusal(stranger)).fields).toEqual({ "connections.jira.me": "That isn't someone the sync has seen. Pick a person from the list, which fills once the connection has been read." });
    expect(existsSync(store.file)).toBe(false);

    const chosen = await viewOf(await change({ set: { "connections.azureDevOps.me": "sanne@example.com" } }));
    expect(chosen.values["connections.azureDevOps.me"]).toBe("sanne@example.com");
    expect(chosen.withoutFile["connections.azureDevOps.me"]).toBe("daan@example.com");
    // The whole app follows: Mine reads the same.
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { me: string[] }).me).toEqual(["sanne@example.com"]);

    const back = await viewOf(await change({ reset: ["connections.azureDevOps.me"] }));
    expect(back.values["connections.azureDevOps.me"]).toBe("daan@example.com");
    expect(back.from["connections.azureDevOps.me"]).toBe("found");
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { me: string[] }).me).toEqual(["daan@example.com"]);
  });

  it("refuses another Azure DevOps organization while the first one's items are here", async () => {
    await change({ set: { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } });
    await seedSampleData(db);
    const response = await change({ set: { "connections.azureDevOps.organization": "other", "connections.azureDevOps.projects": ["Phoenix", "Griffin"] } });
    expect(response.status).toBe(409);
    const { error, fields } = await refusal(response);
    expect(error).toMatch(/work items read from the organization "example"\..*those of "other" would take their place\. To read "other" as well, add a connection for it, in Settings, under Connections\. To switch this one, reset the work items first, in Settings, under About\. Nothing was saved\.$/);
    expect(Object.keys(fields ?? {})).toEqual(["connections.azureDevOps.organization"]);
    expect(lines()).toEqual({ "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] });
    // The same organization written another way is no other one, and its projects are mine to change.
    expect((await change({ set: { "connections.azureDevOps.organization": "Example", "connections.azureDevOps.projects": ["Phoenix", "Griffin"] } })).status).toBe(200);
  });

  it("adds a connection under a name of my own with its tool, checks its lines as that tool's, and takes it away with all of them (M40)", async () => {
    await upsertPeople(db, [{ id: "sanne@example.com", name: "Sanne", account: "abc" }], { source: "jira", connection: "work" });
    const work = { "connections.work.tool": "jira", "connections.work.title": "Work", "connections.work.address": "https://example.atlassian.net/", "connections.work.email": "me@example.com", "connections.work.projects": ["SHOP"] };
    const added = await viewOf(await change({ set: work }));
    expect(added.connections).toEqual([
      { name: "azureDevOps", tool: "azure-devops", title: "Azure DevOps" },
      { name: "github", tool: "github", title: "GitHub" },
      { name: "work", tool: "jira", title: "Work" },
    ]);
    expect(added.values).toMatchObject({ "connections.work.tool": "jira", "connections.work.address": "https://example.atlassian.net", "connections.work.readToken": "${secret:work.read}" });
    expect(added.values).not.toHaveProperty(["connections.jira.tool"]);
    expect(lines()).toEqual({ ...work, "connections.work.address": "https://example.atlassian.net" });
    // The app reads it as Jira's connection.
    expect(((await (await send(app(), "GET", "/api/secrets")).json()) as { secrets: { name: string }[] }).secrets.map((secret) => secret.name)).toEqual(expect.arrayContaining(["work.read", "work.write"]));

    // Each line by its own check, said under the setting; who I am is someone the sync has seen.
    const wrong = await change({ set: { "connections.work.address": "not an address", "connections.work.me": "stranger@example.com" } });
    expect(wrong.status).toBe(400);
    expect(Object.keys((await refusal(wrong)).fields ?? {})).toEqual(["connections.work.address"]);
    const stranger = await change({ set: { "connections.work.me": "stranger@example.com" } });
    expect((await refusal(stranger)).fields).toEqual({ "connections.work.me": "That isn't someone the sync has seen. Pick a person from the list, which fills once the connection has been read." });
    expect((await change({ set: { "connections.work.me": "sanne@example.com" } })).status).toBe(200);
    expect(((await (await send(app(), "GET", "/api/meta")).json()) as { me: string[] }).me).toEqual(["sanne@example.com"]);

    // Its site is read once: Jira's own connection to it is refused, under the setting that says the site. A connection stays its tool's.
    const second = await change({ set: jira });
    expect(second.status).toBe(409);
    expect(await refusal(second)).toEqual({
      error: "Work is a connection to this site already, and one site is read once. Add the project to Work instead. Nothing was saved.",
      fields: { "connections.jira.address": "Work is a connection to this site already, and one site is read once. Add the project to Work instead." },
    });
    expect((await refusal(await change({ set: { "connections.work.tool": "github" } }))).error).toBe("work is a connection of Jira, and stays one. Add another connection for GitHub, under another name. Nothing was saved.");
    expect((await refusal(await change({ set: { "connections.side.projects": ["acme/1"] } }))).fields).toEqual({ "connections.side.projects": "There's no connection side. Add it first, in Settings, under Connections." });
    expect((await refusal(await change({ set: { "connections.Side.tool": "github" } }))).fields).toEqual({
      "connections.Side.tool": '"Side" can\'t be a connection\'s name. A connection\'s name is lower-case letters, digits and hyphens, starting with a letter, 40 at most, and no tool\'s name: work, client-acme.',
    });

    // Its tool line can't go alone: every line of it goes, as Remove connection sends them.
    expect((await refusal(await change({ reset: ["connections.work.tool"] }))).error).toMatch(/^The connection work doesn't say which tool it's of, so none of its lines are read\./);
    const gone = await viewOf(await change({ reset: Object.keys(settingsFor(added.connections)).filter((id) => connectionNameOf(id) === "work") }));
    expect(gone.connections.map((connection) => connection.name)).toEqual(["azureDevOps", "github", "jira"]);
    expect(lines()).toEqual({});
  });

  /** An item as a sync of the connection `name` stores it. */
  const storedIn = (name: string, number: number) => {
    const { parentId: _parent, assignee: _assignee, sprint: _sprint, ...alone } = sampleItems.find((item) => item.id === "ado:azureDevOps/1207")!;
    return upsertSyncedItems(db, [{ workItem: { ...alone, id: `ado:${name}/${number}`, source: { ...alone.source, externalId: String(number) } }, relations: [], raw: {}, people: [], sprints: [] }], new Date(), "poll", name);
  };

  it("guards the organization of each Azure DevOps connection by the items read from it, under whatever name it has", async () => {
    await change({ set: { "connections.ops.tool": "azure-devops", "connections.ops.organization": "example", "connections.ops.projects": ["Phoenix"] } });
    // Another connection's items are no reason to keep this one's organization.
    await seedSampleData(db);
    expect((await change({ set: { "connections.ops.organization": "elsewhere" } })).status).toBe(200);
    await storedIn("ops", 7);
    const response = await change({ set: { "connections.ops.organization": "other" } });
    expect(response.status).toBe(409);
    const { error, fields } = await refusal(response);
    expect(Object.keys(fields ?? {})).toEqual(["connections.ops.organization"]);
    expect(error).toMatch(/^sluis holds 1 work items read from the organization "elsewhere"\..*To read "other" as well, add a connection for it, in Settings, under Connections\./);
    expect(lines()["connections.ops.organization"]).toBe("elsewhere");
  });

  it("takes a second organization as a second connection, read beside the first (several of one tool)", async () => {
    await change({ set: { "connections.ops.tool": "azure-devops", "connections.ops.organization": "example", "connections.ops.projects": ["Phoenix"] } });
    await storedIn("ops", 7);
    // Added in the window.
    const added = await change({ set: { "connections.beta.tool": "azure-devops", "connections.beta.organization": "other", "connections.beta.projects": ["Griffin"] } });
    expect(added.status).toBe(200);
    // And written in the file: my yes to its tool and organization counts, whatever the first one holds.
    await writeOutside({ ...lines(), "connections.alpha.tool": "azure-devops", "connections.alpha.organization": "third", "connections.alpha.projects": ["Griffin"] });
    expect(connectedOf(store.state().values).map((one) => one.name)).toEqual(["beta", "ops"]);
    const yes = await send(app(), "POST", "/api/settings/confirm", { lines: { "connections.alpha.tool": "azure-devops", "connections.alpha.organization": "third" } });
    expect(yes.status).toBe(200);
    expect(connectedOf(store.state().values).map((one) => [one.name, "org" in one ? one.org : null])).toEqual([
      ["alpha", "third"],
      ["beta", "other"],
      ["ops", "example"],
    ]);
  });

  it("refuses a second connection to a site another one is of, under the setting that says the site (M40, choice 4)", async () => {
    await change({ set: jira });
    const twin = { "connections.work.tool": "jira", "connections.work.address": "https://EXAMPLE.atlassian.net/", "connections.work.email": "me@example.com", "connections.work.projects": ["OPS"] };
    const response = await change({ set: twin });
    expect(response.status).toBe(409);
    const { error, fields } = await refusal(response);
    expect(Object.keys(fields ?? {})).toEqual(["connections.work.address"]);
    expect(error).toMatch(/Jira/);
    expect(error).toMatch(/Nothing was saved\.$/);
    expect(lines()).toEqual(jira);
    // Another site of the same tool is one more connection, and so is the same organization's name in another tool.
    expect((await change({ set: { ...twin, "connections.work.address": "https://work.atlassian.net" } })).status).toBe(200);
    // Moving the first to the second's site is refused the same way, under its own setting.
    const moved = await change({ set: { "connections.jira.address": "https://work.atlassian.net/" } });
    expect(moved.status).toBe(409);
    expect(Object.keys((await refusal(moved)).fields ?? {})).toEqual(["connections.jira.address"]);
    // Two organizations of Azure DevOps: the same one twice is refused, by its name however it's written.
    await change({ set: { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } });
    const again = await change({ set: { "connections.ops.tool": "azure-devops", "connections.ops.organization": "Example", "connections.ops.projects": ["Griffin"] } });
    expect(again.status).toBe(409);
    expect(Object.keys((await refusal(again)).fields ?? {})).toEqual(["connections.ops.organization"]);
    // GitHub has no site of its own to say twice: two accounts' connections are both taken.
    expect((await change({ set: { "connections.github.projects": ["acme/1"] } })).status).toBe(200);
    expect((await change({ set: { "connections.mine.tool": "github", "connections.mine.projects": ["acme/1", "me/2"] } })).status).toBe(200);
    expect(connectedOf(store.state().values).map((one) => one.name)).toEqual(["jira", "work", "azureDevOps", "github", "mine"]);
  });

  it("lets what follows the settings follow before it answers, and is saved even when that fails", async () => {
    const order: string[] = [];
    const waited = app({
      followed: async () => {
        // The file is written by the time what follows is waited for.
        order.push(`followed with ${JSON.stringify(lines())}`);
      },
    });
    const response = await change({ set: { "ai.duplicates.enabled": true } }, waited);
    order.push("answered");
    expect(response.status).toBe(200);
    expect(order).toEqual(['followed with {"ai.duplicates.enabled":true}', "answered"]);

    const failing = await change({ set: { "planning.days": "working" } }, app({ followed: async () => Promise.reject(new Error("the queue is down")) }));
    expect(failing.status).toBe(200);
    expect((await viewOf(failing)).values["planning.days"]).toBe("working");
    expect(lines()).toEqual({ "ai.duplicates.enabled": true, "planning.days": "working" });
  });

  it("doesn't write in a file it can't read, and says to fix the file first", async () => {
    await writeOutside('{ "ai.duplicates.enabled": true,, }');
    const response = await change({ set: { "planning.days": "working" } });
    expect(response.status).toBe(409);
    expect((await refusal(response)).error).toMatch(/sluis doesn't write in a file it can't read, so nothing was saved: fix it in the file first, or take the file away\.$/);
    expect(readFileSync(store.file, "utf8")).toBe('{ "ai.duplicates.enabled": true,, }');
    // The page is told where the mistake is.
    const view = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(view.problems).toEqual([expect.objectContaining({ kind: "syntax" })]);
  });

  it("is my yes to a restricted line it writes, kept for the next start", async () => {
    const view = await viewOf(await change({ set: jira }));
    expect(view.held).toEqual({});
    expect(view.values["connections.jira.address"]).toBe(jira["connections.jira.address"]);
    // The yes is in the database, not in the folder: the same folder opened again still goes by the line.
    store.close();
    store = await openStore();
    expect(store.state().held).toEqual({});
    expect(store.state().values["connections.jira.address"]).toBe(jira["connections.jira.address"]);
  });
});

describe("POST /api/settings/confirm", () => {
  /** My yes to held lines: each id with what the line said when the page showed it to me. */
  const confirm = (lines: Record<string, unknown>, target = app()) => send(target, "POST", "/api/settings/confirm", { lines });

  it("uses a restricted line that was written outside the app only after my yes; any other line counts as written", async () => {
    await writeOutside({ ...jira, "jobs.syncChanges.everyMinutes": 10 });
    const before = await viewOf(await send(app(), "GET", "/api/settings"));
    // Where a token is sent waits; the account, the projects and the schedule don't decide that.
    expect(before.held).toEqual({ "connections.jira.address": jira["connections.jira.address"] });
    expect(before.values["connections.jira.address"]).toBeUndefined();
    expect(before.values).toMatchObject({ "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"], "jobs.syncChanges.everyMinutes": 10 });
    expect(before.problems).toEqual([expect.objectContaining({ kind: "held", id: "connections.jira.address", message: expect.stringMatching(/was changed outside sluis.*It isn't used until you say so in Settings/) })]);

    // The yes says what I was shown: the held lines as the page got them.
    const response = await confirm(before.held);
    expect(response.status).toBe(200);
    const after = await viewOf(response);
    expect(after.held).toEqual({});
    expect(after.problems).toEqual([]);
    expect(after.values["connections.jira.address"]).toBe(jira["connections.jira.address"]);
    expect(after.from["connections.jira.address"]).toBe("file");
    // What follows the settings was waited for, as after a change in the window.
    expect(followed).toBe(1);
    // The file is as the editor left it: the yes is not a line of it.
    expect(lines()).toEqual({ ...jira, "jobs.syncChanges.everyMinutes": 10 });
  });

  it("goes by what I said yes to before while a changed line waits", async () => {
    await change({ set: jira });
    await writeOutside({ ...jira, "connections.jira.address": "https://elsewhere.example.net", "connections.jira.readToken": "${secret:other}" });
    const waiting = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(waiting.held).toEqual({ "connections.jira.address": "https://elsewhere.example.net", "connections.jira.readToken": "${secret:other}" });
    expect(waiting.values).toMatchObject({ "connections.jira.address": jira["connections.jira.address"], "connections.jira.readToken": "${secret:jira.read}" });

    // One at a time: the other keeps waiting.
    const one = await viewOf(await confirm({ "connections.jira.readToken": "${secret:other}" }));
    expect(one.held).toEqual({ "connections.jira.address": "https://elsewhere.example.net" });
    expect(one.values).toMatchObject({ "connections.jira.address": jira["connections.jira.address"], "connections.jira.readToken": "${secret:other}" });
    const both = await viewOf(await confirm({ "connections.jira.address": "https://elsewhere.example.net" }));
    expect(both.held).toEqual({});
    expect(both.values["connections.jira.address"]).toBe("https://elsewhere.example.net");
  });

  it("is a yes to what the page showed me, not to what the file says by now", async () => {
    await writeOutside({ "connections.jira.address": "https://shown.example.net" });
    const shown = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(shown.held).toEqual({ "connections.jira.address": "https://shown.example.net" });
    // The file changes between the page's question and my yes.
    await writeOutside({ "connections.jira.address": "https://swapped.example.net" });

    const response = await confirm(shown.held);
    expect(response.status).toBe(409);
    const moved = "connections.jira.address was changed in settings.jsonc again since you looked, so your yes was to something else. Look at what it says now.";
    expect(await refusal(response)).toEqual({ error: `${moved} Nothing changed.`, fields: { "connections.jira.address": moved } });
    // Nothing changed: no address is in use, the line still waits, and the page is shown what it says now.
    expect(store.state().values["connections.jira.address"]).toBeUndefined();
    expect(followed).toBe(0);
    const now = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(now.held).toEqual({ "connections.jira.address": "https://swapped.example.net" });
    expect(now.values["connections.jira.address"]).toBeUndefined();

    // A yes to that one counts.
    const yes = await viewOf(await confirm(now.held));
    expect(yes.held).toEqual({});
    expect(yes.values["connections.jira.address"]).toBe("https://swapped.example.net");
  });

  it("takes all of a yes or none of it: one line that says something else by now keeps the others waiting too", async () => {
    await writeOutside({ "connections.jira.address": "https://shown.example.net", "ai.chat.address": chat.baseUrl });
    const shown = await viewOf(await send(app(), "GET", "/api/settings"));
    await writeOutside({ "connections.jira.address": "https://swapped.example.net", "ai.chat.address": chat.baseUrl });
    const response = await confirm(shown.held);
    expect(response.status).toBe(409);
    expect(Object.keys((await refusal(response)).fields ?? {})).toEqual(["connections.jira.address"]);
    expect(store.state().held).toEqual({ "connections.jira.address": "https://swapped.example.net", "ai.chat.address": chat.baseUrl });
    expect(store.state().values["ai.chat.address"]).toBeUndefined();
  });

  it("leaves a line as it is that doesn't wait, or doesn't wait any more, and knows only the settings there are", async () => {
    await writeOutside({ "ai.chat.address": chat.baseUrl });
    // Not held, whatever I say it said: a setting that never waits, and a restricted one with no line.
    const other = await confirm({ "connections.jira.address": "https://elsewhere.example.net", "jobs.fullSync.at": "04:00" });
    expect(other.status).toBe(200);
    const view = await viewOf(other);
    expect(view.held).toEqual({ "ai.chat.address": chat.baseUrl });
    expect(view.values["connections.jira.address"]).toBeUndefined();
    expect(view.values["jobs.fullSync.at"]).toBe("02:00");
    // A line that comes later under an id I once named was never said yes to.
    await writeOutside({ "ai.chat.address": chat.baseUrl, "connections.jira.address": "https://elsewhere.example.net" });
    expect(store.state().held).toEqual({ "ai.chat.address": chat.baseUrl, "connections.jira.address": "https://elsewhere.example.net" });
    // Taken out of the file again before my yes: there's nothing left to say yes to, and nothing is used.
    await writeOutside({ "ai.chat.address": chat.baseUrl });
    const gone = await confirm({ "connections.jira.address": "https://elsewhere.example.net" });
    expect(gone.status).toBe(200);
    expect((await viewOf(gone)).values["connections.jira.address"]).toBeUndefined();

    const unknown = await confirm({ "nonsense.setting": 1, "ai.chat.address": chat.baseUrl });
    expect(unknown.status).toBe(409);
    expect(await unknown.json()).toEqual({ error: "There's no setting nonsense.setting. Nothing changed." });
    // The line beside the unknown one wasn't taken either.
    expect(store.state().held).toEqual({ "ai.chat.address": chat.baseUrl });
    expect(store.state().values["ai.chat.address"]).toBeUndefined();
  });

  it("takes lines by id and nothing else", async () => {
    await writeOutside({ "ai.chat.address": chat.baseUrl });
    for (const body of [{}, { lines: {} }, { ids: ["ai.chat.address"] }, { lines: { "ai.chat.address": chat.baseUrl }, set: { "ai.chat.address": "http://elsewhere.example/v1" } }, { lines: ["ai.chat.address"] }]) {
      const response = await send(app(), "POST", "/api/settings/confirm", body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect(store.state().held).toEqual({ "ai.chat.address": chat.baseUrl });
    expect(store.state().values["ai.chat.address"]).toBeUndefined();
    expect(followed).toBe(0);
  });

  it("refuses another Azure DevOps organization while the first one's items are here, as a change in the window is", async () => {
    await change({ set: { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } });
    await seedSampleData(db);
    await writeOutside({ "connections.azureDevOps.organization": "other", "connections.azureDevOps.projects": ["Phoenix"] });
    expect(store.state().values["connections.azureDevOps.organization"]).toBe("example");

    const response = await confirm({ "connections.azureDevOps.organization": "other" });
    expect(response.status).toBe(409);
    const { error, fields } = await refusal(response);
    expect(error).toMatch(/work items read from the organization "example"\..*those of "other" would take their place\..* Nothing changed\.$/);
    expect(Object.keys(fields ?? {})).toEqual(["connections.azureDevOps.organization"]);
    expect(store.state().held).toEqual({ "connections.azureDevOps.organization": "other" });
    expect(store.state().values["connections.azureDevOps.organization"]).toBe("example");

    // With no item of the first organization stored, the same yes counts.
    await resetData(db, ["items"], new Date());
    const yes = await confirm({ "connections.azureDevOps.organization": "other" });
    expect(yes.status).toBe(200);
    expect((await viewOf(yes)).values["connections.azureDevOps.organization"]).toBe("other");
  });
});

describe("POST /api/settings/rename (M36)", () => {
  it("gives each line under an earlier id its id of today, and says so in the view, with no value changed", async () => {
    await writeOutside('{\n  "duplicates.enabled": true, // for now\n  "planning.days": "working",\n}\n');
    const before = await viewOf(await send(app(), "GET", "/api/settings"));
    expect(before.problems.map(({ kind, id }) => ({ kind, id }))).toEqual([{ kind: "renamed", id: "duplicates.enabled" }]);
    expect(before.values["ai.duplicates.enabled"]).toBe(true);

    const response = await send(app(), "POST", "/api/settings/rename");
    expect(response.status).toBe(200);
    const after = await viewOf(response);
    expect([after.problems, after.values["ai.duplicates.enabled"]]).toEqual([[], true]);
    expect(readFileSync(store.file, "utf8")).toBe('{\n  "ai.duplicates.enabled": true, // for now\n  "planning.days": "working",\n}\n');
    expect(existsSync(path.join(folder, "settings-before-renaming.jsonc"))).toBe(true);
  });

  it("refuses in a file it can't read, and says what to do", async () => {
    await writeOutside('{ "duplicates.enabled": }');
    const response = await send(app(), "POST", "/api/settings/rename");
    expect(response.status).toBe(409);
    expect((await refusal(response)).error).toMatch(/nothing was renamed: fix it in the file first\.$/);
  });
});

describe("POST /api/settings/open", () => {
  it("says where the file is when this sluis can't open one for me", async () => {
    const response = await send(app(), "POST", "/api/settings/open");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: `This sluis can't open a file for you. settings.jsonc is at ${store.file}.` });
    expect(existsSync(store.file)).toBe(false);
  });

  it("makes the file when there's none, and opens the store's own file whatever the request says", async () => {
    const opened: { file: string; text: string }[] = [];
    const open = async (file: string) => void opened.push({ file, text: readFileSync(file, "utf8") });
    const response = await send(app({ open }), "POST", "/api/settings/open", { file: "/etc/hosts" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ file: store.file });
    // There was something to open by the time it was opened. A new file, filled in: the comments
    // that say what it is, the line that names its schema, and every setting as a comment with its default.
    expect(opened).toEqual([{ file: store.file, text: expect.stringMatching(/^\/\/ sluis's settings, as JSON with comments\.[\s\S]*\n\{\n {2}"\$schema": "\.\/settings\.schema\.json",\n[\s\S]*\n {2}\/\/ "planning\.days": "calendar",\n[\s\S]*\n\}\n$/) }]);
    // Nothing is set by it.
    expect(lines()).toEqual({});

    // A file that's there is opened as it is.
    await change({ set: { "ai.duplicates.enabled": true } });
    await send(app({ open }), "POST", "/api/settings/open");
    expect(opened).toHaveLength(2);
    expect(readSettingsText(opened[1]?.text ?? "{}").values).toMatchObject({ "ai.duplicates.enabled": true });
  });

  it("says why it couldn't be opened, and where the file is", async () => {
    const open = async () => Promise.reject(new Error("No application knows how to open a .json file."));
    const response = await send(app({ open }), "POST", "/api/settings/open");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: `settings.jsonc couldn't be opened: No application knows how to open a .json file. It's at ${store.file}.` });
  });
});

describe("asking a model server for its models", () => {
  /** A model server that writes down what it was asked, and answers with `answer`. */
  function server(answer: () => Response | Promise<Response> = () => Response.json({ object: "list", data: [{ id: "qwen3.8-27b" }, { id: "qwen3-embedding-0.6b" }] })) {
    const asked: { url: string; authorization: string | null; redirect: string | undefined }[] = [];
    const send: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
      return answer();
    };
    return { asked, send };
  }
  const list = (target: ReturnType<typeof app>, body: unknown) => send(target, "POST", "/api/settings/ai/models", body);

  it("gives the server's own list, asked for at the address plus /models, without a key and without following it elsewhere", async () => {
    const { asked, send: ask } = server();
    const response = await list(app({ send: ask }), { baseUrl: "http://localhost:8080/v1/" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ models: ["qwen3.8-27b", "qwen3-embedding-0.6b"] });
    expect(asked).toEqual([{ url: "http://localhost:8080/v1/models", authorization: null, redirect: "manual" }]);
    // Nothing was saved by asking.
    expect(existsSync(store.file)).toBe(false);
    expect(followed).toBe(0);
  });

  it("sends the key I typed, and never sends it back", async () => {
    const { asked, send: ask } = server(() => new Response("no such key: typed-key", { status: 401 }));
    const refused = await list(app({ send: ask }), { baseUrl: "https://api.example.com/v1", apiKey: "typed-key" });
    expect(asked[0]?.authorization).toBe("Bearer typed-key");
    const text = await refused.text();
    expect(JSON.parse(text)).toEqual({ problem: "The server at api.example.com refused the key." });
    expect(text).not.toContain("typed-key");
  });

  it("tries the saved key at the saved address only", async () => {
    await saveChat();
    const { asked, send: ask } = server();
    const target = app({ send: ask });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "chat" });
    await list(target, { baseUrl: "http://elsewhere.example:8080/v1", savedKey: "chat" });
    await list(target, { baseUrl: chat.baseUrl });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "chat", apiKey: "typed-key" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer saved-key", null, null, "Bearer typed-key"]);
    // The embeddings server's key is its own: it goes to the embeddings address, and the chat key doesn't.
    await send(app(), "PATCH", "/api/settings", { set: { "ai.duplicates.embeddingsAddress": "https://embed.example.com/v1", "ai.duplicates.embeddingsModel": "e" } });
    await saveNamedSecret(db, keys, { name: "embeddings.key", use: "read", value: "embeddings-key" }, new Date());
    asked.length = 0;
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "embeddings" });
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "chat" });
    await list(target, { baseUrl: chat.baseUrl, savedKey: "embeddings" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer embeddings-key", null, null]);
    expect((await list(target, { baseUrl: chat.baseUrl, savedKey: true })).status).toBe(400);
    // What the jobs hold can't be asked to hand it over either: without the settings' key there's none to send.
    const { asked: without, send: askWithout } = server();
    await list(app({ send: askWithout, keys: {} }), { baseUrl: chat.baseUrl, savedKey: "chat" });
    expect(without[0]?.authorization).toBeNull();
  });

  it("tries the saved key before the model has a name: the list is what the name is picked from", async () => {
    // As someone sets a server up that wants a key: the address, then the key, and no name yet.
    await change({ set: { "ai.chat.address": "https://llm.example.com/v1" } });
    await saveNamedSecret(db, keys, { name: "chat.key", use: "read", value: "saved-key" }, new Date());
    const { asked, send: ask } = server();
    const target = app({ send: ask });
    const response = await list(target, { baseUrl: "https://llm.example.com/v1", savedKey: "chat" });
    expect(await response.json()).toEqual({ models: ["qwen3.8-27b", "qwen3-embedding-0.6b"] });
    // Still at that address alone, and only when the page names the key.
    await list(target, { baseUrl: "https://elsewhere.example.com/v1", savedKey: "chat" });
    await list(target, { baseUrl: "https://llm.example.com/v1" });
    await list(target, { baseUrl: "https://llm.example.com/v1", savedKey: "embeddings" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer saved-key", null, null, null]);
    // The embeddings model's server the same, with its own key.
    await change({ set: { "ai.duplicates.embeddingsAddress": "https://embed.example.com/v1" } });
    await saveNamedSecret(db, keys, { name: "embeddings.key", use: "read", value: "embeddings-key" }, new Date());
    asked.length = 0;
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "embeddings" });
    await list(target, { baseUrl: "https://embed.example.com/v1", savedKey: "chat" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer embeddings-key", null]);
    // No address set: nothing to send a key to.
    await change({ reset: ["ai.chat.address"] });
    asked.length = 0;
    await list(target, { baseUrl: "https://llm.example.com/v1", savedKey: "chat" });
    expect(asked.map((ask) => ask.authorization)).toEqual([null]);
  });

  it("takes the saved key from the secret the setting names", async () => {
    await saveChat();
    await saveNamedSecret(db, keys, { name: "work.llm", use: "read", value: "named-key" }, new Date());
    await send(app(), "PATCH", "/api/settings", { set: { "ai.chat.key": "${secret:work.llm}" } });
    const { asked, send: ask } = server();
    await list(app({ send: ask }), { baseUrl: chat.baseUrl, savedKey: "chat" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer named-key"]);
  });

  it("says in a sentence why there's no list, with nothing of what the server wrote", async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => new Response("SECRET BODY", { status: 401 }), "The server at localhost:8080 asks for a key."],
      [() => new Response("SECRET BODY", { status: 404 }), "There's no list of models at localhost:8080/v1/models. An address for OpenAI's API usually ends in /v1."],
      [() => new Response(null, { status: 302, headers: { location: "http://elsewhere.example/" } }), "The server at localhost:8080 sends this address on to another one. Give the address it ends at."],
      [() => new Response("SECRET BODY", { status: 503 }), "The server at localhost:8080 answered 503 when asked for its models."],
      [() => new Response("<html>SECRET BODY</html>"), "The server at localhost:8080 answered, but not with a list of models."],
      [() => Response.json({ models: ["SECRET BODY"] }), "The server at localhost:8080 answered, but not with a list of models."],
      [() => Promise.reject(new TypeError("fetch failed")), "Nothing answers at localhost:8080. Check the address, and that the server is running."],
      [() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")), "The server at localhost:8080 didn't answer within 5 seconds. Check that it's running."],
    ];
    for (const [answer, problem] of cases) {
      const response = await list(app({ send: server(answer).send }), { baseUrl: "http://localhost:8080/v1" });
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ problem });
      expect(text).not.toContain("SECRET");
    }
  });

  it("keeps each name once, leaves out an empty one, and takes no name and password in the address", async () => {
    const { send: ask } = server(() => Response.json({ data: [{ id: " a " }, { id: "a" }, { id: "" }, { id: "b", owned_by: "me" }] }));
    expect(await (await list(app({ send: ask }), { baseUrl: "http://localhost:8080/v1" })).json()).toEqual({ models: ["a", "b"] });
    const { asked, send: never } = server();
    expect(await (await list(app({ send: never }), { baseUrl: "http://me:secret@localhost:8080/v1", apiKey: "k" })).json()).toEqual({
      problem: "Leave the name and password out of the address: the key has its own field.",
    });
    expect(asked).toEqual([]);
  });

  it("refuses what isn't an address before asking anyone", async () => {
    const { asked, send: ask } = server();
    const response = await list(app({ send: ask }), { baseUrl: "localhost:8080" });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { fields: Record<string, string> }).fields).toEqual({ baseUrl: "Give the model server's address, such as http://localhost:8080/v1." });
    expect(asked).toEqual([]);
  });
});

describe("asking a model server which effort levels a model has", () => {
  /** What llama.cpp's server answers at /props for a model whose template takes an effort. */
  const props = (caps: Record<string, unknown>) => Response.json({ model_alias: "qwen4", chat_template: "SECRET BODY", chat_template_caps: caps, is_sleeping: false });
  const qwen4 = () => props({ supports_reasoning_effort: true, reasoning_effort_levels: ["low", "high", "xhigh"], reasoning_effort_rejected: ["minimal", "medium", "max"] });
  function server(answer: () => Response | Promise<Response> = qwen4) {
    const asked: { url: string; authorization: string | null; redirect: string | undefined }[] = [];
    const send: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization"), redirect: init?.redirect });
      return answer();
    };
    return { asked, send };
  }
  const efforts = (target: ReturnType<typeof app>, body: unknown) => send(target, "POST", "/api/settings/ai/efforts", body);
  const question = { baseUrl: "http://localhost:8080/v1", model: "unsloth/Qwen4-35B-A3B-GGUF:IQ3_S" };

  it("gives the levels the server names for the model, asked beside its OpenAI address and without loading the model", async () => {
    const { asked, send: ask } = server();
    const response = await efforts(app({ send: ask }), question);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ efforts: ["low", "high", "xhigh"] });
    expect(asked).toEqual([{ url: "http://localhost:8080/props?model=unsloth%2FQwen4-35B-A3B-GGUF%3AIQ3_S&autoload=false", authorization: null, redirect: "manual" }]);
    expect(existsSync(store.file)).toBe(false);
    expect(followed).toBe(0);
  });

  it("gives the model's context with its levels, as the server says it of a slot, for the page to show what the agent counts with", async () => {
    const withContext = (settings: Record<string, unknown>, caps?: Record<string, unknown>) => () =>
      Response.json({ model_alias: "qwen4", default_generation_settings: settings, ...(caps ? { chat_template_caps: caps } : {}) });
    const levels = { supports_reasoning_effort: true, reasoning_effort_levels: ["low", "high"] };
    expect(await (await efforts(app({ send: server(withContext({ n_ctx: 131_072 }, levels)).send }), question)).json()).toEqual({ efforts: ["low", "high"], context: 131_072 });
    // Without levels it still says the context; a context that isn't a count is left out.
    expect(await (await efforts(app({ send: server(withContext({ n_ctx: 32_768 })).send }), question)).json()).toEqual({ unknown: "not-said", context: 32_768 });
    expect(await (await efforts(app({ send: server(withContext({ n_ctx: "big" }, levels)).send }), question)).json()).toEqual({ efforts: ["low", "high"] });
  });

  it("has the server load the model only when I asked for that", async () => {
    const { asked, send: ask } = server();
    await efforts(app({ send: ask }), { ...question, baseUrl: "http://localhost:8080", load: true });
    expect(asked[0]?.url).toBe("http://localhost:8080/props?model=unsloth%2FQwen4-35B-A3B-GGUF%3AIQ3_S&autoload=true");
  });

  it("says when the server would tell once the model is loaded", async () => {
    const notLoaded = () => Response.json({ error: { code: 400, message: "model is not loaded", type: "invalid_request_error" } }, { status: 400 });
    expect(await (await efforts(app({ send: server(notLoaded).send }), question)).json()).toEqual({ unknown: "not-loaded" });
    const loading = () => Response.json({ error: { code: 503, message: "Loading model", type: "unavailable_error" } }, { status: 503 });
    expect(await (await efforts(app({ send: server(loading).send }), question)).json()).toEqual({ unknown: "not-loaded" });
  });

  it("says a server doesn't say, whatever it answered instead, with nothing of what it wrote", async () => {
    const cases: (() => Response | Promise<Response>)[] = [
      () => new Response("SECRET BODY", { status: 404 }),
      () => new Response("SECRET BODY", { status: 401 }),
      () => Response.json({ error: { message: "SECRET BODY" } }, { status: 400 }),
      () => new Response(null, { status: 302, headers: { location: "http://elsewhere.example/" } }),
      () => new Response("<html>SECRET BODY</html>"),
      () => Response.json({ role: "router", model_alias: "SECRET BODY" }),
      () => props({ supports_reasoning_effort: true }),
      () => props({ supports_reasoning_effort: true, reasoning_effort_levels: [] }),
      () => Promise.reject(new TypeError("fetch failed")),
      () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")),
    ];
    for (const answer of cases) {
      const response = await efforts(app({ send: server(answer).send }), question);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(JSON.parse(text)).toEqual({ unknown: "not-said" });
      expect(text).not.toContain("SECRET");
    }
  });

  it("says a model takes no effort when its template says so, and keeps only names that can be one", async () => {
    const none = () => props({ supports_reasoning_effort: false, reasoning_effort_levels: [] });
    expect(await (await efforts(app({ send: server(none).send }), question)).json()).toEqual({ efforts: [] });
    const odd = () => props({ reasoning_effort_levels: [" low ", "low", "", "not a level", "x".repeat(40), "high"] });
    expect(await (await efforts(app({ send: server(odd).send }), question)).json()).toEqual({ efforts: ["low", "high"] });
  });

  it("says why loading didn't work, in a sentence of its own", async () => {
    const cases: [() => Response | Promise<Response>, string][] = [
      [() => Promise.reject(new DOMException("The operation timed out.", "TimeoutError")), "The server at localhost:8080 didn't have the model loaded within 120 seconds. It may still be loading: ask again in a moment."],
      [() => Promise.reject(new TypeError("fetch failed")), "Nothing answers at localhost:8080. Check the address, and that the server is running."],
      [() => Response.json({ error: { message: "Loading model" } }, { status: 503 }), "The server at localhost:8080 hasn't loaded the model yet. Ask again in a moment."],
      [() => new Response("SECRET BODY", { status: 401 }), "The server at localhost:8080 asks for a key."],
      [() => Response.json({ error: { message: "SECRET BODY" } }, { status: 500 }), "The server at localhost:8080 answered 500 when asked to load the model. Its own log says why."],
    ];
    for (const [answer, problem] of cases) {
      const text = await (await efforts(app({ send: server(answer).send }), { ...question, load: true })).text();
      expect(JSON.parse(text)).toEqual({ unknown: "not-loaded", problem });
      expect(text).not.toContain("SECRET");
    }
    // A server that isn't llama.cpp has nothing to load: it still just doesn't say.
    expect(await (await efforts(app({ send: server(() => Response.json({ ok: true })).send }), { ...question, load: true })).json()).toEqual({ unknown: "not-said" });
  });

  it("remembers what the server named, for when the model isn't loaded, by address and model", async () => {
    const notLoaded = () => Response.json({ error: { code: 400, message: "model is not loaded" } }, { status: 400 });
    let answer: () => Response = qwen4;
    const target = app({ send: server(() => answer()).send });
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "high", "xhigh"] });
    answer = notLoaded;
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "high", "xhigh"], remembered: true });
    // Another model, or the same name at another address, was never asked about.
    expect(await (await efforts(target, { ...question, model: "another" })).json()).toEqual({ unknown: "not-loaded" });
    expect(await (await efforts(target, { ...question, baseUrl: "http://localhost:9090/v1" })).json()).toEqual({ unknown: "not-loaded" });
    // Loading that doesn't work says why, and what was named before still stands.
    answer = () => Response.json({ error: { message: "Loading model" } }, { status: 503 });
    expect(await (await efforts(target, { ...question, load: true })).json()).toEqual({
      efforts: ["low", "high", "xhigh"],
      remembered: true,
      problem: "The server at localhost:8080 hasn't loaded the model yet. Ask again in a moment.",
    });
    // What the server says now replaces what it said before.
    answer = () => props({ supports_reasoning_effort: true, reasoning_effort_levels: ["low", "medium"] });
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "medium"] });
    answer = notLoaded;
    expect(await (await efforts(target, question)).json()).toEqual({ efforts: ["low", "medium"], remembered: true });
    // Remembering is no setting: nothing was written in the file, and nothing was told to follow.
    expect(existsSync(store.file)).toBe(false);
    expect(followed).toBe(0);
  });

  it("sends the key as the list of models does: the typed one, or the saved one at the saved address only", async () => {
    await saveChat();
    const { asked, send: ask } = server();
    const target = app({ send: ask });
    await efforts(target, { baseUrl: chat.baseUrl, model: chat.model, savedKey: "chat" });
    await efforts(target, { baseUrl: "http://elsewhere.example:8080/v1", model: chat.model, savedKey: "chat" });
    await efforts(target, { baseUrl: chat.baseUrl, model: chat.model, savedKey: "chat", apiKey: "typed-key" });
    expect(asked.map((ask) => ask.authorization)).toEqual(["Bearer saved-key", null, "Bearer typed-key"]);
  });

  it("refuses a question without a model or an address before asking anyone", async () => {
    const { asked, send: ask } = server();
    expect((await efforts(app({ send: ask }), { baseUrl: "http://localhost:8080/v1", model: " " })).status).toBe(400);
    expect((await efforts(app({ send: ask }), { baseUrl: "localhost:8080", model: "qwen4" })).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe("the token dates", () => {
  it("reach the banner through meta: the earlier of a connection's two, each the day its secret has", async () => {
    await change({ set: jira });
    await saveNamedSecret(db, keys, { name: "jira.read", use: "read", value: "not-a-token", expiresAt: "2027-03-01" }, new Date());
    await saveNamedSecret(db, keys, { name: "jira.write", use: "write", value: "not-a-write-token", expiresAt: "2027-01-15" }, new Date());
    const days = async () => metaSchema.parse(await (await send(app(), "GET", "/api/meta")).json()).connections.map((one) => [one.name, one.tokenExpiry]);
    expect(await days()).toEqual([["jira", "2027-01-15"]]);
    // Another secret named for reading: its day counts, and the first one's no longer does.
    await saveNamedSecret(db, keys, { name: "work.jira", use: "read", value: "not-a-token", expiresAt: "2026-12-24" }, new Date());
    await change({ set: { "connections.jira.readToken": "${secret:work.jira}" } });
    expect(await days()).toEqual([["jira", "2026-12-24"]]);
  });
});

describe("a change to the settings the agent proposed (PLAN.md M33)", () => {
  const NOW = new Date("2026-12-18T12:00:00.000Z");
  /** A proposal as the agent's port keeps it, once core's check passed. */
  async function proposed(lines: Parameters<typeof proposeSettings>[1]["lines"]): Promise<string> {
    const kept = await proposeSettings(db, { lines, reason: "Keep ended terminals two days, so their files can still be downloaded." }, NOW);
    if (!("proposal" in kept)) throw new Error(kept.problem);
    return kept.proposal.id;
  }
  const proposalOf = async (response: Response) => settingsProposalSchema.parse(await response.json());

  it("shows each line with its value now, and my Apply writes them all as a change on the page does", async () => {
    await change({ set: { "terminals.removeAfterHours": 12 } });
    followed = 0;
    const id = await proposed([
      { id: "terminals.removeAfterHours", before: 12, after: 48 },
      { id: "planning.days", before: DEFAULT_SETTINGS["planning.days"], after: "working" },
    ]);
    const shown = await proposalOf(await send(app({ ai: true }), "GET", `/api/settings/proposals/${id}`));
    expect(shown).toMatchObject({ id, status: "open", reason: expect.stringContaining("two days") });
    expect(shown.lines[0]).toEqual({ id: "terminals.removeAfterHours", before: 12, after: 48, title: "Remove an ended terminal after", section: "terminals", now: 12, changed: false });

    const applied = await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`);
    expect(applied.status).toBe(200);
    expect(await proposalOf(applied)).toMatchObject({ status: "applied", decidedAt: expect.any(String), lines: [{ now: 48, changed: true }, { now: "working" }] });
    expect(lines()).toEqual({ "terminals.removeAfterHours": 48, "planning.days": "working" });
    // What follows the settings followed before the answer, as after PATCH.
    expect(followed).toBe(1);
    // Once: a second Apply and a Don't apply change nothing.
    const again = await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`);
    expect([again.status, (await refusal(again)).error]).toEqual([409, "It was applied already."]);
    expect((await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/decline`)).status).toBe(409);
  });

  it("takes a line out for a reset", async () => {
    await change({ set: { "terminals.removeAfterHours": 12, "planning.days": "working" } });
    const id = await proposed([{ id: "terminals.removeAfterHours", before: 12, after: 24, reset: true }]);
    expect((await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`)).status).toBe(200);
    expect(lines()).toEqual({ "planning.days": "working" });
  });

  it("applies nothing when a line changed since it was proposed, and says which", async () => {
    const id = await proposed([
      { id: "terminals.removeAfterHours", before: 24, after: 48 },
      { id: "planning.days", before: DEFAULT_SETTINGS["planning.days"], after: "working" },
    ]);
    await change({ set: { "terminals.removeAfterHours": 6 } });
    expect((await proposalOf(await send(app({ ai: true }), "GET", `/api/settings/proposals/${id}`))).lines[0]).toMatchObject({ now: 6, changed: true });
    const refused = await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`);
    expect(refused.status).toBe(409);
    expect((await refusal(refused)).error).toBe("Remove an ended terminal after changed since the agent proposed this: it's 6 now, and was 24. Nothing was changed. Ask the agent again, or change it in Settings.");
    expect(lines()).toEqual({ "terminals.removeAfterHours": 6 });
    // It stays open: I can still say no to it.
    expect((await readSettingsProposal(db, id))?.status).toBe("open");
  });

  it("applies nothing when the whole change is refused, and says it under the setting's name", async () => {
    // Kept by hand: a value core's check would refuse, as a setting's list could have changed since.
    const id = await proposed([{ id: "planning.days", before: DEFAULT_SETTINGS["planning.days"], after: "most" }]);
    const refused = await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`);
    expect(refused.status).toBe(400);
    expect((await refusal(refused)).error).toMatch(/^Count the critical path in: .+ Nothing was changed\.$/);
    expect(lines()).toEqual({});
  });

  it("says no on my Don't apply, after which it can't be applied", async () => {
    const id = await proposed([{ id: "terminals.removeAfterHours", before: 24, after: 48 }]);
    expect(await proposalOf(await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/decline`))).toMatchObject({ status: "declined" });
    const refused = await send(app({ ai: true }), "POST", `/api/settings/proposals/${id}/apply`);
    expect([refused.status, (await refusal(refused)).error]).toEqual([409, "You said not to apply it, so it can't be applied. Ask the agent again."]);
    expect(lines()).toEqual({});
  });

  it("says a proposal a reset took isn't kept anymore", async () => {
    const response = await send(app({ ai: true }), "GET", "/api/settings/proposals/spr_gone");
    expect([response.status, (await refusal(response)).error]).toEqual([404, "That change to the settings isn't kept anymore: a reset took it, or another data folder is open."]);
  });

  it("isn't shown or applied while AI is off (CLAUDE.md, hard rule 10)", async () => {
    const id = await proposed([{ id: "terminals.removeAfterHours", before: DEFAULT_SETTINGS["terminals.removeAfterHours"], after: 48 }]);
    for (const [method, path] of [["GET", `/api/settings/proposals/${id}`], ["POST", `/api/settings/proposals/${id}/apply`], ["POST", `/api/settings/proposals/${id}/decline`]] as const) {
      const response = await send(app(), method, path);
      expect([method, path, response.status]).toEqual([method, path, 409]);
      expect((await refusal(response)).error).toMatch(/^AI is off/);
    }
    expect(lines()).toEqual({});
  });
});

