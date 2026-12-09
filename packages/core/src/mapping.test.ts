import { describe, expect, it } from "vitest";
import { adoMappingFrom, adoMappingInputSchema, fillMapping, jiraMappingFrom, jiraMappingInputSchema, mappingFoundSchema, mappingSchema, missingMapping, NO_MAPPING, type AdoFound, type JiraFound } from "./mapping";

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

describe("a first mapping from what a tool offers", () => {
  it("takes the first field of each kind in Jira, counts Bug as a bug, and picks no board", () => {
    expect(jiraMappingFrom(jiraFound)).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10019",
      startDateField: "customfield_10015",
      kinds: { Bug: "bug" },
      priorities: {},
    });
  });

  it("does without a start date field, and keeps the usual rank field when the site named none", () => {
    expect(jiraMappingFrom({ ...jiraFound, rank: [], startDate: [] })).toEqual({
      storyPointsField: "customfield_10016",
      sprintField: "customfield_10020",
      rankField: "customfield_10019",
      kinds: { Bug: "bug" },
      priorities: {},
    });
  });

  it("makes none for Jira without a story points field or a sprint field: that's mine to settle", () => {
    expect(jiraMappingFrom({ ...jiraFound, storyPoints: [] })).toBeUndefined();
    expect(jiraMappingFrom({ ...jiraFound, sprint: [] })).toBeUndefined();
  });

  it("takes every estimate field the Azure DevOps projects use, with the usual dates and no board", () => {
    expect(adoMappingFrom({ ...adoFound, storyPoints: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"] })).toEqual({
      storyPointsField: ["Microsoft.VSTS.Scheduling.StoryPoints", "Microsoft.VSTS.Scheduling.Effort"],
      kinds: { Bug: "bug" },
      resolvedStatus: "in_progress",
      startDateField: "Microsoft.VSTS.Scheduling.StartDate",
      endDateFields: ["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"],
      timeZone: "Europe/Amsterdam",
      boards: [],
    });
    expect(adoMappingFrom({ ...adoFound, storyPoints: [] })).toBeUndefined();
  });
});

describe("filling in the mapping", () => {
  it("fills in each part that's missing, and says which", () => {
    const { mapping, filled } = fillMapping(NO_MAPPING, { jira: jiraFound, azureDevOps: adoFound });
    expect(filled).toEqual(["jira", "azureDevOps"]);
    expect(mapping.jira?.sprintField).toBe("customfield_10020");
    expect(mapping.azureDevOps?.storyPointsField).toEqual(["Microsoft.VSTS.Scheduling.Effort"]);
    expect(mapping.jiraBoards).toEqual([]);
    // What it made is a mapping as the schema reads it.
    expect(mappingSchema.parse(mapping)).toEqual(mapping);
  });

  it("never touches a part that's there: what I saved stays, whatever the tool offers now", () => {
    const mine = mappingSchema.parse({ jira: { storyPointsField: "customfield_10028", sprintField: "customfield_10020", kinds: {} }, jiraBoards: [43] });
    const { mapping, filled } = fillMapping(mine, { jira: jiraFound, azureDevOps: adoFound });
    expect(filled).toEqual(["azureDevOps"]);
    expect(mapping.jira).toBe(mine.jira);
    expect(mapping.jiraBoards).toEqual([43]);
  });

  it("fills nothing in from a look that found too little, or for a tool that wasn't looked in", () => {
    expect(fillMapping(NO_MAPPING, { jira: { ...jiraFound, sprint: [] } })).toEqual({ mapping: NO_MAPPING, filled: [] });
    expect(fillMapping(NO_MAPPING, {})).toEqual({ mapping: NO_MAPPING, filled: [] });
  });
});

describe("what's said when a part is missing", () => {
  it("says what was tried, and always where to fill it in", () => {
    expect(missingMapping("jira", undefined)).toBe("Jira's fields aren't known yet: sluis hasn't looked in it yet. Fill them in on Settings, under Mapping.");
    expect(missingMapping("jira", { jira: { ...jiraFound, storyPoints: [], problems: ["Read the field list: Jira refused the read token."] } })).toBe(
      "Jira's fields aren't known yet: sluis looked and couldn't read what it needs: Read the field list: Jira refused the read token. Fill them in on Settings, under Mapping.",
    );
    expect(missingMapping("jira", { jira: { ...jiraFound, storyPoints: [] } })).toMatch(/found no field named like story points, or no sprint field, on this site\. Fill them in/);
    expect(missingMapping("azureDevOps", { azureDevOps: { ...adoFound, storyPoints: [] } })).toMatch(/^Azure DevOps's fields aren't known yet: sluis found no estimate field it knows/);
  });
});

describe("what the settings page sends", () => {
  it("takes Jira's fields with the boards to read, and fills in what's left out", () => {
    const parsed = jiraMappingInputSchema.parse({ fields: { storyPointsField: " customfield_10016 ", sprintField: "customfield_10020" }, boards: [43] });
    expect(parsed).toEqual({ fields: { storyPointsField: "customfield_10016", sprintField: "customfield_10020", rankField: "customfield_10019", kinds: {}, priorities: {} }, boards: [43] });
  });

  it("says in words what's missing or wrong, by field", () => {
    const jira = jiraMappingInputSchema.safeParse({ fields: { storyPointsField: "", sprintField: "customfield_10020", kinds: { Bug: "defect" } }, boards: [0] });
    const issues = Object.fromEntries((jira.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]));
    expect(issues["fields.storyPointsField"]).toBe("Name the field that holds an issue's story points, such as customfield_10016.");
    expect(Object.keys(issues)).toEqual(expect.arrayContaining(["fields.kinds.Bug", "boards.0"]));

    const ado = adoMappingInputSchema.safeParse({ fields: { storyPointsField: [], timeZone: "Europe/Sluis" } });
    const adoIssues = Object.fromEntries((ado.error?.issues ?? []).map((issue) => [issue.path.join("."), issue.message]));
    expect(adoIssues["fields.timeZone"]).toMatch(/Not a time zone I know/);
    expect(adoIssues["fields.storyPointsField"]).toMatch(/Name the field that holds a work item's story points/);
  });

  it("refuses a setting it doesn't know instead of dropping it", () => {
    expect(adoMappingInputSchema.safeParse({ fields: { storyPointsField: "Microsoft.VSTS.Scheduling.Effort", sprintFeild: "x" } }).success).toBe(false);
  });
});

describe("what was found", () => {
  it("reads as nothing found for a tool nobody looked in, and keeps when a tool was looked in", () => {
    expect(mappingFoundSchema.parse({})).toEqual({});
    expect(mappingFoundSchema.parse({ azureDevOps: { at: AT } })).toEqual({ azureDevOps: { at: AT, problems: [], storyPoints: [], boards: [] } });
  });
});
