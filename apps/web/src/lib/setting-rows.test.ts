import { DEFAULT_SETTINGS, SETTINGS, type SettingId, type SettingsView } from "@planner/core";
import { describe, expect, it } from "vitest";
import { briefOf, changedBySection, changedCount, CHOICE_LABELS, connectionSettings, controlOf, fileProblems, jsonLineOf, titleParts, listOfText, mappingSettings, putBack, resetWords, SETTING_IDS, settingOf, textOf, valuesOf, valueWords, waitingSettings } from "./setting-rows";

/** What the api says of settings.jsonc, with only what a test is about filled in. */
function viewOf(part: Partial<SettingsView> = {}): SettingsView {
  return { file: "/data/settings.jsonc", canOpen: false, sampleData: false, values: {}, from: {}, withoutFile: {}, problems: [], held: {}, lineNumbers: {}, mappingFound: {}, ...part };
}

describe("controlOf", () => {
  const kindOf = (id: SettingId) => controlOf(id).kind;

  it("gives every setting a control by what it is", () => {
    const kinds = Object.fromEntries(SETTING_IDS.map((id) => [id, kindOf(id)]));
    expect(kinds).toMatchObject({
      "jira.address": "text",
      "jira.projects": "list",
      "jira.readToken": "secret",
      "ai.chat.key": "secret",
      "jira.me": "text",
      "mapping.jira.startDateField": "text",
      "mapping.azureDevOps.storyPointsField": "list",
      "mapping.azureDevOps.endDateFields": "list",
      "mapping.azureDevOps.resolvedStatus": "choice",
      "duplicates.enabled": "switch",
      "ai.chat.effort": "text",
      "planning.days": "choice",
      "notifications.commentPreview": "switch",
      "sync.changes.everyMinutes": "choice",
      "sync.full.at": "time",
      "dailyCheck.at": "time",
    });
  });

  it("leaves only the lists of their own kind to a control their section hands in", () => {
    expect(SETTING_IDS.filter((id) => kindOf(id) === "other")).toEqual([
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "mapping.jira.boards",
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.boards",
      "terminals.contexts",
      "terminals.profiles",
      "terminals.removeAfterHours",
      "mcp.servers",
      "mcp.tools",
    ]);
  });

  it("says which use a secret's setting needs", () => {
    expect(controlOf("jira.readToken")).toEqual({ kind: "secret", use: "read" });
    expect(controlOf("azureDevOps.writeToken")).toEqual({ kind: "secret", use: "write" });
  });

  it("names a choice's values in words, with what each means where the list says", () => {
    expect(controlOf("planning.days")).toEqual({
      kind: "choice",
      choices: [
        { value: "calendar", label: "Calendar days", meaning: "Every day counts, weekends too." },
        { value: "working", label: "Working days", meaning: "Monday to Friday. Holidays aren't known, so they count as working days." },
      ],
    });
    const minutes = controlOf("sync.changes.everyMinutes");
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
    expect(settingOf(undefined, "planning.days")).toEqual({ loaded: false, value: "calendar", from: "default", withoutFile: "calendar", held: false, heldValue: undefined, problem: undefined });
    expect(settingOf(undefined, "jira.address").value).toBeUndefined();
    expect(valuesOf(undefined)).toBe(DEFAULT_SETTINGS);
  });

  it("gives the value in use, where it's from and what counts without the file", () => {
    const view = viewOf({
      values: { "mapping.jira.storyPointsField": "customfield_10028", "jira.projects": ["SHOP"] },
      from: { "mapping.jira.storyPointsField": "file", "jira.projects": "file" },
      withoutFile: { "mapping.jira.storyPointsField": "customfield_10016" },
    });
    expect(settingOf(view, "mapping.jira.storyPointsField")).toMatchObject({ loaded: true, value: "customfield_10028", from: "file", withoutFile: "customfield_10016", held: false });
    expect(settingOf(view, "jira.projects")).toMatchObject({ value: ["SHOP"], withoutFile: undefined });
    // A setting the api left out isn't set, or is its default.
    expect(settingOf(view, "jira.address")).toMatchObject({ value: undefined, from: "default" });
    expect(settingOf(view, "sync.full.at").value).toBe("02:00");
  });

  it("takes the default for a value that isn't one for the setting", () => {
    const view = viewOf({ values: { "planning.days": "fortnights", "duplicates.enabled": "yes" } });
    expect(settingOf(view, "planning.days").value).toBe("calendar");
    expect(valuesOf(view)["duplicates.enabled"]).toBe(false);
  });

  it("says when its line waits for my yes, with what the line says", () => {
    const view = viewOf({ values: { "jira.address": "https://one.atlassian.net" }, held: { "jira.address": "https://two.atlassian.net" } });
    expect(settingOf(view, "jira.address")).toMatchObject({ held: true, heldValue: "https://two.atlassian.net", value: "https://one.atlassian.net" });
    expect(settingOf(view, "jira.email").held).toBe(false);
  });

  it("has what's wrong with its line in the file, and leaves a line that only waits to its own notice", () => {
    const view = viewOf({
      problems: [
        { kind: "held", id: "jira.address", message: "jira.address was changed outside sluis." },
        { kind: "invalid", id: "sync.full.at", line: 4, message: "sync.full.at: Give the time as HH:MM." },
      ],
    });
    expect(settingOf(view, "sync.full.at").problem).toBe("sync.full.at: Give the time as HH:MM.");
    expect(settingOf(view, "jira.address").problem).toBeUndefined();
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
    expect(valueWords("jira.address", undefined)).toBe("not set");
    expect(valueWords("mapping.jira.startDateField", null)).toBe("none");
    expect(valueWords("duplicates.enabled", true)).toBe("on");
    expect(valueWords("notifications.sync", false)).toBe("off");
    expect(valueWords("jira.writeToken", "${secret:work.jira}")).toBe("the secret work.jira");
    expect(valueWords("planning.days", "working")).toBe("Working days");
    expect(valueWords("sync.changes.everyMinutes", 60)).toBe("Every hour");
    expect(valueWords("jira.projects", ["SHOP", "PAY"])).toBe("SHOP, PAY");
    expect(valueWords("mapping.jira.boards", [])).toBe("none");
    expect(valueWords("mapping.jira.kinds", { Bug: "bug", Initiative: "epic" })).toBe("Bug: bug, Initiative: epic");
    expect(valueWords("mapping.jira.kinds", {})).toBe("none");
    expect(valueWords("mapping.azureDevOps.boards", [{ project: "Phoenix", team: "Phoenix Team", backlog: "Stories" }])).toBe('[{"project":"Phoenix","team":"Phoenix Team","backlog":"Stories"}]');
  });

  it("says what Reset goes back to: the default, or what sluis found", () => {
    expect(resetWords("sync.full.at", "02:00")).toBe("Takes it out of settings.jsonc, so it goes back to the default: 02:00.");
    expect(resetWords("mapping.jira.storyPointsField", "customfield_10016")).toBe("Takes it out of settings.jsonc, so it goes back to what sluis found: customfield_10016.");
    expect(resetWords("jira.address", undefined)).toBe("Takes it out of settings.jsonc, so it goes back to the default: not set.");
  });
});

describe("what the page lists", () => {
  it("has the settings whose value is from the file, by section, in the list's order", () => {
    const view = viewOf({ from: { "sync.full.at": "file", "jira.projects": "file", "jira.address": "file", "mapping.jira.kinds": "found", "duplicates.enabled": "default", "planning.days": "file" } });
    expect(changedBySection(view)).toEqual([
      { section: "connections", ids: ["jira.address", "jira.projects"] },
      { section: "planning", ids: ["planning.days"] },
      { section: "jobs", ids: ["sync.full.at"] },
    ]);
    expect(changedBySection(viewOf())).toEqual([]);
  });

  it("has the settings that wait for my yes, with what's in use and what the file says", () => {
    const view = viewOf({
      values: { "jira.address": "https://one.atlassian.net", "jira.readToken": "${secret:jira.read}" },
      held: { "jira.readToken": "${secret:other}", "jira.address": "https://two.atlassian.net", "ai.chat.address": "http://localhost:8080/v1" },
    });
    expect(waitingSettings(view)).toEqual([
      { id: "jira.address", title: "Jira's address", inUse: "https://one.atlassian.net", fileSays: "https://two.atlassian.net" },
      { id: "jira.readToken", title: "Jira: read token", inUse: "the secret jira.read", fileSays: "the secret other" },
      { id: "ai.chat.address", title: "Chat model: address", inUse: "not set", fileSays: "http://localhost:8080/v1" },
    ]);
  });

  it("puts a waiting line back as what's in use, and takes it out when that's what counts without the file", () => {
    const view = viewOf({
      values: { "jira.address": "https://one.atlassian.net", "mapping.jira.rankField": "customfield_10019" },
      withoutFile: { "mapping.jira.rankField": "customfield_10019" },
      held: { "jira.address": "https://two.atlassian.net", "mapping.jira.rankField": "customfield_1", "ai.chat.address": "http://localhost:8080/v1" },
    });
    expect(putBack(view, "jira.address")).toEqual({ set: { "jira.address": "https://one.atlassian.net" } });
    expect(putBack(view, "mapping.jira.rankField")).toEqual({ reset: ["mapping.jira.rankField"] });
    // Not set, with or without the file: a value that isn't there can't be written.
    expect(putBack(view, "ai.chat.address")).toEqual({ reset: ["ai.chat.address"] });
  });

  it("has what's wrong in the file with its line, without the lines that only wait", () => {
    const view = viewOf({
      problems: [
        { kind: "syntax", line: 3, message: "A comma is missing." },
        { kind: "held", id: "jira.address", line: 2, message: "jira.address was changed outside sluis." },
        { kind: "unknown", id: "jira.adress", message: "jira.adress isn't a setting sluis knows." },
      ],
    });
    expect(fileProblems(view)).toEqual([{ line: 3, message: "A comma is missing." }, { message: "jira.adress isn't a setting sluis knows." }]);
  });

  it("knows a tool's connection settings and its part of the mapping, which Remove connection takes out together", () => {
    expect(connectionSettings("jira")).toEqual(["jira.address", "jira.email", "jira.projects", "jira.readToken", "jira.writeToken", "jira.me"]);
    expect(connectionSettings("azureDevOps")).toEqual(["azureDevOps.organization", "azureDevOps.projects", "azureDevOps.readToken", "azureDevOps.writeToken", "azureDevOps.me"]);
    expect(mappingSettings("jira")).toEqual([
      "mapping.jira.storyPointsField",
      "mapping.jira.sprintField",
      "mapping.jira.rankField",
      "mapping.jira.startDateField",
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "mapping.jira.boards",
    ]);
    expect(mappingSettings("azureDevOps")).toEqual([
      "mapping.azureDevOps.storyPointsField",
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.resolvedStatus",
      "mapping.azureDevOps.startDateField",
      "mapping.azureDevOps.endDateFields",
      "mapping.azureDevOps.timeZone",
      "mapping.azureDevOps.boards",
    ]);
    // Neither has the other's, and every mapping setting is one tool's.
    expect([...mappingSettings("jira"), ...mappingSettings("azureDevOps")]).toEqual(SETTING_IDS.filter((id) => id.startsWith("mapping.")));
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
    expect(jsonLineOf("jira.address", "https://example.atlassian.net")).toBe('"jira.address": "https://example.atlassian.net"');
    expect(jsonLineOf("jira.projects", ["SHOP", "OPS"])).toBe('"jira.projects": ["SHOP","OPS"]');
    expect(jsonLineOf("duplicates.enabled", false)).toBe('"duplicates.enabled": false');
    expect(jsonLineOf("jira.readToken", "${secret:jira.read}")).toBe('"jira.readToken": "${secret:jira.read}"');
    // One that isn't set: its example, to fill in.
    expect(jsonLineOf("jira.address", undefined)).toBe('"jira.address": "https://your-site.atlassian.net"');
  });

  it("splits a title at its colon, and leaves one without", () => {
    expect(titleParts("Jira: read token")).toEqual({ of: "Jira", what: "read token" });
    expect(titleParts("Jira's address")).toEqual({ what: "Jira's address" });
  });

  it("counts the settings that have a line in the file", () => {
    expect(changedCount(viewOf({ from: { "jira.address": "file", "duplicates.enabled": "file", "planning.days": "default", "jira.me": "found" } }))).toBe(2);
    expect(changedCount(viewOf())).toBe(0);
  });
});
