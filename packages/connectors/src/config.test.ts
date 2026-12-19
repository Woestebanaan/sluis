import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ToolAccess } from "@planner/core";
import { liveConfig, loadMapping, missingParts, parseMapping, readerEnvSchema, writerConfig, writerEnvSchema } from "./config";

const VALID = `
jira:
  storyPointsField: customfield_10016
  sprintField: customfield_10020
  kinds: { Bug: bug }
azureDevOps:
  storyPointsField: Microsoft.VSTS.Scheduling.StoryPoints
  kinds: { Bug: bug }
  boards:
    - { project: Phoenix, team: "Phoenix Team", backlog: Stories }
jiraBoards: [42]
`;

describe("mapping.yaml", () => {
  it("reads the shape from the plan and fills in defaults", () => {
    const mapping = parseMapping(VALID, "test");
    expect(mapping.jira).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10019",
      kinds: { Bug: "bug" },
      priorities: {},
    });
    expect(mapping.azureDevOps?.resolvedStatus).toBe("in_progress");
    expect(mapping.azureDevOps?.boards).toEqual([{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }]);
    expect(mapping.jiraBoards).toEqual([42]);
  });

  it("reads planning dates from Azure DevOps' own fields in Amsterdam's days unless it's told otherwise", () => {
    const ado = parseMapping(VALID, "test").azureDevOps;
    expect(ado?.startDateField).toBe("Microsoft.VSTS.Scheduling.StartDate");
    expect(ado?.endDateFields).toEqual(["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"]);
    expect(ado?.timeZone).toBe("Europe/Amsterdam");
    expect(parseMapping(VALID, "test").jira?.startDateField).toBeUndefined();
    const elsewhere = VALID.replace("  boards:", "  timeZone: America/New_York\n  endDateFields: [Custom.Deadline]\n  boards:");
    expect(parseMapping(elsewhere, "test").azureDevOps).toMatchObject({ timeZone: "America/New_York", endDateFields: ["Custom.Deadline"] });
    expect(() => parseMapping(VALID.replace("  boards:", "  timeZone: Europe/Sluis\n  boards:"), "test")).toThrow("azureDevOps.timeZone: Not a time zone I know");
  });

  it("takes one story points field or a list, for projects on different processes", () => {
    expect(parseMapping(VALID, "test").azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.StoryPoints"]);
    const list = VALID.replace(
      "storyPointsField: Microsoft.VSTS.Scheduling.StoryPoints",
      "storyPointsField: [Microsoft.VSTS.Scheduling.Effort, Microsoft.VSTS.Scheduling.StoryPoints]",
    );
    expect(parseMapping(list, "test").azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.Effort", "Microsoft.VSTS.Scheduling.StoryPoints"]);
    expect(() => parseMapping(VALID.replace("storyPointsField: Microsoft.VSTS.Scheduling.StoryPoints", "storyPointsField: []"), "test")).toThrow("azureDevOps.storyPointsField");
  });

  it("names the file and field for each problem", () => {
    expect(() => parseMapping("jira:\n  storyPointsField: x\nazureDevOps: {}\njiraBoards: [not-a-number]", "config/mapping.yaml")).toThrow(
      /config\/mapping\.yaml has problems:[\s\S]*jira\.sprintField[\s\S]*azureDevOps\.storyPointsField[\s\S]*jiraBoards/,
    );
  });

  it("rejects a kind that doesn't exist", () => {
    expect(() => parseMapping(VALID.replace("Bug: bug }\nazure", "Bug: defect }\nazure"), "test")).toThrow("jira.kinds.Bug");
  });

  it("rejects a misspelled setting instead of ignoring it", () => {
    expect(() => parseMapping(VALID.replace("sprintField", "sprintFeild"), "test")).toThrow("sprintFeild");
  });

  it("explains broken YAML", () => {
    expect(() => parseMapping("jira: [", "test")).toThrow("test isn't valid YAML");
  });

  it("the example file in the repository is valid", () => {
    expect(() => loadMapping(fileURLToPath(new URL("../../../config/mapping.example.yaml", import.meta.url)))).not.toThrow();
  });

  it("says where the mapping is now when a file to bring along isn't there", () => {
    expect(() => loadMapping("/does/not/exist.yaml")).toThrow(/Can't read the mapping file at \/does\/not\/exist\.yaml\. The mapping is on the settings page now/);
  });
});

describe("what a sync reads with", () => {
  const mapping = parseMapping(VALID, "test");

  /** What Settings holds, as packages/db hands it over: the connections with their read tokens, and the mapping. */
  const full: ToolAccess = {
    jira: { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP", "PAY"], token: "jira-token" },
    azureDevOps: { org: "example", projects: ["Phoenix"], token: "ado-token" },
    mapping,
    problems: [],
  };
  const adoOnly: ToolAccess = { azureDevOps: full.azureDevOps!, mapping, problems: [] };
  const config = (access: ToolAccess, env: Record<string, string> = {}) => liveConfig(access, readerEnvSchema.parse(env));

  it("takes the connections, their tokens and the mapping from Settings", () => {
    const result = config(full);
    expect(result.jira).toEqual({ baseUrl: "https://example.atlassian.net", email: "me@example.com", token: "jira-token", projects: ["SHOP", "PAY"] });
    expect(result.azureDevOps).toEqual({ org: "example", pat: "ado-token", projects: ["Phoenix"] });
    expect(result.mapping).toBe(mapping);
    expect(result.problems).toEqual([]);
  });

  it("takes no tool, project, token or mapping from the environment", () => {
    const env = { JIRA_BASE_URL: "https://env.atlassian.net", JIRA_EMAIL: "env@example.com", JIRA_READ_TOKEN: "env-token", JIRA_PROJECTS: "ENV", ADO_ORG: "env", ADO_READ_PAT: "env-pat", ADO_PROJECTS: "Env", MAPPING_CONFIG: "/env/mapping.yaml" };
    const result = config({ problems: [] }, env);
    expect(result.jira).toBeUndefined();
    expect(result.azureDevOps).toBeUndefined();
    expect(JSON.stringify(config(full, env))).not.toMatch(/env/i);
    // A file the environment names doesn't stand in for a mapping that isn't saved.
    expect(() => config({ ...full, mapping: { jiraBoards: [] } }, env)).toThrow(/fields aren't known yet/);
  });

  it("isn't an error when nothing is connected: it says so, and needs no mapping", () => {
    const result = liveConfig({ problems: [] }, readerEnvSchema.parse({}));
    expect(result.jira).toBeUndefined();
    expect(result.azureDevOps).toBeUndefined();
    expect(result.problems).toEqual(["Nothing is connected yet, so there's nothing to read. Add Jira, Azure DevOps or GitHub in Settings, under Connections."]);
  });

  it("leaves out a tool without a token, and passes on why", () => {
    const noToken = "Jira has no read token, so nothing can be read from it. Add one in Settings, under Connections.";
    const result = config({ jira: { ...full.jira!, token: undefined as never }, azureDevOps: full.azureDevOps!, mapping, problems: [noToken] });
    expect(result.jira).toBeUndefined();
    expect(result.azureDevOps?.pat).toBe("ado-token");
    expect(result.problems).toEqual([noToken]);
  });

  it("doesn't need the part of a tool that isn't connected, or of one that has no token to read with", () => {
    const { jira: _jira, ...withoutJira } = mapping;
    expect(config({ ...adoOnly, mapping: withoutJira }).mapping.azureDevOps?.boards).toHaveLength(1);
    const { token: _token, ...jiraWithoutToken } = full.jira!;
    expect(config({ ...full, jira: jiraWithoutToken, mapping: withoutJira }).azureDevOps?.pat).toBe("ado-token");
    expect(missingParts({ ...full, jira: jiraWithoutToken, mapping: withoutJira })).toEqual([]);
  });

  it("says which tool's part is missing, why, and where to fill it in", () => {
    const { jira: _jira, ...withoutJira } = mapping;
    expect(missingParts({ ...full, mapping: withoutJira })).toEqual(["jira"]);
    expect(() => config({ ...full, mapping: withoutJira })).toThrow("Jira's fields aren't known yet: sluis hasn't looked in it yet. Fill them in on Settings, under Mapping.");
    const looked = { at: "2030-01-01T00:00:00.000Z", storyPoints: [], sprint: [], rank: [], startDate: [], boards: [] };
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
    expect(result.github).toEqual({ token: "gh-token", projects: ["acme/1", "sam-lee/12"] });
    expect([result.jira, result.azureDevOps, result.problems]).toEqual([undefined, undefined, []]);
    expect(missingParts({ github, problems: [] })).toEqual([]);
    // Without a token it's left out, as the others are, with why passed on.
    const noToken = "GitHub has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as github.read.";
    expect(config({ github: { projects: ["acme/1"] }, problems: [noToken] })).toMatchObject({ problems: [noToken] });
    expect(config({ github: { projects: ["acme/1"] }, problems: [noToken] }).github).toBeUndefined();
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
  const mapping = parseMapping(VALID, "test");
  const access: ToolAccess = {
    jira: { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], token: "jw" },
    azureDevOps: { org: "example", projects: ["Phoenix"], token: "aw" },
    mapping,
    problems: [],
  };

  it("writes to each connected tool that has a write token", () => {
    const result = writerConfig(access);
    expect(result.jira?.token).toBe("jw");
    expect(result.azureDevOps?.pat).toBe("aw");
    expect(result.mapping).toBe(mapping);
    expect(result.notes).toEqual([]);
  });

  it("keeps a tool read-only without a write token, and says why", () => {
    const noToken = "Azure DevOps has no write token, so its items are read-only here. Add one in Settings, under Connections to change them from the app.";
    const result = writerConfig({ jira: access.jira!, azureDevOps: { org: "example", projects: ["Phoenix"] }, mapping, problems: [noToken] });
    expect(result.jira?.token).toBe("jw");
    expect(result.azureDevOps).toBeUndefined();
    expect(result.notes).toEqual([noToken]);
  });

  it("keeps a tool read-only when its write token is saved but its part of the mapping is missing", () => {
    const { azureDevOps: _ado, ...jiraOnly } = mapping;
    const result = writerConfig({ ...access, mapping: jiraOnly });
    expect(result.jira?.token).toBe("jw");
    expect(result.azureDevOps).toBeUndefined();
    expect(result.notes.join("\n")).toContain("Azure DevOps has a write token, but it can't be changed from here yet. Azure DevOps's fields aren't known yet");
  });

  it("never throws: without a mapping nothing is written, and the notes say where to fill it in", () => {
    const { mapping: _mapping, ...bare } = access;
    const result = writerConfig(bare);
    expect(result.jira).toBeUndefined();
    expect(result.azureDevOps).toBeUndefined();
    expect(result.notes.join("\n")).toMatch(/Jira has a write token[\s\S]*Settings, under Mapping[\s\S]*Azure DevOps has a write token/);
  });

  it("takes no write token from the environment", () => {
    expect(writerEnvSchema.parse({ JIRA_WRITE_TOKEN: "env-jw", ADO_WRITE_PAT: "env-aw" })).toEqual({ CONNECTORS_MODE: "live" });
    const result = writerConfig({ problems: [] });
    expect(result.jira).toBeUndefined();
    expect(result.azureDevOps).toBeUndefined();
  });
});
