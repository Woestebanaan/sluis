import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isInConnectionsList, settingFilePath } from "./settings-file-shape";
import { SETTINGS_TO_START as SETTINGS } from "./connection-settings";
import { settingPlaceWords, type Setting, type SettingList } from "./settings-list";
import { newSettingsFile, shownLines, waitingLines } from "./settings-new-file";

const NAMES = { place: settingPlaceWords, schemaFile: "settings.schema.json" };
const text = newSettingsFile(SETTINGS, NAMES);
const lines = text.split("\n");
/** A commented line's own text: what's there once the "//" is off. */
const uncommented = (line: string): string => line.replace(/^(\s*)\/\/ ?/, "$1");
/** A setting's line as the file shows it: the one that waits, or for a connection's the one under where it goes in the list. */
const lineOf = (list: SettingList, id: string): string[] => (shownLines(list, id) ?? []).filter((line) => !/^ {2}\/\/ In "connections", under /.test(line));
/** The value a setting's line holds. */
const valueOf = (list: SettingList, id: string): unknown => {
  const written = lineOf(list, id).map(uncommented).join("\n").replace(/,\s*$/, "");
  return (JSON.parse(`{${written}}`) as Record<string, unknown>)[isInConnectionsList(id) ? (settingFilePath(id).at(-1) ?? "") : id];
};
/** Where a setting's line starts in the text. */
const at = (id: string): number => {
  const shown = shownLines(SETTINGS, id) ?? [];
  const first = lines.findIndex((_, index) => shown.every((line, offset) => lines[index + offset] === line));
  return first === -1 ? -1 : first + shown.length - lineOf(SETTINGS, id).length;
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
    // A line that waits for each, but for a connection's: those are inside the list, whose own line waits once, above them.
    const ids = lines.flatMap((line) => /^ {2}\/\/ "([^"]+)": /.exec(line)?.[1] ?? []);
    expect(ids).toEqual(["connections", ...Object.keys(SETTINGS).filter((id) => !isInConnectionsList(id))]);
    const places = Object.keys(SETTINGS).map(at);
    expect(places.every((place) => place > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    const headings = lines.flatMap((line) => /^ {2}\/\/ ── (.+?) ─+$/.exec(line)?.[1] ?? []);
    // The page's sections and their parts, in the page's order (M36). Skills and MCP servers are parts of AI, as on the page.
    expect(headings).toEqual([
      "Connections",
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
      "Terminals › Clusters",
      "Terminals › Pods",
      "Terminals",
      "Keyboard shortcuts",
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
      const heading = lines.slice(0, at(id)).findLast((line) => line.startsWith("  // ── "));
      expect(heading, id).toMatch(new RegExp(`^ {2}// ── ${(settingPlaceWords(id) ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ─`));
      // Its title is above it, after an empty line.
      const start = lines.slice(0, at(id)).lastIndexOf("");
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
    // Too wide for one line: over lines of its own, each a comment.
    expect(waitingLines(SETTINGS, "terminals.kubeconfig")).toEqual(shownLines(SETTINGS, "terminals.kubeconfig"));
    expect(waitingLines(SETTINGS, "no.such.setting")).toBeUndefined();
    // A connection's is inside the list (M40, choice 3): the file says where, and how it's written there, and no line of its own waits.
    expect(shownLines(SETTINGS, "connections.jira.projects")).toEqual(['  // In "connections", under "jira":', '  //   "projects": ["SHOP", "OPS"],']);
    expect(shownLines(SETTINGS, "mapping.jira.kinds")).toEqual(['  // In "connections", under "jira", in "mapping":', '  //   "kinds": {},']);
    expect(shownLines(SETTINGS, "mapping.azureDevOps.endDateFields")).toEqual([
      '  // In "connections", under "azureDevOps", in "mapping":',
      '  //   "endDateFields": [',
      '  //     "Microsoft.VSTS.Scheduling.TargetDate",',
      '  //     "Microsoft.VSTS.Scheduling.DueDate",',
      '  //     "Microsoft.VSTS.Scheduling.FinishDate"',
      "  //   ],",
    ]);
    expect(waitingLines(SETTINGS, "connections.jira.projects")).toBeUndefined();
    // The list itself waits empty, and is said once with an example of how it's written.
    expect(waitingLines(SETTINGS, "connections")).toEqual(['  // "connections": {},']);
    expect(text).toContain(['  //   "connections": {', '  //     "azureDevOps": {', '  //       "title": "Work",', '  //       "organization": "your-organization",', '  //       "projects": ["Webshop"],'].join("\n"));
  });

  it("has a line that would be taken as it is: with the comment off, every default and every example passes its setting's check", () => {
    for (const [id, setting] of Object.entries<Setting>(SETTINGS)) {
      const value = valueOf(SETTINGS, id);
      if (value === "…") continue;
      expect(setting.schema.safeParse(value).success, id).toBe(true);
    }
  });

  it("says a token's setting only names a secret, and which lines wait for a yes", () => {
    const block = (id: string): string => lines.slice(lines.slice(0, at(id)).lastIndexOf("") + 1, at(id) + 1).join("\n");
    expect(block("connections.jira.readToken")).toContain('// Its value is a secret\'s name, written "${secret:name}".');
    expect(block("connections.jira.address")).not.toContain("secret's name");
    expect(block("connections.jira.readToken")).toContain('//   "readToken": "${secret:jira.read}",');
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
