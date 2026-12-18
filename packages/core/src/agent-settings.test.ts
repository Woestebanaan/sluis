import { describe, expect, it } from "vitest";
import { AGENT_SETTING_TEXT_MAX, agentSettingsOverviewSchema, agentSettingsReading, agentSettingsSectionSchema, settingPlace, type AgentSettingsFacts } from "./agent-settings";
import { DEFAULT_SETTINGS } from "./settings-values";

const now = new Date("2026-12-18T12:00:00.000Z");

const facts = (extra: Partial<AgentSettingsFacts> = {}): AgentSettingsFacts => ({
  now,
  values: DEFAULT_SETTINGS,
  from: {},
  held: {},
  problems: [],
  sampleData: false,
  secrets: [],
  syncs: [],
  jobs: [],
  clusterNetworks: [],
  terminals: [],
  ...extra,
});

const QWEN = {
  name: "Qwen Code",
  image: "ghcr.io/qwenlm/qwen-code:0.30.6",
  setup: "",
  command: "qwen --yolo",
  secrets: [{ as: "OPENAI_API_KEY", secret: "llama" }],
  network: "internet",
  addresses: [],
  files: [{ path: "~/.qwen/settings.json", text: `{"env":{"OPENAI_BASE_URL":"http://localhost:9931/v1"}}` }],
};

describe("what the agent reads of its settings (PLAN.md M33)", () => {
  it("without a section, says each section with what's wrong in it, and nothing where nothing is", () => {
    const reading = agentSettingsOverviewSchema.parse(agentSettingsReading(facts()));
    expect(reading.sections.map((one) => one.section)).toEqual(["connections", "mapping", "ai", "terminals", "planning", "notifications", "jobs"]);
    expect(reading.sections.every((one) => one.wrong.length === 0)).toBe(true);
    expect(reading.sections.find((one) => one.section === "connections")?.settings).toBeGreaterThan(5);
    expect(reading.file).toEqual([]);
  });

  it("names what's wrong where it is: a sync that failed, a secret that isn't saved or runs out, a job that failed, a line that waits, the file", () => {
    const reading = agentSettingsOverviewSchema.parse(
      agentSettingsReading(
        facts({
          values: { ...DEFAULT_SETTINGS, "terminals.enabled": true, "terminals.contexts": [{ name: "sluis-minikube", server: "https://192.168.64.2:8443" }], "terminals.profiles": [QWEN] },
          held: { "jira.address": "https://elsewhere.example.com" },
          problems: [
            { id: "planning.days", line: 4, message: "Give a number of days." },
            { line: 1, message: "The file isn't JSON with comments." },
          ],
          secrets: [
            { name: "jira.read", use: "read", saved: true, savedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-20", usedBy: [{ id: "jira.readToken", title: "Jira: read token" }] },
            { name: "llama", use: "read", saved: false, savedAt: null, expiresAt: null, usedBy: [{ id: "terminals.profiles", title: "Qwen Code" }] },
          ],
          syncs: [{ source: "azure-devops", project: "Phoenix", lastPollAt: "2026-12-18T11:58:00.000Z", lastFullAt: null, lastError: "Azure DevOps rejected the read token (401)." }],
          jobs: [{ key: "full", last: { startedAt: "2026-12-18T02:00:00.000Z", finishedAt: "2026-12-18T02:01:00.000Z", outcome: "failed", problem: "Jira didn't answer." } }],
          clusterNetworks: [{ context: "sluis-minikube", server: "https://192.168.64.2:8443", held: false, at: "2026-12-18T11:00:00.000Z", by: "test" }],
        }),
      ),
    );
    const wrong = Object.fromEntries(reading.sections.map((one) => [one.section, one.wrong.join("\n")]));
    expect(wrong.connections).toContain("Jira's address was changed outside the app, and waits for the person's yes");
    expect(wrong.connections).toContain("The secret jira.read runs out on 2026-12-20.");
    expect(wrong.connections).toContain("Azure DevOps, Phoenix: the last read failed: Azure DevOps rejected the read token (401).");
    expect(wrong.planning).toContain("Line 4 of settings.jsonc: Give a number of days.");
    expect(wrong.jobs).toContain("Nightly full sync: its last run, 2026-12-18T02:01:00.000Z, failed: Jira didn't answer.");
    expect(wrong.terminals).toContain("The secret llama isn't saved, and Qwen Code names it.");
    expect(wrong.terminals).toContain("The cluster sluis-minikube (https://192.168.64.2:8443) doesn't hold a terminal to its network");
    expect(reading.file).toEqual(["Line 1: The file isn't JSON with comments."]);
  });

  it("gives a section's settings with their values, where each is from, and which only the person changes", () => {
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts({ values: { ...DEFAULT_SETTINGS, "jira.address": "https://shop.atlassian.net" }, from: { "jira.address": "file" } }), "connections"));
    expect(reading.title).toBe("Connections");
    expect(reading.now).toBe("2026-12-18T12:00:00.000Z");
    const address = reading.settings.find((setting) => setting.id === "jira.address");
    expect(address).toEqual({ id: "jira.address", title: "Jira's address", value: "https://shop.atlassian.net", from: "file", restricted: true });
    expect(reading.settings.find((setting) => setting.id === "jira.projects")?.restricted).toBeUndefined();
    expect(reading.found).toContain("No project has been read yet.");
  });

  it("gives a kind's config file as it is, so a wrong address in it shows, and cuts a long text", () => {
    const long = { ...QWEN, name: "Long", files: [{ path: "~/.claude/settings.json", text: "x".repeat(AGENT_SETTING_TEXT_MAX + 50) }] };
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts({ values: { ...DEFAULT_SETTINGS, "terminals.profiles": [QWEN, long] } }), "terminals"));
    const kinds = reading.settings.find((setting) => setting.id === "terminals.profiles")?.value as { files: { text: string }[] }[];
    expect(kinds[0]?.files[0]?.text).toContain("http://localhost:9931/v1");
    expect(kinds[1]?.files[0]?.text).toMatch(/… \(cut: 50 characters more\)$/);
  });

  it("says how the clusters switched on hold the network and how the last terminals ended, and what it doesn't keep", () => {
    const reading = agentSettingsSectionSchema.parse(
      agentSettingsReading(
        facts({
          values: { ...DEFAULT_SETTINGS, "terminals.contexts": [{ name: "sluis-minikube", server: "https://192.168.64.2:8443" }] },
          clusterNetworks: [
            { context: "sluis-minikube", server: "https://192.168.64.2:8443", held: false, at: "2026-12-18T11:00:00.000Z", by: "test" },
            { context: "smeding", server: "https://k8s.example.com", held: true, at: "2026-12-17T11:00:00.000Z", by: "terminal" },
          ],
          terminals: [{ id: "ab12cd", kind: "Qwen Code", context: "sluis-minikube", state: "failed", said: "The setup ended with an error (1), so the program wasn't started.", exitCode: 1, startedAt: "2026-12-18T10:00:00.000Z", endedAt: "2026-12-18T10:01:00.000Z" }],
        }),
        "terminals",
      ),
    );
    const found = reading.found.join("\n");
    expect(found).toContain("The cluster sluis-minikube (https://192.168.64.2:8443) doesn't hold a terminal to its network: None and a list can't be chosen there, only the internet, as a test container found on 2026-12-18T11:00:00.000Z.");
    // One that isn't switched on isn't said.
    expect(found).not.toContain("smeding");
    expect(found).toContain("The terminal ab12cd (Qwen Code, on sluis-minikube), started 2026-12-18T10:00:00.000Z: is failed, ended 2026-12-18T10:01:00.000Z, its program's exit code 1. Said: The setup ended with an error (1)");
    expect(found).toContain("Not kept here: what a terminal's screen shows");
  });

  it("says where the settings page shows a setting, and nothing for an id that isn't one", () => {
    expect(settingPlace("terminals.profiles")).toEqual({ section: "terminals", setting: "terminals.profiles" });
    expect(settingPlace("skills.on")).toEqual({ section: "ai", setting: "skills.on" });
    expect(settingPlace("no.such")).toBeUndefined();
  });
});
