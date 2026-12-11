/**
 * How a Mac opens settings.jsonc (open-file.ts): by its own app for the name where it has one,
 * in the app it opens a `.json` file with where it has none, and in its text editor after that.
 * No command runs here: each test says how the Mac's commands would end.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openInSystem, type RunCommand } from "./open-file";

let folder: string;
let file: string;
beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "sluis-open-"));
  file = path.join(folder, "settings.jsonc");
  writeFileSync(file, "// mine\n{}\n");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A Mac whose commands end as `answer` says; `calls` is what it was asked, in order. */
function mac(answer: (command: string, args: string[]) => { code: number; out?: string }) {
  const calls: string[][] = [];
  const run: RunCommand = (command, args) => {
    // The script that asks for the app is long, and the same every time.
    calls.push([command, ...args.map((arg) => (arg.includes("NSWorkspace") ? "<asks which app>" : arg))]);
    const { code, out = "" } = answer(command, args);
    return Promise.resolve({ code, out });
  };
  return { calls, open: () => openInSystem(file, { platform: "darwin", run }) };
}

describe("openInSystem on a Mac", () => {
  it("opens the file as the Mac opens it, when it has an app for the name", async () => {
    const { calls, open } = mac(() => ({ code: 0 }));
    await open();
    expect(calls).toEqual([["open", file]]);
  });

  it("opens it in the app the Mac opens a .json file with, asked for the one beside it, when it has none for .jsonc", async () => {
    writeFileSync(path.join(folder, "settings.schema.json"), "{}\n");
    const { calls, open } = mac((command, args) => (command === "osascript" ? { code: 0, out: "/Applications/An Editor.app\n" } : { code: args[0] === "-a" ? 0 : 1 }));
    await open();
    expect(calls).toEqual([
      ["open", file],
      ["osascript", "-l", "JavaScript", "-e", "<asks which app>", path.join(folder, "settings.schema.json")],
      ["open", "-a", "/Applications/An Editor.app", file],
    ]);
  });

  it("opens it in the text editor when the Mac has no app for a .json file either, or there's none beside it to ask about", async () => {
    const none = mac((_command, args) => ({ code: args[0] === "-t" ? 0 : 1 }));
    await none.open();
    expect(none.calls).toEqual([
      ["open", file],
      ["open", "-t", file],
    ]);

    writeFileSync(path.join(folder, "settings.schema.json"), "{}\n");
    const noApp = mac((command, args) => (command === "osascript" ? { code: 0, out: "\n" } : { code: args[0] === "-t" ? 0 : 1 }));
    await noApp.open();
    expect(noApp.calls.map((call) => call.slice(0, 2))).toEqual([
      ["open", file],
      ["osascript", "-l"],
      ["open", "-t"],
    ]);
  });

  it("says so, and what to do, when nothing opens it", async () => {
    const { open } = mac(() => ({ code: 1 }));
    await expect(open()).rejects.toThrow("This Mac has no app to open it with, and its text editor didn't open it either. Open it from an editor of your own.");
  });

  it("says the computer can't open files when its opener isn't there at all", async () => {
    const run: RunCommand = () => Promise.reject(Object.assign(new Error("spawn open ENOENT"), { code: "ENOENT" }));
    await expect(openInSystem(file, { platform: "darwin", run })).rejects.toThrow("This computer has no way here to open a file (open: spawn open ENOENT).");
  });
});
