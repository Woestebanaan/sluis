/**
 * The desktop app's shell, as the page reaches it (apps/desktop/shell): the `invoke` Tauri puts
 * in its window (`__TAURI_INTERNALS__`, what @tauri-apps/api's `invoke` calls). Only the commands
 * the shell grants this page answer (capabilities/default.json, and windows.json on Windows): the
 * updates' four (lib/updates.ts), the bug report's screenshot (lib/screenshot.ts), the system's
 * dialog for a folder to copy into a terminal (`pick_folder`, in New terminal), System Settings at
 * Local Network on a Mac (`open_local_network_settings`, in Settings › Terminals) and the window's
 * own (lib/title-bar.ts). A browser has no shell.
 */

/** Tauri's invoke, as the shell puts it in its window. */
export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The shell's invoke, or nothing in a browser. */
export function shellInvoke(target: Window): Invoke | undefined {
  const internals = (target as { __TAURI_INTERNALS__?: { invoke?: unknown } }).__TAURI_INTERNALS__;
  const invoke = internals?.invoke;
  return typeof invoke === "function" ? (command, args) => (invoke as Invoke).call(internals, command, args) : undefined;
}
