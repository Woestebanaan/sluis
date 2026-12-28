import { ownConnection } from "@planner/core";
/**
 * The whole recording pipeline, against a fake tool with realistic names: record,
 * scrub, check for leaks, write, then replay the file the way the "recorded" tests
 * do. Without this it would first run on real data.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createAdoReader } from "./azure-devops/reader";
import { mappingSection, type Mapping } from "./config";
import { createReplayFetch, type FixtureFile } from "./fixtures";
import type { FetchLike } from "./http";
import { createJiraReader } from "./jira/reader";
import { FIXTURE_MAPPING } from "./readers";
import { recordAdo, recordJira } from "./recording";

const CLOUD_ID = "a436116f-02ce-4520-8fbb-7301462a1674";
const JIRA_BASE = `https://api.atlassian.com/ex/jira/${CLOUD_ID}`;
const ADO_BASE = "https://dev.azure.com/contoso-labs";
const JIRA_TOKEN = "ATATT3xFfGF0realLookingJiraToken";
const ADO_PAT = "realLookingAdoPatAZDO1234567890";

/** The fixtures, dressed up as a real company's data. */
function asRealTool(file: string, replace: [string | RegExp, string][]): FixtureFile {
  let text = readFileSync(new URL(`../fixtures/${file}`, import.meta.url), "utf8");
  for (const [from, to] of replace) text = text.replaceAll(from, to);
  return JSON.parse(text) as FixtureFile;
}

const REAL_NAMES = ["Sanne de Vries", "Daan Bakker", "Guest User", "Sanne@Example.com", "SANNE@example.com"];
/** What a custom field is called and what it offers, in fixtures/*.json: teams and customers, in a real site. */
const FIELD_TEXT = ["Customer impact", "Acceptance notes", "Target quarter", "Kassa", "Catalogus", "Custom.CustomerImpact", "Custom.ReleaseTrain", "Sam de Vries"];
const CUSTOMER_TEXT = ["Show expected delivery date", "Checkout redesign", "Customers want", "Order on a", "checkout", "payments", "PostNL", "Priya Shah"];

const jiraTool = asRealTool("jira.json", [
  [/"SHOP/g, '"ACME'],
  [/SHOP-/g, "ACME-"],
  [/\\"SHOP\\"/g, '\\"ACME\\"'],
  [/board\/42/g, "board/42"],
  ["/project/SHOP", "/project/ACME"],
  ["/createmeta/SHOP/", "/createmeta/ACME/"],
  ["projectKeyOrId=SHOP", "projectKeyOrId=ACME"],
  ["example.atlassian.net", "acme-corp.atlassian.net"],
  ["SHOP board", "ACME Payments Board"],
  ["Webshop", "Acme Web Shop"],
]);

const adoTool = asRealTool("azure-devops.json", [
  [/Phoenix%20Team/g, "Team%20Rocket"],
  [/Phoenix Team/g, "Team Rocket"],
  [/\/Phoenix\//g, "/Contoso%20Web/"],
  [/"Phoenix"/g, '"Contoso Web"'],
  [/Phoenix\\\\/g, "Contoso Web\\\\"],
  [/dev\.azure\.com\/example/g, "dev.azure.com/contoso-labs"],
]);

function addSingleItemReads(): void {
  const searchPage = jiraTool.exchanges.find((e) => e.request.path === "/rest/api/3/search/jql");
  const issue = (searchPage?.response.body as { issues: { key: string }[] }).issues[0];
  jiraTool.exchanges.push({ request: { method: "GET", path: `/rest/api/3/issue/${issue?.key}` }, response: { status: 200, body: issue } });

  const batch = adoTool.exchanges.find((e) => e.request.path.includes("/workitemsbatch") && (e.request.body as { ids: number[] }).ids.length > 1);
  const item = (batch?.response.body as { value: { id: number }[] }).value[0];
  adoTool.exchanges.push({
    request: { method: "POST", path: "/_apis/wit/workitemsbatch?api-version=7.1", body: { ids: [item?.id] } },
    response: { status: 200, body: { count: 1, value: [item] } },
  });
}
addSingleItemReads();

const mapping = {
  ...FIXTURE_MAPPING,
  jira: mappingSection(FIXTURE_MAPPING, "jira"),
  azureDevOps: {
    ...mappingSection(FIXTURE_MAPPING, "azureDevOps"),
    boards: [{ project: "Contoso Web", team: "Team Rocket", backlog: "Stories" }],
  },
} satisfies Mapping;

const fetchOf = (tool: FixtureFile, base: string): FetchLike => createReplayFetch(tool.exchanges, base);

/** Jira's connection as the recorder is handed it: under the tool's own name. */
const JIRA = { ...ownConnection("jira"), baseUrl: JIRA_BASE, email: "me@acme-corp.com", token: JIRA_TOKEN, projects: ["ACME"], mapping: { jiraBoards: [] } };

describe("recording", () => {
  let dir: string;
  let jiraText: string;
  let adoText: string;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "planner-recording-"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(
      recordJira(JIRA, mapping, fetchOf(jiraTool, JIRA_BASE), dir),
    ).resolves.toBe(true);
    await expect(
      recordAdo({ ...ownConnection("azure-devops"), org: "contoso-labs", token: ADO_PAT, projects: ["Contoso Web"], mapping: { jiraBoards: [] } }, mapping, fetchOf(adoTool, ADO_BASE), dir),
    ).resolves.toBe(true);
    jiraText = readFileSync(join(dir, "jira.json"), "utf8");
    adoText = readFileSync(join(dir, "azure-devops.json"), "utf8");
  });

  afterAll(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["tokens", [JIRA_TOKEN, ADO_PAT]],
    ["the Jira site and cloud id", ["acme-corp", CLOUD_ID]],
    ["the Azure DevOps organization", ["contoso-labs"]],
    ["project and team names", ["ACME", "Acme Web Shop", "Contoso Web", "Contoso%20Web", "Team Rocket", "Team%20Rocket"]],
    ["people", REAL_NAMES],
    ["customer text", CUSTOMER_TEXT],
    ["the sprint and board names people chose", ["ACME Payments Board"]],
    ["custom fields' names and values", FIELD_TEXT],
  ])("leaves no %s behind", (_, needles) => {
    for (const needle of needles) {
      expect(jiraText).not.toContain(needle);
      expect(adoText).not.toContain(needle);
    }
  });

  it("drops page tokens, because they're opaque", () => {
    expect(jiraText).not.toContain("nextPageToken");
    expect(jiraText).not.toContain("page-2");
  });

  it("says where the file came from", () => {
    const file = JSON.parse(jiraText) as FixtureFile;
    expect(file.note).toContain("pnpm fixtures:record");
    expect(file.config).toMatchObject({ projects: ["SHOP"], boards: [42] });
  });

  describe("replaying a Jira recording", () => {
    const reader = () => {
      const file = JSON.parse(jiraText) as FixtureFile;
      const base = "https://example.atlassian.net";
      return createJiraReader({ connection: "jira",
        baseUrl: base,
        email: "fixtures@example.com",
        token: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: file.config?.mapping?.jira ?? mapping.jira,
        boards: file.config?.boards ?? [],
        fetch: createReplayFetch(file.exchanges, base),
        sleep: async () => {},
      });
    };

    it("maps every issue, keeping the structure the tests care about", async () => {
      const pages = [];
      for await (const page of reader().readItems("SHOP", null)) pages.push(page);
      expect(pages).toHaveLength(1);
      const items = pages[0]?.items ?? [];
      expect(pages[0]?.skipped).toEqual([]);
      expect(items.map((item) => item.workItem.id)).toEqual(["jira:jira/SHOP-1", "jira:jira/SHOP-14", "jira:jira/SHOP-15", "jira:jira/SHOP-16"]);

      const story = items.find((item) => item.workItem.id === "jira:jira/SHOP-14");
      expect(story?.workItem).toMatchObject({ kind: "story", status: "todo", parentId: "jira:jira/SHOP-1", estimate: { points: 5 }, sprint: { id: "jira:jira/37", name: "Sprint 37" } });
      expect(story?.workItem.title).toBe("Scrubbed text.");
      expect(story?.workItem.source.url).toBe("https://example.atlassian.net/browse/SHOP-14");
      expect(story?.relations).toContainEqual(expect.objectContaining({ from: "jira:jira/SHOP-14", to: "jira:jira/SHOP-15", type: "blocks" }));

      // ADF still converts, with its structure intact.
      expect(items[0]?.workItem.description).toContain("## Scrubbed text.");
      expect(items[0]?.workItem.description).toContain("- Scrubbed text.");
      expect(items[0]?.workItem.assignee).toMatchObject({ name: expect.stringMatching(/^Person \d+$/), email: expect.stringMatching(/@example\.com$/) });
    });

    it("reads the catalog", async () => {
      const { errors, types, boards, sprints } = await reader().readCatalog();
      expect(errors).toEqual([]);
      expect(types.map((type) => type.name)).toContain("Story");
      expect(boards[0]?.name).toBe("Board 42");
      expect(boards[0]?.config.columns[0]?.name).toBe("To Do");
      expect(sprints.map((sprint) => sprint.name)).toContain("Sprint 37");
    });

    it("reads the project's own fields, a custom one by its id with stand-ins for its name and values", async () => {
      const { fields } = await reader().readCatalog();
      expect(fields.map((read) => read.project)).toEqual(["SHOP"]);
      const own = fields[0]?.fields ?? [];
      const team = own.find((field) => field.id === "customfield_10050" && field.type === "Story");
      expect(team).toMatchObject({ name: expect.stringMatching(/^Field \d+$/), fieldType: "oneOf", options: [{ id: "10300", name: "Option 1" }, { id: "10301", name: "Option 2" }, { id: "10302", name: "Option 3" }] });
      // Jira's own fields keep their names.
      expect(own.find((field) => field.id === "components")?.name).toBe("Components");
    });

    it("reads the issues' own fields' values, an option by the stand-in its field's list gave it and any text as placeholder text", async () => {
      const { fields } = await reader().readCatalog();
      const file = JSON.parse(jiraText) as FixtureFile;
      const withOwn = createJiraReader({ connection: "jira",
        baseUrl: "https://example.atlassian.net",
        email: "fixtures@example.com",
        token: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: file.config?.mapping?.jira ?? mapping.jira,
        boards: [],
        ownFields: async (project) => fields.find((read) => read.project === project)?.fields ?? [],
        fetch: createReplayFetch(file.exchanges, "https://example.atlassian.net"),
        sleep: async () => {},
      });
      const items = [];
      for await (const page of withOwn.readItems("SHOP", null)) items.push(...page.items);
      const story = items.find((item) => item.workItem.id === "jira:jira/SHOP-14")?.workItem.fields;
      expect(story).toMatchObject({
        "jira:jira/customfield_10050": { id: "10300", name: "Option 1" },
        "jira:jira/customfield_10051": { id: "10312", name: "Option 3" },
        "jira:jira/customfield_10058": "Scrubbed text.",
        "jira:jira/components": [{ id: "10100", name: "Option 1" }],
      });
      expect(story?.["jira:jira/customfield_10057"]).toEqual([{ id: expect.stringMatching(/^person\d+@example\.com$/), name: expect.stringMatching(/^Person \d+$/) }]);
    });

    it("reads one issue", async () => {
      await expect(reader().readItem("SHOP-1")).resolves.toMatchObject({ workItem: { id: "jira:jira/SHOP-1" } });
    });
  });

  describe("replaying an Azure DevOps recording", () => {
    const reader = () => {
      const file = JSON.parse(adoText) as FixtureFile;
      return createAdoReader({ connection: "azureDevOps",
        org: "example",
        pat: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: file.config?.mapping?.azureDevOps ?? mapping.azureDevOps,
        queryLimit: 10,
        fetch: createReplayFetch(file.exchanges, "https://dev.azure.com/example"),
        sleep: async () => {},
      });
    };

    it("maps every work item, keeping the structure the tests care about", async () => {
      const pages = [];
      for await (const page of reader().readItems("Phoenix", null)) pages.push(page);
      const items = pages.flatMap((page) => page.items);
      expect(pages.flatMap((page) => page.skipped)).toEqual([]);
      expect(items.map((item) => item.workItem.id)).toEqual(["ado:azureDevOps/101", "ado:azureDevOps/1207", "ado:azureDevOps/1208", "ado:azureDevOps/1300", "ado:azureDevOps/1301", "ado:azureDevOps/1402"]);

      const story = items.find((item) => item.workItem.id === "ado:azureDevOps/1207");
      expect(story?.workItem).toMatchObject({
        kind: "story",
        status: "in_progress",
        parentId: "ado:azureDevOps/101",
        priority: 1,
        estimate: { points: 5 },
        sprint: { id: "ado:azureDevOps/Phoenix\\Sprint 12", name: "Sprint 12" },
        // checkout and q4. The board's tag colors were recorded first and name checkout too: the same alias.
        labels: ["label-1", "label-3"],
      });
      expect(story?.workItem.source.url).toBe("https://dev.azure.com/example/Phoenix/_workitems/edit/1207");
      expect(story?.workItem.description).toContain("Scrubbed text.");
      expect(story?.relations).toContainEqual(expect.objectContaining({ from: "ado:azureDevOps/1207", to: "ado:azureDevOps/1208", type: "blocks" }));
      // Board positions survive, because placements read them.
      expect((story?.raw as { fields: Record<string, unknown> }).fields["WEF_ABC_Kanban.Column"]).toBe("Dev");
    });

    it("reads the catalog, with the team's name replaced in the mapping too", async () => {
      const { errors, boards } = await reader().readCatalog();
      expect(errors).toEqual([]);
      expect(boards[0]?.id).toBe("ado:azureDevOps/phoenix-team-1-stories");
      expect(boards[0]?.config).toMatchObject({ project: "Phoenix", team: "Team 1", backlog: "Stories" });
    });

    it("reads the project's own fields, an organization's one under a stand-in for its name", async () => {
      const { fields } = await reader().readCatalog();
      const own = fields[0]?.fields.filter((field) => field.type === "User Story") ?? [];
      expect(own.map((field) => field.id)).toContain("Microsoft.VSTS.Common.AcceptanceCriteria");
      const impact = own.find((field) => field.id.startsWith("Custom.") && field.options?.length === 3);
      expect(impact).toMatchObject({ id: expect.stringMatching(/^Custom\.Field\d+$/), name: expect.stringMatching(/^Field \d+$/), fieldType: "oneOf" });
      expect(impact?.options?.map((option) => option.name)).toEqual(["Option 1", "Option 2", "Option 3"]);
    });

    it("keeps an organization's field's value on a work item under its stand-in, an option as its field's list named it", async () => {
      const { fields } = await reader().readCatalog();
      const own = fields[0]?.fields ?? [];
      const file = JSON.parse(adoText) as FixtureFile;
      const withOwn = createAdoReader({ connection: "azureDevOps",
        org: "example",
        pat: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: file.config?.mapping?.azureDevOps ?? mapping.azureDevOps,
        ownFields: async () => own,
        fetch: createReplayFetch(file.exchanges, "https://dev.azure.com/example"),
        sleep: async () => {},
      });
      const items = [];
      for await (const page of withOwn.readItems("Phoenix", null)) items.push(...page.items);
      const values = items.find((item) => item.workItem.id === "ado:azureDevOps/1207")?.workItem.fields ?? {};
      const team = own.find((field) => field.type === "User Story" && field.options?.[0]?.name === "Option 1" && `ado:azureDevOps/${field.id}` in values);
      expect(team).toBeDefined();
      expect(Object.values(values)).toEqual(expect.arrayContaining([{ id: "Option 1", name: "Option 1" }, false]));
      // Azure DevOps' own fields that aren't kept for sluis stay out of a recording, values and all.
      expect(Object.keys(values).every((key) => key.startsWith("ado:azureDevOps/Custom.Field"))).toBe(true);
    });

    it("reads one work item", async () => {
      await expect(reader().readItem("101")).resolves.toMatchObject({ workItem: { id: "ado:azureDevOps/101" } });
    });
  });
});

describe("what it refuses", () => {
  it("doesn't write a file the leak check flags, and doesn't print what it found", async () => {
    const dir = mkdtempSync(join(tmpdir(), "planner-recording-"));
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((message: string) => errors.push(message));

    // A real project name inside the settings the file carries, where the scrubber doesn't reach.
    const ok = await recordJira(
      JIRA,
      { ...mapping, jiraBoards: [], jira: { ...mapping.jira, kinds: { "ACME Special": "bug" } } },
      fetchOf(jiraTool, JIRA_BASE),
      dir,
    );

    spy.mockRestore();
    expect(ok).toBe(false);
    expect(existsSync(join(dir, "jira.json"))).toBe(false);
    expect(errors.join(" ")).toContain("a project, team or organization name");
    expect(errors.join(" ")).not.toContain("ACME");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("the other tool's names", () => {
  it("stay out of each recording's settings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "planner-recording-"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await recordJira(JIRA, mapping, fetchOf(jiraTool, JIRA_BASE), dir);
    log.mockRestore();
    const text = readFileSync(join(dir, "jira.json"), "utf8");
    expect(text).not.toContain("Team Rocket");
    expect(text).not.toContain("Contoso");
    rmSync(dir, { recursive: true, force: true });
  });
});
