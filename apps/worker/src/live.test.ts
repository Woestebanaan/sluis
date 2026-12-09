import { randomBytes } from "node:crypto";
import type { FetchLike } from "@planner/connectors";
import { createReplayFetch, loadFixtureFile } from "@planner/connectors/fixtures";
import { adoMappingSchema, jiraMappingSchema, NO_AI, plannerEventSchema, PLANNER_EVENTS_CHANNEL } from "@planner/core";
import {
  readMapping,
  readMappingFound,
  removeConnection,
  saveAdoConnection,
  saveAdoMapping,
  saveJiraConnection,
  saveJiraMapping,
  saveAiSettings,
  type Connection,
  type SettingsKeys,
} from "@planner/db";
import { createTestDb } from "@planner/db/test-support";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { liveModels, liveReaders, lookForMapping } from "./live";

let connection: Connection & { migrate(): Promise<void> };
const db = () => connection.db;

beforeEach(async () => {
  connection = await createTestDb();
});

afterEach(async () => {
  await connection.close();
});

const NOW = new Date(Date.UTC(2030, 0, 1));
const keys: SettingsKeys = { settings: randomBytes(32), write: randomBytes(32) };
/** The worker's: it holds no key for the write tokens. */
const workerKeys: SettingsKeys = { settings: keys.settings! };
const env = {};
/** Each tool's part of the mapping as I'd save it on the settings page, so nothing has to be looked for. */
const mapped = async () => {
  await saveJiraMapping(db(), { fields: jiraMappingSchema.parse({ storyPointsField: "customfield_10016", sprintField: "customfield_10020" }), boards: [] }, NOW);
  await saveAdoMapping(db(), { fields: adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints" }) }, NOW);
};
/** No tool answers: a look that reaches for the network fails the test that didn't expect one. */
const noNetwork: FetchLike = async (url) => {
  throw new Error(`This test wasn't to call ${url}.`);
};

const jira = { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], readTokenExpiresAt: null, writeTokenExpiresAt: null };
const ado = { org: "example", projects: ["Phoenix"], readTokenExpiresAt: null, writeTokenExpiresAt: null };

describe("the worker's readers", () => {
  it("are none until I connect a tool, and the worker says where to do that", async () => {
    const readers = liveReaders(db(), workerKeys, env);
    expect(await readers()).toMatchObject({ readers: [], mode: "live", problems: [expect.stringMatching(/Nothing is connected yet.*Settings, under Connections/)] });
  });

  it("follow what I save, without a restart: a new connection, other projects, a removed one", async () => {
    await mapped();
    const readers = liveReaders(db(), workerKeys, env, { fetch: noNetwork });
    await readers();

    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1", writeToken: "write-1" }, NOW);
    expect((await readers()).readers.map((reader) => [reader.system, reader.projects])).toEqual([["azure-devops", ["Phoenix"]]]);

    await saveAdoConnection(db(), keys, { ...ado, projects: ["Phoenix", "Atlas"] }, NOW);
    await saveJiraConnection(db(), keys, { ...jira, readToken: "read-2" }, NOW);
    expect((await readers()).readers.map((reader) => [reader.system, reader.projects])).toEqual([
      ["jira", ["SHOP"]],
      ["azure-devops", ["Phoenix", "Atlas"]],
    ]);

    await removeConnection(db(), "azure-devops", NOW);
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["jira"]);
  });

  it("are the same ones from job to job while nothing changes", async () => {
    await mapped();
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1" }, NOW);
    const readers = liveReaders(db(), workerKeys, env, { fetch: noNetwork });
    expect((await readers()).readers[0]).toBe((await readers()).readers[0]);
  });

  it("leave out a tool that has no read token, and say which", async () => {
    await saveAdoMapping(db(), { fields: adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints" }) }, NOW);
    await saveJiraConnection(db(), keys, jira, NOW);
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1" }, NOW);
    // Jira has no part of the mapping either: a tool that isn't read doesn't need one, and isn't looked in.
    const { readers, problems } = await liveReaders(db(), workerKeys, env, { fetch: noNetwork })();
    expect(readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect(problems).toEqual(["Jira has no read token, so nothing can be read from it. Add one in Settings, under Connections."]);
  });

  it("take nothing from the environment: a token there connects nothing", async () => {
    const fromEnv = { ...env, ADO_ORG: "example", ADO_PROJECTS: "Phoenix", ADO_READ_PAT: "env-token", JIRA_PROJECTS: "SHOP", JIRA_READ_TOKEN: "env-token" };
    expect((await liveReaders(db(), workerKeys, fromEnv)()).readers).toEqual([]);
  });

  it("run on the sample data when CONNECTORS_MODE says so, whatever is connected", async () => {
    const { readers, mode, problems } = await liveReaders(db(), workerKeys, { CONNECTORS_MODE: "fixtures" })();
    expect(mode).toBe("fixtures");
    expect(readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);
    expect(problems).toEqual([]);
  });

  it("take no mapping from a file: one the environment names connects nothing and stands in for nothing", async () => {
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1" }, NOW);
    const refused: FetchLike = async () => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    await expect(liveReaders(db(), workerKeys, { MAPPING_CONFIG: "config/mapping.example.yaml" }, { fetch: refused })()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
  });
});

describe("a tool connected a moment ago", () => {
  const jiraFixture = loadFixtureFile("jira.json");
  const adoFixture = loadFixtureFile("azure-devops.json");
  const replayJira = createReplayFetch(jiraFixture.exchanges, jira.baseUrl);
  const replayAdo = createReplayFetch(adoFixture.exchanges, `https://dev.azure.com/${ado.org}`);
  /** The recorded sites, each at its own address, counting what's asked of them. */
  const recorded = () => {
    const sites = { calls: 0, fetch: (async (url, init) => {
      sites.calls += 1;
      return url.startsWith(jira.baseUrl) ? replayJira(url, init) : replayAdo(url, init);
    }) as FetchLike };
    return sites;
  };
  const connectBoth = async () => {
    await saveJiraConnection(db(), keys, { ...jira, projects: jiraFixture.config?.projects ?? [], readToken: "read-1" }, NOW);
    await saveAdoConnection(db(), keys, { ...ado, projects: adoFixture.config?.projects ?? [], readToken: "read-2" }, NOW);
  };

  it("is looked in before its first readers are built, so its first read needs nothing from me", async () => {
    await connectBoth();
    const sites = recorded();
    const readers = liveReaders(db(), workerKeys, env, { fetch: sites.fetch, now: () => NOW });
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);

    const mapping = await readMapping(db());
    expect(mapping.jira).toMatchObject({ storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", startDateField: "customfield_10015", kinds: { Bug: "bug" } });
    expect(mapping.azureDevOps).toMatchObject({ storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints"], kinds: { Bug: "bug" }, boards: [] });
    // No board is picked for me, and the page gets the ones there are to pick from.
    expect(mapping.jiraBoards).toEqual([]);
    const found = await readMappingFound(db());
    expect(found.jira?.at).toBe(NOW.toISOString());
    expect(found.jira?.boards.map((board) => board.id)).toContain(43);
    expect(found.azureDevOps?.boards).toContainEqual({ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" });

    // The next job builds on what was filled in and asks the tools nothing more for it.
    const asked = sites.calls;
    await readers();
    await readers();
    expect(sites.calls).toBe(asked);
  });

  it("tells the page and the api's writers when a part was filled in", async () => {
    await connectBoth();
    const heard: string[] = [];
    await connection.listen(PLANNER_EVENTS_CHANNEL, (payload) => heard.push(plannerEventSchema.parse(JSON.parse(payload)).type));
    expect(await lookForMapping(db(), workerKeys, env, { fetch: recorded().fetch, now: () => NOW })).toEqual(["jira", "azureDevOps"]);
    await expect.poll(() => heard).toContain("settings.changed");
    // A second look refreshes what the page offers and fills nothing in: what's there stays.
    expect(await lookForMapping(db(), workerKeys, env, { fetch: recorded().fetch, now: () => new Date(NOW.getTime() + 60_000) })).toEqual([]);
    expect((await readMappingFound(db())).jira?.at).toBe(new Date(NOW.getTime() + 60_000).toISOString());
  });

  it("fails its job with why and where to fill the fields in when the look doesn't settle it, and isn't asked again at every job", async () => {
    await saveAdoConnection(db(), keys, { ...ado, readToken: "read-1" }, NOW);
    let calls = 0;
    const refused: FetchLike = async () => {
      calls += 1;
      return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
    };
    const readers = liveReaders(db(), workerKeys, env, { fetch: refused, now: () => NOW });
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet: sluis looked and couldn't read what it needs: Read project Phoenix: .*Fill them in on Settings, under Mapping\./s);
    const asked = calls;
    await expect(readers()).rejects.toThrow(/Azure DevOps's fields aren't known yet/);
    expect(calls).toBe(asked);

    // Filled in on the page, the next job reads.
    await saveAdoMapping(db(), { fields: adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.Effort" }) }, NOW);
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect(calls).toBe(asked);
  });

  it("is looked in again after I change its connection", async () => {
    await saveAdoConnection(db(), keys, { ...ado, readToken: "wrong" }, NOW);
    const sites = recorded();
    let refuse = true;
    const fetch: FetchLike = async (url, init) => (refuse ? new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }) : sites.fetch(url, init));
    const readers = liveReaders(db(), workerKeys, env, { fetch, now: () => NOW });
    await expect(readers()).rejects.toThrow(/fields aren't known yet/);

    refuse = false;
    await saveAdoConnection(db(), keys, { ...ado, projects: adoFixture.config?.projects ?? [], readToken: "right" }, NOW);
    expect((await readers()).readers.map((reader) => reader.system)).toEqual(["azure-devops"]);
    expect((await readMapping(db())).azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
  });

  it("isn't looked in on sample data", async () => {
    await connectBoth();
    const { mode } = await liveReaders(db(), workerKeys, { CONNECTORS_MODE: "fixtures" }, { fetch: noNetwork })();
    expect(mode).toBe("fixtures");
    expect(await readMapping(db())).toEqual({ jiraBoards: [] });
  });
});

describe("the worker's models", () => {
  const chat = { baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low" as const, judgeEffort: "off" as const };
  const clients = (settings: { chat?: { model: string; apiKey?: string }; embeddings?: { model: string } }) => ({ judges: settings.chat ? `${settings.chat.model}:${settings.chat.apiKey ?? "no key"}` : undefined, embeds: settings.embeddings?.model });

  it("are off until I save some, then follow what I save", async () => {
    const models = liveModels(db(), workerKeys, clients);
    expect(await models()).toEqual({ settings: { enabled: false }, problems: [], judges: undefined, embeds: undefined });

    await saveAiSettings(db(), keys, { enabled: true, chat: { ...chat, apiKey: "llama-key" }, embeddings: { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b" }, duplicates: true }, NOW);
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: "qwen3.8-27b:llama-key", embeds: "qwen3-embedding-0.6b" });

    // AI off: the models stay saved, and the jobs ask neither.
    await saveAiSettings(db(), keys, { enabled: false, chat, embeddings: { baseUrl: "http://localhost:8081/v1", model: "qwen3-embedding-0.6b" }, duplicates: true }, NOW);
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: undefined, embeds: undefined });

    await saveAiSettings(db(), keys, { ...NO_AI, duplicates: true }, NOW);
    expect(await models()).toMatchObject({ settings: { enabled: true }, judges: undefined, embeds: undefined });
  });
});
