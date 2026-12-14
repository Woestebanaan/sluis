import { Plus } from "lucide-react";
import { describe, expect, it } from "vitest";
import { matchingCommands, type MenuCommand } from "./command-search";

const command = (id: string, label: string, group: string, keywords: string[] = []): MenuCommand => ({ id, label, group, icon: Plus, keywords, run: () => {} });

const COMMANDS = [
  command("view-board", "Board", "Go to", ["view", "open", "kanban"]),
  command("settings", "Settings", "Go to", ["preferences", "tokens"]),
  command("new-item", "New item", "Create", ["create", "add", "work item"]),
  command("sync", "Sync now", "Run", ["refresh"]),
  command("go-back", "Go back", "History", ["previous page"]),
  command("settings-secrets", "Settings: Secrets", "Settings", ["preferences"]),
  command("open-memories-file", "Open memories.jsonc", "Memories", ["memory", "memories", "knowledge", "remember", "file", "json", "editor", "edit", "text"]),
  command("whats-new", "What's new", "Updates", ["release notes"]),
  command("report-bug", "Report a bug", "Help", ["problem"]),
];
const found = (text: string) => matchingCommands(COMMANDS, text).map((one) => one.id);

describe("the command menu's commands", () => {
  it("are only where to go and what to make while nothing is typed", () => {
    expect(found("")).toEqual(["view-board", "settings", "new-item"]);
    expect(found("   ")).toEqual(["view-board", "settings", "new-item"]);
  });

  it("are every command once it's typed for, whatever its group", () => {
    expect(found("sync")).toEqual(["sync"]);
    expect(found("back")).toEqual(["go-back"]);
    expect(found("bug")).toEqual(["report-bug"]);
    expect(found("what's")).toEqual(["whats-new"]);
    expect(found("secrets")).toEqual(["settings-secrets"]);
    // The memories' file, by its name or by what it's for.
    expect(found("memories.jsonc")).toEqual(["open-memories-file"]);
    expect(found("open memories")).toEqual(["open-memories-file"]);
    expect(found("knowledge editor")).toEqual(["open-memories-file"]);
    // Every command can be reached: each is found by its own name.
    for (const one of COMMANDS) expect(found(one.label), one.label).toContain(one.id);
  });

  it("are found by a keyword too, whatever the case", () => {
    expect(found("KANBAN")).toEqual(["view-board"]);
    expect(found("release notes")).toEqual(["whats-new"]);
    expect(found("preferences")).toEqual(["settings", "settings-secrets"]);
  });

  it("want every word, each anywhere in the name or the keywords, and keep the order given", () => {
    expect(found("settings")).toEqual(["settings", "settings-secrets"]);
    expect(found("secrets settings")).toEqual(["settings-secrets"]);
    expect(found("item new")).toEqual(["new-item"]);
    expect(found("settings zeppelin")).toEqual([]);
  });

  it("aren't found by a word that only starts like theirs", () => {
    expect(found("backend")).toEqual([]);
    expect(found("synchronise")).toEqual([]);
  });
});
