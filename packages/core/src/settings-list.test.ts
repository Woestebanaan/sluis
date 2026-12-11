import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES } from "./jobs";
import { NOTIFICATION_KINDS, notificationSettingsOf } from "./notifications";
import { NO_AI } from "./settings";
import { looksSecret, resolveSettings, sameValue } from "./settings-layers";
import { SETTINGS, type Setting } from "./settings-list";

const all = Object.entries<Setting>(SETTINGS);
const ids = Object.keys(SETTINGS);
const defaults = resolveSettings(SETTINGS, {}).values;

describe("the list of settings", () => {
  it("names each setting area.name or area.part.name, in camelCase", () => {
    for (const id of ids) expect(id).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/);
  });

  it("has no id that's the start of another, so the file could be written nested one day", () => {
    for (const id of ids) expect(ids.filter((other) => other.startsWith(`${id}.`))).toEqual([]);
  });

  it("has no setting that reads like a token or a key, now or under an earlier name", () => {
    for (const [id, setting] of all) expect([id, ...(setting.was ?? [])].filter(looksSecret)).toEqual([]);
  });

  it("never gives an earlier name to a setting that's still there", () => {
    for (const [, setting] of all) expect((setting.was ?? []).filter((old) => ids.includes(old))).toEqual([]);
  });

  it("says what each setting is when nothing sets it: a default, or not set", () => {
    for (const [id, setting] of all) expect(setting.schema.safeParse(undefined).success, id).toBe(true);
  });

  it("starts where sluis starts today", () => {
    expect(defaults).toEqual({
      "mapping.jira.rankField": "customfield_10019",
      "mapping.jira.kinds": {},
      "mapping.jira.priorities": {},
      "mapping.jira.boards": [],
      "mapping.azureDevOps.kinds": {},
      "mapping.azureDevOps.resolvedStatus": "in_progress",
      "mapping.azureDevOps.startDateField": "Microsoft.VSTS.Scheduling.StartDate",
      "mapping.azureDevOps.endDateFields": ["Microsoft.VSTS.Scheduling.TargetDate", "Microsoft.VSTS.Scheduling.DueDate", "Microsoft.VSTS.Scheduling.FinishDate"],
      "mapping.azureDevOps.timeZone": "Europe/Amsterdam",
      "mapping.azureDevOps.boards": [],
      "ai.enabled": false,
      "ai.chat.effort": "low",
      "duplicates.enabled": false,
      "duplicates.judgeEffort": "off",
      "planning.days": "calendar",
      "notifications.assigned": true,
      "notifications.comment": true,
      "notifications.agent": true,
      "notifications.sync": true,
      "notifications.commentPreview": false,
      "sync.changes.enabled": true,
      "sync.changes.everyMinutes": 2,
      "sync.full.enabled": true,
      "sync.full.at": "02:00",
      "dailyCheck.enabled": true,
      "dailyCheck.at": "09:00",
    });
  });

  it("has the defaults the forms have", () => {
    expect({ enabled: defaults["ai.enabled"], duplicates: defaults["duplicates.enabled"] }).toEqual({ enabled: NO_AI.enabled, duplicates: NO_AI.duplicates });
    expect({
      poll: { on: defaults["sync.changes.enabled"], everyMinutes: defaults["sync.changes.everyMinutes"] },
      full: { on: defaults["sync.full.enabled"], at: defaults["sync.full.at"] },
      notifyDaily: { on: defaults["dailyCheck.enabled"], at: defaults["dailyCheck.at"] },
    }).toEqual(DEFAULT_JOB_SCHEDULES);
    const notifications = notificationSettingsOf(undefined);
    expect(defaults["notifications.commentPreview"]).toBe(notifications.commentPreview);
    for (const kind of NOTIFICATION_KINDS) expect(defaults[`notifications.${kind}`], kind).toBe(notifications.kinds[kind]);
  });

  it("takes its own examples, and tidies a value to what stays the same when it's read again", () => {
    for (const [id, setting] of all) {
      for (const example of [...(setting.examples ?? []), defaults[id as keyof typeof defaults]]) {
        const once = setting.schema.safeParse(example);
        expect(once.success, `${id}: ${JSON.stringify(example)}`).toBe(true);
        expect(sameValue(setting.schema.parse(once.data), once.data), id).toBe(true);
      }
    }
  });

  it("explains only values a choice has", () => {
    for (const [id, setting] of all) for (const value of Object.keys(setting.choices ?? {})) expect(setting.schema.safeParse(value).success, `${id}: ${value}`).toBe(true);
  });

  it("holds back what decides where a token is sent and which fields an Apply writes", () => {
    const restricted = all.filter(([, setting]) => setting.restricted).map(([id]) => id);
    expect(restricted).toEqual([
      "jira.address",
      "azureDevOps.organization",
      "mapping.jira.storyPointsField",
      "mapping.jira.sprintField",
      "mapping.jira.rankField",
      "mapping.jira.startDateField",
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "mapping.azureDevOps.storyPointsField",
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.resolvedStatus",
      "mapping.azureDevOps.startDateField",
      "mapping.azureDevOps.endDateFields",
      "mapping.azureDevOps.timeZone",
      "ai.chat.address",
      "ai.embeddings.address",
    ]);
  });

  it("gives each a title and a description in whole sentences", () => {
    for (const [id, setting] of all) {
      expect(setting.title.trim(), id).not.toBe("");
      expect(setting.description, id).toMatch(/[.:]$/);
    }
  });
});
