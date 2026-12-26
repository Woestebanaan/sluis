/** Whose token a reader reads with (docs/notes/who-am-i.md): asked of each tool the way its read token allows. */
import { describe, expect, it } from "vitest";
import { createAdoReader } from "./azure-devops/reader";
import { mappingSection } from "./config";
import { createJiraReader } from "./jira/reader";
import { FIXTURE_MAPPING } from "./readers";
import { createTestServer } from "./test-server";

describe("Jira", () => {
  const BASE = "https://example.atlassian.net";
  const reader = (server: ReturnType<typeof createTestServer>) =>
    createJiraReader({ connection: "jira", baseUrl: BASE, email: "sanne@example.com", token: "not-a-token", projects: ["SHOP"], mapping: mappingSection(FIXTURE_MAPPING, "jira"), boards: [], fetch: server.fetch });

  it("asks who the token's account is, and names them as the sync names an assignee", async () => {
    const server = createTestServer(BASE);
    server.on("GET", "/rest/api/3/myself", { status: 200, body: { accountId: "5b10a2844c20165700ede21g", emailAddress: "Sanne@Example.com", displayName: "Sanne de Vries", active: true } });
    expect(await reader(server).whoAmI()).toEqual({ id: "sanne@example.com", name: "Sanne de Vries", jiraAccountId: "5b10a2844c20165700ede21g" });
    expect(server.requests.map((request) => `${request.method} ${request.path}`)).toEqual(["GET /rest/api/3/myself"]);
  });

  it("goes by the account's id when Jira hides its email", async () => {
    const server = createTestServer(BASE);
    server.on("GET", "/rest/api/3/myself", { status: 200, body: { accountId: "abc123", displayName: "Sanne de Vries" } });
    expect(await reader(server).whoAmI()).toEqual({ id: "jira-account:abc123", name: "Sanne de Vries", jiraAccountId: "abc123" });
  });

  it("says nothing, rather than fail, when Jira refuses or answers something else", async () => {
    const refused = createTestServer(BASE);
    refused.on("GET", "/rest/api/3/myself", { status: 401, body: { message: "Unauthorized" } });
    expect(await reader(refused).whoAmI()).toBeUndefined();
    const odd = createTestServer(BASE);
    odd.on("GET", "/rest/api/3/myself", { status: 200, body: { name: "no account id here" } });
    expect(await reader(odd).whoAmI()).toBeUndefined();
  });
});

describe("Azure DevOps", () => {
  const BASE = "https://dev.azure.com/example";
  const reader = (server: ReturnType<typeof createTestServer>, projects = ["Phoenix"]) =>
    createAdoReader({ connection: "azureDevOps", org: "example", pat: "not-a-token", projects, mapping: mappingSection(FIXTURE_MAPPING, "azureDevOps"), fetch: server.fetch });
  const sanne = { displayName: "Sanne de Vries", uniqueName: "Sanne@Example.com", id: "8c8c7d32-6b1b-47f4-b2e9-30b477b5ab3d" };
  const tom = { displayName: "Tom Bakker", uniqueName: "tom@example.com" };
  /** Answers each "@Me" query with the ids given for the field it asks about. */
  const queries = (server: ReturnType<typeof createTestServer>, found: Record<string, number[]>) => {
    server.on("POST", /\/_apis\/wit\/wiql\?/, (request) => {
      const query = (request.body as { query: string }).query;
      const field = /\[(System\.\w+)\] = @Me/.exec(query)?.[1] ?? "";
      return { status: 200, body: { workItems: (found[field] ?? []).map((id) => ({ id })) } };
    });
  };

  it("asks for the newest item assigned to the token's owner, and reads who that is from it", async () => {
    const server = createTestServer(BASE);
    queries(server, { "System.AssignedTo": [42] });
    server.on("POST", /\/_apis\/wit\/workitemsbatch\?/, { status: 200, body: { value: [{ id: 42, fields: { "System.AssignedTo": sanne, "System.CreatedBy": tom, "System.ChangedBy": tom } }] } });

    expect(await reader(server).whoAmI()).toEqual({ id: "sanne@example.com", name: "Sanne de Vries", adoUniqueName: "Sanne@Example.com" });
    const [query, batch] = server.requests;
    expect(query?.path).toMatch(/^\/Phoenix\/_apis\/wit\/wiql\?\$top=1&/);
    expect((query?.body as { query: string }).query).toBe("SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me ORDER BY [System.ChangedDate] DESC");
    expect((batch?.body as { ids: number[] }).ids).toEqual([42]);
    // Reads only: a query and a batch read, which the read token may do.
    expect(server.writes()).toEqual([]);
  });

  it("with nothing assigned, goes by an item the owner made, then one they changed, in every project", async () => {
    const server = createTestServer(BASE);
    queries(server, { "System.ChangedBy": [7] });
    server.on("POST", /\/_apis\/wit\/workitemsbatch\?/, { status: 200, body: { value: [{ id: 7, fields: { "System.AssignedTo": tom, "System.CreatedBy": tom, "System.ChangedBy": sanne } }] } });

    expect((await reader(server, ["Phoenix", "Atlas"]).whoAmI())?.id).toBe("sanne@example.com");
    const asked = server.requests.filter((request) => /wiql/.test(request.path)).map((request) => `${request.path.split("/")[1]} ${/\[(System\.\w+)\] = @Me/.exec((request.body as { query: string }).query)?.[1]}`);
    expect(asked).toEqual(["Phoenix System.AssignedTo", "Atlas System.AssignedTo", "Phoenix System.CreatedBy", "Atlas System.CreatedBy", "Phoenix System.ChangedBy"]);
  });

  it("says nothing when no item is the owner's, or Azure DevOps refuses", async () => {
    const empty = createTestServer(BASE);
    queries(empty, {});
    expect(await reader(empty).whoAmI()).toBeUndefined();

    const refused = createTestServer(BASE);
    refused.on("POST", /\/_apis\/wit\/wiql\?/, { status: 401, body: {} });
    expect(await reader(refused).whoAmI()).toBeUndefined();
  });
});
