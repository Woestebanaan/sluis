/**
 * Opens a file of the data folder in whatever this computer opens such a file with (PLAN.md
 * milestone 28: the command menu's "Open settings.jsonc", and a setting's "Show in
 * settings.jsonc" on the Settings page): the system's own way to open a file,
 * handed the one path and nothing else. Only the public port's settings route calls it, for the
 * file the settings store names, so nothing a request sends decides what is opened.
 *
 * settings.jsonc is JSON with comments, and its name says so. A Mac goes by a name's ending, and
 * few have an app for that one. Then the file opens in the app this Mac opens a `.json` file
 * with, which it's asked for one beside the file (it only says for a file that's there), and
 * failing that in its text editor (docs/notes/settings-json-schema.md).
 */
import { errorText } from "@planner/core";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import path from "node:path";

/** Runs a command to its end: how it ended, and what it printed. The tests give their own. */
export type RunCommand = (command: string, args: string[]) => Promise<{ code: number | null; out: string }>;

const runCommand: RunCommand = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, out }));
  });

/** Asks the Mac which app opens a file, and opens nothing: the app's path, or nothing for a file it has no app for. */
const APP_THAT_OPENS =
  'ObjC.import("AppKit"); function run(argv) { const url = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.fileURLWithPath(argv[0])); return url.isNil() ? "" : url.path.js; }';

/** The app this Mac opens a `.json` file with, asked for one in the file's folder. */
async function jsonAppBeside(file: string, run: RunCommand): Promise<string | undefined> {
  const folder = path.dirname(file);
  const beside = (await readdir(folder).catch(() => [])).find((name) => name.endsWith(".json"));
  if (!beside) return undefined;
  const asked = await run("osascript", ["-l", "JavaScript", "-e", APP_THAT_OPENS, path.join(folder, beside)]).catch(() => undefined);
  return asked?.code === 0 ? asked.out.trim() || undefined : undefined;
}

async function openOnMac(file: string, run: RunCommand): Promise<void> {
  if ((await run("open", [file])).code === 0) return;
  // No app for a name that ends as this one does.
  if (path.extname(file) === ".jsonc") {
    const app = await jsonAppBeside(file, run);
    if (app && (await run("open", ["-a", app, file])).code === 0) return;
  }
  if ((await run("open", ["-t", file])).code === 0) return;
  throw new Error("This Mac has no app to open it with, and its text editor didn't open it either. Open it from an editor of your own.");
}

/** The system's opener and what it's told, where the system finds the app itself. */
function opener(platform: NodeJS.Platform, file: string): [command: string, args: string[]] {
  // `start` takes its first quoted word as the window's title, so it gets an empty one.
  if (platform === "win32") return ["cmd", ["/c", "start", "", file]];
  return ["xdg-open", [file]];
}

/** Resolves once the file is on its way to an app; rejects when this computer has no way to open it. */
export function openInSystem(file: string, options: { platform?: NodeJS.Platform; run?: RunCommand } = {}): Promise<void> {
  const platform = options.platform ?? process.platform;
  if (platform === "darwin") {
    return openOnMac(file, options.run ?? runCommand).catch((error: unknown) => {
      throw error instanceof Error && !("code" in error) ? error : new Error(`This computer has no way here to open a file (open: ${errorText(error)}).`, { cause: error });
    });
  }
  return new Promise((resolve, reject) => {
    const [command, args] = opener(platform, file);
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", (error) => reject(new Error(`This computer has no way here to open a file (${command}: ${error.message}).`, { cause: error })));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
