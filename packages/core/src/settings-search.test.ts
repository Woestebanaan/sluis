import { describe, expect, it } from "vitest";
import { SETTINGS } from "./settings-list";
import { matchesSearch, searchSettings } from "./settings-search";

describe("searching the settings", () => {
  it("finds nothing for nothing", () => {
    expect(searchSettings(SETTINGS, "")).toEqual([]);
    expect(searchSettings(SETTINGS, "   ")).toEqual([]);
    expect(searchSettings(SETTINGS, "zeppelin")).toEqual([]);
  });

  it("finds a setting by a word of its title, whatever the case", () => {
    // The title's word first; "1 is Critical" in a description after it.
    expect(searchSettings(SETTINGS, "Critical")).toEqual(["planning.days", "mapping.jira.priorities"]);
    expect(searchSettings(SETTINGS, "rank")).toEqual(["mapping.jira.rankField"]);
  });

  it("finds one by its id, typed whole or by its parts", () => {
    expect(searchSettings(SETTINGS, "sync.full.at")).toEqual(["sync.full.at"]);
    // "every few minutes" is in the description of the switch beside it, which comes after.
    expect(searchSettings(SETTINGS, "every minutes")).toEqual(["sync.changes.everyMinutes", "sync.changes.enabled"]);
    expect(searchSettings(SETTINGS, "everyminutes")).toEqual(["sync.changes.everyMinutes"]);
  });

  it("finds one by what it does, and by what a choice of it means", () => {
    expect(searchSettings(SETTINGS, "lock screen")).toEqual(["notifications.commentPreview"]);
    expect(searchSettings(SETTINGS, "holidays")).toEqual(["planning.days"]);
  });

  it("wants every word, each anywhere in the setting", () => {
    expect(searchSettings(SETTINGS, "jira sprint")).toEqual(["mapping.jira.sprintField", "mapping.jira.boards"]);
    expect(searchSettings(SETTINGS, "jira zeppelin")).toEqual([]);
  });

  it("puts a title's word before an id's, and that before a description's", () => {
    const found = searchSettings(SETTINGS, "token");
    // The four that are a token come first, in the list's order; the ones that only speak of one after.
    expect(found.slice(0, 4)).toEqual(["jira.readToken", "jira.writeToken", "azureDevOps.readToken", "azureDevOps.writeToken"]);
    expect(found).toContain("jira.address");
    expect(found.indexOf("jira.address")).toBeGreaterThan(3);
  });

  it("finds every setting of an area by the area's name", () => {
    expect(searchSettings(SETTINGS, "notifications")).toEqual(expect.arrayContaining(["notifications.assigned", "notifications.comment", "notifications.agent", "notifications.sync", "notifications.commentPreview"]));
  });
});

describe("a text besides the settings", () => {
  it("matches when it has every word", () => {
    expect(matchesSearch("About sluis: the version", "about version")).toBe(true);
    expect(matchesSearch("About sluis", "about reset")).toBe(false);
    expect(matchesSearch("About sluis", "")).toBe(false);
  });
});
