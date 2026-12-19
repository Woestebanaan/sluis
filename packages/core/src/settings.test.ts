import { describe, expect, it } from "vitest";
import { adoConnectionSchema, aiOn, aiSettingsSchema, effortSchema, githubConnectionSchema, jiraConnectionSchema, modelEffortsInputSchema, modelListInputSchema, NO_AI } from "./settings";

const jira = { baseUrl: "https://example.atlassian.net/", email: " me@example.com ", projects: ["SHOP", "PAY", "SHOP"] };

describe("a Jira connection", () => {
  it("is tidied as it's read: no slash at the end, no spaces, each project once", () => {
    expect(jiraConnectionSchema.parse(jira)).toEqual({ baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP", "PAY"] });
  });

  it("says what's wrong in words", () => {
    const messages = (input: unknown) => jiraConnectionSchema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];
    expect(messages({ ...jira, baseUrl: "http://example.atlassian.net" })[0]).toMatch(/has to start with https:\/\//);
    expect(messages({ ...jira, email: "me" })[0]).toMatch(/email of the Atlassian account/);
    expect(messages({ ...jira, projects: [] })[0]).toMatch(/at least one Jira project/);
    expect(messages({ ...jira, projects: ["SHOP; DROP"] })[0]).toMatch(/by its key, such as SHOP/);
  });

  it("holds no token and no day one runs out: those are a secret's", () => {
    expect(Object.keys(jiraConnectionSchema.shape)).toEqual(["baseUrl", "email", "projects"]);
    expect(jiraConnectionSchema.parse({ ...jira, readToken: "not-a-token", readTokenExpiresAt: "2027-03-01" })).not.toHaveProperty("readToken");
  });
});

describe("an Azure DevOps connection", () => {
  const ado = { org: "example", projects: ["Phoenix", "Team Rocket"] };

  it("takes the organization's name and project names with spaces", () => {
    expect(adoConnectionSchema.parse(ado)).toEqual(ado);
    expect(Object.keys(adoConnectionSchema.shape)).toEqual(["org", "projects"]);
  });

  it("refuses an address where the organization's name goes", () => {
    expect(adoConnectionSchema.safeParse({ ...ado, org: "https://dev.azure.com/example" }).error?.issues[0]?.message).toMatch(/only the organization's name/);
    expect(adoConnectionSchema.safeParse({ ...ado, projects: [] }).error?.issues[0]?.message).toMatch(/at least one Azure DevOps project/);
  });
});

describe("a GitHub connection (PLAN.md M34)", () => {
  const projects = (...given: string[]) => githubConnectionSchema.safeParse({ projects: given });

  it("takes a Project by its owner and number, or by its address on github.com, and keeps the owner and number", () => {
    expect(projects("acme/1", " sam-lee/12 ").data).toEqual({ projects: ["acme/1", "sam-lee/12"] });
    expect(projects("https://github.com/orgs/acme/projects/1", "https://github.com/users/sam-lee/projects/12/views/3?layout=board").data).toEqual({ projects: ["acme/1", "sam-lee/12"] });
    // One Project written both ways is one Project.
    expect(projects("acme/1", "https://github.com/orgs/acme/projects/1/").data).toEqual({ projects: ["acme/1"] });
    expect(Object.keys(githubConnectionSchema.shape)).toEqual(["projects"]);
  });

  it("refuses what isn't a Project: a repository, an address elsewhere, a path that would reach another part of GitHub's API", () => {
    const refused = /Give a Project by its owner and number, such as acme\/1, or paste its address from github\.com/;
    for (const not of ["acme/shop", "acme", "acme/1/items", "../orgs/acme/1", "acme/1?x=1", "https://github.example.com/orgs/acme/projects/1", "http://github.com/orgs/acme/projects/1", "https://github.com/acme/shop/issues/1"]) {
      expect(projects(not).error?.issues[0]?.message, not).toMatch(refused);
    }
    expect(projects().error?.issues[0]?.message).toMatch(/at least one GitHub Project/);
  });
});

describe("AI and its models", () => {
  it("fill in how much the models think, and drop the slash at the end of an address", () => {
    const parsed = aiSettingsSchema.parse({ chat: { baseUrl: "http://localhost:8080/v1/", model: "qwen3.8-27b" }, embeddings: null, duplicates: false });
    expect(parsed.chat).toEqual({ baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low", judgeEffort: "off" });
  });

  it("take any level a model server can name as the effort, and nothing that couldn't be one", () => {
    const effortOf = (reasoningEffort: string) => aiSettingsSchema.safeParse({ chat: { baseUrl: "http://localhost:8080/v1", model: "m", reasoningEffort, judgeEffort: "high" }, embeddings: null, duplicates: false });
    expect(effortOf("high").data?.chat).toMatchObject({ reasoningEffort: "high", judgeEffort: "high" });
    expect(effortOf("xhigh").success).toBe(true);
    expect(effortOf("not a level").error?.issues[0]?.message).toBe("Pick an effort the model has, such as low or high.");
    expect(effortOf("").success).toBe(false);
    expect(effortSchema.parse(" medium ")).toBe("medium");
  });

  it("refuse an address that isn't one, and a model without a name", () => {
    const messages = (chat: unknown) => aiSettingsSchema.safeParse({ chat, embeddings: null, duplicates: false }).error?.issues.map((issue) => issue.message) ?? [];
    expect(messages({ baseUrl: "localhost:8080", model: "m" })[0]).toMatch(/such as http:\/\/localhost:8080\/v1/);
    expect(messages({ baseUrl: "http://localhost:8080/v1", model: " " })[0]).toMatch(/Name the model/);
  });

  it("starts with no model and no duplicate detection, and has no switch of its own", () => {
    expect(NO_AI).toEqual({ chat: null, embeddings: null, duplicates: false });
    expect(Object.keys(aiSettingsSchema.shape)).toEqual(["chat", "embeddings", "duplicates"]);
  });

  it("is on while it has a chat model, and off without one", () => {
    const chat = aiSettingsSchema.shape.chat.parse({ baseUrl: "http://localhost:8080/v1", model: "m" });
    expect(aiOn({ chat })).toBe(true);
    expect(aiOn({ chat: null })).toBe(false);
    expect(aiOn(NO_AI)).toBe(false);
  });
});

describe("asking a model server what it has", () => {
  it("takes the address as typed, with a typed key or a saved one to try", () => {
    expect(modelListInputSchema.parse({ baseUrl: "http://localhost:8080/v1/", savedKey: "chat" })).toEqual({ baseUrl: "http://localhost:8080/v1", savedKey: "chat" });
    expect(modelListInputSchema.safeParse({ baseUrl: "http://localhost:8080/v1", apiKey: " " }).error?.issues[0]?.message).toMatch(/A key can't be empty/);
    expect(modelListInputSchema.safeParse({ baseUrl: "http://localhost:8080/v1", savedKey: "jira" }).success).toBe(false);
  });

  it("asks for a model's effort levels by its name, and loads it only when told to", () => {
    expect(modelEffortsInputSchema.parse({ baseUrl: "http://localhost:8080/v1", model: " qwen ", load: true })).toEqual({ baseUrl: "http://localhost:8080/v1", model: "qwen", load: true });
    expect(modelEffortsInputSchema.safeParse({ baseUrl: "http://localhost:8080/v1" }).success).toBe(false);
  });
});
