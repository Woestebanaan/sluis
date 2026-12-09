import { describe, expect, it } from "vitest";
import {
  meInputSchema,
  meSchema,
  myIds,
  adoConnectionInputSchema,
  jiraConnectionInputSchema,
  jiraConnectionSchema,
  aiOn,
  aiSettingsInputSchema,
  aiSettingsSchema,
  keyOfSecret,
  SECRET_NAMES,
  tokenDates,
  tokenExpiryOf,
  tokenSecret,
} from "./settings";

const jira = { baseUrl: "https://example.atlassian.net/", email: " me@example.com ", projects: ["SHOP", "PAY", "SHOP"], readTokenExpiresAt: "2027-03-01", writeTokenExpiresAt: "" };

describe("a Jira connection", () => {
  it("is tidied as it's read: no slash at the end, no spaces, each project once, an empty day as none", () => {
    expect(jiraConnectionSchema.parse(jira)).toEqual({ baseUrl: "https://example.atlassian.net", email: "me@example.com", projects: ["SHOP", "PAY"], readTokenExpiresAt: "2027-03-01", writeTokenExpiresAt: null });
  });

  it("says what's wrong in words", () => {
    const messages = (input: unknown) => jiraConnectionSchema.safeParse(input).error?.issues.map((issue) => issue.message) ?? [];
    expect(messages({ ...jira, baseUrl: "http://example.atlassian.net" })[0]).toMatch(/has to start with https:\/\//);
    expect(messages({ ...jira, email: "me" })[0]).toMatch(/email of the Atlassian account/);
    expect(messages({ ...jira, projects: [] })[0]).toMatch(/at least one Jira project/);
    expect(messages({ ...jira, projects: ["SHOP; DROP"] })[0]).toMatch(/by its key, such as SHOP/);
    expect(messages({ ...jira, readTokenExpiresAt: "1 March" })[0]).toMatch(/as 2027-03-01/);
  });

  it("takes a token to replace the saved one, null to remove it, and nothing to keep it", () => {
    expect(jiraConnectionInputSchema.parse({ ...jira, readToken: " secret ", writeToken: null })).toMatchObject({ readToken: "secret", writeToken: null });
    expect(jiraConnectionInputSchema.parse(jira)).not.toHaveProperty("readToken");
    expect(jiraConnectionInputSchema.safeParse({ ...jira, readToken: " " }).error?.issues[0]?.message).toMatch(/can't be empty/);
  });
});

describe("an Azure DevOps connection", () => {
  const ado = { org: "example", projects: ["Phoenix", "Team Rocket"], readTokenExpiresAt: null, writeTokenExpiresAt: null };

  it("takes the organization's name and project names with spaces", () => {
    expect(adoConnectionInputSchema.parse(ado)).toEqual(ado);
  });

  it("refuses an address where the organization's name goes", () => {
    expect(adoConnectionInputSchema.safeParse({ ...ado, org: "https://dev.azure.com/example" }).error?.issues[0]?.message).toMatch(/only the organization's name/);
    expect(adoConnectionInputSchema.safeParse({ ...ado, projects: [] }).error?.issues[0]?.message).toMatch(/at least one Azure DevOps project/);
  });
});

describe("AI and its models", () => {
  it("fill in how much the models think, and drop the slash at the end of an address", () => {
    const parsed = aiSettingsInputSchema.parse({ chat: { baseUrl: "http://localhost:8080/v1/", model: "qwen3.8-27b", apiKey: "key" }, embeddings: null, duplicates: false });
    expect(parsed.chat).toEqual({ baseUrl: "http://localhost:8080/v1", model: "qwen3.8-27b", reasoningEffort: "low", judgeEffort: "off", apiKey: "key" });
  });

  it("take any level a model server can name as the effort, and nothing that couldn't be one", () => {
    const effortOf = (reasoningEffort: string) => aiSettingsInputSchema.safeParse({ chat: { baseUrl: "http://localhost:8080/v1", model: "m", reasoningEffort, judgeEffort: "high" }, embeddings: null, duplicates: false });
    expect(effortOf("high").data?.chat).toMatchObject({ reasoningEffort: "high", judgeEffort: "high" });
    expect(effortOf("xhigh").success).toBe(true);
    expect(effortOf("not a level").error?.issues[0]?.message).toBe("Pick an effort the model has, such as low or high.");
    expect(effortOf("").success).toBe(false);
  });

  it("refuse an address that isn't one, and a model without a name", () => {
    const messages = (chat: unknown) => aiSettingsInputSchema.safeParse({ chat, embeddings: null, duplicates: false }).error?.issues.map((issue) => issue.message) ?? [];
    expect(messages({ baseUrl: "localhost:8080", model: "m" })[0]).toMatch(/such as http:\/\/localhost:8080\/v1/);
    expect(messages({ baseUrl: "http://localhost:8080/v1", model: " " })[0]).toMatch(/Name the model/);
  });

  it("is off until it's turned on, and turned on only with a chat model", () => {
    const chat = { baseUrl: "http://localhost:8080/v1", model: "m" };
    // Saved before AI could be turned off, or never saved: off.
    expect(aiSettingsSchema.parse({ chat, embeddings: null, duplicates: true }).enabled).toBe(false);
    expect(aiSettingsInputSchema.parse({ enabled: true, chat, embeddings: null, duplicates: false }).enabled).toBe(true);
    // Off keeps the chat model for later.
    expect(aiSettingsInputSchema.parse({ enabled: false, chat, embeddings: null, duplicates: false }).chat).toMatchObject(chat);
    const refused = aiSettingsInputSchema.safeParse({ enabled: true, chat: null, embeddings: null, duplicates: false }).error?.issues[0];
    expect(refused).toMatchObject({ path: ["chat", "baseUrl"], message: expect.stringMatching(/AI needs a chat model/) });
  });

  it("is on only when it's turned on and has a chat model", () => {
    const chat = aiSettingsSchema.shape.chat.parse({ baseUrl: "http://localhost:8080/v1", model: "m" });
    expect(aiOn({ enabled: true, chat })).toBe(true);
    expect(aiOn({ enabled: false, chat })).toBe(false);
    expect(aiOn({ enabled: true, chat: null })).toBe(false);
  });
});

describe("secrets", () => {
  it("seals the write tokens with the key only the api holds, and everything else with the shared one", () => {
    expect(SECRET_NAMES.filter((name) => keyOfSecret(name) === "write")).toEqual(["jira.write", "azure-devops.write"]);
    expect(tokenSecret("azure-devops", "read")).toBe("azure-devops.read");
  });
});

describe("when tokens run out", () => {
  const connections = {
    jira: jiraConnectionSchema.parse({ ...jira, writeTokenExpiresAt: "2027-01-15" }),
    azureDevOps: null,
  };

  it("the banner gets the earlier of a tool's two days", () => {
    expect(tokenExpiryOf(connections)).toEqual({ jira: "2027-01-15", azureDevOps: null });
  });

  it("the daily check gets each token that has a day", () => {
    expect(tokenDates(connections)).toEqual([
      { tool: "jira", token: "read", date: "2027-03-01" },
      { tool: "jira", token: "write", date: "2027-01-15" },
    ]);
  });
});

describe("who I am in each tool", () => {
  it("is whom I chose, else whom the read token belongs to, each person once", () => {
    const sanne = meSchema.parse({ detected: "sanne@example.com" });
    expect(myIds({ jira: sanne, azureDevOps: sanne })).toEqual(["sanne@example.com"]);
    expect(myIds({ jira: meSchema.parse({ chosen: "tom@example.com", detected: "bot@example.com" }), azureDevOps: sanne })).toEqual(["tom@example.com", "sanne@example.com"]);
  });

  it("is nobody until the sync asked the tool, or when it didn't say", () => {
    expect(myIds({ jira: meSchema.parse({}), azureDevOps: meSchema.parse({ detected: null }) })).toEqual([]);
  });

  it("takes a person, or null to follow the token again", () => {
    expect(meInputSchema.parse({ tool: "azure-devops", personId: " sanne@example.com " })).toEqual({ tool: "azure-devops", personId: "sanne@example.com" });
    expect(meInputSchema.parse({ tool: "jira", personId: null }).personId).toBeNull();
    expect(meInputSchema.safeParse({ tool: "jira", personId: " " }).success).toBe(false);
    expect(meInputSchema.safeParse({ tool: "trello", personId: null }).success).toBe(false);
  });
});
