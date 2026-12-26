import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES, jobSchedulesSchema } from "./jobs";
import { foundIn, mappingFoundSchema, mappingSchema, NO_MAPPING, USUAL_KINDS, type MappingFound } from "./mapping";
import { aiOn, aiSettingsSchema, NO_AI } from "./settings";
import { SETTINGS_TO_START as SETTINGS } from "./connection-settings";
import type { Setting, SettingId, SettingsValues } from "./settings-list";
import {
  aiSettingsOf,
  connectedTools,
  DEFAULT_SETTINGS,
  foundSettings,
  isSettingId,
  jobSchedulesOf,
  mappingOf,
  modelKeySecretOf,
  myIdsOf,
  notificationSettingsOf,
  settingsChangeSchema,
  settingsConfirmSchema,
  settingsViewSchema,
  tokenDatesOf,
  tokenExpiryOf,
  tokenSecretOf,
  connectionNeeds,
  hasTokenSetting,
  unfinishedConnections,
  connectedOf,
  connectionsOfMeta,
  placeOfConnection,
  readSettings,
} from "./settings-values";

/** Each tool's connection under the tool's own name. */
const OWN = { jira: { name: "jira", tool: "jira" }, ado: { name: "azureDevOps", tool: "azure-devops" }, github: { name: "github", tool: "github" } } as const;

/** The values in use for a file with these lines, over what sluis found. */
function valuesOf(file: Partial<Record<SettingId, unknown>>, found: Partial<Record<SettingId, unknown>> = {}): SettingsValues {
  const resolved = readSettings({ file, found });
  expect(resolved.problems).toEqual([]);
  return resolved.values;
}

const JIRA = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] } as const;
const ADO = { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } as const;
const GITHUB = { "connections.github.projects": ["acme/1"] } as const;
const AT = "2030-01-01T08:00:00.000Z";

describe("the settings of a new installation", () => {
  it("are every setting's default, and the same as no file gives", () => {
    expect(DEFAULT_SETTINGS).toEqual(readSettings({}).values);
    expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual(Object.keys(SETTINGS).sort());
  });

  it("connect nothing, map nothing, ask no model, and run the jobs as they come", () => {
    expect(connectedTools(DEFAULT_SETTINGS)).toEqual([]);
    expect(connectedOf(DEFAULT_SETTINGS)).toEqual([]);
    expect(unfinishedConnections(DEFAULT_SETTINGS)).toEqual([]);
    expect(mappingOf(DEFAULT_SETTINGS, OWN.jira)).toEqual(NO_MAPPING);
    expect(mappingOf(DEFAULT_SETTINGS, OWN.ado)).toEqual(NO_MAPPING);
    expect(aiSettingsOf(DEFAULT_SETTINGS)).toEqual(NO_AI);
    expect(jobSchedulesOf(DEFAULT_SETTINGS)).toEqual(DEFAULT_JOB_SCHEDULES);
    expect(notificationSettingsOf(DEFAULT_SETTINGS)).toEqual({ kinds: { assigned: true, comment: true, agent: true, sync: true, terminal: true }, commentPreview: false });
    expect(myIdsOf(DEFAULT_SETTINGS)).toEqual([]);
  });

  it("knows a setting's id from a word that isn't one", () => {
    expect(isSettingId("connections.jira.address")).toBe(true);
    for (const word of ["jira", "jira.adress", "constructor", "toString", ""]) expect(isSettingId(word), word).toBe(false);
  });
});

describe("the connected tools", () => {
  it("has Jira once its address, the account's email and a project are set", () => {
    expect(placeOfConnection(valuesOf(JIRA), OWN.jira)).toEqual({ baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"] });
    expect(connectedTools(valuesOf(JIRA))).toEqual(["jira"]);
    for (const missing of Object.keys(JIRA) as (keyof typeof JIRA)[]) expect(placeOfConnection(valuesOf({ ...JIRA, [missing]: undefined }), OWN.jira), missing).toBeNull();
  });

  it("has Azure DevOps once its organization and a project are set", () => {
    expect(placeOfConnection(valuesOf(ADO), OWN.ado)).toEqual({ org: "example", projects: ["Phoenix"] });
    expect(connectedTools(valuesOf(ADO))).toEqual(["azure-devops"]);
    expect(placeOfConnection(valuesOf({ "connections.azureDevOps.organization": "example" }), OWN.ado)).toBeNull();
    expect(connectedTools(valuesOf({ ...JIRA, ...ADO }))).toEqual(["jira", "azure-devops"]);
  });

  it("has GitHub once a Project is set: it's github.com, so there's no address", () => {
    expect(placeOfConnection(valuesOf(GITHUB), OWN.github)).toEqual({ projects: ["acme/1"] });
    // A Project given by its address is kept as its owner and number.
    expect(placeOfConnection(valuesOf({ "connections.github.projects": ["https://github.com/orgs/acme/projects/1"] }), OWN.github)).toEqual({ projects: ["acme/1"] });
    expect(placeOfConnection(valuesOf({ "connections.github.me": "alex@example.com" }), OWN.github)).toBeNull();
  });

  it("holds no token: a connection is where to ask, and a token is a secret's", () => {
    expect(JSON.stringify(connectedOf(valuesOf({ ...JIRA, ...ADO, "connections.jira.readToken": "${secret:mine}" })))).not.toMatch(/secret|token/i);
  });
});

describe("what a connection still needs", () => {
  it("is all of it for a tool that isn't begun, which a saved token doesn't change, and nothing once it's connected", () => {
    expect(connectionNeeds(DEFAULT_SETTINGS, OWN.jira)).toEqual(["its address", "the account's email", "a project"]);
    expect(connectionNeeds(DEFAULT_SETTINGS, OWN.ado)).toEqual(["its organization", "a project"]);
    expect(connectionNeeds(DEFAULT_SETTINGS, OWN.github)).toEqual(["a Project"]);
    expect(connectionNeeds(valuesOf({ "connections.azureDevOps.organization": "example" }), OWN.ado)).toEqual(["a project"]);
    expect(connectionNeeds(valuesOf({ ...JIRA }), OWN.jira)).toEqual([]);
    expect(connectionNeeds(valuesOf(GITHUB), OWN.github)).toEqual([]);
  });
});

describe("the connections in use", () => {
  it("are every connected one, with its name, what it's called, its tool and where it is (M40)", () => {
    expect(connectedOf(DEFAULT_SETTINGS)).toEqual([]);
    expect(connectedOf(valuesOf({ ...JIRA, ...ADO, ...GITHUB, "connections.azureDevOps.title": "Ops" }))).toEqual([
      { name: "jira", title: "Jira", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"] },
      { name: "azureDevOps", title: "Ops", tool: "azure-devops", org: "example", projects: ["Phoenix"] },
      { name: "github", title: "GitHub", tool: "github", projects: ["acme/1"] },
    ]);
  });

  it("have a connection under a name of my own by that name, and none that isn't finished", () => {
    const work = { "connections.work.tool": "jira", "connections.work.address": "https://example.atlassian.net", "connections.work.email": "me@example.com" } as const;
    expect(connectedOf(valuesOf(work))).toEqual([]);
    expect(unfinishedConnections(valuesOf(work))).toEqual(["work isn't connected yet: it still needs a project. Add it in Settings, under Connections."]);
    expect(connectedOf(valuesOf({ ...work, "connections.work.title": "Work", "connections.work.projects": ["SHOP"] }))).toEqual([
      { name: "work", title: "Work", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"] },
    ]);
  });
});

describe("a connection that's begun and not finished", () => {
  it("says what Jira still lacks, and where to add it", () => {
    expect(unfinishedConnections(valuesOf({ "connections.jira.address": JIRA["connections.jira.address"] }))).toEqual([
      "Jira isn't connected yet: it still needs the account's email and a project. Add them in Settings, under Connections.",
    ]);
    expect(unfinishedConnections(valuesOf({ ...JIRA, "connections.jira.address": undefined }))).toEqual(["Jira isn't connected yet: it still needs its address. Add it in Settings, under Connections."]);
    expect(unfinishedConnections(valuesOf({ "connections.jira.projects": ["SHOP"] }))).toEqual([
      "Jira isn't connected yet: it still needs its address and the account's email. Add them in Settings, under Connections.",
    ]);
  });

  it("says what Azure DevOps still lacks", () => {
    expect(unfinishedConnections(valuesOf({ "connections.azureDevOps.organization": "example" }))).toEqual(["Azure DevOps isn't connected yet: it still needs a project. Add it in Settings, under Connections."]);
    expect(unfinishedConnections(valuesOf({ "connections.azureDevOps.projects": ["Phoenix"] }))).toEqual(["Azure DevOps isn't connected yet: it still needs its organization. Add it in Settings, under Connections."]);
  });

  it("says each tool's own, and nothing for one that's connected or not begun", () => {
    expect(unfinishedConnections(valuesOf({ ...JIRA, ...ADO }))).toEqual([]);
    expect(unfinishedConnections(valuesOf({ "connections.jira.email": "me@example.com", "connections.azureDevOps.organization": "example" }))).toHaveLength(2);
    // A token's name or who I am doesn't begin a connection.
    expect(unfinishedConnections(valuesOf({ "connections.jira.readToken": "${secret:mine}", "connections.jira.me": "me@example.com" }))).toEqual([]);
  });
});

describe("the secret a setting names", () => {
  it("is the usual one for each token and key to start with, a write token's for changing", () => {
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.jira, "read")).toEqual({ id: "connections.jira.readToken", name: "jira.read", use: "read" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.jira, "write")).toEqual({ id: "connections.jira.writeToken", name: "jira.write", use: "write" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.ado, "read")).toEqual({ id: "connections.azureDevOps.readToken", name: "azure-devops.read", use: "read" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.ado, "write")).toEqual({ id: "connections.azureDevOps.writeToken", name: "azure-devops.write", use: "write" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.github, "read")).toEqual({ id: "connections.github.readToken", name: "github.read", use: "read" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, OWN.github, "write")).toEqual({ id: "connections.github.writeToken", name: "github.write", use: "write" });
    expect([hasTokenSetting("github", "read"), hasTokenSetting("github", "write"), hasTokenSetting("jira", "write")]).toEqual([true, true, true]);
    expect(modelKeySecretOf(DEFAULT_SETTINGS, "chat")).toEqual({ id: "ai.chat.key", name: "chat.key", use: "read" });
    expect(modelKeySecretOf(DEFAULT_SETTINGS, "embeddings")).toEqual({ id: "ai.duplicates.embeddingsKey", name: "embeddings.key", use: "read" });
  });

  it("is one of my own naming when the file names it, for the use the setting has and not the name's", () => {
    const values = valuesOf({ "connections.jira.writeToken": "${secret:work-laptop}", "connections.azureDevOps.readToken": "${secret:jira.write}", "ai.chat.key": "${secret:openrouter}" });
    expect(tokenSecretOf(values, OWN.jira, "write")).toEqual({ id: "connections.jira.writeToken", name: "work-laptop", use: "write" });
    expect(tokenSecretOf(values, OWN.ado, "read")).toEqual({ id: "connections.azureDevOps.readToken", name: "jira.write", use: "read" });
    expect(modelKeySecretOf(values, "chat")?.name).toBe("openrouter");
    // The others stay as they were.
    expect(tokenSecretOf(values, OWN.jira, "read")?.name).toBe("jira.read");
  });
});

describe("when tokens run out", () => {
  const secrets = [
    { name: "jira.read", expiresAt: "2027-03-01" },
    { name: "jira.write", expiresAt: "2027-01-15" },
    { name: "azure-devops.read", expiresAt: null },
    { name: "azure-devops.write", expiresAt: "2026-12-24" },
    { name: "spare", expiresAt: "2026-12-12" },
  ];

  it("is the day of the secret each token of a connected tool is taken from", () => {
    expect(tokenDatesOf(valuesOf({ ...JIRA, ...ADO }), secrets)).toEqual([
      { connection: "jira", title: "Jira", tool: "jira", token: "read", date: "2027-03-01" },
      { connection: "jira", title: "Jira", tool: "jira", token: "write", date: "2027-01-15" },
      { connection: "azureDevOps", title: "Azure DevOps", tool: "azure-devops", token: "write", date: "2026-12-24" },
    ]);
  });

  it("leaves out a tool that isn't connected, a secret without a day, and one that isn't saved", () => {
    expect(tokenDatesOf(valuesOf(JIRA), secrets).map((token) => token.tool)).toEqual(["jira", "jira"]);
    expect(tokenDatesOf(DEFAULT_SETTINGS, secrets)).toEqual([]);
    expect(tokenDatesOf(valuesOf({ ...JIRA, ...ADO }), [])).toEqual([]);
  });

  it("follows the setting to a secret of my own naming", () => {
    expect(tokenDatesOf(valuesOf({ ...JIRA, "connections.jira.readToken": "${secret:spare}" }), secrets)).toEqual([
      { connection: "jira", title: "Jira", tool: "jira", token: "read", date: "2026-12-12" },
      { connection: "jira", title: "Jira", tool: "jira", token: "write", date: "2027-01-15" },
    ]);
  });

  it("gives the banner the earlier of a connection's two days", () => {
    const dates = tokenDatesOf(valuesOf({ ...JIRA, ...ADO }), secrets);
    expect([tokenExpiryOf(dates, "jira"), tokenExpiryOf(dates, "azureDevOps"), tokenExpiryOf(dates, "github")]).toEqual(["2027-01-15", "2026-12-24", null]);
    expect(tokenExpiryOf([], "jira")).toBeNull();
  });

  it("is each connection's own, for two of a tool, as the app's meta tells them", () => {
    const work = { "connections.work.tool": "jira", "connections.work.title": "Work", "connections.work.address": "https://work.atlassian.net", "connections.work.email": "me@example.com", "connections.work.projects": ["OPS"] } as const;
    const values = valuesOf({ ...JIRA, ...work });
    const dates = tokenDatesOf(values, [...secrets, { name: "work.read", expiresAt: "2026-12-30" }]);
    expect(dates.map((token) => `${token.connection} ${token.token} ${token.date}`)).toEqual(["jira read 2027-03-01", "jira write 2027-01-15", "work read 2026-12-30"]);
    expect(connectionsOfMeta(values, dates, [{ name: "work", tool: "jira" }])).toEqual([
      { name: "jira", tool: "jira", title: "Jira", writable: false, tokenExpiry: "2027-01-15" },
      { name: "work", tool: "jira", title: "Work", writable: true, tokenExpiry: "2026-12-30" },
    ]);
    // On sample data nothing is connected, and the pretend tools the api can change are told all the same.
    expect(connectionsOfMeta(valuesOf({}), [], [{ name: "jira", tool: "jira" }, { name: "azureDevOps", tool: "azure-devops" }])).toEqual([
      { name: "jira", tool: "jira", title: "Jira", writable: true, tokenExpiry: null },
      { name: "azureDevOps", tool: "azure-devops", title: "Azure DevOps", writable: true, tokenExpiry: null },
    ]);
  });
});

describe("who I am in each tool", () => {
  it("is whom I chose in the file, else whom the read token belongs to, each person once", () => {
    const found = { "connections.jira.me": "sanne@example.com", "connections.azureDevOps.me": "sanne@example.com" };
    expect(myIdsOf(valuesOf({}, found))).toEqual(["sanne@example.com"]);
    expect(myIdsOf(valuesOf({ "connections.jira.me": "tom@example.com" }, found))).toEqual(["tom@example.com", "sanne@example.com"]);
    expect(myIdsOf(valuesOf({ "connections.azureDevOps.me": "sanne@example.com" }))).toEqual(["sanne@example.com"]);
    expect(myIdsOf(valuesOf({}, { ...found, "connections.github.me": "github-user:sanne" }))).toEqual(["sanne@example.com", "github-user:sanne"]);
  });
});

describe("the mapping the readers and writers take", () => {
  const jiraFields = { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10020" } as const;

  it("has Jira's part once its story points and sprint fields are known", () => {
    expect(mappingOf(valuesOf(jiraFields), OWN.jira)).toEqual({
      jira: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", kinds: {}, priorities: {} },
      jiraBoards: [],
    });
    expect(mappingOf(valuesOf({ "mapping.jira.storyPointsField": "customfield_10016" }), OWN.jira).jira).toBeUndefined();
    expect(mappingOf(valuesOf({ "mapping.jira.sprintField": "customfield_10020" }), OWN.jira).jira).toBeUndefined();
  });

  it("takes the rest of Jira's lines along, a start date field only when there is one", () => {
    const mapping = mappingOf(
      valuesOf({
        ...jiraFields,
        "mapping.jira.rankField": "customfield_10100",
        "mapping.jira.startDateField": "customfield_10015",
        "mapping.jira.kinds": { Defect: "bug" },
        "mapping.jira.priorities": { Highest: 1 },
        "mapping.jira.boards": [43, 12],
      }),
      OWN.jira,
    );
    expect(mapping.jira).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10100",
      startDateField: "customfield_10015",
      kinds: { Defect: "bug" },
      priorities: { Highest: 1 },
    });
    expect(mapping.jiraBoards).toEqual([43, 12]);
    expect(mappingOf(valuesOf(jiraFields), OWN.jira).jira).not.toHaveProperty("startDateField");
  });

  it("has Azure DevOps's part once its story points field is known, with the usual dates until I say otherwise", () => {
    expect(mappingOf(valuesOf({ "mapping.azureDevOps.storyPointsField": "Microsoft.VSTS.Scheduling.Effort" }), OWN.ado).azureDevOps).toEqual({
      storyPointsField: ["Microsoft.VSTS.Scheduling.Effort"],
      kinds: {},
      resolvedStatus: "in_progress",
      startDateField: "Microsoft.VSTS.Scheduling.StartDate",
      endDateFields: ["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"],
      timeZone: "Europe/Amsterdam",
      boards: [],
    });
    const mine = mappingOf(
      valuesOf({
        "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints"],
        "mapping.azureDevOps.resolvedStatus": "done",
        "mapping.azureDevOps.timeZone": "Europe/London",
        "mapping.azureDevOps.boards": [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }],
      }),
      OWN.ado,
    );
    expect(mine.azureDevOps).toMatchObject({ resolvedStatus: "done", timeZone: "Europe/London", boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] });
    expect(mine.jira).toBeUndefined();
  });

  it("has GitHub's part as soon as a Project is set: every line has an answer when it's left out", () => {
    expect(mappingOf(valuesOf(GITHUB), OWN.github).github).toEqual({ kinds: {}, statuses: {} });
    const mine = { "mapping.github.kinds": { Incident: "bug" }, "mapping.github.statuses": { Triage: "todo" } } as const;
    expect(mappingOf(valuesOf({ ...GITHUB, ...mine }), OWN.github).github).toEqual({ kinds: { Incident: "bug" }, statuses: { Triage: "todo" } });
  });

  it("reads boards of Jira even before its fields are known: which are read is mine to say", () => {
    expect(mappingOf(valuesOf({ "mapping.jira.boards": [43] }), OWN.jira)).toEqual({ jiraBoards: [43] });
  });

  it("is a mapping as its own check reads it, with the part of the connection's tool and no other", () => {
    const values = valuesOf({ ...jiraFields, "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.Effort"], "mapping.jira.boards": [43] });
    for (const ref of [OWN.jira, OWN.ado]) expect(mappingSchema.parse(mappingOf(values, ref))).toEqual(mappingOf(values, ref));
    expect(Object.keys(mappingOf(values, OWN.jira)).sort()).toEqual(["jira", "jiraBoards"]);
    expect(Object.keys(mappingOf(values, OWN.ado)).sort()).toEqual(["azureDevOps", "jiraBoards"]);
  });

  it("is each connection's own: two of a tool map their own fields (M40)", () => {
    const values = valuesOf({ ...jiraFields, "connections.work.tool": "jira", "mapping.work.storyPointsField": "customfield_10300", "mapping.work.sprintField": "customfield_10301", "mapping.work.boards": [7] });
    expect(mappingOf(values, OWN.jira)).toMatchObject({ jira: { storyPointsField: "customfield_10016" }, jiraBoards: [] });
    expect(mappingOf(values, { name: "work", tool: "jira" })).toMatchObject({ jira: { storyPointsField: "customfield_10300", sprintField: "customfield_10301" }, jiraBoards: [7] });
  });
});

describe("what sluis found in the tools, as the layer under the file", () => {
  const mapping: MappingFound = {
    jira: {
      tool: "jira",
      at: AT,
      problems: [],
      storyPoints: [
        { id: "customfield_10016", name: "Story point estimate" },
        { id: "customfield_10028", name: "Story Points" },
      ],
      sprint: [{ id: "customfield_10020", name: "Sprint" }],
      rank: [{ id: "customfield_10019", name: "Rank" }],
      startDate: [{ id: "customfield_10015", name: "Start date" }],
      boards: [{ id: 43, name: "SHOP support", type: "kanban", project: "SHOP" }],
    },
    azureDevOps: { tool: "azure-devops", at: AT, problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"], boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] },
  };

  const jiraFound = foundIn(mapping, "jira", "jira")!;
  const adoFound = foundIn(mapping, "azureDevOps", "azure-devops")!;

  it("is kept by connection: what's found in one of my own naming is that connection's lines (M40)", () => {
    expect(foundSettings({ mapping: { work: jiraFound, jira: { ...jiraFound, sprint: [{ id: "customfield_10777", name: "Sprint" }] } }, me: { work: "me@work.example" } })).toMatchObject({
      "mapping.work.sprintField": "customfield_10020",
      "mapping.jira.sprintField": "customfield_10777",
      "connections.work.me": "me@work.example",
    });
    // What was stored before a part said its tool reads as the connection named after that tool.
    const { tool: _tool, ...untagged } = jiraFound;
    expect(mappingFoundSchema.parse({ jira: untagged })).toEqual({ jira: jiraFound });
  });

  it("is the first field of each kind in Jira, every estimate field of Azure DevOps, Bug as a bug, and the read token's owner as me", () => {
    expect(foundSettings({ mapping, me: { jira: "me@example.com", azureDevOps: "me@example.org" } })).toEqual({
      "mapping.jira.storyPointsField": "customfield_10016",
      "mapping.jira.sprintField": "customfield_10020",
      "mapping.jira.rankField": "customfield_10019",
      "mapping.jira.startDateField": "customfield_10015",
      "mapping.jira.kinds": USUAL_KINDS,
      "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"],
      "mapping.azureDevOps.kinds": USUAL_KINDS,
      "connections.jira.me": "me@example.com",
      "connections.azureDevOps.me": "me@example.org",
    });
  });

  it("is the read token's owner as me in GitHub, and nothing of its mapping: that has its answers without a look", () => {
    const github = { tool: "github" as const, at: AT, problems: [], statuses: ["Todo", "In Progress", "Done"], types: ["Task", "Bug", "Feature"] };
    expect(foundSettings({ mapping: { github }, me: { github: "alex@example.com" } })).toEqual({ "connections.github.me": "alex@example.com" });
    expect(foundSettings({ mapping: { github }, me: {} })).toEqual({});
  });

  it("picks no board: that's mine", () => {
    expect(Object.keys(foundSettings({ mapping, me: {} })).filter((id) => id.endsWith("boards"))).toEqual([]);
  });

  it("leaves out what a tool didn't offer, and a tool nobody looked in", () => {
    const little = foundSettings({ mapping: { jira: { ...jiraFound, storyPoints: [], rank: [], startDate: [] }, azureDevOps: { ...adoFound, storyPoints: [] } }, me: { jira: null } });
    expect(little).toEqual({ "mapping.jira.sprintField": "customfield_10020", "mapping.jira.kinds": USUAL_KINDS, "mapping.azureDevOps.kinds": USUAL_KINDS });
    expect(foundSettings({ mapping: {}, me: {} })).toEqual({});
  });

  it("names only settings there are, with values that pass their checks", () => {
    const found = foundSettings({ mapping, me: { jira: "me@example.com", azureDevOps: "me@example.org" } });
    for (const [id, value] of Object.entries(found)) {
      expect(isSettingId(id), id).toBe(true);
      expect((SETTINGS[id] as Setting).schema.safeParse(value).success, id).toBe(true);
    }
  });

  it("makes a mapping by itself, and gives way to a line of mine in the file", () => {
    const found = foundSettings({ mapping, me: { jira: "bot@example.com" } });
    const byItself = readSettings({ found });
    expect(byItself.from["mapping.jira.sprintField"]).toBe("found");
    expect(mappingOf(byItself.values, OWN.jira)).toEqual({
      jira: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", startDateField: "customfield_10015", kinds: { Bug: "bug" }, priorities: {} },
      jiraBoards: [],
    });
    expect(mappingOf(byItself.values, OWN.ado)).toEqual({
      azureDevOps: expect.objectContaining({ storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"], kinds: { Bug: "bug" } }),
      jiraBoards: [],
    });
    expect(myIdsOf(byItself.values)).toEqual(["bot@example.com"]);

    const mine = readSettings({ found, file: { "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.kinds": {}, "connections.jira.me": "me@example.com" } }).values;
    expect(mappingOf(mine, OWN.jira).jira).toMatchObject({ storyPointsField: "customfield_10028", sprintField: "customfield_10020", kinds: {} });
    expect(myIdsOf(mine)).toEqual(["me@example.com"]);
  });
});

describe("AI as its users take it", () => {
  const chat = { "ai.chat.address": "http://localhost:8080/v1", "ai.chat.model": "qwen" } as const;

  it("has a model once its address and its name are set", () => {
    expect(aiSettingsOf(valuesOf(chat))).toEqual({
      chat: { baseUrl: "http://localhost:8080/v1", model: "qwen", reasoningEffort: "low", judgeEffort: "off" },
      embeddings: null,
      duplicates: false,
    });
    expect(aiSettingsOf(valuesOf({ "ai.chat.address": chat["ai.chat.address"] })).chat).toBeNull();
    expect(aiSettingsOf(valuesOf({ "ai.chat.model": "qwen" })).chat).toBeNull();
    expect(aiSettingsOf(valuesOf({ ...chat, "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "bge-m3" })).embeddings).toEqual({ baseUrl: "http://localhost:8081/v1", model: "bge-m3" });
    expect(aiSettingsOf(valuesOf({ ...chat, "ai.duplicates.embeddingsModel": "bge-m3" })).embeddings).toBeNull();
  });

  it("has no embeddings model while AI is off, so nothing asks one (hard rule 10)", () => {
    expect(aiSettingsOf(valuesOf({ "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "bge-m3", "ai.duplicates.enabled": true }))).toEqual({ chat: null, embeddings: null, duplicates: true });
  });

  it("takes how much the chat model thinks, and the judge's from the duplicates' settings", () => {
    const ai = aiSettingsOf(valuesOf({ ...chat, "ai.chat.effort": "high", "ai.duplicates.enabled": true, "ai.duplicates.judgeEffort": "medium" }));
    expect(ai.chat).toMatchObject({ reasoningEffort: "high", judgeEffort: "medium" });
    expect(ai.duplicates).toBe(true);
  });

  it("is what its own check reads, holds no key, and is on with a chat model and off without one: there's no switch", () => {
    const ai = aiSettingsOf(valuesOf({ ...chat, "ai.chat.key": "${secret:openrouter}", "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "bge-m3" }));
    expect(aiSettingsSchema.parse(ai)).toEqual(ai);
    expect(JSON.stringify(ai)).not.toMatch(/secret|key/i);
    expect(aiOn(ai)).toBe(true);
    // The address alone, or the name alone, is no model yet; nor is an embeddings model one to talk to.
    expect(aiOn(aiSettingsOf(valuesOf({ "ai.chat.address": chat["ai.chat.address"] })))).toBe(false);
    expect(aiOn(aiSettingsOf(valuesOf({ "ai.chat.model": "qwen" })))).toBe(false);
    expect(aiOn(aiSettingsOf(valuesOf({ "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "bge-m3" })))).toBe(false);
    expect(aiOn(aiSettingsOf(DEFAULT_SETTINGS))).toBe(false);
    expect(Object.keys(SETTINGS)).not.toContain("ai.enabled");
    expect(Object.keys(SETTINGS)).not.toContain("terminals.enabled");
  });
});

describe("the jobs on a clock", () => {
  it("run when their lines say, each on or off by its own", () => {
    const schedules = jobSchedulesOf(valuesOf({ "jobs.syncChanges.everyMinutes": 10, "jobs.fullSync.enabled": false, "jobs.fullSync.at": "03:17", "jobs.dailyCheck.at": "07:30" }));
    expect(schedules).toEqual({ poll: { on: true, everyMinutes: 10 }, full: { on: false, at: "03:17" }, notifyDaily: { on: true, at: "07:30" } });
    expect(jobSchedulesSchema.parse(schedules)).toEqual(schedules);
  });
});

describe("the notifications that show", () => {
  it("are each kind's own line, and the comment's first words only when asked", () => {
    expect(notificationSettingsOf(valuesOf({ "notifications.comment": false, "notifications.sync": false, "notifications.commentPreview": true }))).toEqual({
      kinds: { assigned: true, comment: false, agent: true, sync: false, terminal: true },
      commentPreview: true,
    });
  });
});

describe("what the page gets and sends", () => {
  const view = {
    file: "/data/settings.jsonc",
    canOpen: true,
    sampleData: false,
    values: { "connections.jira.address": "https://example.atlassian.net", "jobs.fullSync.at": "02:00" },
    from: { "connections.jira.address": "file", "jobs.fullSync.at": "default", "connections.jira.me": "found" },
    withoutFile: { "jobs.fullSync.at": "02:00" },
    problems: [
      { kind: "held", id: "connections.jira.address", message: "connections.jira.address was changed outside sluis." },
      { kind: "syntax", line: 3, message: "Line 3 can't be read." },
    ],
    held: { "connections.jira.address": "https://elsewhere.example" },
    mappingFound: { azureDevOps: { at: AT } },
  };

  it("reads the settings' view, with what's held and what was found filled in", () => {
    const parsed = settingsViewSchema.parse(view);
    expect(parsed).toMatchObject({ ...view, mappingFound: { azureDevOps: { at: AT, problems: [], storyPoints: [], boards: [] } } });
    // A sluis that can't open the file's editor needn't say so.
    const { canOpen: _canOpen, ...rest } = view;
    expect(settingsViewSchema.parse(rest).canOpen).toBe(false);
  });

  it("refuses a view with a kind of problem or a layer it doesn't know, or without what's held", () => {
    expect(settingsViewSchema.safeParse({ ...view, problems: [{ kind: "odd", message: "x" }] }).success).toBe(false);
    expect(settingsViewSchema.safeParse({ ...view, from: { "connections.jira.address": "env" } }).success).toBe(false);
    const { held: _held, ...withoutHeld } = view;
    expect(settingsViewSchema.safeParse(withoutHeld).success).toBe(false);
  });

  it("takes a change as lines to write and ids to take out, either left out, and nothing else", () => {
    expect(settingsChangeSchema.parse({})).toEqual({ set: {}, reset: [] });
    expect(settingsChangeSchema.parse({ set: { "connections.jira.projects": ["SHOP"], "connections.jira.me": null }, reset: ["jobs.fullSync.at"] })).toEqual({ set: { "connections.jira.projects": ["SHOP"], "connections.jira.me": null }, reset: ["jobs.fullSync.at"] });
    expect(settingsChangeSchema.safeParse({ set: {}, remove: ["jobs.fullSync.at"] }).success).toBe(false);
    expect(settingsChangeSchema.safeParse({ set: ["connections.jira.projects"] }).success).toBe(false);
    expect(settingsChangeSchema.safeParse({ reset: [7] }).success).toBe(false);
  });

  it("takes a yes to held settings by id, at least one, and nothing else", () => {
    // A yes names each setting with what its line said when the page showed it.
    expect(settingsConfirmSchema.parse({ lines: { "connections.jira.address": "https://elsewhere.example" } })).toEqual({ lines: { "connections.jira.address": "https://elsewhere.example" } });
    expect(settingsConfirmSchema.safeParse({ lines: {} }).error?.issues[0]?.message).toBe("Name at least one setting to use.");
    expect(settingsConfirmSchema.safeParse({}).success).toBe(false);
    // By id alone it's no yes: it could land on a value nobody looked at.
    expect(settingsConfirmSchema.safeParse({ ids: ["connections.jira.address"] }).success).toBe(false);
  });
});
