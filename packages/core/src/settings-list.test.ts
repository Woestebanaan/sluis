import { describe, expect, it } from "vitest";
import { DEFAULT_JOB_SCHEDULES } from "./jobs";
import { keyOfUse, looksSecret } from "./secrets";
import { NO_AI } from "./settings";
import { resolveSettings, sameValue, secretsUsed } from "./settings-layers";
import { settingIdNow, SETTINGS_TO_START as SETTINGS } from "./connection-settings";
import { isAiOnlyPart, isAiOnlySetting, isConnectionsSection, partTitle, SETTING_PARTS, SETTING_SECTIONS, settingPart, settingPlaceWords, settingSection, type Setting, type SettingId } from "./settings-list";

const all = Object.entries<Setting>(SETTINGS);
const ids = Object.keys(SETTINGS);
const defaults = resolveSettings(SETTINGS, {}).values;

describe("the list of settings", () => {
  it("names each setting section.name or section.part.name, in camelCase", () => {
    for (const id of ids) expect(id).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,2}$/);
  });

  it("names each setting by where the page shows it: its section, the part it's in, and its name (M36)", () => {
    for (const id of ids) {
      const [, second, third] = id.split(".");
      expect(settingSection(id), id).toBeDefined();
      // With three parts the middle one is a part of the section; with two it's a setting of the section, or a part that's one setting.
      if (third !== undefined) expect(settingPart(id), id).toBe(second);
    }
    expect([settingPart("terminals.pods"), settingPart("terminals.removeAfterHours"), settingPart("planning.days")]).toEqual(["pods", undefined, undefined]);
    expect([settingPlaceWords("ai.mcp.servers"), settingPlaceWords("terminals.pods"), settingPlaceWords("planning.days"), settingPlaceWords("mcp.servers")]).toEqual([
      "AI › MCP servers",
      "Terminals › Pods",
      "Planning",
      undefined,
    ]);
  });

  it("lists a section's settings together, and a part's, in the order of the sections and their parts, so the page and the file show each once", () => {
    const together = (places: readonly string[]) => [...new Set(places)].every((place) => places.slice(places.indexOf(place), places.lastIndexOf(place) + 1).every((one) => one === place));
    const sections = ids.map((id) => settingSection(id) ?? "");
    expect(together(sections)).toBe(true);
    expect([...new Set(sections)]).toEqual([...SETTING_SECTIONS]);
    for (const section of SETTING_SECTIONS) {
      const inIt = ids.filter((id) => settingSection(id) === section);
      expect(together(inIt.map((id) => settingPart(id) ?? `outside: ${id}`)), section).toBe(true);
      // Connections' and Mapping's parts are the connections there are, each by its name.
      expect([...new Set(inIt.flatMap((id) => settingPart(id) ?? []))], section).toEqual(isConnectionsSection(section) ? ["azureDevOps", "github", "jira"] : Object.keys(SETTING_PARTS[section]));
    }
    expect(partTitle("ai", "mcp")).toBe("MCP servers");
    // A connection's part is called what the connection is: by its tool, by a title of its own, or else by its name.
    expect([partTitle("connections", "azureDevOps"), partTitle("mapping", "work", { work: "Work's Jira" }), partTitle("connections", "work")]).toEqual(["Azure DevOps", "Work's Jira", "work"]);
    expect(settingPlaceWords("mapping.work.kinds", { work: "Work's Jira" })).toBe("Mapping › Work's Jira");
  });

  it("keeps each earlier id for one setting only, and none that's a setting's id of today", () => {
    const earlier = all.flatMap(([, setting]) => setting.was ?? []);
    expect(new Set(earlier).size).toBe(earlier.length);
    for (const [id, setting] of all) for (const old of setting.was ?? []) expect(settingIdNow(old), old).toBe(id);
    expect([settingIdNow("mcp.servers"), settingIdNow("ai.mcp.servers"), settingIdNow("mcp.nothing")]).toEqual(["ai.mcp.servers", "ai.mcp.servers", undefined]);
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
      { name: "azure-devops.read", id: "connections.azureDevOps.readToken", title: "Azure DevOps: read token", use: "read" },
      { name: "azure-devops.write", id: "connections.azureDevOps.writeToken", title: "Azure DevOps: write token", use: "write" },
      { name: "github.read", id: "connections.github.readToken", title: "GitHub: read token", use: "read" },
      { name: "github.write", id: "connections.github.writeToken", title: "GitHub: write token", use: "write" },
      { name: "jira.read", id: "connections.jira.readToken", title: "Jira: read token", use: "read" },
      { name: "jira.write", id: "connections.jira.writeToken", title: "Jira: write token", use: "write" },
      { name: "chat.key", id: "ai.chat.key", title: "Chat model: key", use: "read" },
      { name: "embeddings.key", id: "ai.duplicates.embeddingsKey", title: "Embeddings model: key", use: "read" },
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
      "connections.jira.tool": "jira",
      "connections.azureDevOps.tool": "azure-devops",
      "connections.github.tool": "github",
      "connections.jira.readToken": "${secret:jira.read}",
      "connections.jira.writeToken": "${secret:jira.write}",
      "connections.azureDevOps.readToken": "${secret:azure-devops.read}",
      "connections.azureDevOps.writeToken": "${secret:azure-devops.write}",
      "connections.github.readToken": "${secret:github.read}",
      "connections.github.writeToken": "${secret:github.write}",
      "mapping.github.kinds": {},
      "mapping.github.kindLabels": { bug: "bug" },
      "mapping.github.statuses": {},
      "ai.chat.key": "${secret:chat.key}",
      "ai.duplicates.embeddingsKey": "${secret:embeddings.key}",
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
      "ai.memories.fieldAgentCalls": "auto",
      "ai.duplicates.enabled": false,
      "ai.duplicates.judgeEffort": "off",
      "terminals.clusters.kubeconfig": ["~/.kube/config"],
      "terminals.clusters.contexts": [],
      "terminals.pods": [],
      "terminals.removeAfterHours": 24,
      "ai.mcp.servers": {},
      "ai.mcp.tools": {},
      "ai.mcp.sluisToolsOff": [],
      "ai.skills.enabled": true,
      "ai.skills.on": [],
      "ai.skills.askBeforeSaving": true,
      "shortcuts.graph": "mod+1",
      "shortcuts.board": "mod+2",
      "shortcuts.list": "mod+3",
      "shortcuts.planning": "mod+4",
      "shortcuts.activity": "mod+5",
      "shortcuts.terminals": "mod+6",
      "shortcuts.memories": "mod+7",
      "shortcuts.settings": "mod+,",
      "shortcuts.search": "mod+k or /",
      "shortcuts.find": "mod+f",
      "shortcuts.filter": "f",
      "shortcuts.details": "mod+b",
      "shortcuts.back": "mod+[ or alt+left",
      "shortcuts.forward": "mod+] or alt+right",
      "shortcuts.send": "mod+enter",
      "planning.days": "calendar",
      "notifications.assigned": true,
      "notifications.comment": true,
      "notifications.agent": true,
      "notifications.sync": true,
      "notifications.terminal": true,
      "notifications.commentPreview": false,
      "jobs.syncChanges.enabled": true,
      "jobs.syncChanges.everyMinutes": 2,
      "jobs.fullSync.enabled": true,
      "jobs.fullSync.at": "02:00",
      "jobs.dailyCheck.enabled": true,
      "jobs.dailyCheck.at": "09:00",
    });
  });

  it("has the defaults the forms have", () => {
    expect(defaults["ai.duplicates.enabled"]).toBe(NO_AI.duplicates);
    expect({
      poll: { on: defaults["jobs.syncChanges.enabled"], everyMinutes: defaults["jobs.syncChanges.everyMinutes"] },
      full: { on: defaults["jobs.fullSync.enabled"], at: defaults["jobs.fullSync.at"] },
      notifyDaily: { on: defaults["jobs.dailyCheck.enabled"], at: defaults["jobs.dailyCheck.at"] },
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
      "connections.azureDevOps.tool",
      "connections.azureDevOps.organization",
      "connections.azureDevOps.readToken",
      "connections.azureDevOps.writeToken",
      "connections.github.tool",
      "connections.github.readToken",
      "connections.github.writeToken",
      "connections.jira.tool",
      "connections.jira.address",
      "connections.jira.readToken",
      "connections.jira.writeToken",
      "mapping.azureDevOps.storyPointsField",
      "mapping.azureDevOps.kinds",
      "mapping.azureDevOps.resolvedStatus",
      "mapping.azureDevOps.startDateField",
      "mapping.azureDevOps.endDateFields",
      "mapping.azureDevOps.timeZone",
      "mapping.github.kinds",
      "mapping.github.kindLabels",
      "mapping.github.statuses",
      "mapping.jira.storyPointsField",
      "mapping.jira.sprintField",
      "mapping.jira.rankField",
      "mapping.jira.startDateField",
      "mapping.jira.kinds",
      "mapping.jira.priorities",
      "ai.chat.address",
      "ai.chat.key",
      "ai.memories.askBeforeSaving",
      "ai.skills.on",
      "ai.skills.askBeforeSaving",
      "ai.mcp.servers",
      "ai.mcp.tools",
      "ai.mcp.sluisToolsOff",
      "ai.duplicates.embeddingsAddress",
      "ai.duplicates.embeddingsKey",
      "terminals.clusters.kubeconfig",
      "terminals.clusters.contexts",
      "terminals.pods",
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
          "ai.memories.askBeforeSaving was changed outside sluis, and it decides where a token is sent, what a change of yours writes, what the agent may do without asking, or what a terminal runs and reaches. It isn't used until you say so in Settings; until then the default counts.",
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

describe("the settings that are for a model (CLAUDE.md, hard rule 10)", () => {
  it("are the memories', the skills' and the MCP servers' parts, the embeddings model, the judge, the agent's notification and the Memories page's shortcut", () => {
    const forAi = (Object.keys(SETTINGS) as SettingId[]).filter((id) => isAiOnlySetting(id));
    expect(forAi.filter((id) => !id.startsWith("ai.memories.") && !id.startsWith("ai.skills.") && !id.startsWith("ai.mcp."))).toEqual([
      "ai.duplicates.embeddingsAddress",
      "ai.duplicates.embeddingsKey",
      "ai.duplicates.embeddingsModel",
      "ai.duplicates.judgeEffort",
      "shortcuts.memories",
      "notifications.agent",
    ]);
    // What turns AI on stays, and duplicate detection's switch, which needs no model.
    for (const id of ["ai.chat.address", "ai.chat.model", "ai.chat.key", "ai.chat.effort", "ai.duplicates.enabled", "notifications.terminal", "shortcuts.terminals"] as const) expect(isAiOnlySetting(id), id).toBe(false);
    expect(Object.keys(SETTING_PARTS.ai).filter((part) => isAiOnlyPart("ai", part))).toEqual(["memories", "skills", "mcp"]);
  });
});
