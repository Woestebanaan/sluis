import { DEFAULT_SETTINGS, type SecretView, type SettingsValues } from "@planner/core";
import { describe, expect, it } from "vitest";
import { daysLeft, secretsToMind, soonWords } from "./secret-rows";

const NOW = new Date("2026-12-11T15:30:00.000Z");

const secret = (name: string, part: Partial<SecretView> = {}): SecretView => ({ name, use: "read", saved: true, savedAt: "2026-12-01T09:00:00.000Z", expiresAt: null, usedBy: [], ...part });

/** The settings with Jira and Azure DevOps connected, each naming its tokens' secrets as at the start. */
const CONNECTED: SettingsValues = {
  ...DEFAULT_SETTINGS,
  "connections.jira.address": "https://example.atlassian.net",
  "connections.jira.email": "me@example.com",
  "connections.jira.projects": ["SHOP"],
  "connections.azureDevOps.organization": "example",
  "connections.azureDevOps.projects": ["Phoenix"],
};

describe("daysLeft", () => {
  it("counts whole days to a day, which is good through that day", () => {
    expect(["2026-12-20", "2026-12-12", "2026-12-11", "2026-12-10", "2027-03-12"].map((day) => daysLeft(day, NOW))).toEqual([9, 1, 0, -1, 91]);
  });

  it("has nothing to say of what isn't a day", () => {
    expect(daysLeft("soon", NOW)).toBeUndefined();
  });
});

describe("soonWords", () => {
  it("says how near a day is once it's within two weeks, and nothing before", () => {
    expect(["2026-12-26", "2026-12-25", "2026-12-20", "2026-12-12", "2026-12-11", "2026-12-10", "2026-12-08"].map((day) => soonWords(day, NOW))).toEqual([
      undefined,
      "in 14 days",
      "in 9 days",
      "tomorrow",
      "today",
      "yesterday",
      "3 days ago",
    ]);
    expect(soonWords(null, NOW)).toBeUndefined();
  });
});

describe("secretsToMind", () => {
  it("minds nothing while nothing is connected, though no secret is saved", () => {
    expect(secretsToMind(DEFAULT_SETTINGS, [secret("jira.read", { saved: false }), secret("jira.write", { use: "write", saved: false })], NOW)).toEqual([]);
  });

  it("minds a connected tool's read token that isn't saved, and not its write token", () => {
    const secrets = [secret("jira.read", { saved: false }), secret("jira.write", { use: "write", saved: false }), secret("azure-devops.read")];
    expect(secretsToMind(CONNECTED, secrets, NOW)).toEqual([{ name: "jira.read", about: "missing", why: "jira.read isn't saved, so nothing is read from Jira." }]);
    // Also when the api's list doesn't have the name at all.
    expect(secretsToMind(CONNECTED, [secret("jira.read")], NOW)).toEqual([{ name: "azure-devops.read", about: "missing", why: "azure-devops.read isn't saved, so nothing is read from Azure DevOps." }]);
  });

  it("goes by the secret a setting names, not by the name it had at the start", () => {
    const values: SettingsValues = { ...CONNECTED, "connections.jira.readToken": "${secret:work.jira}" };
    expect(secretsToMind(values, [secret("jira.read"), secret("azure-devops.read")], NOW)).toEqual([{ name: "work.jira", about: "missing", why: "work.jira isn't saved, so nothing is read from Jira." }]);
  });

  it("minds a secret whose day is near or past, and one that's wrong for its setting, each once", () => {
    const secrets = [
      secret("jira.read", { expiresAt: "2027-03-12" }),
      secret("azure-devops.read", { expiresAt: "2026-12-20" }),
      secret("chat.key", { expiresAt: "2026-12-08", problem: "chat.key is saved for changing, and the chat model's key is opened for reading. Save it again for reading." }),
      secret("work-proxy", { expiresAt: "2026-12-09" }),
      // A day on a name nothing is saved under says nothing.
      secret("old", { saved: false, expiresAt: "2026-12-01" }),
    ];
    expect(secretsToMind(CONNECTED, secrets, NOW)).toEqual([
      { name: "azure-devops.read", about: "day", why: "azure-devops.read runs out in 9 days." },
      { name: "chat.key", about: "problem", why: "chat.key is saved for changing, and the chat model's key is opened for reading. Save it again for reading." },
      { name: "work-proxy", about: "day", why: "work-proxy ran out 2 days ago." },
    ]);
  });
});
