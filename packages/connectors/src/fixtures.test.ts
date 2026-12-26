import { mappingFor } from "./test-access";
import { existsSync } from "node:fs";
import type { ItemPage, ToolAccess } from "@planner/core";
import { describe, expect, it } from "vitest";
import { createAdoReader } from "./azure-devops/reader";
import { createRecordingFetch, createReplayFetch, fixturePath, loadFixtureFile, requestKey, type Exchange, type FixtureFile } from "./fixtures";
import { createJiraReader } from "./jira/reader";
import type { ToolReader } from "./reader";
import { mappingSection } from "./config";
import { createFixtureReaders, createReaders, FIXTURE_MAPPING } from "./readers";

describe("requestKey", () => {
  it("ignores page sizes and field lists", () => {
    expect(requestKey("POST", "/s", { jql: "a", fields: ["x"], maxResults: 1 })).toBe(requestKey("POST", "/s", { jql: "a", maxResults: 50 }));
    expect(requestKey("GET", "/i?fields=a,b", undefined)).toBe(requestKey("GET", "/i", undefined));
    expect(requestKey("POST", "/w?$top=10&v=1", {})).toBe(requestKey("POST", "/w?v=1", {}));
  });

  it("blanks the moving parts of date filters", () => {
    expect(requestKey("POST", "/s", { jql: 'updated >= "-5m"' })).toBe(requestKey("POST", "/s", { jql: 'updated >= "-9000m"' }));
    expect(requestKey("POST", "/w", { query: "[System.ChangedDate] > '2026-01-01T00:00:00.000Z'" })).toBe(
      requestKey("POST", "/w", { query: "[System.ChangedDate] > '2027-01-01T00:00:00.000Z'" }),
    );
  });

  it("tells pages and ids apart", () => {
    expect(requestKey("POST", "/s", { jql: "a", nextPageToken: "2" })).not.toBe(requestKey("POST", "/s", { jql: "a" }));
    expect(requestKey("POST", "/b", { ids: [2, 1] })).toBe(requestKey("POST", "/b", { ids: [1, 2] }));
    expect(requestKey("POST", "/b", { ids: [1] })).not.toBe(requestKey("POST", "/b", { ids: [2] }));
  });
});

describe("replaying", () => {
  const exchanges: Exchange[] = [{ request: { method: "GET", path: "/a" }, response: { status: 200, body: { ok: true } } }];

  it("answers a known request and strips the base URL", async () => {
    const replay = createReplayFetch(exchanges, "https://x.test/base/");
    const response = await replay("https://x.test/base/a", { method: "GET" });
    expect(await response.json()).toEqual({ ok: true });
  });

  it("answers an unknown request with a 404 naming it, so the mistake is easy to see", async () => {
    const replay = createReplayFetch(exchanges, "https://x.test");
    const response = await replay("https://x.test/b", { method: "GET" });
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("No fixture for GET /b");
  });
});

describe("recording", () => {
  it("logs the request and response, and never the headers", async () => {
    const log: Exchange[] = [];
    const inner = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "set-cookie": "secret=1" } });
    const fetch = createRecordingFetch(inner, "https://x.test", log);
    const response = await fetch("https://x.test/s?q=1", {
      method: "POST",
      headers: { authorization: "Basic secret" },
      body: JSON.stringify({ jql: "a" }),
    });
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(log).toEqual([{ request: { method: "POST", path: "/s?q=1", body: { jql: "a" } }, response: { status: 200, body: { ok: true } } }]);
    expect(JSON.stringify(log)).not.toContain("secret");
  });

  it("keeps a response that isn't JSON as text", async () => {
    const log: Exchange[] = [];
    const fetch = createRecordingFetch(async () => new Response("<html>"), "https://x.test", log);
    await fetch("https://x.test/a", {});
    expect(log[0]?.response.body).toBe("<html>");
  });
});

describe("CONNECTORS_MODE=fixtures", () => {
  it("builds both readers with no settings and no token", () => {
    const { readers, mode } = createReaders({ connections: [], problems: [] }, { CONNECTORS_MODE: "fixtures" });
    expect(mode).toBe("fixtures");
    expect(readers.map((reader) => reader.system)).toEqual(["jira", "azure-devops"]);
  });

  it("reads items from both tools", async () => {
    const { readers } = createFixtureReaders();
    for (const reader of readers) {
      const project = reader.projects[0] ?? "";
      const pages: ItemPage[] = [];
      for await (const page of reader.readItems(project, null)) pages.push(page);
      expect(pages.flatMap((page) => page.items).length).toBeGreaterThan(0);
      expect(pages.flatMap((page) => page.skipped)).toEqual([]);
    }
  });

  it("builds one reader in live mode for each connection, on that connection's own projects (M40)", () => {
    const access: ToolAccess = {
      connections: [
        { name: "ops", title: "Ops", tool: "azure-devops", org: "example", projects: ["Phoenix"], token: "not-a-token", mapping: mappingFor("azure-devops", FIXTURE_MAPPING) },
        // A second one of the same tool is read beside it, with a mapping of its own.
        { name: "ops-two", title: "Ops two", tool: "azure-devops", org: "elsewhere", projects: ["Atlas"], token: "not-a-token", mapping: mappingFor("azure-devops", FIXTURE_MAPPING) },
        { name: "side", title: "Side projects", tool: "github", projects: ["acme/1"], token: "not-a-token", mapping: mappingFor("github", FIXTURE_MAPPING) },
        // One without a token is read by nothing, and the others are.
        { name: "jira", title: "Jira", tool: "jira", baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP"], mapping: mappingFor("jira", FIXTURE_MAPPING) },
      ],
      problems: ["Jira has no read token, so nothing can be read from it. Save one in Settings, under Secrets, as jira.read."],
    };
    const { readers, mode, problems } = createReaders(access, {});
    expect(mode).toBe("live");
    expect(readers.map((reader) => [reader.connection, reader.system, reader.projects])).toEqual([
      ["ops", "azure-devops", ["Phoenix"]],
      ["ops-two", "azure-devops", ["Atlas"]],
      ["side", "github", ["acme/1"]],
    ]);
    expect(problems).toEqual(access.problems);
  });

  it("has no reader in live mode until a tool is connected, and says where to connect one", () => {
    const { readers, mode, problems } = createReaders({ connections: [], problems: [] }, {});
    expect(mode).toBe("live");
    expect(readers).toEqual([]);
    expect(problems[0]).toMatch(/Nothing is connected yet.*Settings, under Connections/);
  });
});

/**
 * Real recordings, from `pnpm fixtures:record`. Skipped until they exist. These check
 * that real responses still pass our schemas and mapping, which the hand-written
 * fixtures can't prove.
 */
describe.skipIf(!existsSync(fixturePath("recorded/jira.json")))("recorded Jira responses", () => {
  const load = () => {
    const file = loadFixtureFile("recorded/jira.json");
    const base = "https://example.atlassian.net";
    const mapping = file.config?.mapping ?? FIXTURE_MAPPING;
    return {
      file,
      reader: createJiraReader({ connection: "jira",
        baseUrl: base,
        email: "fixtures@example.com",
        token: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: mappingSection(mapping, "jira"),
        boards: file.config?.boards ?? [],
        fetch: createReplayFetch(file.exchanges, base),
        sleep: async () => {},
      }),
    };
  };

  it("maps every issue on the first page of each project", async () => {
    const { reader } = load();
    await expectFirstPagesMap(reader);
  });

  it("reads the catalog", async () => {
    const { reader, file } = load();
    const { errors, types, fields } = await reader.readCatalog();
    expect(withoutUnrecordedFields(errors, file)).toEqual([]);
    expect(types.length).toBeGreaterThan(0);
    if (hasFieldCalls(file)) expect(fields.length).toBe(reader.projects.length);
  });
});

describe.skipIf(!existsSync(fixturePath("recorded/azure-devops.json")))("recorded Azure DevOps responses", () => {
  const load = () => {
    const file = loadFixtureFile("recorded/azure-devops.json");
    const mapping = file.config?.mapping ?? FIXTURE_MAPPING;
    return {
      file,
      reader: createAdoReader({ connection: "azureDevOps",
        org: "example",
        pat: "not-a-token",
        projects: file.config?.projects ?? [],
        mapping: mappingSection(mapping, "azureDevOps"),
        queryLimit: 10,
        fetch: createReplayFetch(file.exchanges, "https://dev.azure.com/example"),
        sleep: async () => {},
      }),
    };
  };

  it("maps every work item on the first page of each project", async () => {
    const { reader } = load();
    await expectFirstPagesMap(reader);
  });

  it("reads the catalog", async () => {
    const { reader, file } = load();
    const { errors, types, boards, fields } = await reader.readCatalog();
    expect(withoutUnrecordedFields(errors, file)).toEqual([]);
    if (hasFieldCalls(file)) expect(fields.length).toBe(reader.projects.length);
    expect(types.length).toBeGreaterThan(0);
    expect(types.every((type) => type.states.length > 0)).toBe(true);
    expect(boards.every((board) => board.config.columns.length > 0)).toBe(true);
  });
});

/** Whether a recording has the calls for a project's own fields (PLAN.md M35), which recordings made before them lack. */
const hasFieldCalls = (file: FixtureFile) => file.exchanges.some(({ request }) => /\/createmeta\/|\/_apis\/wit\/fields\?/.test(request.path));

/** The catalog's errors, without those of the field calls when the recording was made before them: `pnpm fixtures:record` adds them. */
function withoutUnrecordedFields(errors: string[], file: FixtureFile): string[] {
  return hasFieldCalls(file) ? errors : errors.filter((error) => !/^Couldn't read the (fields of|organization's fields)/.test(error));
}

async function expectFirstPagesMap(reader: ToolReader): Promise<void> {
  expect(reader.projects.length).toBeGreaterThan(0);
  for (const project of reader.projects) {
    for await (const page of reader.readItems(project, null)) {
      expect(page.skipped).toEqual([]);
      break;
    }
  }
}
