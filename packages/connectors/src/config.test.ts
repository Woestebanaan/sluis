import { describe, expect, it } from "vitest";
import type { ConnectionAccess, Source } from "@planner/core";
import { accessOf, mappingFor, type AccessByTool as ByTool } from "./test-access";
import { liveConfig, mappingSchema, missingMappings, readerEnvSchema, writerConfig as writerConfigOf, writerEnvSchema, type ReadyConnection } from "./config";

/** A tool's connection among those a config has. */
const of = (config: { connections: ReadyConnection[] }, tool: Source) => config.connections.find((one) => one.tool === tool);
/** The connections whose part of the mapping is missing, by name. */
const missingParts = (access: ByTool) => missingMappings(accessOf(access)).map((connection) => connection.name);
const writerConfig = (access: ByTool) => writerConfigOf(accessOf(access));

/** A mapping with both tools' parts, as Settings holds it. */
const mapping = mappingSchema.parse({
  jira: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", kinds: { Bug: "bug" } },
  azureDevOps: {
    storyPointsField: "Microsoft.VSTS.Scheduling.StoryPoints",
    kinds: { Bug: "bug" },
    boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }],
  },
  jiraBoards: [42],
});

describe("what a sync reads with", () => {
  /** What Settings holds, as packages/db hands it over: the connections with their read tokens, and the mapping. */
  const full: ByTool = {
    jira: { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP", "PAY"], token: "jira-token" },
    azureDevOps: { org: "example", projects: ["Phoenix"], token: "ado-token" },
    mapping,
    problems: [],
  };
  const adoOnly: ByTool = { azureDevOps: full.azureDevOps!, mapping, problems: [] };
  const config = (access: ByTool, env: Record<string, string> = {}) => liveConfig(accessOf(access), readerEnvSchema.parse(env));

  it("takes the connections, their tokens and the mapping from Settings", () => {
    const result = config(full);
    // One for each connection, with its name and what it's called (M40).
    expect(result.connections).toEqual([
      { name: "jira", title: "Jira", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", token: "jira-token", projects: ["SHOP", "PAY"], mapping: mappingFor("jira", mapping) },
      { name: "azureDevOps", title: "Azure DevOps", tool: "azure-devops", org: "example", token: "ado-token", projects: ["Phoenix"], mapping: mappingFor("azure-devops", mapping) },
    ]);
    // Each has its own mapping, with its tool's part and no other.
    expect(Object.keys(of(result, "jira")!.mapping).sort()).toEqual(["jira", "jiraBoards"]);
    expect(of(result, "azure-devops")!.mapping).toEqual({ azureDevOps: mapping.azureDevOps, jiraBoards: [] });
    expect(result.problems).toEqual([]);
  });

  it("takes no tool, project, token or mapping from the environment", () => {
    const env = { JIRA_BASE_URL: "https://env.atlassian.net", JIRA_EMAIL: "env@example.com", JIRA_READ_TOKEN: "env-token", JIRA_PROJECTS: "ENV", ADO_ORG: "env", ADO_READ_PAT: "env-pat", ADO_PROJECTS: "Env" };
    const result = config({ problems: [] }, env);
    expect(result.connections).toEqual([]);
    expect(JSON.stringify(config(full, env))).not.toMatch(/env/i);
    // Nothing in the environment stands in for a mapping that isn't saved.
    expect(() => config({ ...full, mapping: { jiraBoards: [] } }, env)).toThrow(/fields aren't known yet/);
  });

  it("isn't an error when nothing is connected: it says so, and needs no mapping", () => {
    const result = liveConfig({ connections: [], problems: [] }, readerEnvSchema.parse({}));
    expect(result.connections).toEqual([]);
    expect(result.problems).toEqual(["Nothing is connected yet, so there's nothing to read. Add Jira, Azure DevOps or GitHub in Settings, under Connections."]);
  });

  it("leaves out a tool without a token, and passes on why", () => {
    const noToken = "Jira has no read token, so nothing can be read from it. Add one in Settings, under Connections.";
    const result = config({ jira: { ...full.jira!, token: undefined as never }, azureDevOps: full.azureDevOps!, mapping, problems: [noToken] });
    expect(of(result, "jira")).toBeUndefined();
    expect(of(result, "azure-devops")?.token).toBe("ado-token");
    expect(result.problems).toEqual([noToken]);
  });

  it("doesn't need the part of a tool that isn't connected, or of one that has no token to read with", () => {
    const { jira: _jira, ...withoutJira } = mapping;
    expect(of(config({ ...adoOnly, mapping: withoutJira }), "azure-devops")?.mapping.azureDevOps?.boards).toHaveLength(1);
    const { token: _token, ...jiraWithoutToken } = full.jira!;
    expect(of(config({ ...full, jira: jiraWithoutToken, mapping: withoutJira }), "azure-devops")?.token).toBe("ado-token");
    expect(missingParts({ ...full, jira: jiraWithoutToken, mapping: withoutJira })).toEqual([]);
  });

  it("says which tool's part is missing, why, and where to fill it in", () => {
    const { jira: _jira, ...withoutJira } = mapping;
    expect(missingParts({ ...full, mapping: withoutJira })).toEqual(["jira"]);
    expect(() => config({ ...full, mapping: withoutJira })).toThrow("Jira's fields aren't known yet: sluis hasn't looked in it yet. Fill them in on Settings, under Mapping.");
    const looked = { tool: "jira" as const, at: "2030-01-01T00:00:00.000Z", storyPoints: [], sprint: [], rank: [], startDate: [], boards: [] };
    expect(() => config({ ...full, mapping: withoutJira, mappingFound: { jira: { ...looked, problems: ["Read the field list: Jira refused the read token."] } } })).toThrow(
      "sluis looked and couldn't read what it needs: Read the field list: Jira refused the read token. Fill them in on Settings, under Mapping.",
    );
    expect(() => config({ ...full, mapping: withoutJira, mappingFound: { jira: { ...looked, problems: [] } } })).toThrow(/found no field named like story points, or no sprint field/);
    // Nothing saved at all is every connected tool's part missing.
    expect(() => config({ ...full, mapping: undefined as never })).toThrow(/Jira's fields aren't known yet[\s\S]*Azure DevOps's fields aren't known yet/);
  });

  it("takes GitHub's Projects and its token, and needs nothing of the mapping for them (PLAN.md M34)", () => {
    const github = { projects: ["acme/1", "sam-lee/12"], token: "gh-token" };
    const result = config({ github, problems: [] });
    expect(result.connections).toEqual([{ name: "github", title: "GitHub", tool: "github", token: "gh-token", projects: ["acme/1", "sam-lee/12"], mapping: { jiraBoards: [] } }]);
    expect(result.problems).toEqual([]);
    expect(missingParts({ github, problems: [] })).toEqual([]);
    // Without a token it's left out, as the others are, with why passed on.
    const noToken = "GitHub has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as github.read.";
    expect(config({ github: { projects: ["acme/1"] }, problems: [noToken] })).toMatchObject({ problems: [noToken] });
    expect(config({ github: { projects: ["acme/1"] }, problems: [noToken] }).connections).toEqual([]);
  });

  it("refuses a Project that isn't an owner and a number, because they go into a path on api.github.com", () => {
    for (const not of ["acme/1/../../user", "acme", "acme/shop", "https://example.com/orgs/acme/projects/1"]) {
      expect(() => config({ github: { projects: [not], token: "gh-token" }, problems: [] }), not).toThrow("A GitHub Project is named by its owner and number, such as acme/1");
    }
  });

  it("refuses a project key that isn't one, because keys go into JQL", () => {
    expect(() => config({ ...full, jira: { ...full.jira!, projects: ['SHOP" OR project != "X'] } })).toThrow("doesn't look like a Jira project key");
  });

  it("requires https, so a token never travels in the clear", () => {
    expect(() => config({ ...full, jira: { ...full.jira!, baseUrl: "http://example.atlassian.net" } })).toThrow("must start with https://");
  });

  it("syncs finished items for 90 days unless SYNC_DONE_DAYS says otherwise", () => {
    expect(config(full).doneDays).toBe(90);
    expect(config(full, { SYNC_DONE_DAYS: "" }).doneDays).toBe(90);
    expect(config(full, { SYNC_DONE_DAYS: "14" }).doneDays).toBe(14);
    expect(config(full, { SYNC_DONE_DAYS: "all" }).doneDays).toBeUndefined();
    expect(readerEnvSchema.safeParse({ SYNC_DONE_DAYS: "soon" }).success).toBe(false);
    expect(readerEnvSchema.safeParse({ SYNC_DONE_DAYS: "-1" }).success).toBe(false);
  });

  it("rejects an unknown mode", () => {
    expect(readerEnvSchema.safeParse({ CONNECTORS_MODE: "pretend" }).success).toBe(false);
    expect(readerEnvSchema.parse({ CONNECTORS_MODE: "" }).CONNECTORS_MODE).toBe("live");
  });
});

describe("what the api writes with", () => {
  const access: ByTool = {
    jira: { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], token: "jw" },
    azureDevOps: { org: "example", projects: ["Phoenix"], token: "aw" },
    mapping,
    problems: [],
  };

  it("writes to each connected tool that has a write token", () => {
    const result = writerConfig(access);
    expect(of(result, "jira")).toMatchObject({ name: "jira", token: "jw" });
    expect(of(result, "azure-devops")).toMatchObject({ name: "azureDevOps", token: "aw", mapping: mappingFor("azure-devops", mapping) });
    expect(result.notes).toEqual([]);
  });

  it("keeps a tool read-only without a write token, and says why", () => {
    const noToken = "Azure DevOps has no write token, so its items are read-only here. Add one in Settings, under Connections to change them from the app.";
    const result = writerConfig({ jira: access.jira!, azureDevOps: { org: "example", projects: ["Phoenix"] }, mapping, problems: [noToken] });
    expect(result.connections.map((one) => [one.name, one.token])).toEqual([["jira", "jw"]]);
    expect(result.notes).toEqual([noToken]);
  });

  it("keeps a tool read-only when its write token is saved but its part of the mapping is missing", () => {
    const { azureDevOps: _ado, ...jiraOnly } = mapping;
    const result = writerConfig({ ...access, mapping: jiraOnly });
    expect(result.connections.map((one) => [one.name, one.token])).toEqual([["jira", "jw"]]);
    expect(result.notes.join("\n")).toContain("Azure DevOps has a write token, but it can't be changed from here yet. Azure DevOps's fields aren't known yet");
  });

  it("never throws: without a mapping nothing is written, and the notes say where to fill it in", () => {
    const { mapping: _mapping, ...bare } = access;
    const result = writerConfig(bare);
    expect(result.connections).toEqual([]);
    expect(result.notes.join("\n")).toMatch(/Jira has a write token[\s\S]*Settings, under Mapping[\s\S]*Azure DevOps has a write token/);
  });

  it("says a connection that can't be written to by what it's called, and writes to the others (M40)", () => {
    const work: ConnectionAccess = { name: "work", title: "Work", tool: "jira", baseUrl: "http://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], token: "jw", mapping: mappingFor("jira", mapping) };
    const result = writerConfigOf({ connections: [work, ...accessOf({ azureDevOps: access.azureDevOps!, mapping, problems: [] }).connections], problems: [] });
    expect(result.connections.map((one) => one.name)).toEqual(["azureDevOps"]);
    expect(result.notes).toEqual(["Work's address must start with https://, so the api doesn't write to Work. Change it in Settings, under Connections."]);
  });

  it("writes to two connections of a tool, each with its own mapping, and keeps the one whose mapping is missing read-only (M40)", () => {
    const jira = accessOf({ jira: access.jira!, mapping, problems: [] }).connections[0] as ConnectionAccess<"jira">;
    const other: ConnectionAccess = { ...jira, name: "work", title: "Work", baseUrl: "https://work.atlassian.net", token: "ww", mapping: { ...mappingFor("jira", mapping), jira: { ...mapping.jira!, sprintField: "customfield_10301" } } };
    const unmapped: ConnectionAccess = { ...jira, name: "home", title: "Home", baseUrl: "https://home.atlassian.net", token: "hw", mapping: { jiraBoards: [] } };
    const result = writerConfigOf({ connections: [jira, other, unmapped], problems: [] });
    expect(result.connections.map((one) => [one.name, one.token, one.mapping.jira?.sprintField])).toEqual([
      ["jira", "jw", "customfield_10020"],
      ["work", "ww", "customfield_10301"],
    ]);
    expect(result.notes).toEqual([expect.stringMatching(/^Home has a write token, but it can't be changed from here yet\. Home's fields aren't known yet/)]);
    expect(missingMappings({ connections: [jira, other, unmapped], problems: [] }).map((connection) => connection.name)).toEqual(["home"]);
  });

  it("takes no write token from the environment", () => {
    expect(writerEnvSchema.parse({ JIRA_WRITE_TOKEN: "env-jw", ADO_WRITE_PAT: "env-aw" })).toEqual({ CONNECTORS_MODE: "live" });
    const result = writerConfig({ problems: [] });
    expect(result.connections).toEqual([]);
  });
});
