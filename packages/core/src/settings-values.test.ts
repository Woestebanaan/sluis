import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES, jobSchedulesSchema } from "./jobs";
import { mappingSchema, NO_MAPPING, USUAL_KINDS, type MappingFound } from "./mapping";
import { RESET_PARTS } from "./reset";
import { aiOn, aiSettingsSchema, NO_AI } from "./settings";
import { resolveSettings } from "./settings-layers";
import { SETTINGS, settingSection, type Setting, type SettingId, type SettingsValues } from "./settings-list";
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
  secretsResetBy,
  settingsChangeSchema,
  settingsConfirmSchema,
  settingsResetBy,
  settingsViewSchema,
  tokenDatesOf,
  tokenExpiryOf,
  tokenSecretOf,
  connectionNeeds,
  listWords,
  unfinishedConnections,
} from "./settings-values";

/** The values in use for a file with these lines, over what sluis found. */
function valuesOf(file: Partial<Record<SettingId, unknown>>, found: Partial<Record<SettingId, unknown>> = {}): SettingsValues {
  const resolved = resolveSettings(SETTINGS, { file, found });
  expect(resolved.problems).toEqual([]);
  return resolved.values;
}

const JIRA = { "connections.jira.address": "https://example.atlassian.net", "connections.jira.email": "me@example.com", "connections.jira.projects": ["SHOP"] } as const;
const ADO = { "connections.azureDevOps.organization": "example", "connections.azureDevOps.projects": ["Phoenix"] } as const;
const AT = "2030-01-01T08:00:00.000Z";

describe("the settings of a new installation", () => {
  it("are every setting's default, and the same as no file gives", () => {
    expect(DEFAULT_SETTINGS).toEqual(resolveSettings(SETTINGS, {}).values);
    expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual(Object.keys(SETTINGS).sort());
  });

  it("connect nothing, map nothing, ask no model, and run the jobs as they come", () => {
    expect(connectedTools(DEFAULT_SETTINGS)).toEqual({ jira: null, azureDevOps: null });
    expect(unfinishedConnections(DEFAULT_SETTINGS)).toEqual([]);
    expect(mappingOf(DEFAULT_SETTINGS)).toEqual(NO_MAPPING);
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
    expect(connectedTools(valuesOf(JIRA))).toEqual({ jira: { baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"] }, azureDevOps: null });
    for (const missing of Object.keys(JIRA) as (keyof typeof JIRA)[]) expect(connectedTools(valuesOf({ ...JIRA, [missing]: undefined })).jira, missing).toBeNull();
  });

  it("has Azure DevOps once its organization and a project are set", () => {
    expect(connectedTools(valuesOf(ADO))).toEqual({ jira: null, azureDevOps: { org: "example", projects: ["Phoenix"] } });
    expect(connectedTools(valuesOf({ "connections.azureDevOps.organization": "example" })).azureDevOps).toBeNull();
    expect(connectedTools(valuesOf({ ...JIRA, ...ADO }))).toMatchObject({ jira: { projects: ["SHOP"] }, azureDevOps: { org: "example" } });
  });

  it("holds no token: a connection is where to ask, and a token is a secret's", () => {
    expect(JSON.stringify(connectedTools(valuesOf({ ...JIRA, ...ADO, "connections.jira.readToken": "${secret:mine}" })))).not.toMatch(/secret|token/i);
  });
});

describe("what a connection still needs", () => {
  it("is all of it for a tool that isn't begun, which a saved token doesn't change, and nothing once it's connected", () => {
    expect(connectionNeeds(DEFAULT_SETTINGS)).toEqual({ jira: ["its address", "the account's email", "a project"], azureDevOps: ["its organization", "a project"] });
    expect(connectionNeeds(valuesOf({ "connections.azureDevOps.organization": "example" }))).toMatchObject({ azureDevOps: ["a project"] });
    expect(connectionNeeds(valuesOf({ ...JIRA }))).toMatchObject({ jira: [] });
  });

  it("is said as a sentence would have it", () => {
    expect(listWords([])).toBe("");
    expect(listWords(["a project"])).toBe("a project");
    expect(listWords(connectionNeeds(DEFAULT_SETTINGS).azureDevOps)).toBe("its organization and a project");
    expect(listWords(connectionNeeds(DEFAULT_SETTINGS).jira)).toBe("its address, the account's email and a project");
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
    expect(tokenSecretOf(DEFAULT_SETTINGS, "jira", "read")).toEqual({ id: "connections.jira.readToken", name: "jira.read", use: "read" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, "jira", "write")).toEqual({ id: "connections.jira.writeToken", name: "jira.write", use: "write" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, "azure-devops", "read")).toEqual({ id: "connections.azureDevOps.readToken", name: "azure-devops.read", use: "read" });
    expect(tokenSecretOf(DEFAULT_SETTINGS, "azure-devops", "write")).toEqual({ id: "connections.azureDevOps.writeToken", name: "azure-devops.write", use: "write" });
    expect(modelKeySecretOf(DEFAULT_SETTINGS, "chat")).toEqual({ id: "ai.chat.key", name: "chat.key", use: "read" });
    expect(modelKeySecretOf(DEFAULT_SETTINGS, "embeddings")).toEqual({ id: "ai.duplicates.embeddingsKey", name: "embeddings.key", use: "read" });
  });

  it("is one of my own naming when the file names it, for the use the setting has and not the name's", () => {
    const values = valuesOf({ "connections.jira.writeToken": "${secret:work-laptop}", "connections.azureDevOps.readToken": "${secret:jira.write}", "ai.chat.key": "${secret:openrouter}" });
    expect(tokenSecretOf(values, "jira", "write")).toEqual({ id: "connections.jira.writeToken", name: "work-laptop", use: "write" });
    expect(tokenSecretOf(values, "azure-devops", "read")).toEqual({ id: "connections.azureDevOps.readToken", name: "jira.write", use: "read" });
    expect(modelKeySecretOf(values, "chat")?.name).toBe("openrouter");
    // The others stay as they were.
    expect(tokenSecretOf(values, "jira", "read")?.name).toBe("jira.read");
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
      { tool: "jira", token: "read", date: "2027-03-01" },
      { tool: "jira", token: "write", date: "2027-01-15" },
      { tool: "azure-devops", token: "write", date: "2026-12-24" },
    ]);
  });

  it("leaves out a tool that isn't connected, a secret without a day, and one that isn't saved", () => {
    expect(tokenDatesOf(valuesOf(JIRA), secrets).map((token) => token.tool)).toEqual(["jira", "jira"]);
    expect(tokenDatesOf(DEFAULT_SETTINGS, secrets)).toEqual([]);
    expect(tokenDatesOf(valuesOf({ ...JIRA, ...ADO }), [])).toEqual([]);
  });

  it("follows the setting to a secret of my own naming", () => {
    expect(tokenDatesOf(valuesOf({ ...JIRA, "connections.jira.readToken": "${secret:spare}" }), secrets)).toEqual([
      { tool: "jira", token: "read", date: "2026-12-12" },
      { tool: "jira", token: "write", date: "2027-01-15" },
    ]);
  });

  it("gives the banner the earlier of a tool's two days", () => {
    expect(tokenExpiryOf(tokenDatesOf(valuesOf({ ...JIRA, ...ADO }), secrets))).toEqual({ jira: "2027-01-15", azureDevOps: "2026-12-24" });
    expect(tokenExpiryOf([])).toEqual({ jira: null, azureDevOps: null });
  });
});

describe("who I am in each tool", () => {
  it("is whom I chose in the file, else whom the read token belongs to, each person once", () => {
    const found = { "connections.jira.me": "sanne@example.com", "connections.azureDevOps.me": "sanne@example.com" };
    expect(myIdsOf(valuesOf({}, found))).toEqual(["sanne@example.com"]);
    expect(myIdsOf(valuesOf({ "connections.jira.me": "tom@example.com" }, found))).toEqual(["tom@example.com", "sanne@example.com"]);
    expect(myIdsOf(valuesOf({ "connections.azureDevOps.me": "sanne@example.com" }))).toEqual(["sanne@example.com"]);
  });
});

describe("the mapping the readers and writers take", () => {
  const jiraFields = { "mapping.jira.storyPointsField": "customfield_10016", "mapping.jira.sprintField": "customfield_10020" } as const;

  it("has Jira's part once its story points and sprint fields are known", () => {
    expect(mappingOf(valuesOf(jiraFields))).toEqual({
      jira: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", kinds: {}, priorities: {} },
      jiraBoards: [],
    });
    expect(mappingOf(valuesOf({ "mapping.jira.storyPointsField": "customfield_10016" })).jira).toBeUndefined();
    expect(mappingOf(valuesOf({ "mapping.jira.sprintField": "customfield_10020" })).jira).toBeUndefined();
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
    expect(mappingOf(valuesOf(jiraFields)).jira).not.toHaveProperty("startDateField");
  });

  it("has Azure DevOps's part once its story points field is known, with the usual dates until I say otherwise", () => {
    expect(mappingOf(valuesOf({ "mapping.azureDevOps.storyPointsField": "Microsoft.VSTS.Scheduling.Effort" })).azureDevOps).toEqual({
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
    );
    expect(mine.azureDevOps).toMatchObject({ resolvedStatus: "done", timeZone: "Europe/London", boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] });
    expect(mine.jira).toBeUndefined();
  });

  it("reads boards of Jira even before its fields are known: which are read is mine to say", () => {
    expect(mappingOf(valuesOf({ "mapping.jira.boards": [43] }))).toEqual({ jiraBoards: [43] });
  });

  it("is a mapping as its own check reads it", () => {
    const mapping = mappingOf(valuesOf({ ...jiraFields, "mapping.azureDevOps.storyPointsField": ["Microsoft.VSTS.Scheduling.Effort"], "mapping.jira.boards": [43] }));
    expect(mappingSchema.parse(mapping)).toEqual(mapping);
  });
});

describe("what sluis found in the tools, as the layer under the file", () => {
  const mapping: MappingFound = {
    jira: {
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
    azureDevOps: { at: AT, problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"], boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] },
  };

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

  it("picks no board: that's mine", () => {
    expect(Object.keys(foundSettings({ mapping, me: {} })).filter((id) => id.endsWith("boards"))).toEqual([]);
  });

  it("leaves out what a tool didn't offer, and a tool nobody looked in", () => {
    const little = foundSettings({ mapping: { jira: { ...mapping.jira!, storyPoints: [], rank: [], startDate: [] }, azureDevOps: { ...mapping.azureDevOps!, storyPoints: [] } }, me: { jira: null } });
    expect(little).toEqual({ "mapping.jira.sprintField": "customfield_10020", "mapping.jira.kinds": USUAL_KINDS, "mapping.azureDevOps.kinds": USUAL_KINDS });
    expect(foundSettings({ mapping: {}, me: {} })).toEqual({});
  });

  it("names only settings there are, with values that pass their checks", () => {
    const found = foundSettings({ mapping, me: { jira: "me@example.com", azureDevOps: "me@example.org" } });
    for (const [id, value] of Object.entries(found)) {
      expect(isSettingId(id), id).toBe(true);
      expect((SETTINGS[id as SettingId] as Setting).schema.safeParse(value).success, id).toBe(true);
    }
  });

  it("makes a mapping by itself, and gives way to a line of mine in the file", () => {
    const found = foundSettings({ mapping, me: { jira: "bot@example.com" } });
    const byItself = resolveSettings(SETTINGS, { found });
    expect(byItself.from["mapping.jira.sprintField"]).toBe("found");
    expect(mappingOf(byItself.values)).toEqual({
      jira: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", startDateField: "customfield_10015", kinds: { Bug: "bug" }, priorities: {} },
      azureDevOps: expect.objectContaining({ storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"], kinds: { Bug: "bug" } }),
      jiraBoards: [],
    });
    expect(myIdsOf(byItself.values)).toEqual(["bot@example.com"]);

    const mine = resolveSettings(SETTINGS, { found, file: { "mapping.jira.storyPointsField": "customfield_10028", "mapping.jira.kinds": {}, "connections.jira.me": "me@example.com" } }).values;
    expect(mappingOf(mine).jira).toMatchObject({ storyPointsField: "customfield_10028", sprintField: "customfield_10020", kinds: {} });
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
    expect(aiSettingsOf(valuesOf({ "ai.duplicates.embeddingsAddress": "http://localhost:8081/v1", "ai.duplicates.embeddingsModel": "bge-m3" })).embeddings).toEqual({ baseUrl: "http://localhost:8081/v1", model: "bge-m3" });
    expect(aiSettingsOf(valuesOf({ "ai.duplicates.embeddingsModel": "bge-m3" })).embeddings).toBeNull();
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

describe("what a reset takes out", () => {
  const sectionOf = (id: SettingId) => settingSection(id);

  it("takes the connections with the mapping, AI with its models and the duplicates, and the jobs' clocks", () => {
    expect(new Set(settingsResetBy(["connections"]).map(sectionOf))).toEqual(new Set(["connections", "mapping"]));
    expect(settingsResetBy(["connections"])).toEqual(expect.arrayContaining(["connections.jira.address", "connections.jira.me", "connections.azureDevOps.writeToken", "mapping.jira.boards", "mapping.azureDevOps.timeZone"]));
    expect(settingsResetBy(["ai"])).toEqual([
      "ai.chat.address",
      "ai.chat.key",
      "ai.chat.model",
      "ai.chat.effort",
      "ai.chat.compaction",
      "ai.memories.knowledge",
      "ai.memories.enabled",
      "ai.memories.askBeforeSaving",
      "ai.memories.fieldAgentCalls",
      "ai.duplicates.enabled",
      "ai.duplicates.embeddingsAddress",
      "ai.duplicates.embeddingsKey",
      "ai.duplicates.embeddingsModel",
      "ai.duplicates.judgeEffort",
    ]);
    expect(settingsResetBy(["jobs"])).toEqual(["jobs.syncChanges.enabled", "jobs.syncChanges.everyMinutes", "jobs.fullSync.enabled", "jobs.fullSync.at", "jobs.dailyCheck.enabled", "jobs.dailyCheck.at"]);
  });

  it("leaves the skills and the MCP servers at a reset of AI, though they're in AI's section: Skills takes the skills', and no part the servers", () => {
    const inAi = (Object.keys(SETTINGS) as SettingId[]).filter((id) => sectionOf(id) === "ai");
    expect(inAi).toEqual(expect.arrayContaining(["ai.skills.enabled", "ai.skills.on", "ai.skills.askBeforeSaving", "ai.mcp.servers", "ai.mcp.tools"]));
    expect(settingsResetBy(["ai"]).filter((id) => id.startsWith("ai.skills.") || id.startsWith("ai.mcp."))).toEqual([]);
    expect(settingsResetBy(["skills"])).toEqual(["ai.skills.enabled", "ai.skills.on", "ai.skills.askBeforeSaving"]);
    expect(settingsResetBy(RESET_PARTS).filter((id) => id.startsWith("ai.mcp."))).toEqual([]);
  });

  it("keeps the list's order whatever order the parts come in, each setting once", () => {
    const both = settingsResetBy(["jobs", "ai", "connections", "ai"]);
    const own = (id: SettingId) => id.startsWith("ai.skills.") || id.startsWith("ai.mcp.");
    expect(both).toEqual((Object.keys(SETTINGS) as SettingId[]).filter((id) => ["connections", "mapping", "ai", "jobs"].includes(sectionOf(id)) && !own(id)));
  });

  it("leaves the file alone for the parts that are data and not settings, and never touches what no part names", () => {
    expect(settingsResetBy(["items", "drafts", "duplicates", "chats", "keys"])).toEqual([]);
    expect(settingsResetBy([])).toEqual([]);
    const everything = settingsResetBy(RESET_PARTS);
    expect(everything.filter((id) => ["planning", "notifications"].includes(sectionOf(id)))).toEqual([]);
  });

  it("takes along the secrets the connections and the models name, also those of my own naming", () => {
    expect(secretsResetBy(["connections"], DEFAULT_SETTINGS)).toEqual(["jira.read", "jira.write", "azure-devops.read", "azure-devops.write"]);
    expect(secretsResetBy(["ai"], DEFAULT_SETTINGS)).toEqual(["chat.key", "embeddings.key"]);
    expect(secretsResetBy(["items", "jobs", "keys"], DEFAULT_SETTINGS)).toEqual([]);

    const mine = valuesOf({ "connections.jira.readToken": "${secret:shared}", "connections.azureDevOps.readToken": "${secret:shared}", "ai.duplicates.embeddingsKey": "${secret:chat.key}" });
    expect(secretsResetBy(["connections", "ai"], mine)).toEqual(["shared", "jira.write", "azure-devops.write", "chat.key"]);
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
