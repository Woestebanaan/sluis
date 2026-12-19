import { describe, expect, it } from "vitest";
import { z } from "zod";
import { settingPlaceWords, SETTINGS, type Setting, type SettingList } from "./settings-list";
import { newSettingsFile, waitingLines } from "./settings-new-file";

const NAMES = { place: settingPlaceWords, schemaFile: "settings.schema.json" };
const text = newSettingsFile(SETTINGS, NAMES);
const lines = text.split("\n");
/** A commented line's own text: what's there once the "//" is off. */
const uncommented = (line: string): string => line.replace(/^(\s*)\/\/ ?/, "$1");
/** The value a setting's waiting line holds. */
const valueOf = (list: SettingList, id: string): unknown => {
  const written = (waitingLines(list, id) ?? []).map(uncommented).join("\n").replace(/,\s*$/, "");
  return (JSON.parse(`{${written}}`) as Record<string, unknown>)[id];
};

describe("a new settings.jsonc", () => {
  it("is what docs/settings.new.jsonc shows: a change of what a new file says is one made on purpose", async () => {
    await expect(text).toMatchFileSnapshot("../../../docs/settings.new.jsonc");
  });

  it("starts by saying what it is, and sets nothing: only the line that names its schema is written", () => {
    expect(lines[0]).toBe("// sluis's settings, as JSON with comments.");
    const written = lines.filter((line) => line.trim() !== "" && !line.trimStart().startsWith("//"));
    expect(written).toEqual(["{", '  "$schema": "./settings.schema.json",', "}"]);
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("has every setting once, as a comment, under its section and in the list's order", () => {
    const ids = lines.flatMap((line) => /^ {2}\/\/ "([^"]+)": /.exec(line)?.[1] ?? []);
    expect(ids).toEqual(Object.keys(SETTINGS));
    const headings = lines.flatMap((line) => /^ {2}\/\/ ── (.+?) ─+$/.exec(line)?.[1] ?? []);
    // The page's sections and their parts, in the page's order (M36). Skills and MCP servers are parts of AI, as on the page.
    expect(headings).toEqual([
      "Connections › Azure DevOps",
      "Connections › GitHub",
      "Connections › Jira",
      "Mapping › Azure DevOps",
      "Mapping › GitHub",
      "Mapping › Jira",
      "AI › Chat model",
      "AI › Memories",
      "AI › Skills",
      "AI › MCP servers",
      "AI › Duplicate detection",
      "Terminals",
      "Terminals › Clusters",
      "Terminals › Kinds of terminal",
      "Terminals",
      "Planning",
      "Notifications",
      "Background jobs › Sync changes",
      "Background jobs › Nightly full sync",
      "Background jobs › Daily check",
    ]);
    const under = (heading: string) => {
      const from = lines.findIndex((line) => line.startsWith(`  // ── ${heading} `));
      const to = lines.findIndex((line, index) => index > from && line.startsWith("  // ── "));
      return lines.slice(from, to).flatMap((line) => /^ {2}\/\/ "([^"]+)": /.exec(line)?.[1] ?? []);
    };
    expect(under("AI › MCP servers")).toEqual(["ai.mcp.servers", "ai.mcp.tools", "ai.mcp.sluisToolsOff"]);
    for (const [id, setting] of Object.entries<Setting>(SETTINGS)) {
      const at = lines.findIndex((line) => line.startsWith(`  // ${JSON.stringify(id)}: `));
      const heading = lines.slice(0, at).findLast((line) => line.startsWith("  // ── "));
      expect(heading, id).toMatch(new RegExp(`^ {2}// ── ${(settingPlaceWords(id) ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ─`));
      // Its title is above it, after an empty line.
      const start = lines.slice(0, at).lastIndexOf("");
      expect(lines[start + 1], id).toBe(`  // ${setting.title}`);
    }
  });

  it("shows each setting's default, and an example where there's none", () => {
    for (const [id, setting] of Object.entries<Setting>(SETTINGS)) {
      const standard: unknown = setting.schema.parse(undefined);
      if (standard !== undefined) expect(valueOf(SETTINGS, id), id).toEqual(standard);
      else if (setting.examples) expect(valueOf(SETTINGS, id), id).toEqual(setting.examples[0]);
      else expect(valueOf(SETTINGS, id), id).toBe("…");
    }
    expect(waitingLines(SETTINGS, "planning.days")).toEqual(['  // "planning.days": "calendar",']);
    expect(waitingLines(SETTINGS, "connections.jira.projects")).toEqual(['  // "connections.jira.projects": ["SHOP", "OPS"],']);
    expect(waitingLines(SETTINGS, "mapping.jira.kinds")).toEqual(['  // "mapping.jira.kinds": {},']);
    // Too wide for one line: over lines of its own, each a comment.
    expect(waitingLines(SETTINGS, "mapping.azureDevOps.endDateFields")).toEqual([
      '  // "mapping.azureDevOps.endDateFields": [',
      '  //   "Microsoft.VSTS.Scheduling.TargetDate",',
      '  //   "Microsoft.VSTS.Scheduling.DueDate",',
      '  //   "Microsoft.VSTS.Scheduling.FinishDate"',
      "  // ],",
    ]);
    expect(waitingLines(SETTINGS, "no.such.setting")).toBeUndefined();
  });

  it("has a line that would be taken as it is: with the comment off, every default and every example passes its setting's check", () => {
    for (const [id, setting] of Object.entries<Setting>(SETTINGS)) {
      const value = valueOf(SETTINGS, id);
      if (value === "…") continue;
      expect(setting.schema.safeParse(value).success, id).toBe(true);
    }
  });

  it("says a token's setting only names a secret, and which lines wait for a yes", () => {
    const block = (id: string): string => {
      const at = lines.findIndex((line) => line.startsWith(`  // ${JSON.stringify(id)}: `));
      return lines.slice(lines.slice(0, at).lastIndexOf("") + 1, at + 1).join("\n");
    };
    expect(block("connections.jira.readToken")).toContain('// Its value is a secret\'s name, written "${secret:name}".');
    expect(block("connections.jira.address")).not.toContain("secret's name");
    expect(block("connections.jira.readToken")).toContain('// "connections.jira.readToken": "${secret:jira.read}",');
    expect(block("connections.jira.address")).toContain("Changed in this file, it isn't used until you've said yes to it in sluis, under Settings.");
    expect(block("connections.jira.address")).toContain("No default: it isn't set until you set it. For example:");
    expect(block("planning.days")).not.toContain("said yes");
    // What each value of a choice means, and which values a setting takes.
    expect(block("planning.days")).toContain('//   "calendar": Every day counts, weekends too.');
    expect(block("jobs.syncChanges.everyMinutes")).toContain("// One of: 1, 2, 5, 10, 15, 30, 60.");
    // Nothing that looks like a token anywhere in it.
    expect(text).not.toMatch(/[A-Za-z0-9+/_-]{32,}/);
  });

  it("keeps to its width, but for a word that can't be broken", () => {
    for (const line of lines) if (line.length > 96) expect(line.trim().split(" ").length, line).toBeLessThanOrEqual(3);
  });

  it("is made from whatever list it's given", () => {
    const list: SettingList = {
      "paint.colour": { title: "Colour", description: "The colour of the paint.", schema: z.enum(["red", "blue"]).default("red"), choices: { red: "Warm.", blue: "Cool." } },
      "brush.coats": { title: "Coats", description: "How many coats.", schema: z.number().optional() },
    };
    const made = newSettingsFile(list, { place: (id) => (id.startsWith("paint.") ? "Painting" : undefined), schemaFile: "paint.schema.json" });
    expect(made).toContain('  "$schema": "./paint.schema.json",');
    expect(made).toContain("  // ── Painting ─");
    // A setting without a place of its own goes by its id's first part.
    expect(made).toContain("  // ── brush ─");
    expect(made).toContain(['  // Colour', "  // The colour of the paint.", '  //   "red": Warm.', '  //   "blue": Cool.', '  // "paint.colour": "red",'].join("\n"));
    expect(made).toContain(["  // Coats", "  // How many coats.", "  // No default: it isn't set until you set it. Its line would be:", '  // "brush.coats": 0,'].join("\n"));
  });
});
