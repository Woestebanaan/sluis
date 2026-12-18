import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES } from "./jobs";
import { keyOfUse } from "./secrets";
import { NO_AI } from "./settings";
import { looksSecret, resolveSettings, sameValue, secretsUsed } from "./settings-layers";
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

  it("lets only a setting that names a secret read like a token or a key, and such a one takes nothing but a name", () => {
    for (const [id, setting] of all) {
      expect(looksSecret(id), id).toBe(setting.secret !== undefined);
      if (!setting.secret) expect((setting.was ?? []).filter(looksSecret), id).toEqual([]);
    }
    for (const [id, setting] of all.filter(([, one]) => one.secret)) {
      for (const token of ["ATATT3xFfGF0-a-token", "glpat-123", "${secret:}", "Bearer ${secret:jira.read}", "${env:JIRA_TOKEN}", 12, null]) {
        expect(setting.schema.safeParse(token).success, `${id}: ${String(token)}`).toBe(false);
      }
      expect(setting.schema.parse("${secret:my-own_token.2}"), id).toBe("${secret:my-own_token.2}");
    }
  });

  it("names each secret a setting uses to start with, a write token's as one for changing", () => {
    expect(secretsUsed(SETTINGS, defaults)).toEqual([
      { name: "jira.read", id: "jira.readToken", title: "Jira: read token", use: "read" },
      { name: "jira.write", id: "jira.writeToken", title: "Jira: write token", use: "write" },
      { name: "azure-devops.read", id: "azureDevOps.readToken", title: "Azure DevOps: read token", use: "read" },
      { name: "azure-devops.write", id: "azureDevOps.writeToken", title: "Azure DevOps: write token", use: "write" },
      { name: "chat.key", id: "ai.chat.key", title: "Chat model: key", use: "read" },
      { name: "embeddings.key", id: "ai.embeddings.key", title: "Embeddings model: key", use: "read" },
    ]);
    // The names the forms saved them under since M24, each sealed with the key its use has: only a write token's with the one the jobs don't hold.
    for (const usage of secretsUsed(SETTINGS, defaults)) expect(keyOfUse(usage.use), usage.name).toBe(usage.name.endsWith(".write") ? "write" : "settings");
  });

  it("never gives an earlier name to a setting that's still there", () => {
    for (const [, setting] of all) expect((setting.was ?? []).filter((old) => ids.includes(old))).toEqual([]);
  });

  it("says what each setting is when nothing sets it: a default, or not set", () => {
    for (const [id, setting] of all) expect(setting.schema.safeParse(undefined).success, id).toBe(true);
  });

  it("starts where sluis starts today", () => {
    expect(defaults).toEqual({
      "jira.readToken": "${secret:jira.read}",
      "jira.writeToken": "${secret:jira.write}",
      "azureDevOps.readToken": "${secret:azure-devops.read}",
      "azureDevOps.writeToken": "${secret:azure-devops.write}",
      "ai.chat.key": "${secret:chat.key}",
      "ai.embeddings.key": "${secret:embeddings.key}",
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
      "ai.chat.effort": "low",
      "ai.chat.compaction": true,
      "ai.memories.knowledge": true,
      "ai.memories.enabled": true,
      "ai.memories.askBeforeSaving": true,
      "ai.fieldAgents.calls": "auto",
      "duplicates.enabled": false,
      "duplicates.judgeEffort": "off",
      "terminals.enabled": false,
      "terminals.kubeconfig": ["~/.kube/config"],
      "terminals.contexts": [],
      "terminals.profiles": [],
      "terminals.removeAfterHours": 24,
      "mcp.servers": {},
      "mcp.tools": {},
      "mcp.sluis.toolsOff": [],
      "skills.enabled": true,
      "skills.on": [],
      "skills.askBeforeSaving": true,
      "planning.days": "calendar",
      "notifications.assigned": true,
      "notifications.comment": true,
      "notifications.agent": true,
      "notifications.sync": true,
      "notifications.terminal": true,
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
    expect(defaults["duplicates.enabled"]).toBe(NO_AI.duplicates);
    expect({
      poll: { on: defaults["sync.changes.enabled"], everyMinutes: defaults["sync.changes.everyMinutes"] },
      full: { on: defaults["sync.full.enabled"], at: defaults["sync.full.at"] },
      notifyDaily: { on: defaults["dailyCheck.enabled"], at: defaults["dailyCheck.at"] },
    }).toEqual(DEFAULT_JOB_SCHEDULES);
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

  it("holds back what decides where a token is sent, which fields an Apply writes, whether the agent's change to a memory or a skill waits for my click, where a terminal may run, which MCP servers' tools and skills the agents have, and which of sluis's own MCP server's tools another client gets", () => {
    const restricted = all.filter(([, setting]) => setting.restricted).map(([id]) => id);
    expect(restricted).toEqual([
      "jira.address",
      "jira.readToken",
      "jira.writeToken",
      "azureDevOps.organization",
      "azureDevOps.readToken",
      "azureDevOps.writeToken",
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
      "ai.chat.key",
      "ai.embeddings.address",
      "ai.embeddings.key",
      "ai.memories.askBeforeSaving",
      "skills.on",
      "skills.askBeforeSaving",
      "mcp.servers",
      "mcp.tools",
      "mcp.sluis.toolsOff",
      "terminals.enabled",
      "terminals.kubeconfig",
      "terminals.contexts",
      "terminals.profiles",
    ]);
  });

  it("keeps the agent asking before it saves a memory when the file says otherwise and I didn't (M30)", () => {
    // Written by an editor, a copied file, or anything else that isn't the app's own window.
    const outside = resolveSettings(SETTINGS, { file: { "ai.memories.askBeforeSaving": false }, confirmed: {} });
    expect(outside.values["ai.memories.askBeforeSaving"]).toBe(true);
    expect(outside.held).toEqual({ "ai.memories.askBeforeSaving": false });
    expect(outside.problems).toEqual([
      {
        kind: "held",
        id: "ai.memories.askBeforeSaving",
        message:
          "ai.memories.askBeforeSaving was changed outside sluis, and it decides where a token is sent, what a change of yours writes, or what the agent may save without asking. It isn't used until you say so in Settings; until then the default counts.",
      },
    ]);
    // Switched off in the app's window, which is my yes.
    const mine = resolveSettings(SETTINGS, { file: { "ai.memories.askBeforeSaving": false }, confirmed: { "ai.memories.askBeforeSaving": false } });
    expect([mine.values["ai.memories.askBeforeSaving"], mine.held]).toEqual([false, {}]);
  });

  it("gives each a title and a description in whole sentences", () => {
    for (const [id, setting] of all) {
      expect(setting.title.trim(), id).not.toBe("");
      expect(setting.description, id).toMatch(/[.:]$/);
    }
  });
});
