import { describe, expect, it } from "vitest";
import { adoMappingSchema, jiraMappingSchema, mappingFoundSchema, mappingSchema, missingMapping, NO_MAPPING, USUAL_KINDS, type AdoFound, type JiraFound, foundIn } from "./mapping";

const AT = "2030-01-01T08:00:00.000Z";
const jiraFound: JiraFound = {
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
};
const adoFound: AdoFound = { at: AT, problems: [], storyPoints: ["Microsoft.VSTS.Scheduling.Effort"], boards: [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }] };

describe("what's said when a part is missing", () => {
  it("says what was tried, and always where to fill it in", () => {
    const jira = { title: "Jira", tool: "jira" } as const;
    expect(missingMapping(jira, undefined)).toBe("Jira's fields aren't known yet: sluis hasn't looked in it yet. Fill them in on Settings, under Mapping.");
    expect(missingMapping(jira, { problems: ["Read the field list: Jira refused the read token."] })).toBe(
      "Jira's fields aren't known yet: sluis looked and couldn't read what it needs: Read the field list: Jira refused the read token. Fill them in on Settings, under Mapping.",
    );
    expect(missingMapping(jira, { problems: jiraFound.problems })).toMatch(/found no field named like story points, or no sprint field, on this site\. Fill them in/);
    expect(missingMapping({ title: "Azure DevOps", tool: "azure-devops" }, { problems: adoFound.problems })).toMatch(/^Azure DevOps's fields aren't known yet: sluis found no estimate field it knows/);
    // A connection is called by its own title: two of a tool each say whose fields are missing.
    expect(missingMapping({ title: "Work", tool: "jira" }, undefined)).toMatch(/^Work's fields aren't known yet/);
  });
});

describe("a tool's part of the mapping", () => {
  it("is tidied as it's read, with what's left out filled in", () => {
    expect(jiraMappingSchema.parse({ storyPointsField: " customfield_10016 ", sprintField: "customfield_10020" })).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10019",
      kinds: {},
      priorities: {},
    });
    expect(adoMappingSchema.parse({ storyPointsField: "Microsoft.VSTS.Scheduling.Effort" })).toEqual({
      storyPointsField: ["Microsoft.VSTS.Scheduling.Effort"],
      kinds: {},
      resolvedStatus: "in_progress",
      startDateField: "Microsoft.VSTS.Scheduling.StartDate",
      endDateFields: ["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"],
      timeZone: "Europe/Amsterdam",
      boards: [],
    });
  });

  it("says in words what's missing or wrong, by field", () => {
    const jira = jiraMappingSchema.safeParse({ storyPointsField: "", sprintField: "customfield_10020", kinds: { Bug: "defect" } });
    const issues = Object.fromEntries((jira.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]));
    expect(issues.storyPointsField).toBe("Name the field that holds an issue's story points, such as customfield_10016.");
    expect(Object.keys(issues)).toContain("kinds.Bug");
    expect(mappingSchema.safeParse({ jiraBoards: [0] }).success).toBe(false);

    const ado = adoMappingSchema.safeParse({ storyPointsField: [], timeZone: "Europe/Sluis" });
    const adoIssues = Object.fromEntries((ado.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]));
    expect(adoIssues.timeZone).toMatch(/Not a time zone I know/);
    expect(adoIssues.storyPointsField).toMatch(/Name the field that holds a work item's story points/);
  });

  it("refuses a line it doesn't know instead of dropping it", () => {
    expect(adoMappingSchema.safeParse({ storyPointsField: "Microsoft.VSTS.Scheduling.Effort", sprintFeild: "x" }).success).toBe(false);
  });

  it("is in no tool until one is connected, and no board is read", () => {
    expect(mappingSchema.parse({})).toEqual(NO_MAPPING);
  });

  it("counts Bug as a bug in a tool sluis looked in, until I say otherwise", () => {
    expect(USUAL_KINDS).toEqual({ Bug: "bug" });
    expect(jiraMappingSchema.shape.kinds.parse(USUAL_KINDS)).toEqual(USUAL_KINDS);
  });
});

describe("what was found", () => {
  it("reads as nothing found for a tool nobody looked in, and keeps when a tool was looked in", () => {
    expect(mappingFoundSchema.parse({})).toEqual({});
    // What was stored by tool, before a part said its tool, is the connection's named after that tool.
    expect(mappingFoundSchema.parse({ azureDevOps: { at: AT } })).toEqual({ azureDevOps: { tool: "azure-devops", at: AT, problems: [], storyPoints: [], boards: [] } });
    // What's kept by connection says its tool, and is read as that tool's: two of Jira each have their own.
    const found = mappingFoundSchema.parse({ work: { tool: "jira", at: AT }, home: { tool: "jira", at: AT, sprint: [{ id: "customfield_10020", name: "Sprint" }] } });
    expect(foundIn(found, "home", "jira")?.sprint).toEqual([{ id: "customfield_10020", name: "Sprint" }]);
    expect(foundIn(found, "work", "jira")).toMatchObject({ tool: "jira", sprint: [] });
    // Asked as another tool's, or for a connection nobody looked in, there's nothing.
    expect([foundIn(found, "work", "github"), foundIn(found, "elsewhere", "jira"), foundIn(found, "constructor", "jira")]).toEqual([undefined, undefined, undefined]);
    // A part of a connection of my own naming that doesn't say its tool can't be read.
    expect(mappingFoundSchema.safeParse({ work: { at: AT } }).success).toBe(false);
  });
});
