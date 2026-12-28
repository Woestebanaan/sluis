import { describe, expect, it } from "vitest";
import { AGENT_SETTING_TEXT_MAX, agentMayPropose, agentSettingsOverviewSchema, agentSettingsReading, agentSettingsSectionSchema, checkSettingsProposal, proposalLineWords, settingPlace, settingsProposalView, settingValueWords, type AgentSettingsFacts } from "./agent-settings";
import { settingsOf } from "./connection-settings";
import { DEFAULT_SETTINGS, readSettings } from "./settings-values";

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
    expect(reading.sections.map((one) => one.section)).toEqual(["connections", "mapping", "ai", "terminals", "shortcuts", "planning", "notifications", "jobs"]);
    expect(reading.sections.every((one) => one.wrong.length === 0)).toBe(true);
    expect(reading.sections.find((one) => one.section === "connections")?.settings).toBeGreaterThan(5);
    expect(reading.file).toEqual([]);
  });

  it("names what's wrong where it is: a sync that failed, a secret that isn't saved or runs out, a job that failed, a line that waits, the file", () => {
    const reading = agentSettingsOverviewSchema.parse(
      agentSettingsReading(
        facts({
          values: { ...DEFAULT_SETTINGS, "terminals.clusters.contexts": [{ name: "sluis-minikube", server: "https://192.168.64.2:8443" }], "terminals.pods": [QWEN] },
          held: { "connections.jira.address": "https://elsewhere.example.com" },
          problems: [
            { id: "planning.days", line: 4, message: "Give a number of days." },
            { line: 1, message: "The file isn't JSON with comments." },
          ],
          secrets: [
            { name: "jira.read", use: "read", saved: true, savedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-20", usedBy: [{ id: "connections.jira.readToken", title: "Jira: read token" }] },
            { name: "llama", use: "read", saved: false, savedAt: null, expiresAt: null, usedBy: [{ id: "terminals.pods", title: "Qwen Code" }] },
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
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts({ values: { ...DEFAULT_SETTINGS, "connections.jira.address": "https://shop.atlassian.net" }, from: { "connections.jira.address": "file" } }), "connections"));
    expect(reading.title).toBe("Connections");
    expect(reading.now).toBe("2026-12-18T12:00:00.000Z");
    const address = reading.settings.find((setting) => setting.id === "connections.jira.address");
    expect(address).toEqual({ id: "connections.jira.address", title: "Jira's address", part: "Jira", value: "https://shop.atlassian.net", from: "file", onlyThePerson: true });
    expect(reading.settings.find((setting) => setting.id === "connections.jira.projects")?.onlyThePerson).toBeUndefined();
    expect(reading.found).toContain("No project has been read yet.");
    // On sample data it says so, of every tool sluis reads (M34).
    expect(agentSettingsSectionSchema.parse(agentSettingsReading(facts({ sampleData: true }), "connections")).found).toContain("sluis runs on sample data: the connections aren't used, and nothing is read from Jira, Azure DevOps or GitHub.");
  });

  it("gives a kind's config file as it is, so a wrong address in it shows, and cuts a long text", () => {
    const long = { ...QWEN, name: "Long", files: [{ path: "~/.claude/settings.json", text: "x".repeat(AGENT_SETTING_TEXT_MAX + 50) }] };
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts({ values: { ...DEFAULT_SETTINGS, "terminals.pods": [QWEN, long] } }), "terminals"));
    const kinds = reading.settings.find((setting) => setting.id === "terminals.pods")?.value as { files: { text: string }[] }[];
    expect(kinds[0]?.files[0]?.text).toContain("http://localhost:9931/v1");
    expect(kinds[1]?.files[0]?.text).toMatch(/… \(cut: 50 characters more\)$/);
  });

  it("says how the clusters switched on hold the network and how the last terminals ended, and what it doesn't keep", () => {
    const reading = agentSettingsSectionSchema.parse(
      agentSettingsReading(
        facts({
          values: { ...DEFAULT_SETTINGS, "terminals.clusters.contexts": [{ name: "sluis-minikube", server: "https://192.168.64.2:8443" }] },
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
    expect(found).toContain("The cluster sluis-minikube (https://192.168.64.2:8443) doesn't hold a terminal to its network: a list can't be chosen there, only the internet, as a test container found on 2026-12-18T11:00:00.000Z.");
    // One that isn't switched on isn't said.
    expect(found).not.toContain("smeding");
    expect(found).toContain("The terminal ab12cd (Qwen Code, on sluis-minikube), started 2026-12-18T10:00:00.000Z: is failed, ended 2026-12-18T10:01:00.000Z, its program's exit code 1. Said: The setup ended with an error (1)");
    expect(found).toContain("Not kept here: what a terminal's screen shows");
  });

  it("says what a kind's network won't let through, from the settings alone, and nothing on a cluster that keeps nothing back", () => {
    const MINIKUBE = { name: "sluis-minikube", server: "https://192.168.64.2:8443" };
    const qwen = { ...QWEN, files: [{ path: "~/.qwen/settings.json", text: `{"env":{"OPENAI_BASE_URL":"http://192.168.64.1:9931/v1"}}` }] };
    const withKinds = facts({ values: { ...DEFAULT_SETTINGS, "terminals.clusters.contexts": [MINIKUBE], "terminals.pods": [qwen] } });
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(withKinds, "terminals"));
    const found = reading.found.join("\n");
    expect(found).toContain("Qwen Code needs 192.168.64.1:9931 (from ~/.qwen/settings.json), and its network won't let it through: A private address, which the internet leaves out. Choose The addresses listed, and list 192.168.64.1:9931.");
    // On a cluster that keeps nothing back, there's no such line, and no advice to list what can't be listed there.
    const loose = facts({ ...withKinds, clusterNetworks: [{ context: MINIKUBE.name, server: MINIKUBE.server, held: false, at: "2026-12-18T21:05:00.000Z", by: "test" }] });
    expect(agentSettingsSectionSchema.parse(agentSettingsReading(loose, "terminals")).found.join("\n")).not.toContain("its network won't let it through");
    const wrong = agentSettingsOverviewSchema.parse(agentSettingsReading(withKinds)).sections.find((one) => one.section === "terminals")?.wrong ?? [];
    expect(wrong).toEqual([expect.stringContaining("Qwen Code needs 192.168.64.1:9931")]);
  });

  it("says where the settings page shows a setting, and nothing for an id that isn't one", () => {
    expect(settingPlace("terminals.pods")).toEqual({ section: "terminals", setting: "terminals.pods" });
    expect(settingPlace("ai.skills.on")).toEqual({ section: "ai", setting: "ai.skills.on" });
    expect(settingPlace("no.such")).toBeUndefined();
  });
});

describe("what the agent may propose of its settings (PLAN.md M33)", () => {
  const values = { ...DEFAULT_SETTINGS, "terminals.removeAfterHours": 12 };
  const withoutFile = DEFAULT_SETTINGS;

  it("refuses a restricted setting, and one that sets the agent's own reach, with what to do instead", () => {
    expect(agentMayPropose("terminals.removeAfterHours")).toBeUndefined();
    expect(agentMayPropose("connections.jira.address")).toContain("only the person changes, on the settings page");
    expect(agentMayPropose("terminals.pods")).toContain("open it with show_setting");
    expect(agentMayPropose("ai.skills.enabled")).toContain("decides what you may reach yourself");
    expect(agentMayPropose("ai.memories.knowledge")).toContain("decides what you may reach yourself");
    expect(agentMayPropose("no.such")).toBe("There's no setting no.such. Use an id as read_settings gives it.");
    // The reading marks the same ones.
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts(), "ai"));
    expect(reading.settings.find((setting) => setting.id === "ai.skills.enabled")?.onlyThePerson).toBe(true);
    expect(reading.settings.find((setting) => setting.id === "ai.chat.model")?.onlyThePerson).toBeUndefined();
  });

  it("keeps each line with the value in use as before, and a reset with what counts without its line", () => {
    expect(checkSettingsProposal([{ id: "terminals.removeAfterHours", value: 48 }, { id: "planning.days", value: "working" }], values, withoutFile)).toEqual({
      lines: [
        { id: "terminals.removeAfterHours", before: 12, after: 48 },
        { id: "planning.days", before: DEFAULT_SETTINGS["planning.days"], after: "working" },
      ].filter((line) => line.before !== line.after),
    });
    expect(checkSettingsProposal([{ id: "terminals.removeAfterHours", reset: true }], values, withoutFile)).toEqual({ lines: [{ id: "terminals.removeAfterHours", before: 12, after: 24, reset: true }] });
  });

  it("keeps a line that names a variable as it's written, checked with its value, and refuses one without a value (PLAN.md M38)", () => {
    const model = "${variable:model.name}";
    const variables = { mine: { "model.name": "qwen" }, system: {} };
    expect(checkSettingsProposal([{ id: "ai.chat.model", value: model }], values, withoutFile, variables)).toMatchObject({ lines: [{ id: "ai.chat.model", after: model }] });
    expect(checkSettingsProposal([{ id: "ai.chat.model", value: model }], values, withoutFile)).toMatchObject({ problem: expect.stringContaining("There's no variable model.name.") });
  });

  it("names the variables there are in the reading without a section, and none of their values", () => {
    const reading = agentSettingsReading(facts({ variables: { mine: { "model.host": "models.example.com" }, system: { "machine.user": "sanne" } } }));
    expect(JSON.stringify(reading)).toContain("${variable:model.host}: the person's own.");
    expect(JSON.stringify(reading)).toContain("${variable:machine.user}");
    expect(JSON.stringify(reading)).not.toMatch(/models\.example\.com|sanne/);
  });

  it("knows a connection under a name of my own by the settings its tool gives it, and can't propose one into being (M40)", () => {
    const work = readSettings({ file: { "connections.work.tool": "jira", "connections.work.title": "Work", "connections.work.address": "https://shop.atlassian.net", "connections.work.projects": ["SHOP"] } }).values;
    const reading = agentSettingsSectionSchema.parse(agentSettingsReading(facts({ values: work, from: { "connections.work.address": "file" } }), "connections"));
    expect(reading.settings.find((setting) => setting.id === "connections.work.address")).toEqual({ id: "connections.work.address", title: "Work's address", part: "Work", value: "https://shop.atlassian.net", from: "file", onlyThePerson: true });
    expect(reading.settings.some((setting) => setting.id.startsWith("connections.jira."))).toBe(false);
    // Which projects it reads is the agent's to propose, as for any connection; where it is, and which tool it's of, is mine.
    expect(checkSettingsProposal([{ id: "connections.work.projects", value: ["SHOP", "OPS"] }], work, work)).toEqual({ lines: [{ id: "connections.work.projects", before: ["SHOP"], after: ["SHOP", "OPS"] }] });
    expect(checkSettingsProposal([{ id: "connections.work.tool", value: "github" }], work, work)).toMatchObject({ problem: expect.stringContaining("Work: tool (connections.work.tool) is one only the person changes") });
    // A connection that isn't there has no settings: adding one is mine to do, in the window.
    expect(checkSettingsProposal([{ id: "connections.side.tool", value: "github" }, { id: "connections.side.projects", value: ["acme/1"] }], work, work)).toEqual({
      problem: "Nothing was proposed. There's no setting connections.side.tool. Use an id as read_settings gives it. There's no setting connections.side.projects. Use an id as read_settings gives it.",
    });
    expect(settingPlace("connections.work.address", settingsOf(work))).toEqual({ section: "connections", setting: "connections.work.address" });
    expect(settingPlace("connections.work.address")).toBeUndefined();
    expect(proposalLineWords({ id: "connections.work.projects", before: ["SHOP"], after: [] }, settingsOf(work)).title).toBe("Work projects");
  });

  it("keeps nothing when a line is refused, and says every problem", () => {
    const refused = checkSettingsProposal([{ id: "terminals.removeAfterHours", value: -3 }, { id: "connections.jira.address", value: "https://elsewhere.example.com" }, { id: "terminals.removeAfterHours", value: 12 }], values, withoutFile);
    expect(refused).toMatchObject({ problem: expect.stringMatching(/^Nothing was proposed\. terminals\.removeAfterHours: .+ Jira's address \(connections\.jira\.address\) is one only the person changes/) });
    expect(checkSettingsProposal([{ id: "terminals.removeAfterHours", value: 12 }], values, withoutFile)).toEqual({ problem: "Nothing was proposed. terminals.removeAfterHours is 12 already." });
    expect(checkSettingsProposal([{ id: "terminals.removeAfterHours" }], values, withoutFile)).toEqual({ problem: "Nothing was proposed. terminals.removeAfterHours: give the value it should have, or reset: true." });
    expect(checkSettingsProposal([{ id: "planning.days", reset: true }], values, withoutFile)).toMatchObject({ problem: expect.stringContaining("is at what counts without its line already") });
  });

  it("shows a kept proposal with each value now, and marks a line that changed since", () => {
    const kept = { id: "spr_1", reason: "Keep them two days.", status: "open" as const, createdAt: "2026-12-18T12:00:00.000Z", lines: [{ id: "terminals.removeAfterHours", before: 12, after: 48 }] };
    expect(settingsProposalView(kept, values).lines).toEqual([{ id: "terminals.removeAfterHours", before: 12, after: 48, title: "Remove an ended terminal after", section: "terminals", now: 12, changed: false }]);
    expect(settingsProposalView(kept, { ...values, "terminals.removeAfterHours": 6 }).lines[0]).toMatchObject({ now: 6, changed: true });
  });

  it("says a value in words: on and off, a list by its entries, nothing as not set", () => {
    expect([true, false, undefined, 48, "working", "", ["SHOP", "WEB"], [], { a: 1 }].map(settingValueWords)).toEqual(["on", "off", "not set", "48", "working", "empty", "SHOP, WEB", "none", '{"a":1}']);
    expect(proposalLineWords({ id: "terminals.removeAfterHours", before: 12, after: 24, reset: true })).toEqual({ id: "terminals.removeAfterHours", title: "Remove an ended terminal after", before: "12", after: "24 (its default)" });
  });
});
