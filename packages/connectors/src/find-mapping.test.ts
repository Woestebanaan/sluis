import type { Mapping, MappingFound } from "@planner/core";
import { foundIn, foundSettings, mappingOf, ownConnection, readSettings } from "@planner/core";
import { describe, expect, it } from "vitest";
import { findMapping as findMappingIn } from "./find-mapping";
import { accessOf, type AccessByTool } from "./test-access";
import { createReplayFetch, loadFixtureFile } from "./fixtures";
import type { FetchLike } from "./http";
import { FIXTURE_ADO_ORG, FIXTURE_JIRA_BASE_URL } from "./readers";

const jiraFixture = loadFixtureFile("jira.json");
const adoFixture = loadFixtureFile("azure-devops.json");
const ADO_BASE = `https://dev.azure.com/${FIXTURE_ADO_ORG}`;
const replayJira = createReplayFetch(jiraFixture.exchanges, FIXTURE_JIRA_BASE_URL);
const replayAdo = createReplayFetch(adoFixture.exchanges, ADO_BASE);
const githubFixture = loadFixtureFile("github.json");
const GITHUB_BASE = "https://api.github.com";
const replayGithub = createReplayFetch(githubFixture.exchanges, GITHUB_BASE);
/** The mapping the readers take with nothing chosen in settings.jsonc: what was found is the layer under the file. */
const mappingFrom = (found: MappingFound): Mapping => {
  const { values } = readSettings({ found: foundSettings({ mapping: found, me: {} }) });
  const [jira, ado] = [mappingOf(values, ownConnection("jira")), mappingOf(values, ownConnection("azure-devops"))];
  return { ...(jira.jira ? { jira: jira.jira } : {}), ...(ado.azureDevOps ? { azureDevOps: ado.azureDevOps } : {}), jiraBoards: jira.jiraBoards };
};
/** What was found in each tool's connection, the one under the tool's own name. */
const inJira = (found: MappingFound) => foundIn(found, "jira", "jira");
const inAdo = (found: MappingFound) => foundIn(found, "azureDevOps", "azure-devops");
const inGithub = (found: MappingFound) => foundIn(found, "github", "github");
/** The recorded sites, each at its own address. */
const fetch: FetchLike = (url, init) => (url.startsWith(FIXTURE_JIRA_BASE_URL) ? replayJira(url, init) : url.startsWith(GITHUB_BASE) ? replayGithub(url, init) : replayAdo(url, init));

const NOW = new Date("2030-01-01T08:00:00.000Z");
const findMapping = (access: AccessByTool, ...rest: Parameters<typeof findMappingIn> extends [unknown, ...infer Rest] ? Rest : never) => findMappingIn(accessOf(access), ...rest);
/** Connected, with read tokens, and no mapping saved: a new installation after its first connection. */
const access: AccessByTool = {
  jira: { baseUrl: FIXTURE_JIRA_BASE_URL, email: "me@example.com", projects: jiraFixture.config?.projects ?? [], token: "not-a-token" },
  azureDevOps: { org: FIXTURE_ADO_ORG, projects: adoFixture.config?.projects ?? [], token: "not-a-token" },
  problems: [],
};

describe("looking in the tools for the mapping", () => {
  it("finds each tool's fields and boards without a mapping to start from", async () => {
    const found = await findMapping(access, {}, { now: NOW, fetch });
    expect(found.jira).toMatchObject({
      at: "2030-01-01T08:00:00.000Z",
      problems: [],
      storyPoints: [{ id: "customfield_10016", name: "Story point estimate" }, expect.objectContaining({ id: "customfield_10028" })],
      sprint: [expect.objectContaining({ id: "customfield_10020" })],
      rank: [expect.objectContaining({ id: "customfield_10019" })],
      startDate: [expect.objectContaining({ id: "customfield_10015" })],
    });
    expect(inJira(found)?.boards.map((board) => board.id)).toContain(43);
    expect(found.azureDevOps).toMatchObject({ at: "2030-01-01T08:00:00.000Z", problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints"] });
    expect(inAdo(found)?.boards).toContainEqual({ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" });

    // Enough for a first mapping of both, with no board picked: that's mine to say.
    const mapping = mappingFrom(found);
    expect(mapping.jira).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10019",
      startDateField: "customfield_10015",
      kinds: { Bug: "bug" },
      priorities: {},
    });
    expect(mapping.azureDevOps).toMatchObject({ storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints"], kinds: { Bug: "bug" }, boards: [] });
    expect(mapping.jiraBoards ?? []).toEqual([]);
  });

  it("finds a GitHub Project's Status options and issue types, and maps it without them (PLAN.md M34)", async () => {
    const github = { projects: githubFixture.config?.projects ?? [], token: "not-a-token" };
    const sent: string[] = [];
    const counted: FetchLike = (url, init) => {
      sent.push(`${init.method ?? "GET"} ${url}`);
      return fetch(url, init);
    };
    const found = await findMapping({ github, problems: [] }, {}, { now: NOW, fetch: counted });
    expect(found).toEqual({ github: { tool: "github", at: "2030-01-01T08:00:00.000Z", problems: [], statuses: ["Todo", "In Progress", "Done"], types: ["Task", "Bug", "Feature"] } });
    // Only GitHub was asked, and only read.
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) expect(request).toMatch(/^GET https:\/\/api\.github\.com\//);

    // Nothing found is needed to read it: its part of the mapping has an answer for everything, with or without a look.
    const lines = { "connections.github.projects": github.projects };
    expect(mappingOf(readSettings({ file: lines, found: foundSettings({ mapping: found, me: {} }) }).values, ownConnection("github")).github).toEqual({ kinds: {}, statuses: {} });
    expect(mappingOf(readSettings({ file: lines }).values, ownConnection("github")).github).toEqual({ kinds: {}, statuses: {} });
  });

  it("says why when GitHub can't be asked, and looks in the other tools all the same", async () => {
    const refused: FetchLike = async (url, init) => (url.startsWith(GITHUB_BASE) ? new Response(JSON.stringify({ message: "Bad credentials" }), { status: 401 }) : fetch(url, init));
    const found = await findMapping({ ...access, github: { projects: ["acme/1"], token: "not-a-token" } }, {}, { now: NOW, fetch: refused });
    expect(found.github).toMatchObject({ statuses: [], types: [] });
    expect(inGithub(found)?.problems.join(" ")).toMatch(/the read token/);
    expect(inJira(found)?.problems).toEqual([]);
    expect(inAdo(found)?.problems).toEqual([]);
  });

  it("looks only in a tool that has a read token", async () => {
    const { token: _token, ...jiraWithoutToken } = access.jira!;
    const found = await findMapping({ ...access, jira: jiraWithoutToken }, {}, { now: NOW, fetch });
    expect(found.jira).toBeUndefined();
    expect(inAdo(found)?.storyPoints).toHaveLength(1);
    expect(await findMapping({ problems: [] }, {}, { now: NOW, fetch })).toEqual({});
  });

  it("says why when a tool can't be asked, and finds nothing there", async () => {
    const refused: FetchLike = async (url, init) => (url.startsWith(FIXTURE_JIRA_BASE_URL) ? new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 }) : replayAdo(url, init));
    const found = await findMapping(access, {}, { now: NOW, fetch: refused });
    expect(inJira(found)?.storyPoints).toEqual([]);
    expect(inJira(found)?.problems.join(" ")).toMatch(/Read the field list: .*the read token/);
    expect(mappingFrom(found).jira).toBeUndefined();
    // The other tool is found all the same.
    expect(inAdo(found)?.problems).toEqual([]);
  });

  it("doesn't count a stand-in's own values as a problem, and does count a saved part's", async () => {
    const saved = mappingFrom(await findMapping(access, {}, { now: NOW, fetch })).jira!;
    const found = await findMapping({ ...access, mapping: { jira: { ...saved, sprintField: "customfield_99999" }, jiraBoards: [] } }, {}, { now: NOW, fetch });
    expect(inJira(found)?.problems).toEqual([expect.stringMatching(/Jira's sprint field in the mapping: customfield_99999 doesn't exist on this site\. Pick the right one on Settings, under Mapping\./)]);
  });

  it("says what's wrong with a connection that can't be used at all", async () => {
    const found = await findMapping({ ...access, jira: { ...access.jira!, baseUrl: "http://example.atlassian.net" } }, {}, { now: NOW, fetch });
    expect(inJira(found)?.problems.join(" ")).toMatch(/must start with https:\/\//);
  });

  it("looks in each connection of a tool, and keeps what it found by the connection's name (M40)", async () => {
    const [jira] = accessOf(access).connections;
    const refused: FetchLike = async (url, init) => (new Headers(init.headers).get("authorization")?.includes(btoa("me@example.com:other-token")) ? new Response("{}", { status: 401 }) : fetch(url, init));
    const found = await findMappingIn({ connections: [jira!, { ...jira!, name: "work", title: "Work", token: "other-token" }], problems: [] }, {}, { now: NOW, fetch: refused });
    expect(Object.keys(found).sort()).toEqual(["jira", "work"]);
    expect(foundIn(found, "jira", "jira")).toMatchObject({ tool: "jira", problems: [], sprint: [expect.objectContaining({ id: "customfield_10020" })] });
    // The other's token was refused, which is said for that connection alone.
    expect(foundIn(found, "work", "jira")?.sprint).toEqual([]);
    expect(foundIn(found, "work", "jira")?.problems.join(" ")).toMatch(/the read token/);
  });

  it("looks for nothing on sample data", async () => {
    expect(await findMapping(access, { CONNECTORS_MODE: "fixtures" }, { now: NOW, fetch })).toEqual({});
  });
});
