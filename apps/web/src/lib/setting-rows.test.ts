import { DEFAULT_SETTINGS, OWN_CONNECTIONS, SETTINGS_TO_START as SETTINGS, type SettingId, type SettingsView } from "@planner/core";
import { describe, expect, it } from "vitest";
import { briefOf, changedBySection, changedCount, CHOICE_LABELS, configuredConnections, connectionSettings, controlOf, fileProblems, jsonLineOf, titleParts, listOfText, mappingSettings, putBack, resetWords, settingOf, textOf, valuesOf, valueWords, waitingSettings, whyAsked, everyLineOf, isOfNoConnection, isRow, listOf, settingOfId } from "./setting-rows";


/** Every setting of a new sluis: each tool's connection under its own name. */
const SETTING_IDS = Object.keys(SETTINGS) as SettingId[];

/** What the api says of settings.jsonc, with only what a test is about filled in. */
function viewOf(part: Partial<SettingsView> = {}): SettingsView {
  return { file: "/data/settings.jsonc", canOpen: false, sampleData: false, values: {}, written: {}, from: {}, withoutFile: {}, problems: [], held: {}, lineNumbers: {}, connections: [...OWN_CONNECTIONS], mappingFound: {}, ...part };
}

describe("controlOf", () => {
  const kindOf = (id: SettingId) => controlOf(id, SETTINGS).kind;

  it("gives every setting a control by what it is", () => {
    const kinds = Object.fromEntries(SETTING_IDS.map((id) => [id, kindOf(id)]));
    expect(kinds).toMatchObject({
      "connections.jira.address": "text",
      "connections.jira.projects": "list",
      "connections.jira.readToken": "secret",
      "ai.chat.key": "secret",
      "connections.jira.me": "text",
      "mapping.jira.startDateField": "text",
      "mapping.azureDevOps.storyPointsField": "list",
      "mapping.azureDevOps.endDateFields": "list",
      "mapping.azureDevOps.resolvedStatus": "choice",
      "ai.duplicates.enabled": "switch",
      "ai.chat.effort": "text",
      "planning.days": "choice",
      "notifications.commentPreview": "switch",
      "jobs.syncChanges.everyMinutes": "choice",
      "jobs.fullSync.at": "time",
      "jobs.dailyCheck.at": "time",
    });
  });

  it("leaves only the lists of their own kind to a control their section hands in", () => {
    expect(SETTING_IDS.filter((id) => kindOf(id) === "other")).toEqual([
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.boards",
      "mapping.github.kinds",
      "mapping.github.statuses",
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "mapping.jira.boards",
      "ai.mcp.servers",
      "ai.mcp.tools",
      "terminals.clusters.contexts",
      "terminals.pods",
      "terminals.removeAfterHours",
    ]);
  });

  it("says which use a secret's setting needs", () => {
    expect(controlOf("connections.jira.readToken", SETTINGS)).toEqual({ kind: "secret", use: "read" });
    expect(controlOf("connections.azureDevOps.writeToken", SETTINGS)).toEqual({ kind: "secret", use: "write" });
  });

  it("names a choice's values in words, with what each means where the list says", () => {
    expect(controlOf("planning.days", SETTINGS)).toEqual({
      kind: "choice",
      choices: [
        { value: "calendar", label: "Calendar days", meaning: "Every day counts, weekends too." },
        { value: "working", label: "Working days", meaning: "Monday to Friday. Holidays aren't known, so they count as working days." },
      ],
    });
    const minutes = controlOf("jobs.syncChanges.everyMinutes", SETTINGS);
    expect(minutes.kind === "choice" && minutes.choices.map((choice) => [choice.value, choice.label])).toEqual([
      [1, "Every minute"],
      [2, "Every 2 minutes"],
      [5, "Every 5 minutes"],
      [10, "Every 10 minutes"],
      [15, "Every 15 minutes"],
      [30, "Every 30 minutes"],
      [60, "Every hour"],
    ]);
    expect(CHOICE_LABELS["planning.days"]).toEqual({ calendar: "Calendar days", working: "Working days" });
  });
});

describe("settingOf", () => {
  it("is the default until the api has said", () => {
    expect(settingOf(undefined, "planning.days")).toEqual({ loaded: false, value: "calendar", written: "calendar", names: false, from: "default", withoutFile: "calendar", held: false, heldValue: undefined, problem: undefined });
    expect(settingOf(undefined, "connections.jira.address").value).toBeUndefined();
    expect(valuesOf(undefined)).toBe(DEFAULT_SETTINGS);
  });

  it("gives a line that names a variable as it's written beside the value in use, and puts it back as it's written (PLAN.md M38)", () => {
    const address = "http://${variable:machine.clusterAddress}:9931/v1";
    const view = viewOf({ values: { "ai.chat.address": "http://192.0.2.1:9931/v1" }, written: { "ai.chat.address": address }, from: { "ai.chat.address": "file" } });
    expect(settingOf(view, "ai.chat.address")).toMatchObject({ value: "http://192.0.2.1:9931/v1", written: address, names: true });
    expect(settingOf(view, "ai.chat.model")).toMatchObject({ written: undefined, names: false });
    expect(putBack(view, "ai.chat.address")).toEqual({ set: { "ai.chat.address": address } });
  });

  it("gives the value in use, where it's from and what counts without the file", () => {
    const view = viewOf({
      values: { "mapping.jira.storyPointsField": "customfield_10028", "connections.jira.projects": ["SHOP"] },
      from: { "mapping.jira.storyPointsField": "file", "connections.jira.projects": "file" },
      withoutFile: { "mapping.jira.storyPointsField": "customfield_10016" },
    });
    expect(settingOf(view, "mapping.jira.storyPointsField")).toMatchObject({ loaded: true, value: "customfield_10028", from: "file", withoutFile: "customfield_10016", held: false });
    expect(settingOf(view, "connections.jira.projects")).toMatchObject({ value: ["SHOP"], withoutFile: undefined });
    // A setting the api left out isn't set, or is its default.
    expect(settingOf(view, "connections.jira.address")).toMatchObject({ value: undefined, from: "default" });
    expect(settingOf(view, "jobs.fullSync.at").value).toBe("02:00");
  });

  it("takes the default for a value that isn't one for the setting", () => {
    const view = viewOf({ values: { "planning.days": "fortnights", "ai.duplicates.enabled": "yes" } });
    expect(settingOf(view, "planning.days").value).toBe("calendar");
    expect(valuesOf(view)["ai.duplicates.enabled"]).toBe(false);
  });

  it("says when its line waits for my yes, with what the line says", () => {
    const view = viewOf({ values: { "connections.jira.address": "https://one.atlassian.net" }, held: { "connections.jira.address": "https://two.atlassian.net" } });
    expect(settingOf(view, "connections.jira.address")).toMatchObject({ held: true, heldValue: "https://two.atlassian.net", value: "https://one.atlassian.net" });
    expect(settingOf(view, "connections.jira.email").held).toBe(false);
  });

  it("has what's wrong with its line in the file, and leaves a line that only waits to its own notice", () => {
    const view = viewOf({
      problems: [
        { kind: "held", id: "connections.jira.address", message: "connections.jira.address was changed outside sluis." },
        { kind: "invalid", id: "jobs.fullSync.at", line: 4, message: "jobs.fullSync.at: Give the time as HH:MM." },
      ],
    });
    expect(settingOf(view, "jobs.fullSync.at").problem).toBe("jobs.fullSync.at: Give the time as HH:MM.");
    expect(settingOf(view, "connections.jira.address").problem).toBeUndefined();
  });
});

describe("a value as text", () => {
  it("is a text as it is, a list with commas between, and nothing for none", () => {
    expect(textOf("customfield_10016")).toBe("customfield_10016");
    expect(textOf(["SHOP", "PAY"])).toBe("SHOP, PAY");
    expect(textOf(undefined)).toBe("");
    expect(textOf(null)).toBe("");
    expect(textOf({ Bug: "bug" })).toBe("");
  });

  it("reads a list as typed: commas between, spaces and empty parts dropped", () => {
    expect(listOfText(" SHOP ,PAY,, ")).toEqual(["SHOP", "PAY"]);
    expect(listOfText(" , ")).toEqual([]);
  });

  it("says a value in words", () => {
    expect(valueWords("connections.jira.address", undefined, SETTINGS)).toBe("not set");
    expect(valueWords("mapping.jira.startDateField", null, SETTINGS)).toBe("none");
    expect(valueWords("ai.duplicates.enabled", true, SETTINGS)).toBe("on");
    expect(valueWords("notifications.sync", false, SETTINGS)).toBe("off");
    expect(valueWords("connections.jira.writeToken", "${secret:work.jira}", SETTINGS)).toBe("the secret work.jira");
    expect(valueWords("planning.days", "working", SETTINGS)).toBe("Working days");
    expect(valueWords("jobs.syncChanges.everyMinutes", 60, SETTINGS)).toBe("Every hour");
    expect(valueWords("connections.jira.projects", ["SHOP", "PAY"], SETTINGS)).toBe("SHOP, PAY");
    expect(valueWords("mapping.jira.boards", [], SETTINGS)).toBe("none");
    expect(valueWords("mapping.jira.kinds", { Bug: "bug", Initiative: "epic" }, SETTINGS)).toBe("Bug: bug, Initiative: epic");
    expect(valueWords("mapping.jira.kinds", {}, SETTINGS)).toBe("none");
    expect(valueWords("mapping.azureDevOps.boards", [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }], SETTINGS)).toBe('[{"project":"Phoenix","team":"Phoenix Team","backlog":"Stories"}]');
  });

  it("says what Reset goes back to: the default, or what sluis found", () => {
    expect(resetWords("jobs.fullSync.at", "02:00", SETTINGS)).toBe("Takes it out of settings.jsonc, so it goes back to the default: 02:00.");
    expect(resetWords("mapping.jira.storyPointsField", "customfield_10016", SETTINGS)).toBe("Takes it out of settings.jsonc, so it goes back to what sluis found: customfield_10016.");
    expect(resetWords("connections.jira.address", undefined, SETTINGS)).toBe("Takes it out of settings.jsonc, so it goes back to the default: not set.");
  });
});

describe("what the page lists", () => {
  it("has the settings whose value is from the file, by section, in the list's order", () => {
    const view = viewOf({ from: { "jobs.fullSync.at": "file", "connections.jira.projects": "file", "connections.jira.address": "file", "mapping.jira.kinds": "found", "ai.duplicates.enabled": "default", "planning.days": "file" } });
    expect(changedBySection(view)).toEqual([
      { section: "connections", ids: ["connections.jira.address", "connections.jira.projects"] },
      { section: "planning", ids: ["planning.days"] },
      { section: "jobs", ids: ["jobs.fullSync.at"] },
    ]);
    expect(changedBySection(viewOf())).toEqual([]);
  });

  it("has the settings that wait for my yes, with what's in use and what the file says", () => {
    const view = viewOf({
      values: { "connections.jira.address": "https://one.atlassian.net", "connections.jira.readToken": "${secret:jira.read}" },
      held: { "connections.jira.readToken": "${secret:other}", "connections.jira.address": "https://two.atlassian.net", "ai.chat.address": "http://localhost:8080/v1" },
    });
    expect(waitingSettings(view)).toEqual([
      { id: "connections.jira.address", title: "Jira's address", inUse: "https://one.atlassian.net", fileSays: "https://two.atlassian.net" },
      { id: "connections.jira.readToken", title: "Jira: read token", inUse: "the secret jira.read", fileSays: "the secret other" },
      { id: "ai.chat.address", title: "Chat model: address", inUse: "not set", fileSays: "http://localhost:8080/v1" },
    ]);
  });

  it("says where a waiting list differs, with its variables by name on both sides, and why sluis asks", () => {
    const kind = { name: "Qwen Code", image: "qwen", setup: "", command: "qwen", secrets: [], network: "addresses", addresses: ["model.example.com:443"] };
    const written = { ...kind, addresses: ["${variable:sluis.chatServer}"], files: [{ path: "~/.qwen/settings.json", text: "one\ntwo" }] };
    const now = { ...written, addresses: [...written.addresses, "pypi.org:443"], files: [{ path: "~/.qwen/settings.json", text: "one\nthree" }] };
    const [waiting] = waitingSettings(viewOf({ values: { "terminals.pods": [kind] }, written: { "terminals.pods": [written] }, held: { "terminals.pods": [now] } }));
    expect(waiting?.changes).toEqual([
      { place: "Qwen Code, network list", removed: [], added: ["pypi.org:443"] },
      { place: "Qwen Code, ~/.qwen/settings.json", removed: ["two"], added: ["three"] },
    ]);
    expect(waiting?.inUse).toBe(JSON.stringify([written], null, 2));
    expect(whyAsked(["terminals.pods"])).toBe("what a terminal runs and reaches");
    expect(whyAsked(["connections.jira.address", "mapping.jira.rankField", "ai.chat.address", "ai.skills.on"])).toBe("where a token is sent, what a change of yours writes and what the agent can do without asking");
  });

  it("puts a waiting line back as what's in use, and takes it out when that's what counts without the file", () => {
    const view = viewOf({
      values: { "connections.jira.address": "https://one.atlassian.net", "mapping.jira.rankField": "customfield_10019" },
      withoutFile: { "mapping.jira.rankField": "customfield_10019" },
      held: { "connections.jira.address": "https://two.atlassian.net", "mapping.jira.rankField": "customfield_1", "ai.chat.address": "http://localhost:8080/v1" },
    });
    expect(putBack(view, "connections.jira.address")).toEqual({ set: { "connections.jira.address": "https://one.atlassian.net" } });
    expect(putBack(view, "mapping.jira.rankField")).toEqual({ reset: ["mapping.jira.rankField"] });
    // Not set, with or without the file: a value that isn't there can't be written.
    expect(putBack(view, "ai.chat.address")).toEqual({ reset: ["ai.chat.address"] });
  });

  it("has what's wrong in the file with its line, without the lines that only wait or are still read as they're written", () => {
    const view = viewOf({
      problems: [
        { kind: "syntax", line: 3, message: "A comma is missing." },
        { kind: "renamed", id: "sync.full.at", line: 4, message: "sync.full.at is called jobs.fullSync.at now." },
        { kind: "moved", id: "connections.jira.email", line: 5, message: 'connections.jira.email is written inside "connections" now.' },
        { kind: "held", id: "connections.jira.address", line: 2, message: "connections.jira.address was changed outside sluis." },
        { kind: "unknown", id: "jira.adress", message: "jira.adress isn't a setting sluis knows." },
      ],
    });
    expect(fileProblems(view)).toEqual([{ line: 3, message: "A comma is missing." }, { message: "jira.adress isn't a setting sluis knows." }]);
  });

  it("knows a tool's connection settings and its part of the mapping, which Remove connection takes out together", () => {
    expect(connectionSettings("jira", SETTINGS)).toEqual(["connections.jira.title", "connections.jira.address", "connections.jira.email", "connections.jira.projects", "connections.jira.readToken", "connections.jira.writeToken", "connections.jira.me"]);
    expect(connectionSettings("azureDevOps", SETTINGS)).toEqual(["connections.azureDevOps.title", "connections.azureDevOps.organization", "connections.azureDevOps.projects", "connections.azureDevOps.readToken", "connections.azureDevOps.writeToken", "connections.azureDevOps.me"]);
    expect(mappingSettings("jira", SETTINGS)).toEqual([
      "mapping.jira.storyPointsField",
      "mapping.jira.sprintField",
      "mapping.jira.rankField",
      "mapping.jira.startDateField",
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "mapping.jira.boards",
    ]);
    expect(mappingSettings("azureDevOps", SETTINGS)).toEqual([
      "mapping.azureDevOps.storyPointsField",
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.resolvedStatus",
      "mapping.azureDevOps.startDateField",
      "mapping.azureDevOps.endDateFields",
      "mapping.azureDevOps.timeZone",
      "mapping.azureDevOps.boards",
    ]);
    // GitHub has Projects and no address (PLAN.md M34).
    expect(connectionSettings("github", SETTINGS)).toEqual(["connections.github.title", "connections.github.projects", "connections.github.readToken", "connections.github.writeToken", "connections.github.me"]);
    expect(mappingSettings("github", SETTINGS)).toEqual(["mapping.github.kinds", "mapping.github.statuses"]);
    // None has another's, and every mapping setting is one tool's.
    expect([...mappingSettings("azureDevOps", SETTINGS), ...mappingSettings("github", SETTINGS), ...mappingSettings("jira", SETTINGS)]).toEqual(SETTING_IDS.filter((id) => id.startsWith("mapping.")));
  });

  it("knows the connections I set up from the ones a tool only has to fill in: by a line in the file, also one that waits", () => {
    const set = (from: SettingsView["from"], held: SettingsView["held"] = {}) => configuredConnections(viewOf({ connections: [...OWN_CONNECTIONS], from, held })).map((one) => one.name);
    expect(set({})).toEqual([]);
    expect(set({ "connections.github.projects": "file", "connections.jira.me": "found", "connections.azureDevOps.readToken": "default" })).toEqual(["github"]);
    // Just added: only the line that says its tool.
    expect(set({ "connections.jira.tool": "file" })).toEqual(["jira"]);
    expect(set({}, { "connections.azureDevOps.organization": "example" })).toEqual(["azureDevOps"]);
    // A line of a mapping alone is no connection.
    expect(set({ "mapping.jira.rankField": "file" })).toEqual([]);

    // Nothing leads to a setting of one that isn't there: it has no row. A setting that's no connection's always has one.
    const view = viewOf({ connections: [...OWN_CONNECTIONS], from: { "connections.github.projects": "file" } });
    expect(["connections.github.readToken", "mapping.github.kinds", "planning.days", "connections.jira.readToken", "mapping.jira.rankField"].filter((id) => isOfNoConnection(id, view))).toEqual(["connections.jira.readToken", "mapping.jira.rankField"]);
    expect(isOfNoConnection("connections.jira.readToken", undefined)).toBe(false);
  });

  it("has a connection under a name of my own with its tool's settings, called what the connection is (M40)", () => {
    const work = { name: "work", tool: "jira", title: "Work" } as const;
    const view = viewOf({
      connections: [...OWN_CONNECTIONS.filter((one) => one.tool !== "jira"), work],
      values: { "connections.work.tool": "jira", "connections.work.address": "https://example.atlassian.net", "connections.work.readToken": "${secret:work.read}" },
      from: { "connections.work.tool": "file", "connections.work.address": "file" },
    });
    const list = listOf(view);
    // Its tool's rows, without the line that says which tool it's of: that never changes.
    expect(connectionSettings("work", list)).toEqual(["connections.work.title", "connections.work.address", "connections.work.email", "connections.work.projects", "connections.work.readToken", "connections.work.writeToken", "connections.work.me"]);
    expect(connectionSettings("jira", list)).toEqual([]);
    expect(mappingSettings("work", list)).toContain("mapping.work.sprintField");
    // Remove connection takes every line of it out, the one that says its tool too.
    expect(everyLineOf("work", list)).toEqual(expect.arrayContaining(["connections.work.tool", "connections.work.address", "mapping.work.kinds"]));
    expect(everyLineOf("work", list).every((id) => id.startsWith("connections.work.") || id.startsWith("mapping.work."))).toBe(true);
    expect(settingOfId("connections.work.address", list).title).toBe("Work's address");
    expect(controlOf("connections.work.readToken", list)).toEqual({ kind: "secret", use: "read" });
    expect(valueWords("connections.work.readToken", "${secret:work.read}", list)).toBe("the secret work.read");
    expect(valueWords("mapping.work.resolvedStatus", "done", list)).toBe("Done");
    expect(jsonLineOf("connections.work.projects", ["SHOP"], list)).toBe('"connections": { "work": { "projects": ["SHOP"] } }');
    expect(valuesOf(view)["connections.work.address"]).toBe("https://example.atlassian.net");
    // The line that says its tool is no row, so it's not among the changed ones the page lists.
    expect(changedBySection(view)).toEqual([{ section: "connections", ids: ["connections.work.address"] }]);
    expect(changedCount(view)).toBe(1);
    expect(isRow("connections.work.tool")).toBe(false);
    // A setting this page doesn't know, from an api that's newer, is still a row to show.
    expect(settingOfId("connections.later.address", list).title).toBe("connections.later.address");
  });
});

describe("what a row shows of what a setting does", () => {
  it("is its first sentence, with the rest kept behind More", () => {
    expect(briefOf("The organization's name: the part after dev.azure.com/ in its address. Its tokens are saved in Settings, under Secrets.")).toEqual({
      first: "The organization's name: the part after dev.azure.com/ in its address.",
      rest: "Its tokens are saved in Settings, under Secrets.",
    });
    // A full stop inside an address or a number ends no sentence.
    expect(briefOf("Where your Jira site is, such as https://your-site.atlassian.net. sluis reads it from there.").first).toBe("Where your Jira site is, such as https://your-site.atlassian.net.");
    expect(briefOf("One sentence only.")).toEqual({ first: "One sentence only.", rest: "" });
    expect(briefOf("No full stop")).toEqual({ first: "No full stop", rest: "" });
  });

  it("gives every setting a first sentence that says something by itself, and loses none of the words", () => {
    for (const [id, setting] of Object.entries(SETTINGS)) {
      const { first, rest } = briefOf(setting.description);
      expect(first.length, id).toBeGreaterThan(30);
      expect(first, id).toMatch(/[.!?]$/);
      expect(rest === "" ? first : `${first} ${rest}`, id).toBe(setting.description);
    }
  });
});

describe("what a row's gear copies, and how its title is shown", () => {
  it("gives a setting as the line the file has for it, or would have", () => {
    // A connection's, inside the list of connections, and its mapping's under mapping there.
    expect(jsonLineOf("connections.jira.address", "https://example.atlassian.net", SETTINGS)).toBe('"connections": { "jira": { "address": "https://example.atlassian.net" } }');
    expect(jsonLineOf("connections.jira.projects", ["SHOP", "OPS"], SETTINGS)).toBe('"connections": { "jira": { "projects": ["SHOP","OPS"] } }');
    expect(jsonLineOf("mapping.jira.rankField", "customfield_10019", SETTINGS)).toBe('"connections": { "jira": { "mapping": { "rankField": "customfield_10019" } } }');
    expect(jsonLineOf("ai.duplicates.enabled", false, SETTINGS)).toBe('"ai.duplicates.enabled": false');
    expect(jsonLineOf("connections.jira.readToken", "${secret:jira.read}", SETTINGS)).toBe('"connections": { "jira": { "readToken": "${secret:jira.read}" } }');
    // One that isn't set: its example, to fill in.
    expect(jsonLineOf("connections.jira.address", undefined, SETTINGS)).toBe('"connections": { "jira": { "address": "https://your-site.atlassian.net" } }');
  });

  it("splits a title at its colon, and leaves one without", () => {
    expect(titleParts("Jira: read token")).toEqual({ of: "Jira", what: "read token" });
    expect(titleParts("Jira's address")).toEqual({ what: "Jira's address" });
  });

  it("counts the settings that have a line in the file", () => {
    expect(changedCount(viewOf({ from: { "connections.jira.address": "file", "ai.duplicates.enabled": "file", "planning.days": "default", "connections.jira.me": "found" } }))).toBe(2);
    expect(changedCount(viewOf())).toBe(0);
  });
});
