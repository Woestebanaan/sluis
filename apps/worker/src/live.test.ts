/**
 * What the worker builds from the settings (live.ts; PLAN.md milestones 24 and 28): the readers
 * for the connected tools, built again after a setting, a secret or what was found in a tool
 * changed; the look in a tool for its fields before its first read; and the models' clients.
 * The settings are a test's own, in memory (packages/db's testSettings), the tools are recorded
 * answers, and the tokens are words that open nothing.
 */
import { randomBytes } from "node:crypto";
import type { FetchLike } from "@planner/connectors";
import { createReplayFetch, loadFixtureFile } from "@planner/connectors/fixtures";
import { foundIn, mappingOf, ownConnection, type MappingFound, type SettingId } from "@planner/core";
import { boards, placements, readFound, readMappingFound, removeNamedSecret, saveNamedSecret, workItems, type Connection, type SettingsKeys } from "@planner/db";
import { createTestDb, testSettings } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectMe, rebuildPlacements, syncFull, syncPoll } from "./jobs";
import { liveModels, liveReaders, lookForMapping, type WorkerSettings } from "./live";

/** What was found in the connection under each tool's own name. */
const jiraFound = (found: MappingFound) => foundIn(found, "jira", "jira");
const adoFound = (found: MappingFound) => foundIn(found, "azureDevOps", "azure-devops");

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});

afterEach(async () => {
  await connection.close();
});

type Lines = Partial<Record<SettingId, unknown>>;

const NOW = new Date(Date.UTC(2030, 0, 1));
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
/** The worker's: it holds no key for the write tokens. */
const workerKeys: SettingsKeys = { settings: keys.settings! };
const env = {};
/** Each tool's part of the mapping as I'd choose it in the settings, so nothing has to be looked for. */
const mapped = {
  "mapping.jira.storyPointsField": "customfield_10016",
  "mapping.jira.sprintField": "customfield_10020",
  "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"],
} satisfies Lines;
/** No tool answers: a look that reaches for the network fails the test that didn't expect one. */
const noNetwork: FetchLike = async (url) => {
  throw new Error(`This test wasn't to call ${url}.`);
};

const jira = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] } satisfies Lines;
const ado = { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } satisfies Lines;
/** The settings as the worker is handed them, on this test's database for what's found in the tools. */
const settingsOf = (lines: Lines = {}) => testSettings(lines, db());
/** A token saved as Settings › Secrets saves one: for reading unless said otherwise, under the name a setting names. */
const saveToken = (name: string, value = "not-a-token", use: "read" | "write" = "read") => saveNamedSecret(db(), keys, { name, use, value }, NOW);

describe("a GitHub Project, from the settings to the database (PLAN.md M34)", () => {
  const github = loadFixtureFile("github.json");
  /** The recorded Project at api.github.com, counting what's asked and refusing anything that isn't a read. */
  const recordedGithub = () => {
    const replay = createReplayFetch(github.exchanges, "https://api.github.com");
    const sent: string[] = [];
    const fetch: FetchLike = (url, init) => {
      sent.push(`${init.method ?? "GET"} ${url}`);
      return replay(url, init);
    };
    return { sent, fetch };
  };

  it("is read once it's named and its read token is saved, by its address too, with no look needed first", async () => {
    const site = recordedGithub();
    const settings = settingsOf({ "connections.github.projects": ["https://github.com/orgs/acme/projects/1"] });
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: site.fetch, now: () => NOW });
    expect(await readers()).toMatchObject({ readers: [], mode: "live", problems: ["GitHub has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as github.read."] });

    await saveToken("github.read");
    const { readers: live, problems } = await readers();
    expect(live.map((reader) => [reader.system, reader.projects])).toEqual([["github", ["acme/1"]]]);
    expect(problems).toEqual([]);
    // Its part of the mapping has an answer for everything, so nothing was asked of GitHub to build its reader.
    expect(site.sent).toEqual([]);
    expect(await readMappingFound(db())).toEqual({});

    // The first read is the sync of changes a new connection starts, then the full one with the board.
    const first = await syncPoll({ db: db(), readers: live, now: () => NOW });
    expect(first.projects).toMatchObject([{ source: "github", project: "acme/1", read: 8, changed: 8 }]);
    expect(first.projects[0]?.error).toBeUndefined();
    await syncFull({ db: db(), readers: live, now: () => NOW });
    expect(await rebuildPlacements({ db: db(), readers: live })).toEqual({ boards: 1, placements: 6 });

    const items = await db().select().from(workItems);
    expect(items).toHaveLength(8);
    for (const item of items) expect(item).toMatchObject({ source: "github", project: "acme/1", id: expect.stringMatching(/^gh:acme\/(shop|web)#\d+$/), url: expect.stringMatching(/^https:\/\/github\.com\/acme\//) });
    // An issue type makes a bug by its name, with nothing set. The label bug doesn't.
    const kinds = Object.fromEntries(items.map((item) => [item.id, item.kind]));
    expect(items.find((item) => item.id === "gh:acme/shop#1")?.labels).toContain("bug");
    expect(kinds["gh:acme/shop#1"]).toBe("task");
    expect(items.filter((item) => item.kind === "bug").map((item) => item.type)).toEqual(["Bug"]);
    expect((await db().select().from(boards)).map((board) => [board.id, board.source, board.config.tool])).toEqual([["gh:acme/1", "github", "github"]]);
    expect(new Set((await db().select().from(placements)).map((row) => row.boardId))).toEqual(new Set(["gh:acme/1"]));

    // Whose the token is counts as me, found from GitHub and kept as the layer under the file.
    expect(await detectMe({ db: db(), readers: live })).toBe(true);
    expect((await readFound(db())).me.github).toBe("alex@example.com");
    // All of it read, and nothing else: the worker holds no way to change a tool.
    for (const request of site.sent) expect(request).toMatch(/^GET https:\/\/api\.github\.com\//);
  });

  it("is looked in by the full sync's look, which keeps what it offers for the settings page", async () => {
    const site = recordedGithub();
    await saveToken("github.read");
    const counted = { refounds: 0, settings: settingsOf({ "connections.github.projects": ["acme/1"] }) };
    const settings: WorkerSettings = { ...counted.settings, refound: async () => void (counted.refounds += 1) };
    expect(await lookForMapping(db(), workerKeys, settings, env, { fetch: site.fetch, now: () => NOW })).toBe(true);
    expect(await readMappingFound(db())).toEqual({ github: { tool: "github", at: NOW.toISOString(), problems: [], statuses: ["Todo", "In Progress", "Done"], types: ["Task", "Bug", "Feature"] } });
    expect(counted.refounds).toBe(1);
  });

  it("isn't read once its Projects are taken out of the settings", async () => {
    await saveToken("github.read");
    const settings = settingsOf({ "connections.github.projects": ["acme/1"] });
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: noNetwork });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["github"]);
    settings.set({ "connections.github.projects": undefined });
    expect(await readers()).toMatchObject({ readers: [], problems: [expect.stringMatching(/Nothing is connected yet/)] });
  });
});

describe("the worker's readers", () => {
  it("are none until I connect a tool, and the worker says where to do that", async () => {
    const readers = liveReaders(db(), workerKeys, settingsOf(), env);
    expect(await readers()).toMatchObject({ readers: [], mode: "live", problems: [expect.stringMatching(/Nothing is connected yet.*Settings, under Connections/)] });
  });

  it("follow the settings, without a restart: a new connection, other projects, a removed one", async () => {
    const settings = settingsOf(mapped);
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: noNetwork });
    await readers();

    await saveToken("azure-devops.read");
    settings.set(ado);
    expect((await readers()).readers.map((reader) => [reader.system, reader.projects])).toEqual([["azure-devops", ["Phoenix"]]]);

    settings.set({ ...jira, "connections.azureDevOps.projects": ["Phoenix", "Atlas"] });
    await saveToken("jira.read");
    expect((await readers()).readers.map((reader) => [reader.system, reader.projects])).toEqual([
      ["jira", ["SHOP"]],
      ["azure-devops", ["Phoenix", "Atlas"]],
    ]);

    // The organization's line taken out of the file: Azure DevOps isn't connected any more.
    settings.set({ "connections.azureDevOps.organization": undefined });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["jira"]);
  });

  it("are the same ones from job to job while nothing changes, and new ones after a setting, a secret or what was found changed", async () => {
    const settings = settingsOf({ ...mapped, ...ado });
    await saveToken("azure-devops.read");
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: noNetwork });
    const first = (await readers()).readers[0];
    expect(first).toBeDefined();
    expect((await readers()).readers[0]).toBe(first);

    settings.set({ "connections.azureDevOps.projects": ["Phoenix", "Atlas"] });
    const afterSetting = (await readers()).readers[0];
    expect(afterSetting).not.toBe(first);
    expect(afterSetting?.projects).toEqual(["Phoenix", "Atlas"]);
    expect((await readers()).readers[0]).toBe(afterSetting);

    // A token saved again: the settings' own lines are as they were, and the reader is new all the same.
    await saveToken("azure-devops.read", "not-a-token-either");
    const afterSecret = (await readers()).readers[0];
    expect(afterSecret).not.toBe(afterSetting);
    expect((await readers()).readers[0]).toBe(afterSecret);

    // What was found in a tool is the layer under the file: told of it, the next job builds on it.
    await settings.refound();
    const afterFound = (await readers()).readers[0];
    expect(afterFound).not.toBe(afterSecret);
    expect((await readers()).readers[0]).toBe(afterFound);
  });

  it("leave out a tool that has no read token, and say which secret to save it as", async () => {
    await saveToken("azure-devops.read");
    // Jira has no part of the mapping either: a tool that isn't read doesn't need one, and isn't looked in.
    const settings = settingsOf({ ...jira, ...ado, "mapping.azureDevOps.storyPointsField": mapped["mapping.azureDevOps.storyPointsField"] });
    const { readers, problems } = await liveReaders(db(), workerKeys, settings, env, { fetch: noNetwork })();
    expect(readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect(problems).toEqual(["Jira has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as jira.read."]);
  });

  it("read with the token of the secret the setting names, and with no other", async () => {
    // Azure DevOps has no fields yet, so the tool is asked for them: with the token that counts.
    const sent: string[] = [];
    const refused: FetchLike = async (_url, init) => {
      const authorization = new Headers(init.headers).get("authorization") ?? "";
      sent.push(Buffer.from(authorization.replace(/^Basic /, ""), "base64").toString("utf8"));
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    };
    const settings = settingsOf({ ...ado, "connections.azureDevOps.readToken": "${secret:work.ado}" });
    await saveToken("azure-devops.read", "under-the-first-name");
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: refused, now: () => NOW });
    // Nothing is saved under the name the setting gives: no token, no reader, nothing asked.
    expect(await readers()).toMatchObject({ readers: [], problems: ["Azure DevOps has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as work.ado."] });
    expect(sent).toEqual([]);

    await saveToken("work.ado", "under-my-own-name");
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
    expect(new Set(sent)).toEqual(new Set([":under-my-own-name"]));
  });

  it("can't read with a secret saved for changing: the jobs hold no key for it, and it says to save it for reading", async () => {
    const settings = settingsOf({ ...mapped, ...ado });
    await saveToken("azure-devops.read", "not-a-write-token", "write");
    const { readers, problems } = await liveReaders(db(), workerKeys, settings, env, { fetch: noNetwork })();
    expect(readers).toEqual([]);
    expect(problems).toEqual(["Azure DevOps's read token is the secret azure-devops.read, which is saved for changing, and it's needed for reading. Save it again in Settings, under Secrets, for reading."]);
  });

  it("take nothing from the environment: a token there connects nothing", async () => {
    const fromEnv = { ...env, ADO_ORG: "example", ADO_PROJECTS: "Phoenix", ADO_READ_PAT: "env-token", JIRA_PROJECTS: "SHOP", JIRA_READ_TOKEN: "env-token" };
    expect((await liveReaders(db(), workerKeys, settingsOf(), fromEnv)()).readers).toEqual([]);
  });

  it("run on the sample data when CONNECTORS_MODE says so, whatever is connected", async () => {
    const { readers, mode, problems } = await liveReaders(db(), workerKeys, settingsOf(), { CONNECTORS_MODE: "fixtures" })();
    expect(mode).toBe("fixtures");
    expect(readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);
    expect(problems).toEqual([]);
  });

  it("take no mapping from a file: one the environment names connects nothing and stands in for nothing", async () => {
    await saveToken("azure-devops.read");
    const refused: FetchLike = async () => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    await expect(liveReaders(db(), workerKeys, settingsOf(ado), {}, { fetch: refused })()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
  });
});

describe("a tool connected a moment ago", () => {
  const jiraFixture = loadFixtureFile("jira.json");
  const adoFixture = loadFixtureFile("azure-devops.json");
  const replayJira = createReplayFetch(jiraFixture.exchanges, jira["connections.jira.address"]);
  const replayAdo = createReplayFetch(adoFixture.exchanges, `https://dev.azure.com/${ado["connections.azureDevOps.organization"]}`);
  /** The recorded sites, each at its own address, counting what's asked of them. */
  const recorded = () => {
    const sites = { calls: 0, fetch: (async (url, init) => {
      sites.calls += 1;
      return url.startsWith(jira["connections.jira.address"]) ? replayJira(url, init) : replayAdo(url, init);
    }) as FetchLike };
    return sites;
  };
  const both = { ...jira, "connections.jira.projects": jiraFixture.config?.projects ?? [], ...ado, "connections.azureDevOps.projects": adoFixture.config?.projects ?? [] } satisfies Lines;
  /** Both tools connected, each with a read token, and nothing chosen for the mapping. */
  const connectBoth = async () => {
    await saveToken("jira.read");
    await saveToken("azure-devops.read");
    return settingsOf(both);
  };
  /** The same settings, counting how often the jobs said they found something. */
  const counting = (settings: WorkerSettings) => {
    const counted = {
      refounds: 0,
      settings: {
        values: settings.values,
        revision: settings.revision,
        refound: async () => {
          counted.refounds += 1;
          await settings.refound();
        },
      } satisfies WorkerSettings,
    };
    return counted;
  };

  it("is looked in before its first readers are built, so its first read needs nothing from me", async () => {
    const settings = await connectBoth();
    const sites = recorded();
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: sites.fetch, now: () => NOW });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);

    // What was found counts as the settings in use: the layer under the file, where I chose nothing.
    const [inJira, inAdo] = [mappingOf(settings.values(), ownConnection("jira")), mappingOf(settings.values(), ownConnection("azure-devops"))];
    expect(inJira.jira).toMatchObject({ storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", startDateField: "customfield_10015", kinds: { Bug: "bug" } });
    expect(inAdo.azureDevOps).toMatchObject({ storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints"], kinds: { Bug: "bug" }, boards: [] });
    // No board is picked for me, and the page gets the ones there are to pick from.
    expect(inJira.jiraBoards).toEqual([]);
    const found = await readMappingFound(db());
    expect(jiraFound(found)?.at).toBe(NOW.toISOString());
    expect(jiraFound(found)?.boards.map((board) => board.id)).toContain(43);
    expect(adoFound(found)?.boards).toContainEqual({ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" });

    // The next job builds on what was found and asks the tools nothing more for it.
    const asked = sites.calls;
    const built = (await readers()).readers[0];
    expect((await readers()).readers[0]).toBe(built);
    expect(sites.calls).toBe(asked);
  });

  it("gets the first field of each kind the tool offers, until I choose another: mine counts, and the tool isn't asked again for it", async () => {
    const settings = await connectBoth();
    const sites = recorded();
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: sites.fetch, now: () => NOW });
    await readers();
    const found = jiraFound(await readMappingFound(db()));
    expect(found?.storyPoints.length).toBeGreaterThan(0);
    expect(settings.values()["mapping.jira.storyPointsField"]).toBe(found?.storyPoints[0]?.id);
    expect(settings.values()["mapping.jira.sprintField"]).toBe(found?.sprint[0]?.id);

    const asked = sites.calls;
    settings.set({ "mapping.jira.storyPointsField": "customfield_10099", "mapping.azureDevOps.storyPointsField": ["Custom.Size"] });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);
    expect(mappingOf(settings.values(), ownConnection("jira")).jira).toMatchObject({ storyPointsField: "customfield_10099", sprintField: found?.sprint[0]?.id });
    expect(mappingOf(settings.values(), ownConnection("azure-devops")).azureDevOps?.storyPointsField).toEqual(["Custom.Size"]);
    expect(sites.calls).toBe(asked);
    // My line taken out again: back to what the tool offers first.
    settings.set({ "mapping.jira.storyPointsField": undefined });
    expect(settings.values()["mapping.jira.storyPointsField"]).toBe(found?.storyPoints[0]?.id);
  });

  it("says that something was found, so whoever holds the settings reads it again and tells the page", async () => {
    const counted = counting(await connectBoth());
    // The same settings held by someone who isn't told.
    const untold = settingsOf(both);
    expect(await lookForMapping(db(), workerKeys, counted.settings, env, { fetch: recorded().fetch, now: () => NOW })).toBe(true);
    expect(counted.refounds).toBe(1);
    expect(counted.settings.values()["mapping.jira.sprintField"]).toBe("customfield_10020");
    // Keeping it in the database isn't enough: the settings in use change only by being told.
    expect(untold.values()["mapping.jira.sprintField"]).toBeUndefined();

    // A second look refreshes what the page offers, and says so again.
    const later = new Date(NOW.getTime() + 60_000);
    expect(await lookForMapping(db(), workerKeys, counted.settings, env, { fetch: recorded().fetch, now: () => later })).toBe(true);
    expect((await readMappingFound(db())).jira?.at).toBe(later.toISOString());
    expect(counted.refounds).toBe(2);
  });

  it("has nothing to say when no tool could be looked in: none connected, none with a read token, or sample data", async () => {
    const nothing = counting(settingsOf());
    expect(await lookForMapping(db(), workerKeys, nothing.settings, env, { fetch: noNetwork, now: () => NOW })).toBe(false);
    const noToken = counting(settingsOf(both));
    expect(await lookForMapping(db(), workerKeys, noToken.settings, env, { fetch: noNetwork, now: () => NOW })).toBe(false);
    const sample = counting(await connectBoth());
    expect(await lookForMapping(db(), workerKeys, sample.settings, { CONNECTORS_MODE: "fixtures" }, { fetch: noNetwork, now: () => NOW })).toBe(false);
    expect([nothing.refounds, noToken.refounds, sample.refounds]).toEqual([0, 0, 0]);
    expect(await readMappingFound(db())).toEqual({});
  });

  it("fails its job with why and where to fill the fields in when the look doesn't settle it, and isn't asked again at every job", async () => {
    await saveToken("azure-devops.read");
    const settings = settingsOf(ado);
    let calls = 0;
    const refused: FetchLike = async () => {
      calls += 1;
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    };
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch: refused, now: () => NOW });
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet: sluis looked and couldn't read what it needs: Read project Phoenix: .*Fill them in on Settings, under Mapping\./s);
    const asked = calls;
    expect(asked).toBeGreaterThan(0);
    // One look per change: the jobs that come next fail the same way without asking the tool.
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
    expect(calls).toBe(asked);

    // Chosen in the settings, the next job reads, and the tool isn't asked for what I chose.
    settings.set({ "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.Effort"] });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect(calls).toBe(asked);
  });

  it("is looked in again after its token or its connection changed", async () => {
    await saveToken("azure-devops.read", "wrong");
    const settings = settingsOf(ado);
    const sites = recorded();
    let refuse = true;
    let refusals = 0;
    const fetch: FetchLike = async (url, init) => {
      if (!refuse) return sites.fetch(url, init);
      refusals += 1;
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    };
    const readers = liveReaders(db(), workerKeys, settings, env, { fetch, now: () => NOW });
    await expect(readers()).rejects.toThrow(/fields aren't known yet/);
    const first = refusals;

    // Another token that the tool refuses as well: one more look, and no more than one.
    await saveToken("azure-devops.read", "wrong-again");
    await expect(readers()).rejects.toThrow(/fields aren't known yet/);
    expect(refusals).toBeGreaterThan(first);
    const second = refusals;
    await expect(readers()).rejects.toThrow(/fields aren't known yet/);
    expect(refusals).toBe(second);

    refuse = false;
    settings.set({ "connections.azureDevOps.projects": adoFixture.config?.projects ?? [] });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect(mappingOf(settings.values(), ownConnection("azure-devops")).azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
  });

  it("isn't looked in on sample data", async () => {
    const settings = await connectBoth();
    const { mode } = await liveReaders(db(), workerKeys, settings, { CONNECTORS_MODE: "fixtures" }, { fetch: noNetwork })();
    expect(mode).toBe("fixtures");
    expect(mappingOf(settings.values(), ownConnection("jira"))).toEqual({ jiraBoards: [] });
    expect(await readMappingFound(db())).toEqual({});
  });
});

describe("the worker's models", () => {
  const chat = { "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen3.8-27b", "ai.chat.effort": "low" } satisfies Lines;
  const embeddings = { "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "qwen3-embedding-0.6b" } satisfies Lines;
  const clients = (settings: { chat?: { model: string; apiKey?: string }; embeddings?: { model: string; apiKey?: string } }) => ({
    judges: settings.chat ? `${settings.chat.model}:${settings.chat.apiKey ?? "no key"}` : undefined,
    embeds: settings.embeddings ? `${settings.embeddings.model}:${settings.embeddings.apiKey ?? "no key"}` : undefined,
  });

  it("are off until the settings name some, then follow the settings", async () => {
    const settings = settingsOf();
    const models = liveModels(db(), workerKeys, settings, clients);
    expect(await models()).toEqual({ settings: { enabled: false }, problems: [], judges: undefined, embeds: undefined });

    await saveToken("chat.key", "llama-key");
    settings.set({ ...chat, ...embeddings, "ai.duplicates.enabled": true });
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: "qwen3.8-27b:llama-key", embeds: "qwen3-embedding-0.6b:no key" });

    // The embeddings model taken out: the chat model still judges, and scans compare words.
    settings.set({ "ai.duplicates.embeddingsAddress": undefined, "ai.duplicates.embeddingsModel": undefined });
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: "qwen3.8-27b:llama-key", embeds: undefined });

    // The chat model taken out, the embeddings model named again: AI is off, so no model is asked (CLAUDE.md, hard rule 10), and scans compare words.
    settings.set({ ...embeddings, "ai.chat.address": undefined, "ai.chat.model": undefined });
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: undefined, embeds: undefined });
  });

  it("are the same clients from job to job, and new ones once a key was saved, removed, or named otherwise", async () => {
    const settings = settingsOf({ ...chat, ...embeddings });
    const models = liveModels(db(), workerKeys, settings, clients);
    const first = await models();
    expect(first).toMatchObject({ judges: "qwen3.8-27b:no key", embeds: "qwen3-embedding-0.6b:no key", problems: [] });
    expect(await models()).toBe(first);

    await saveToken("chat.key", "llama-key");
    await saveToken("embeddings.key", "embeddings-key");
    expect(await models()).toMatchObject({ judges: "qwen3.8-27b:llama-key", embeds: "qwen3-embedding-0.6b:embeddings-key" });

    // The chat model's key under a name of my own: the first name's key is no longer the one sent.
    await saveToken("work.llm", "named-key");
    settings.set({ "ai.chat.key": "${secret:work.llm}" });
    expect(await models()).toMatchObject({ judges: "qwen3.8-27b:named-key", embeds: "qwen3-embedding-0.6b:embeddings-key" });

    await removeNamedSecret(db(), "work.llm", NOW);
    expect(await models()).toMatchObject({ judges: "qwen3.8-27b:no key" });
  });

  it("say why a key can't be used: one saved for changing isn't the jobs' to open", async () => {
    const settings = settingsOf(chat);
    await saveToken("chat.key", "not-a-key", "write");
    const { judges, problems } = await liveModels(db(), workerKeys, settings, clients)();
    expect(judges).toBe("qwen3.8-27b:no key");
    expect(problems).toEqual(["The chat model's key is the secret chat.key, which is saved for changing, and it's needed for reading. Save it again in Settings, under Secrets, for reading."]);
  });
});
