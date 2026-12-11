/**
 * Opens a file of the data folder in whatever this computer opens such a file with (PLAN.md
 * milestone 28, the settings page's "Open settings.json"): the system's own way to open a file,
 * handed the one path and nothing else. Only the public port's settings route calls it, for the
 * file the settings store names, so nothing a request sends decides what is opened.
 */
import { spawn } from "node:child_process";

/** The system's opener and what it's told, per platform. */
function opener(file: string): [command: string, args: string[]] {
  if (process.platform === "darwin") return ["open", [file]];
  // `start` takes its first quoted word as the window's title, so it gets an empty one.
  if (process.platform === "win32") return ["cmd", ["/c", "start", "", file]];
  return ["xdg-open", [file]];
}

/** Resolves once the opener has started; rejects when this computer has none. */
export function openInSystem(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const [command, args] = opener(file);
    const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.once("error", (error) => reject(new Error(`This computer has no way here to open a file (${command}: ${error.message}).`, { cause: error })));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
